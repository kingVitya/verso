// Small localStorage wrappers for sync bookkeeping.
import { isValidPoemId } from './cloudSync'

const TOMBSTONES_KEY = 'verso_tombstones'
const SYNC_STATE_KEY = 'verso_sync_state'
const OWNER_KEY = 'verso_library_owner'
export const SELECTED_PARTS_KEY = 'verso_selected_parts'
const TOMBSTONE_TTL = 90 * 24 * 60 * 60 * 1000

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback
  } catch {
    return fallback
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    console.error(`Failed to save ${key}`, e)
  }
}

/** { [poemId]: deletedAt } — deletions not yet confirmed by the server. */
export function readTombstones() {
  const tombs = readJson(TOMBSTONES_KEY, {})
  // Without an account nobody consumes tombstones: drop old ones
  const cutoff = Date.now() - TOMBSTONE_TTL
  let pruned = false
  for (const [id, at] of Object.entries(tombs)) {
    if (!isValidPoemId(id) || typeof at !== 'number' || at < cutoff) {
      delete tombs[id]
      pruned = true
    }
  }
  if (pruned) writeTombstones(tombs)
  return tombs
}

export function writeTombstones(tombs) {
  writeJson(TOMBSTONES_KEY, tombs)
}

export function addTombstone(id) {
  if (!isValidPoemId(id)) return
  const tombs = readTombstones()
  tombs[id] = Date.now()
  writeTombstones(tombs)
}

export function removeTombstone(id) {
  if (!isValidPoemId(id)) return
  const tombs = readTombstones()
  if (Object.hasOwn(tombs, id)) {
    delete tombs[id]
    writeTombstones(tombs)
  }
}

/** { userId, cursor (ISO time), synced: { [poemId]: modifiedAt }, lastSyncedAt } */
export function readSyncState() {
  const state = readJson(SYNC_STATE_KEY, null)
  if (!state || typeof state.userId !== 'string') return null
  const synced = {}
  if (state.synced && typeof state.synced === 'object' && !Array.isArray(state.synced)) {
    for (const [k, v] of Object.entries(state.synced)) {
      if (isValidPoemId(k) && typeof v === 'number' && Number.isFinite(v)) {
        synced[k] = v
      }
    }
  }
  return {
    userId: state.userId,
    cursor: typeof state.cursor === 'string' ? state.cursor : null,
    synced,
    lastSyncedAt: Number(state.lastSyncedAt) || null,
  }
}

export function writeSyncState(state) {
  if (!state) {
    try {
      localStorage.removeItem(SYNC_STATE_KEY)
    } catch {
      // ignore
    }
    return
  }
  writeJson(SYNC_STATE_KEY, state)
}

export function readLibraryOwner() {
  try {
    const val = localStorage.getItem(OWNER_KEY)
    return val || null
  } catch {
    return null
  }
}

export function writeLibraryOwner(userId) {
  try {
    if (!userId) {
      localStorage.removeItem(OWNER_KEY)
    } else {
      localStorage.setItem(OWNER_KEY, String(userId))
    }
  } catch {
    // ignore
  }
}

export function clearSelectedParts() {
  try {
    localStorage.removeItem(SELECTED_PARTS_KEY)
  } catch {
    // ignore
  }
}
