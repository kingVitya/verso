import { describe, it, expect } from 'vitest'
import { filterCollectionPoems } from '../catalogCache'
import { parseTags } from '../catalogAdmin'

const poems = [
  { id: 1, author: 'Сергей Есенин', title: 'Берёза', text: 'Белая берёза под моим окном', tags: ['зима'], created_at: '2024-01-02' },
  { id: 2, author: 'Александр Пушкин', title: 'Зимнее утро', text: 'Мороз и солнце; день чудесный', tags: ['зима', 'классика'], created_at: '2024-01-03' },
  { id: 3, author: 'Михаил Лермонтов', title: 'Парус', text: 'Белеет парус одинокой', tags: [], created_at: '2024-01-01' },
]

describe('filterCollectionPoems', () => {
  it('keeps the tab order by default', () => {
    expect(filterCollectionPoems(poems).map((p) => p.id)).toEqual([1, 2, 3])
  })

  it('requires every search word to match', () => {
    expect(filterCollectionPoems(poems, { searchQuery: 'пушкин мороз' }).map((p) => p.id)).toEqual([2])
    expect(filterCollectionPoems(poems, { searchQuery: 'бел' }).map((p) => p.id)).toEqual([1, 3])
  })

  it('filters by author and tag and sorts', () => {
    expect(filterCollectionPoems(poems, { selectedTag: 'зима', sortBy: 'title' }).map((p) => p.id)).toEqual([1, 2])
    expect(filterCollectionPoems(poems, { selectedAuthor: 'Михаил Лермонтов' }).map((p) => p.id)).toEqual([3])
    expect(filterCollectionPoems(poems, { sortBy: 'newest' }).map((p) => p.id)).toEqual([2, 1, 3])
  })
})

describe('parseTags', () => {
  it('trims, lowercases and dedupes', () => {
    expect(parseTags(' Зима, природа,зима, , ШКОЛА ')).toEqual(['зима', 'природа', 'школа'])
  })
})
