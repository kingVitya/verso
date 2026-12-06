import { describe, it, expect } from 'vitest'
import {
  MAX_TITLE_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_IMPORT_FILE_BYTES,
  MAX_LIBRARY_POEMS,
  MAX_PRACTICE_COUNT,
  parseLibraryBackup,
} from '../../hooks/useLibrary'

describe('Library Backup & Validation Rules', () => {
  it('enforces maximum length boundaries', () => {
    expect(MAX_TITLE_LENGTH).toBe(150)
    expect(MAX_TEXT_LENGTH).toBe(30000)
  })

  it('validates backup JSON structure requirements', () => {
    const validJson = JSON.stringify([
      {
        id: 'test-1',
        title: 'У лукоморья',
        text: 'У лукоморья дуб зелёный...',
        createdAt: 123456789,
      }
    ])

    const { toAdd, skippedCount } = parseLibraryBackup(validJson)
    expect(skippedCount).toBe(0)
    expect(toAdd).toHaveLength(1)
    expect(toAdd[0].id).toBe('test-1')
    expect(toAdd[0].title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH)
    expect(toAdd[0].text.length).toBeLessThanOrEqual(MAX_TEXT_LENGTH)
  })

  it('rejects oversized backup strings and arrays exceeding MAX_LIBRARY_POEMS', () => {
    const huge = 'x'.repeat(MAX_IMPORT_FILE_BYTES + 1)
    expect(() => parseLibraryBackup(huge)).toThrow('Файл слишком большой')

    const tooMany = Array.from({ length: MAX_LIBRARY_POEMS + 1 }, (_, i) => ({
      id: `p-${i}`,
      text: 'Стих',
    }))
    expect(() => parseLibraryBackup(JSON.stringify(tooMany))).toThrow('слишком много стихов')
  })

  it('sanitizes practiceCount, createdAt, and lastPracticedAt on import', () => {
    const now = Date.now()
    const payload = JSON.stringify({
      poems: [
        {
          id: 'p-dirty',
          title: 'Заголовок',
          text: 'Текст стиха',
          practiceCount: 99_999_999,
          createdAt: -100,
          lastPracticedAt: now + 10 * 365 * 24 * 60 * 60 * 1000,
        },
      ],
    })
    const { toAdd } = parseLibraryBackup(payload)
    expect(toAdd[0].practiceCount).toBe(MAX_PRACTICE_COUNT)
    expect(toAdd[0].createdAt).toBeGreaterThanOrEqual(now - 5000)
    expect(toAdd[0].lastPracticedAt).toBeNull()
  })

  it('detects corrupted or non-array backup data', () => {
    const invalidObj = JSON.stringify({ error: 'not an array' })
    expect(() => parseLibraryBackup(invalidObj)).toThrow('Некорректный формат')
  })

  it('replaces reserved prototype keys in backup IDs with fresh UUIDs', () => {
    const payload = JSON.stringify([
      { id: '__proto__', text: 'Стих 1' },
      { id: 'constructor', text: 'Стих 2' },
      { id: 'toString', text: 'Стих 3' },
      { id: 'hasOwnProperty', text: 'Стих 4' },
    ])
    const { toAdd } = parseLibraryBackup(payload)
    expect(toAdd).toHaveLength(4)
    for (const item of toAdd) {
      expect(['__proto__', 'constructor', 'toString', 'hasOwnProperty']).not.toContain(item.id)
      expect(item.id).toMatch(/^[0-9a-f-]{36}$/i)
    }
  })
})
