import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  fetchCatalogPoems,
  fetchCatalogMetadata,
  normalizePoemText,
  sanitizeCatalogSearchWords,
  formatPgArrayElement,
  generateShortId,
  sharePoemToSupabase,
} from '../supabase'
import { 
  getCachedCatalogPage, 
  setCachedCatalogPage, 
  getCachedCatalogMetadata, 
  setCachedCatalogMetadata, 
  clearCatalogCache, 
  generateCatalogCacheKey 
} from '../catalogCache'

describe('normalizePoemText', () => {
  it('converts literal escaped \\n and \\r\\n to real newlines', () => {
    const raw = 'Строфа 1\\nСтрока 2\\n\\nСтрофа 2\\nСтрока 4'
    const normalized = normalizePoemText(raw)
    expect(normalized).toBe('Строфа 1\nСтрока 2\n\nСтрофа 2\nСтрока 4')
    expect(normalized.split(/\n\s*\n/).length).toBe(2)
  })

  it('converts Windows \\r\\n to \\n', () => {
    const raw = 'Строка 1\r\nСтрока 2\r\n\r\nСтрока 3'
    expect(normalizePoemText(raw)).toBe('Строка 1\nСтрока 2\n\nСтрока 3')
  })

  it('normalizes slash-n (/n) line breaks when used as delimiters', () => {
    expect(normalizePoemText('Белеет парус/nВ тумане моря')).toBe('Белеет парус\nВ тумане моря')
    expect(normalizePoemText('Белеет парус /n В тумане моря')).toBe('Белеет парус\nВ тумане моря')
    expect(normalizePoemText('Строфа 1/n/nСтрофа 2')).toBe('Строфа 1\n\nСтрофа 2')
  })

  it('automatically breaks single-spaced poems into quatrain stanzas when double newlines are missing', () => {
    const raw8 = 'Строка 1\nСтрока 2\nСтрока 3\nСтрока 4\nСтрока 5\nСтрока 6\nСтрока 7\nСтрока 8'
    const normalized = normalizePoemText(raw8)
    expect(normalized).toBe('Строка 1\nСтрока 2\nСтрока 3\nСтрока 4\n\nСтрока 5\nСтрока 6\nСтрока 7\nСтрока 8')
    expect(normalized.split(/\n\s*\n/).length).toBe(2)
  })

  it('preserves URLs and normal words that contain / without breaking them', () => {
    const textWithUrl = 'Источник: https://example.com/notes о поэзии'
    expect(normalizePoemText(textWithUrl)).toBe('Источник: https://example.com/notes о поэзии')
  })

  it('handles empty or undefined values gracefully', () => {
    expect(normalizePoemText('')).toBe('')
    expect(normalizePoemText(null)).toBe('')
    expect(normalizePoemText(undefined)).toBe('')
  })
})

describe('fetchCatalogPoems', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('fetches catalog poems with pagination and parsed totalCount', async () => {
    const mockPoems = [
      { id: '1', title: 'Парус', author: 'Михаил Лермонтов', text: 'Белеет парус\\nВ тумане моря', tags: ['классика'] },
      { id: '2', title: 'Зимнее утро', author: 'Александр Пушкин', text: 'Мороз и солнце', tags: ['пейзаж'] },
    ]

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: {
        get: (h) => (h.toLowerCase() === 'content-range' ? '0-1/148' : null),
      },
      json: async () => mockPoems,
    })

    const { poems, totalCount } = await fetchCatalogPoems({ page: 1, pageSize: 2 })
    expect(poems[0].text).toBe('Белеет парус\nВ тумане моря')
    expect(poems[1].text).toBe('Мороз и солнце')
    expect(totalCount).toBe(148)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('limit=2&offset=0'),
      expect.objectContaining({
        headers: expect.objectContaining({
          'Prefer': 'count=exact',
        }),
      })
    )
  })

  it('includes author, tag, and search query in URL parameters', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => '0-0/1' },
      json: async () => [{ id: '1', title: 'Парус', author: 'Михаил Лермонтов', text: 'Текст', tags: ['школа'] }],
    })

    await fetchCatalogPoems({
      page: 2,
      pageSize: 10,
      searchQuery: 'парус',
      selectedAuthor: 'Михаил Лермонтов',
      selectedTag: 'школа',
    })

    const calledUrl = globalThis.fetch.mock.calls[0][0]
    expect(calledUrl).toContain('limit=10&offset=10')
    expect(calledUrl).toContain('author=eq')
    expect(calledUrl).toContain('tags=cs')
    expect(calledUrl).toContain('or=')
  })

  it('applies popularity sorting by default in URL parameters', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => '0-0/1' },
      json: async () => [{ id: '1', title: 'Парус', author: 'Михаил Лермонтов', text: 'Текст', popularity: 1000 }],
    })

    await fetchCatalogPoems({ page: 1, pageSize: 12 })
    const calledUrl = globalThis.fetch.mock.calls[0][0]
    expect(calledUrl).toContain('order=popularity.desc')
    expect(calledUrl).toContain('select=id%2Ctitle%2Cauthor%2Ctext%2Ctags%2Cpopularity%2Ccreated_at')
  })

  it('applies author or title sorting when requested', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => '0-0/1' },
      json: async () => [{ id: '1', title: 'Парус', author: 'Михаил Лермонтов', text: 'Текст' }],
    })

    await fetchCatalogPoems({ page: 1, pageSize: 12, sortBy: 'author' })
    expect(globalThis.fetch.mock.calls[0][0]).toContain('order=author.asc%2Ctitle.asc')

    await fetchCatalogPoems({ page: 1, pageSize: 12, sortBy: 'title' })
    expect(globalThis.fetch.mock.calls[1][0]).toContain('order=title.asc%2Cauthor.asc')
  })

  it('gracefully falls back to author sorting if popularity column is missing (error 42703)', async () => {
    const errorResponse = {
      ok: false,
      status: 400,
      clone: () => ({
        json: async () => ({ code: '42703', message: 'column catalog_poems.popularity does not exist' }),
      }),
    }
    const successFallbackResponse = {
      ok: true,
      headers: { get: () => '0-0/1' },
      json: async () => [{ id: '1', title: 'Парус', author: 'Михаил Лермонтов', text: 'Текст' }],
    }

    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(errorResponse)
      .mockResolvedValueOnce(successFallbackResponse)

    const result = await fetchCatalogPoems({ page: 1, pageSize: 12, sortBy: 'popularity' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    const fallbackUrl = globalThis.fetch.mock.calls[1][0]
    expect(fallbackUrl).toContain('order=author.asc%2Ctitle.asc')
    expect(result.poems.length).toBe(1)
  })

  it('returns empty array and 0 count when network fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
    })

    const result = await fetchCatalogPoems()
    expect(result).toEqual({ poems: [], totalCount: 0 })
  })

  it('handles exceptions gracefully', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'))

    const result = await fetchCatalogPoems()
    expect(result).toEqual({ poems: [], totalCount: 0 })
  })
})

describe('fetchCatalogMetadata', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('uses the catalog_metadata RPC when available', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        authors: { 'Михаил Лермонтов': 1, 'Александр Пушкин': 2 },
        tags: ['школа', 'любовь', 'осень'],
        total: 3,
      }),
    })

    const meta = await fetchCatalogMetadata()
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(globalThis.fetch.mock.calls[0][0]).toContain('/rest/v1/rpc/catalog_metadata')
    expect(meta.sortedAuthors).toEqual(['Александр Пушкин', 'Михаил Лермонтов'])
    expect(meta.counts['Александр Пушкин']).toBe(2)
    expect(meta.tags).toEqual(['любовь', 'осень', 'школа'])
    expect(meta.totalCount).toBe(3)
  })

  it('falls back to paging through rows when the RPC is missing', async () => {
    const mockData = [
      { author: 'Александр Пушкин', tags: ['школа', 'любовь'] },
      { author: 'Александр Пушкин', tags: ['осень'] },
      { author: 'Михаил Лермонтов', tags: ['школа'] },
    ]

    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => mockData })

    const meta = await fetchCatalogMetadata()
    expect(globalThis.fetch.mock.calls[1][0]).toContain('limit=1000&offset=0')
    expect(meta.counts['Александр Пушкин']).toBe(2)
    expect(meta.counts['Михаил Лермонтов']).toBe(1)
    expect(meta.sortedAuthors).toEqual(['Александр Пушкин', 'Михаил Лермонтов'])
    expect(meta.tags).toContain('школа')
    expect(meta.tags).toContain('любовь')
    expect(meta.totalCount).toBe(3)
  })
})

describe('catalogCache', () => {
  beforeEach(() => {
    clearCatalogCache()
  })

  it('stores and retrieves cached catalog pages', () => {
    const key = generateCatalogCacheKey({ page: 1, pageSize: 12, searchQuery: 'весна' })
    expect(getCachedCatalogPage(key)).toBeNull()

    const data = { poems: [{ id: '1', title: 'Весна' }], totalCount: 1 }
    setCachedCatalogPage(key, data)

    expect(getCachedCatalogPage(key)).toEqual(data)
  })

  it('stores and retrieves cached metadata', () => {
    expect(getCachedCatalogMetadata()).toBeNull()

    const meta = { sortedAuthors: ['Есенин'], counts: { 'Есенин': 10 }, topAuthors: ['Есенин'], tags: ['природа'] }
    setCachedCatalogMetadata(meta)

    expect(getCachedCatalogMetadata()).toEqual(meta)
  })

  it('generates distinct cache keys for different sort modes', () => {
    const keyPopularity = generateCatalogCacheKey({ page: 1, sortBy: 'popularity' })
    const keyAuthor = generateCatalogCacheKey({ page: 1, sortBy: 'author' })
    const keyTitle = generateCatalogCacheKey({ page: 1, sortBy: 'title' })
    expect(keyPopularity).not.toBe(keyAuthor)
    expect(keyAuthor).not.toBe(keyTitle)
    expect(keyPopularity).toContain('popularity')
    expect(keyAuthor).toContain('author')
    expect(keyTitle).toContain('title')
  })

  it('clears all cached items when clearCatalogCache is called', () => {
    const key = generateCatalogCacheKey({ page: 2 })
    setCachedCatalogPage(key, { poems: [], totalCount: 0 })
    setCachedCatalogMetadata({ sortedAuthors: [] })

    clearCatalogCache()
    expect(getCachedCatalogPage(key)).toBeNull()
    expect(getCachedCatalogMetadata()).toBeNull()
  })
})

describe('catalog search & share hardening', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('sanitizes PostgREST special chars and caps word count & length', () => {
    expect(sanitizeCatalogSearchWords('  "Пушкин" (утро), *зима*%\\_{}  ')).toEqual(['Пушкин', 'утро', 'зима'])
    expect(sanitizeCatalogSearchWords('а б в г д е ж з')).toEqual(['а', 'б', 'в', 'г', 'д', 'е'])
    const longWords = sanitizeCatalogSearchWords('слово '.repeat(30))
    expect(longWords.length).toBeLessThanOrEqual(6)
  })

  it('escapes PostgreSQL array literal elements safely', () => {
    expect(formatPgArrayElement('зима')).toBe('"зима"')
    expect(formatPgArrayElement('a"b\\c,d{e}')).toBe('"a\\"b\\\\c,d{e}"')
  })

  it('generates unbiased alphanumeric short IDs of requested length', () => {
    const id = generateShortId(10)
    expect(id).toMatch(/^[a-zA-Z0-9]{10}$/)
  })

  it('creates shared poem via RPC and falls back to table insert when RPC is missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => 'SrvId12345',
    })
    const rpcId = await sharePoemToSupabase('Текст стиха', 'Заголовок', 'user-jwt')
    expect(rpcId).toBe('SrvId12345')
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/rest/v1/rpc/create_shared_poem'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer user-jwt',
        }),
      })
    )

    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'PGRST202' })
      .mockResolvedValueOnce({ ok: true })
    const fallbackId = await sharePoemToSupabase('Текст стиха', 'Заголовок')
    expect(fallbackId).toMatch(/^[a-zA-Z0-9]{10}$/)
    expect(globalThis.fetch.mock.calls[1][0]).toContain('/rest/v1/shared_poems')
  })

  it('retries create_shared_poem anonymously when user accessToken returns 401', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'JWT expired' })
      .mockResolvedValueOnce({ ok: true, json: async () => 'AnonId1234' })

    const id = await sharePoemToSupabase('Текст стиха', 'Заголовок', 'expired-jwt')
    expect(id).toBe('AnonId1234')
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    expect(globalThis.fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer expired-jwt')
    expect(globalThis.fetch.mock.calls[1][1].headers.Authorization).not.toBe('Bearer expired-jwt')
  })

  it('skips text.ilike for short 1-2 char search words to avoid full table scans', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => '0-0/0' },
      json: async () => [],
    })

    await fetchCatalogPoems({ searchQuery: 'я клён' })
    const calledUrl = decodeURIComponent(globalThis.fetch.mock.calls[0][0])
    expect(calledUrl).toContain('or(title.ilike.*я*,author.ilike.*я*)')
    expect(calledUrl).not.toContain('text.ilike.*я*')
    expect(calledUrl).toContain('or(title.ilike.*клён*,author.ilike.*клён*,text.ilike.*клён*)')
  })
})
