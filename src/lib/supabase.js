import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabaseConfig'

export function generateShortId(length = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const limit = 256 - (256 % chars.length) // 248: eliminates modulo bias
  let result = ''
  while (result.length < length) {
    const batch = new Uint8Array((length - result.length) * 2)
    crypto.getRandomValues(batch)
    for (const byte of batch) {
      if (byte < limit) {
        result += chars[byte % chars.length]
        if (result.length === length) break
      }
    }
  }
  return result
}

/**
 * Saves a shared poem to Supabase via server-side ID generation RPC (with legacy fallback)
 * and returns its short ID.
 */
export async function sharePoemToSupabase(text, title = '', accessToken = null) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('Supabase credentials are not configured')
  }

  const cleanTitle = String(title || '').trim().slice(0, 150)
  const cleanText = normalizePoemText(text).slice(0, 30000)
  const makeHeaders = (token) => ({
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${token || SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  })

  let rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/create_shared_poem`, {
    method: 'POST',
    headers: makeHeaders(accessToken),
    body: JSON.stringify({ p_title: cleanTitle, p_text: cleanText }),
  })

  // If the user's JWT temporarily expired, retry anonymously rather than leaking poem text into an offline URL
  if (rpcRes.status === 401 && accessToken) {
    rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/create_shared_poem`, {
      method: 'POST',
      headers: makeHeaders(null),
      body: JSON.stringify({ p_title: cleanTitle, p_text: cleanText }),
    })
  }

  if (rpcRes.ok) {
    const id = await rpcRes.json()
    if (typeof id === 'string' && id) return id
    throw new Error('Failed to save poem to Supabase: invalid ID returned')
  }

  const rpcErrText = await rpcRes.text()
  if (rpcRes.status !== 404 && !rpcErrText.includes('PGRST202')) {
    throw new Error(`Failed to save poem to Supabase: ${rpcErrText}`)
  }

  // Graceful fallback for deployments before schema.sql migration is applied
  const id = generateShortId(10)
  const res = await fetch(`${SUPABASE_URL}/rest/v1/shared_poems`, {
    method: 'POST',
    headers: { ...makeHeaders(null), 'Prefer': 'return=minimal' },
    body: JSON.stringify({ id, title: cleanTitle, text: cleanText }),
  })

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`Failed to save poem to Supabase: ${errText}`)
  }

  return id
}


/**
 * Automatically groups lines into 4-line stanzas (quatrains) if the text has NO stanza breaks at all.
 * If the poem already contains stanza breaks (\n\n), it preserves the original formatting intact.
 */
export function ensureStanzas(text) {
  if (!text || typeof text !== 'string') return ''

  // If text already has double newlines / stanza breaks, keep intact
  if (/\n\s*\n/.test(text)) {
    return text
  }

  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0)
  if (lines.length <= 4) {
    return lines.join('\n')
  }

  const stanzas = []
  for (let i = 0; i < lines.length; i += 4) {
    stanzas.push(lines.slice(i, i + 4).join('\n'))
  }
  return stanzas.join('\n\n')
}

/**
 * Normalizes poem text:
 * - Replaces CRLF (\r\n) and literal escaped \\r\\n with real newlines
 * - Replaces literal escaped \\n with real newlines
 * - Normalizes typed /n line breaks (e.g. "строка1/nстрока2" or "строка1 /n строка2")
 *   while safely preserving URLs (e.g. https://.../notes)
 * - Automatically ensures stanzas for single-spaced walls of text
 * - Preserves stanzas (double newlines) and trims outer whitespace
 */
export function normalizePoemText(text) {
  if (!text) return ''
  const cleaned = text
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    // URLs are matched first and kept intact; any other "/n" becomes a newline.
    // (No lookbehind: it is a syntax error in Safari < 16.4 and would crash the app.)
    .replace(/https?:\/\/\S*|\/n(?![a-zA-Z0-9])/g, (m) => (m === '/n' ? '\n' : m))
    .trim()

  return ensureStanzas(cleaned)
}

/**
 * Fetches a shared poem by short ID using the secure RPC function.
 * Direct table scans are strictly prohibited by RLS for data privacy.
 */
export async function fetchSharedPoemFromSupabase(id) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !id) {
    return null
  }

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_shared_poem`, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_id: id }),
    })

    if (!res.ok) {
      return null
    }

    const data = await res.json()
    if (Array.isArray(data) && data.length > 0) {
      const item = data[0]
      return {
        ...item,
        text: normalizePoemText(item.text),
      }
    }
  } catch (e) {
    console.error('Failed to fetch shared poem', e)
  }

  return null
}

export function sanitizeCatalogSearchWords(query) {
  const cleanQuery = String(query || '')
    .slice(0, 100)
    .replace(/[(),."\\*%_{}]/g, ' ')
    .trim()
  if (!cleanQuery) return []
  return cleanQuery.split(/\s+/).filter((w) => w.length > 0).slice(0, 6)
}

export function formatPgArrayElement(val) {
  const escaped = String(val || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `"${escaped}"`
}

/**
 * Fetches public poems from the Supabase catalog with server-side pagination, search, and filtering.
 * Returns { poems: Array, totalCount: number }
 */
export async function fetchCatalogPoems({
  page = 1,
  pageSize = 12,
  searchQuery = '',
  selectedAuthor = 'all',
  selectedTag = 'all',
  sortBy = 'popularity',
} = {}) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { poems: [], totalCount: 0 }
  }

  const safePage = Math.max(1, Math.floor(Number(page) || 1))
  const safePageSize = Math.min(100, Math.max(1, Math.floor(Number(pageSize) || 12)))

  const executeFetch = async (includePopularity, sortOrder) => {
    const offset = (safePage - 1) * safePageSize
    const params = new URLSearchParams()
    const selectFields = includePopularity
      ? 'id,title,author,text,tags,popularity,created_at'
      : 'id,title,author,text,tags,created_at'

    params.set('select', selectFields)
    params.set('order', sortOrder)
    params.set('limit', String(safePageSize))
    params.set('offset', String(offset))

    // Author filter
    if (selectedAuthor && selectedAuthor !== 'all') {
      params.set('author', `eq.${selectedAuthor}`)
    }

    // Tag filter
    if (selectedTag && selectedTag !== 'all') {
      params.set('tags', `cs.{${formatPgArrayElement(selectedTag)}}`)
    }

    // Search query across title, author, and text (short 1-2 char tokens skip full-text body scans
    // because pg_trgm GIN indexes require >= 3 chars to accelerate ILIKE).
    const words = sanitizeCatalogSearchWords(searchQuery)
    if (words.length > 0) {
      const buildWordOr = (w) => {
        const q = `*${w}*`
        return w.length >= 3
          ? `title.ilike.${q},author.ilike.${q},text.ilike.${q}`
          : `title.ilike.${q},author.ilike.${q}`
      }
      if (words.length === 1) {
        params.set('or', `(${buildWordOr(words[0])})`)
      } else {
        const andConditions = words.map((w) => `or(${buildWordOr(w)})`)
        params.set('and', `(${andConditions.join(',')})`)
      }
    }

    return fetch(`${SUPABASE_URL}/rest/v1/catalog_poems?${params.toString()}`, {
      method: 'GET',
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        'Accept': 'application/json',
        'Prefer': 'count=exact',
      },
    })
  }

  try {
    let sortOrder = 'popularity.desc,author.asc,title.asc'
    let includePopularity = true

    if (sortBy === 'author') {
      sortOrder = 'author.asc,title.asc'
      includePopularity = false
    } else if (sortBy === 'title') {
      sortOrder = 'title.asc,author.asc'
      includePopularity = false
    } else if (sortBy === 'newest') {
      sortOrder = 'created_at.desc'
      includePopularity = false
    }

    let res = await executeFetch(includePopularity, sortOrder)

    // Graceful fallback: if remote table does not yet have 'popularity' column (error 42703),
    // automatically fallback to author sorting so app never breaks before migration
    if (!res.ok && res.status === 400 && includePopularity) {
      try {
        const errJson = await res.clone().json()
        if (errJson && (errJson.code === '42703' || String(errJson.message).includes('popularity'))) {
          console.warn('Column "popularity" not yet added to Supabase. Falling back to author sort.')
          res = await executeFetch(false, 'author.asc,title.asc')
        }
      } catch {
        // Ignore JSON parsing issues
      }
    }

    if (!res.ok) {
      console.warn('Failed to fetch catalog poems from Supabase:', res.status)
      return { poems: [], totalCount: 0 }
    }

    // Extract total count from Content-Range header (e.g. "0-11/16693" or "*/0")
    let totalCount = 0
    const contentRange = res.headers.get('content-range')
    if (contentRange) {
      const parts = contentRange.split('/')
      if (parts[1] && parts[1] !== '*') {
        totalCount = parseInt(parts[1], 10) || 0
      }
    }

    const data = await res.json()
    if (!Array.isArray(data)) {
      return { poems: [], totalCount: 0 }
    }

    const poems = data.map((poem) => ({
      ...poem,
      text: normalizePoemText(poem.text),
    }))

    if (!totalCount && poems.length > 0) {
      totalCount = poems.length
    }

    return { poems, totalCount }
  } catch (err) {
    console.error('Error fetching catalog poems:', err)
    return { poems: [], totalCount: 0 }
  }
}

const EMPTY_METADATA = { sortedAuthors: [], counts: {}, topAuthors: [], tags: [], totalCount: 0 }

function buildMetadata(counts, tagList, totalCount) {
  // Sort all authors by number of poems (descending), then alphabetically
  const sortedAuthors = Object.keys(counts).sort((a, b) => {
    if (counts[b] !== counts[a]) {
      return counts[b] - counts[a]
    }
    return a.localeCompare(b, 'ru')
  })
  const tags = Array.from(new Set(tagList)).sort((a, b) => a.localeCompare(b, 'ru'))
  return { sortedAuthors, counts, topAuthors: sortedAuthors, tags, totalCount }
}

/**
 * Fetches lightweight catalog metadata (authors with counts, distinct tags, total).
 * Uses the server-side `catalog_metadata` RPC, because a plain SELECT is capped
 * by PostgREST max_rows (1000 by default) and would silently truncate the counts.
 * Falls back to paging through `author,tags` if the RPC is not deployed yet.
 */
export async function fetchCatalogMetadata() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return EMPTY_METADATA
  }

  const headers = {
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    'Accept': 'application/json',
  }

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/catalog_metadata`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (res.ok) {
      const data = await res.json()
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const counts = data.authors && typeof data.authors === 'object' ? data.authors : {}
        const tags = Array.isArray(data.tags) ? data.tags.filter((t) => typeof t === 'string' && t) : []
        return buildMetadata(counts, tags, Number(data.total) || 0)
      }
    }
    console.warn('RPC catalog_metadata unavailable, falling back to paged fetch:', res.status)
  } catch (err) {
    console.warn('RPC catalog_metadata failed, falling back to paged fetch:', err)
  }

  return fetchCatalogMetadataPaged(headers)
}

async function fetchCatalogMetadataPaged(headers) {
  const PAGE = 1000
  const counts = {}
  const tagList = []
  let total = 0

  try {
    for (let offset = 0; ; offset += PAGE) {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/catalog_poems?select=author,tags&order=id.asc&limit=${PAGE}&offset=${offset}`,
        { method: 'GET', headers }
      )
      if (!res.ok) break

      const data = await res.json()
      if (!Array.isArray(data) || data.length === 0) break

      for (const item of data) {
        if (item.author) {
          counts[item.author] = (counts[item.author] || 0) + 1
        }
        if (Array.isArray(item.tags)) {
          for (const t of item.tags) {
            if (t && typeof t === 'string' && t.trim()) {
              tagList.push(t.trim())
            }
          }
        }
      }
      total += data.length
      if (data.length < PAGE) break
    }
  } catch (err) {
    console.error('Error fetching catalog metadata:', err)
  }

  return total > 0 ? buildMetadata(counts, tagList, total) : EMPTY_METADATA
}

const anonHeaders = () => ({
  'apikey': SUPABASE_ANON_KEY,
  'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
  'Accept': 'application/json',
})

/**
 * Catalog tabs (collections), ordered as the admin arranged them.
 * Returns [] if the table isn't deployed yet, so the catalog works without it.
 */
export async function fetchCatalogCollections() {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/catalog_collections?select=id,title,description,position&order=position.asc,id.asc`,
      { headers: anonHeaders() }
    )
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

/** All poems of one tab, in the order they were added to it. */
export async function fetchCollectionPoems(collectionId) {
  const params = new URLSearchParams({
    select: 'position,poem:catalog_poems(id,title,author,text,tags,popularity,created_at)',
    collection_id: `eq.${Number(collectionId)}`,
    order: 'position.asc,added_at.asc',
    limit: '1000',
  })
  const res = await fetch(`${SUPABASE_URL}/rest/v1/catalog_collection_poems?${params}`, { headers: anonHeaders() })
  if (!res.ok) throw new Error(`Failed to load collection: ${res.status}`)
  const data = await res.json()
  return (Array.isArray(data) ? data : [])
    .map((row) => row.poem)
    .filter(Boolean)
    .map((poem) => ({ ...poem, text: normalizePoemText(poem.text) }))
}

/** Lists active shared links owned by the signed-in user. */
export async function fetchMySharedPoems(accessToken) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !accessToken) {
    return { items: [], supported: true }
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/list_my_shared_poems`, {
    method: 'POST',
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  })
  if (res.status === 404) {
    return { items: [], supported: false }
  }
  if (!res.ok) {
    const errText = await res.text()
    if (errText.includes('PGRST202')) return { items: [], supported: false }
    throw new Error('Не удалось загрузить ссылки')
  }
  const data = await res.json()
  return { items: Array.isArray(data) ? data : [], supported: true }
}

/** Revokes a shared poem link owned by the signed-in user. */
export async function deleteSharedPoem(id, accessToken) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !accessToken || !id) {
    throw new Error('Не удалось удалить ссылку')
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/delete_shared_poem`, {
    method: 'POST',
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_id: id }),
  })
  if (!res.ok) {
    throw new Error('Не удалось удалить ссылку')
  }
  return Boolean(await res.json())
}
