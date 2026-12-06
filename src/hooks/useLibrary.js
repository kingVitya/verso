import { useState, useEffect, useRef } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { addTombstone, removeTombstone, writeTombstones, clearSelectedParts, writeLibraryOwner } from '../lib/syncStorage'
import { isValidPoemId, MAX_PRACTICE_COUNT } from '../lib/cloudSync'
import { clearCatalogCache } from '../lib/catalogCache'
import { resetDeviceId } from '../lib/usageTracker'

export const MAX_TITLE_LENGTH = 150
export const MAX_TEXT_LENGTH = 30000
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024
export const MAX_LIBRARY_POEMS = 1000
export { MAX_PRACTICE_COUNT }
export const LAST_EXPORT_KEY = 'verso_last_export'
export const BACKUP_DISMISSED_KEY = 'verso_backup_dismissed_at'

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000

function sanitizeBackupTimestamp(val, now, fallback) {
  if (val === null || val === undefined || val === '') return fallback
  const num = Number(val)
  if (!Number.isFinite(num) || num < 0 || num > now + ONE_YEAR_MS) return fallback
  return Math.round(num)
}

function sanitizeBackupCount(val) {
  const num = Number(val)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.min(MAX_PRACTICE_COUNT, Math.round(num))
}

export function parseLibraryBackup(jsonString, existingPoems = []) {
  if (typeof jsonString !== 'string' || jsonString.length > MAX_IMPORT_FILE_BYTES) {
    throw new Error('Файл слишком большой (максимум 5 МБ)')
  }

  let imported
  try {
    imported = JSON.parse(jsonString)
  } catch {
    throw new Error('Файл не является корректным JSON')
  }

  let poemsToImport = []

  if (Array.isArray(imported)) {
    poemsToImport = imported
  } else if (imported && typeof imported === 'object' && Array.isArray(imported.poems)) {
    poemsToImport = imported.poems
  } else {
    throw new Error('Некорректный формат: файл должен содержать список стихов')
  }

  if (poemsToImport.length > MAX_LIBRARY_POEMS) {
    throw new Error('Файл содержит слишком много стихов (максимум 1000)')
  }

  const now = Date.now()
  const existingIds = new Set(existingPoems.map((p) => p.id))
  const toAdd = []
  let skippedCount = 0
  let limitReached = false

  for (const item of poemsToImport) {
    if (!item || typeof item.text !== 'string' || !item.text.trim()) {
      continue
    }
    // Cloud sync accepts only safe IDs; anything else gets a fresh one
    const itemId = isValidPoemId(item.id) ? item.id : uuidv4()
    if (existingIds.has(itemId)) {
      skippedCount++
      continue
    }
    if (existingIds.size >= MAX_LIBRARY_POEMS) {
      if (toAdd.length === 0) {
        throw new Error('Достигнут предел библиотеки (1000 стихов)')
      }
      limitReached = true
      break
    }

    toAdd.push({
      id: itemId,
      title: String(item.title || '').trim().slice(0, MAX_TITLE_LENGTH) || 'Без названия',
      text: item.text.trim().slice(0, MAX_TEXT_LENGTH),
      createdAt: sanitizeBackupTimestamp(item.createdAt, now, now),
      updatedAt: sanitizeBackupTimestamp(item.updatedAt, now, undefined),
      lastPracticedAt: sanitizeBackupTimestamp(item.lastPracticedAt, now, null),
      practiceCount: sanitizeBackupCount(item.practiceCount),
      modifiedAt: now,
    })
    existingIds.add(itemId)
  }

  return { toAdd, skippedCount, limitReached }
}

export function useLibrary() {
  const [poems, setPoems] = useState(() => {
    try {
      const saved = localStorage.getItem('lexis_poems')
      return saved ? JSON.parse(saved) : []
    } catch (e) {
      console.error('Failed to parse poems from localStorage', e)
      return []
    }
  })

  // Latest committed list, for code that runs outside React's render (cloud sync)
  const poemsRef = useRef(poems)

  const isInitialMount = useRef(true)
  useEffect(() => {
    poemsRef.current = poems
    if (isInitialMount.current) {
      isInitialMount.current = false
      return
    }
    try {
      localStorage.setItem('lexis_poems', JSON.stringify(poems))
    } catch (e) {
      console.error('Failed to save poems to localStorage', e)
    }
  }, [poems])

  const addPoem = (text, title) => {
    if (poemsRef.current.length >= MAX_LIBRARY_POEMS) {
      return null
    }
    const trimmedText = text.trim().slice(0, MAX_TEXT_LENGTH)
    const firstLine = trimmedText.split('\n')[0]
    const defaultTitle = firstLine.substring(0, 30) + (firstLine.length > 30 ? '...' : '')
    const trimmedTitle = (title?.trim() || defaultTitle).slice(0, MAX_TITLE_LENGTH)
    const newId = uuidv4()
    const now = Date.now()

    const newPoem = {
      id: newId,
      title: trimmedTitle,
      text: trimmedText,
      createdAt: now,
      modifiedAt: now,
      lastPracticedAt: null,
      practiceCount: 0,
    }

    poemsRef.current = [newPoem, ...poemsRef.current]
    setPoems(prev => (prev.length >= MAX_LIBRARY_POEMS ? prev : [newPoem, ...prev]))
    return newId
  }

  const updatePoem = (id, text, title) => {
    const trimmedText = text.trim().slice(0, MAX_TEXT_LENGTH)
    setPoems(prev => prev.map(p => {
      if (p.id === id) {
        return {
          ...p,
          text: trimmedText,
          title: (title?.trim() || p.title).slice(0, MAX_TITLE_LENGTH),
          updatedAt: Date.now(),
          modifiedAt: Date.now(),
        }
      }
      return p
    }))
  }

  const recordPracticeSession = (id) => {
    setPoems(prev => prev.map(p => {
      if (p.id === id) {
        return {
          ...p,
          lastPracticedAt: Date.now(),
          practiceCount: (p.practiceCount || 0) + 1,
          modifiedAt: Date.now(),
        }
      }
      return p
    }))
  }

  const deletePoem = (id) => {
    // Remember the deletion so a signed-in account removes it from the cloud too
    addTombstone(id)
    setPoems(prev => prev.filter(p => p.id !== id))
  }

  // Undo for deletePoem: puts the poem back at its previous position
  const restorePoem = (original, index = 0) => {
    removeTombstone(original.id)
    const poem = { ...original, modifiedAt: Date.now() }
    setPoems(prev => {
      if (prev.some(p => p.id === poem.id)) return prev
      const next = [...prev]
      next.splice(Math.min(Math.max(0, index), next.length), 0, poem)
      return next
    })
  }

  const getPoem = (id) => {
    return poems.find(p => p.id === id)
  }

  const exportLibrary = () => {
    if (!poems || poems.length === 0) {
      return false
    }
    const backupData = {
      version: 2,
      exportedAt: Date.now(),
      poems: poems || [],
    }
    // Blob URL instead of a data: URL — data: URLs hit length limits on large libraries
    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const downloadAnchor = document.createElement('a')
    downloadAnchor.href = url
    const dateStr = new Date().toISOString().slice(0, 10)
    downloadAnchor.download = `verso_library_${dateStr}.json`
    document.body.appendChild(downloadAnchor)
    downloadAnchor.click()
    downloadAnchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    try {
      localStorage.setItem(LAST_EXPORT_KEY, String(Date.now()))
    } catch {
      // ignore
    }
    return true
  }

  const importLibrary = (jsonString) => {
    const { toAdd, skippedCount, limitReached } = parseLibraryBackup(jsonString, poems)

    if (toAdd.length > 0) {
      const addedIds = new Set(toAdd.map(p => p.id))
      setPoems(prev => [...toAdd, ...prev.filter(p => !addedIds.has(p.id))])
    }

    return { importedCount: toAdd.length, skippedCount, limitReached }
  }

  // Used by cloud sync to apply merged data from the server
  const replacePoems = (next) => {
    poemsRef.current = next
    setPoems(next)
  }

  // Sign-out on a shared device: wipe the local library immediately and synchronously
  const clearLibrary = () => {
    poemsRef.current = []
    try {
      localStorage.removeItem('lexis_poems')
      localStorage.removeItem(LAST_EXPORT_KEY)
      localStorage.removeItem(BACKUP_DISMISSED_KEY)
    } catch {
      // ignore
    }
    writeTombstones({})
    clearSelectedParts()
    writeLibraryOwner(null)
    resetDeviceId()
    clearCatalogCache()
    setPoems([])
  }

  return { 
    poems, 
    poemsRef,
    replacePoems,
    clearLibrary,
    addPoem, 
    updatePoem, 
    deletePoem, 
    restorePoem,
    getPoem,
    recordPracticeSession,
    exportLibrary,
    importLibrary,
    MAX_TITLE_LENGTH,
    MAX_TEXT_LENGTH
  }
}
