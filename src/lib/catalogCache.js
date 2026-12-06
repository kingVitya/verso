/**
 * In-memory and sessionStorage cache for catalog pages and metadata.
 * Prevents re-downloading previously visited pages or metadata from Supabase.
 */

const memoryCache = new Map()
const CACHE_TTL_MS = 60 * 60 * 1000 // 1 hour

export function generateCatalogCacheKey({ 
  page = 1, 
  pageSize = 12, 
  searchQuery = '', 
  selectedAuthor = 'all', 
  selectedTag = 'all',
  sortBy = 'popularity'
}) {
  const q = (searchQuery || '').trim().toLowerCase()
  const author = (selectedAuthor || 'all').trim()
  const tag = (selectedTag || 'all').trim()
  const sort = (sortBy || 'popularity').trim()
  return `catalog_${page}_${pageSize}_${author}_${tag}_${sort}_${q}`
}

export function getCachedCatalogPage(key) {
  // 1. Try memory
  if (memoryCache.has(key)) {
    const entry = memoryCache.get(key)
    if (Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry.data
    }
    memoryCache.delete(key)
  }

  // 2. Try sessionStorage
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(`verso_cache_${key}`)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Date.now() - parsed.timestamp < CACHE_TTL_MS) {
          memoryCache.set(key, parsed)
          return parsed.data
        }
        sessionStorage.removeItem(`verso_cache_${key}`)
      }
    }
  } catch {
    // sessionStorage unavailable or quota exceeded
  }

  return null
}

export function setCachedCatalogPage(key, data) {
  const entry = { data, timestamp: Date.now() }
  memoryCache.set(key, entry)

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(`verso_cache_${key}`, JSON.stringify(entry))
    }
  } catch {
    // sessionStorage quota exceeded or unavailable, memoryCache is sufficient
  }
}

const METADATA_KEY = 'verso_catalog_metadata'

export function getCachedCatalogMetadata() {
  if (memoryCache.has(METADATA_KEY)) {
    const entry = memoryCache.get(METADATA_KEY)
    if (Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry.data
    }
    memoryCache.delete(METADATA_KEY)
  }

  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(METADATA_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Date.now() - parsed.timestamp < CACHE_TTL_MS) {
          memoryCache.set(METADATA_KEY, parsed)
          return parsed.data
        }
      }
    }
  } catch {
    // Ignore storage issues
  }

  return null
}

export function setCachedCatalogMetadata(data) {
  const entry = { data, timestamp: Date.now() }
  memoryCache.set(METADATA_KEY, entry)

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(METADATA_KEY, JSON.stringify(entry))
    }
  } catch {
    // Ignore storage issues
  }
}

export function clearCatalogCache() {
  memoryCache.clear()

  try {
    if (typeof sessionStorage !== 'undefined') {
      const keysToRemove = []
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i)
        if (k && (k.startsWith('verso_cache_') || k === METADATA_KEY)) {
          keysToRemove.push(k)
        }
      }
      keysToRemove.forEach((k) => sessionStorage.removeItem(k))
    }
  } catch {
    // Ignore storage issues
  }
}

/**
 * Filters and sorts a tab's poems on the client (tabs are small, so they
 * are loaded whole). Mirrors the server-side catalog search: every word must
 * appear in the title, author or text.
 */
export function filterCollectionPoems(poems, { searchQuery = '', selectedAuthor = 'all', selectedTag = 'all', sortBy = 'popularity' } = {}) {
  const words = (searchQuery || '').toLowerCase().replace(/[(),]/g, ' ').split(/\s+/).filter(Boolean)
  const list = poems.filter((p) => {
    if (selectedAuthor !== 'all' && p.author !== selectedAuthor) return false
    if (selectedTag !== 'all' && !(p.tags || []).includes(selectedTag)) return false
    if (words.length) {
      const hay = `${p.title} ${p.author} ${p.text}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    }
    return true
  })
  const byRu = (a, b) => String(a || '').localeCompare(String(b || ''), 'ru')
  if (sortBy === 'author') list.sort((a, b) => byRu(a.author, b.author) || byRu(a.title, b.title))
  else if (sortBy === 'title') list.sort((a, b) => byRu(a.title, b.title) || byRu(a.author, b.author))
  else if (sortBy === 'newest') list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
  // 'popularity' inside a tab keeps the order the admin added poems in
  return list
}
