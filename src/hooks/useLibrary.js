import { useState, useEffect, useRef } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { addTombstone, removeTombstone, writeTombstones } from '../lib/syncStorage'
import { POEM_ID_RE } from '../lib/cloudSync'

export const MAX_TITLE_LENGTH = 150
export const MAX_TEXT_LENGTH = 30000
export const LAST_EXPORT_KEY = 'verso_last_export'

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

    setPoems(prev => [newPoem, ...prev])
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

    // Compute everything outside the state updater: React may run updaters
    // lazily or twice (StrictMode), so counters mutated inside them are unreliable.
    const existingIds = new Set(poems.map(p => p.id))
    const toAdd = []
    let skippedCount = 0

    for (const item of poemsToImport) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) {
        continue
      }
      // Cloud sync accepts only simple IDs; anything else gets a fresh one
      const itemId = typeof item.id === 'string' && POEM_ID_RE.test(item.id) ? item.id : uuidv4()
      if (existingIds.has(itemId)) {
        skippedCount++
        continue
      }

      toAdd.push({
        id: itemId,
        title: String(item.title || '').trim().slice(0, MAX_TITLE_LENGTH) || 'Без названия',
        text: item.text.trim().slice(0, MAX_TEXT_LENGTH),
        createdAt: item.createdAt || Date.now(),
        updatedAt: item.updatedAt || undefined,
        lastPracticedAt: item.lastPracticedAt || null,
        practiceCount: item.practiceCount || 0,
        modifiedAt: Date.now(),
      })
      existingIds.add(itemId)
    }

    if (toAdd.length > 0) {
      const addedIds = new Set(toAdd.map(p => p.id))
      setPoems(prev => [...toAdd, ...prev.filter(p => !addedIds.has(p.id))])
    }

    return { importedCount: toAdd.length, skippedCount }
  }

  // Used by cloud sync to apply merged data from the server
  const replacePoems = (next) => {
    poemsRef.current = next
    setPoems(next)
  }

  // Sign-out on a shared device: wipe the local library
  const clearLibrary = () => {
    poemsRef.current = []
    writeTombstones({})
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
