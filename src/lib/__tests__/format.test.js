import { describe, it, expect } from 'vitest'
import { pluralRu, relativeDayRu } from '../format'

const FORMS = ['стих', 'стиха', 'стихов']

describe('pluralRu', () => {
  it('picks the right Russian plural form', () => {
    expect(pluralRu(1, FORMS)).toBe('стих')
    expect(pluralRu(2, FORMS)).toBe('стиха')
    expect(pluralRu(5, FORMS)).toBe('стихов')
    expect(pluralRu(11, FORMS)).toBe('стихов')
    expect(pluralRu(14, FORMS)).toBe('стихов')
    expect(pluralRu(21, FORMS)).toBe('стих')
    expect(pluralRu(22, FORMS)).toBe('стиха')
    expect(pluralRu(111, FORMS)).toBe('стихов')
    expect(pluralRu(0, FORMS)).toBe('стихов')
  })
})

describe('relativeDayRu', () => {
  const now = new Date(2026, 10, 30, 15, 0).getTime()

  it('describes recent days in words', () => {
    expect(relativeDayRu(new Date(2026, 10, 30, 9, 0).getTime(), now)).toBe('сегодня')
    expect(relativeDayRu(new Date(2026, 10, 29, 23, 0).getTime(), now)).toBe('вчера')
    expect(relativeDayRu(new Date(2026, 10, 27, 12, 0).getTime(), now)).toBe('3 дня назад')
  })

  it('falls back to a date for older entries', () => {
    expect(relativeDayRu(new Date(2026, 10, 1, 12, 0).getTime(), now)).toMatch(/1 ноября/)
  })

  it('returns empty string for missing timestamps', () => {
    expect(relativeDayRu(null, now)).toBe('')
  })
})
