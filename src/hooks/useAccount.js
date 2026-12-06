import { useState, useEffect, useRef, useCallback } from 'react'
import {
  getAuthClient,
  hasStoredSession,
  readAuthRedirect,
  cleanAuthParamsFromUrl,
  authRedirectUrl,
  authErrorMessage,
} from '../lib/authClient'
import { mergeRemote, collectPushRows, applyPushed, chunkRows, isCrossAccountSwitch } from '../lib/cloudSync'
import {
  readTombstones,
  writeTombstones,
  readSyncState,
  writeSyncState,
  readLibraryOwner,
  writeLibraryOwner,
  clearSelectedParts,
} from '../lib/syncStorage'

const PULL_PAGE = 500
const CURSOR_OVERLAP_MS = 60 * 1000
const PUSH_DEBOUNCE_MS = 2000
const FOCUS_SYNC_MIN_INTERVAL = 30 * 1000
const COLUMNS = 'id,title,text,created_at,last_practiced_at,practice_count,modified_at,deleted,server_updated_at'

// Postgres timestamps carry microseconds, which older Safari can't parse
const parseServerTime = (iso) => Date.parse(String(iso).replace(/(\.\d{3})\d+/, '$1'))

async function pullRows(client, userId, cursor) {
  const rows = []
  let maxCursor = cursor
  const since = cursor ? new Date(parseServerTime(cursor) - CURSOR_OVERLAP_MS).toISOString() : null

  for (let from = 0; ; from += PULL_PAGE) {
    let query = client
      .from('user_poems')
      .select(COLUMNS)
      .eq('user_id', userId)
      .order('server_updated_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PULL_PAGE - 1)
    if (since) query = query.gte('server_updated_at', since)

    const { data, error } = await query
    if (error) throw error
    if (!Array.isArray(data) || data.length === 0) break
    for (const row of data) {
      rows.push(row)
      if (!maxCursor || parseServerTime(row.server_updated_at) > parseServerTime(maxCursor)) {
        maxCursor = row.server_updated_at
      }
    }
    if (data.length < PULL_PAGE) break
  }
  return { rows, cursor: maxCursor }
}

function syncErrorMessage(error) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Нет интернета — синхронизируем, когда появится.'
  if (error?.code === 'P0001') return 'В облаке уже 1000 стихов — это предел.'
  if (error?.code === '42P01' || /relation .* does not exist/i.test(error?.message || '')) {
    return 'Облако ещё не настроено (нет таблицы user_poems).'
  }
  return 'Не удалось синхронизировать. Попробуем позже.'
}

/**
 * Optional account: sign-in (Google or email code) and background sync of the
 * local library. Without an account nothing here runs and supabase-js isn't loaded.
 */
export function useAccount({ poems, poemsRef, replacePoems, clearLibrary }) {
  const [redirect] = useState(readAuthRedirect)
  const [client, setClient] = useState(null)
  const [session, setSession] = useState(null)
  const [authError, setAuthError] = useState(() => (redirect.error ? authErrorMessage(redirect.error) : null))
  const [syncStatus, setSyncStatus] = useState('idle') // 'idle' | 'syncing' | 'error'
  const [syncError, setSyncError] = useState(null)
  const [lastSyncedAt, setLastSyncedAt] = useState(() => readSyncState()?.lastSyncedAt || null)

  const loadClient = useCallback(async () => {
    const c = await getAuthClient()
    setClient(c)
    return c
  }, [])

  // Load supabase-js on startup only for signed-in users or right after an auth redirect
  useEffect(() => {
    if (hasStoredSession() || redirect.isRedirect) {
      loadClient().catch((err) => console.error('Failed to load auth client', err))
    }
  }, [loadClient, redirect.isRedirect])

  useEffect(() => {
    if (!client) return
    let active = true
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      // Keep this callback synchronous: awaiting auth calls here can deadlock supabase-js
      if (active) setSession(nextSession)
    })
    client.auth.initialize().then(async () => {
      if (!active) return
      const { data } = await client.auth.getSession()
      if (!active) return
      setSession(data.session)
      if (redirect.isRedirect && !data.session && !redirect.error) {
        // PKCE links work only in the browser that requested them
        setAuthError('Ссылка из письма не сработала: возможно, она открылась в другом браузере. Войдите снова и введите код из письма.')
      }
      cleanAuthParamsFromUrl()
    })
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [client, redirect])

  const user = session?.user || null
  const userId = user?.id || null

  // Admin rights are checked by the database (is_admin); this only decides
  // whether to show admin tools. Every admin write is re-checked by RLS.
  const [adminFor, setAdminFor] = useState(null)
  useEffect(() => {
    if (!client || !userId) return
    let active = true
    client.rpc('is_admin').then(({ data, error }) => {
      if (active) setAdminFor(!error && data === true ? userId : null)
    })
    return () => {
      active = false
    }
  }, [client, userId])
  const isAdmin = Boolean(userId) && adminFor === userId

  // ---------------------------------------------------------------------------
  // Sync
  // ---------------------------------------------------------------------------
  const runningRef = useRef(null)
  const rerunRef = useRef(false)
  const lastAttemptRef = useRef(0)

  const runSync = useCallback(async () => {
    if (!client || !userId) return
    if (runningRef.current) {
      rerunRef.current = true
      return runningRef.current
    }

    const run = (async () => {
      lastAttemptRef.current = Date.now()
      setSyncStatus('syncing')
      try {
        let state = readSyncState()
        const prevOwner = readLibraryOwner() || state?.userId || null
        const switchingAccount = isCrossAccountSwitch(prevOwner, userId)
        const full = switchingAccount || !state || state.userId !== userId
        if (full) state = { userId, cursor: null, synced: {}, lastSyncedAt: null }

        // Clear the previous account's local library BEFORE the network pull so it is
        // never visible or exportable during a slow/failed sync into a different account.
        if (switchingAccount) {
          replacePoems([])
          try {
            localStorage.removeItem('lexis_poems')
          } catch {
            // ignore
          }
          writeTombstones({})
          clearSelectedParts()
          writeLibraryOwner(userId)
        }

        // 1. Pull what changed in the cloud
        const pulled = await pullRows(client, userId, full ? null : state.cursor)

        // Merge synchronously right after the await, against the freshest local data.
        // If switching from another signed-in account whose local data remained on device,
        // never absorb the previous owner's poems or tombstones into the new account.
        const merged = mergeRemote({
          poems: switchingAccount ? [] : poemsRef.current,
          tombstones: switchingAccount ? {} : readTombstones(),
          synced: state.synced,
          rows: pulled.rows,
          full,
        })
        if (switchingAccount || merged.poems !== poemsRef.current) replacePoems(merged.poems)
        writeTombstones(merged.tombstones)
        writeLibraryOwner(userId)
        state = { ...state, synced: merged.synced, cursor: pulled.cursor || state.cursor }
        writeSyncState(state)

        // 2. Push local changes the cloud doesn't have
        const toPush = collectPushRows({
          poems: poemsRef.current,
          tombstones: readTombstones(),
          synced: state.synced,
          userId,
        })
        for (const chunk of chunkRows(toPush)) {
          const { error } = await client.from('user_poems').upsert(chunk, { onConflict: 'user_id,id' })
          if (error) throw error
          const applied = applyPushed({ tombstones: readTombstones(), synced: state.synced, rows: chunk })
          writeTombstones(applied.tombstones)
          state = { ...state, synced: applied.synced }
          writeSyncState(state)
        }

        state = { ...state, lastSyncedAt: Date.now() }
        writeSyncState(state)
        setLastSyncedAt(state.lastSyncedAt)
        setSyncError(null)
        setSyncStatus('idle')
      } catch (err) {
        console.warn('Cloud sync failed', err)
        setSyncError(syncErrorMessage(err))
        setSyncStatus('error')
      }
    })()

    runningRef.current = run
    try {
      await run
    } finally {
      runningRef.current = null
      if (rerunRef.current) {
        rerunRef.current = false
        runSync()
      }
    }
  }, [client, userId, poemsRef, replacePoems])

  // Full sync when an account appears on this device (sign-in or app start)
  useEffect(() => {
    if (userId) runSync()
  }, [userId, runSync])

  // Push local edits a moment after they happen
  useEffect(() => {
    if (!userId) return
    const state = readSyncState()
    if (!state || state.userId !== userId) return
    const dirty = collectPushRows({ poems, tombstones: readTombstones(), synced: state.synced, userId })
    if (dirty.length === 0) return
    const timer = setTimeout(runSync, PUSH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [poems, userId, runSync])

  // Pick up changes from other devices when the app comes back to the foreground
  useEffect(() => {
    if (!userId) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastAttemptRef.current < FOCUS_SYNC_MIN_INTERVAL) return
      runSync()
    }
    const onOnline = () => runSync()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [userId, runSync])

  // ---------------------------------------------------------------------------
  // Sign-in / sign-out
  // ---------------------------------------------------------------------------
  const signInWithGoogle = useCallback(async () => {
    setAuthError(null)
    try {
      const c = await loadClient()
      const { error } = await c.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: authRedirectUrl() },
      })
      if (error) throw error
    } catch (err) {
      setAuthError(authErrorMessage(err))
      throw err
    }
  }, [loadClient])

  const sendEmailCode = useCallback(async (email) => {
    setAuthError(null)
    const c = await loadClient()
    const { error } = await c.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: authRedirectUrl(), shouldCreateUser: true },
    })
    if (error) throw Object.assign(new Error(authErrorMessage(error)), { cause: error })
  }, [loadClient])

  const verifyEmailCode = useCallback(async (email, token) => {
    setAuthError(null)
    const c = await loadClient()
    const { error } = await c.auth.verifyOtp({ email, token, type: 'email' })
    if (error) throw Object.assign(new Error(authErrorMessage(error)), { cause: error })
  }, [loadClient])

  const signOut = useCallback(async ({ wipeDevice = false } = {}) => {
    if (!client) return
    const currentUserId = userId
    // Last chance to upload unsynced edits
    try {
      await runSync()
    } catch {
      // ignore: signing out must always work
    }
    await client.auth.signOut({ scope: 'local' }).catch(() => {})
    setSession(null)
    writeSyncState(null)
    setLastSyncedAt(null)
    setSyncError(null)
    setSyncStatus('idle')
    if (wipeDevice) {
      clearLibrary()
    } else if (currentUserId) {
      // Mark remaining local poems as belonging to the previous user so another account won't absorb them
      writeLibraryOwner(currentUserId)
    }
  }, [client, userId, runSync, clearLibrary])

  const deleteAccount = useCallback(async ({ wipeDevice = false } = {}) => {
    if (!client) return
    const currentUserId = userId
    const { error } = await client.rpc('delete_my_account')
    if (error) throw Object.assign(new Error('Не удалось удалить аккаунт. Попробуйте позже.'), { cause: error })
    await client.auth.signOut({ scope: 'local' }).catch(() => {})
    setSession(null)
    writeSyncState(null)
    setLastSyncedAt(null)
    setSyncStatus('idle')
    if (wipeDevice) {
      clearLibrary()
    } else if (currentUserId) {
      writeLibraryOwner(currentUserId)
    }
  }, [client, userId, clearLibrary])

  return {
    user,
    isAdmin,
    accessToken: session?.access_token || null,
    getClient: loadClient,
    cameFromRedirect: redirect.isRedirect,
    authError,
    clearAuthError: () => setAuthError(null),
    syncStatus,
    syncError,
    lastSyncedAt,
    syncNow: runSync,
    signInWithGoogle,
    sendEmailCode,
    verifyEmailCode,
    signOut,
    deleteAccount,
  }
}
