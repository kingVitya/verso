import { describe, it, expect } from 'vitest'
import LZString from 'lz-string'
import {
  parseAndFetchPoem,
  MAX_COMPRESSED_LENGTH,
  MAX_DECOMPRESSED_LENGTH,
} from '../shareParser'
import { decompressUriBounded, DecompressionLimitError } from '../lzDecompressBounded'

describe('parseAndFetchPoem', () => {
  it('throws an error for empty input', async () => {
    await expect(parseAndFetchPoem('')).rejects.toThrow('Пожалуйста, введите ссылку или код стиха')
    await expect(parseAndFetchPoem('   ')).rejects.toThrow('Пожалуйста, введите ссылку или код стиха')
  })

  it('decompresses legacy plain-text LZString link (?share=...) with title fallback', async () => {
    const rawPoem = 'Белеет парус одинокий\nВ тумане моря голубом...'
    const compressed = LZString.compressToEncodedURIComponent(rawPoem)
    const url = `https://verso.app/?share=${compressed}`

    const result = await parseAndFetchPoem(url)
    expect(result.text).toBe(rawPoem)
    expect(result.title).toBe('')
    expect(result.source).toBe('compressed')
  })

  it('decompresses new JSON format {title, text} from LZString link', async () => {
    const poemData = {
      title: 'Парус',
      text: 'Белеет парус одинокий\nВ тумане моря голубом...'
    }
    const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(poemData))
    const url = `https://verso-school.vercel.app/?share=${compressed}`

    const result = await parseAndFetchPoem(url)
    expect(result.text).toBe(poemData.text)
    expect(result.title).toBe(poemData.title)
    expect(result.source).toBe('compressed')
  })

  it('handles relative query parameters for ?share=', async () => {
    const poemData = {
      title: 'Утёс',
      text: 'Ночевала тучка золотая...'
    }
    const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(poemData))
    const query = `?share=${compressed}`

    const result = await parseAndFetchPoem(query)
    expect(result.title).toBe('Утёс')
    expect(result.text).toBe('Ночевала тучка золотая...')
  })

  it('throws an error when invalid string is passed', async () => {
    await expect(parseAndFetchPoem('not a valid url or code !@#$%')).rejects.toThrow()
  })

  it('rejects oversized compressed share strings before decompression', async () => {
    const oversized = 'A'.repeat(MAX_COMPRESSED_LENGTH + 1)
    await expect(parseAndFetchPoem(`https://verso.app/?share=${oversized}`)).rejects.toThrow('слишком длинная')
  })

  it('rejects decompression bombs exceeding MAX_DECOMPRESSED_LENGTH', async () => {
    const hugeText = 'А'.repeat(MAX_DECOMPRESSED_LENGTH + 500)
    const compressed = LZString.compressToEncodedURIComponent(hugeText)
    expect(compressed.length).toBeLessThan(MAX_COMPRESSED_LENGTH)
    await expect(parseAndFetchPoem(`https://verso.app/?share=${compressed}`)).rejects.toThrow('превышают допустимый размер')
  })

  it('supports #share= URL fragments and $ characters in compressed payloads', async () => {
    const poemData = {
      title: 'Зимнее утро',
      text: 'Мороз и солнце; день чудесный! $ 100%',
    }
    const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(poemData))
    const fromUrl = await parseAndFetchPoem(`https://verso-school.vercel.app/#share=${compressed}`)
    expect(fromUrl.title).toBe(poemData.title)
    expect(fromUrl.text).toBe(poemData.text)

    const fromHash = await parseAndFetchPoem(`#share=${compressed}`)
    expect(fromHash.title).toBe(poemData.title)
    expect(fromHash.text).toBe(poemData.text)
  })

  it('aborts early inside decompressUriBounded on huge LZW decompression bombs', () => {
    const bomb = LZString.compressToEncodedURIComponent('А'.repeat(500_000))
    expect(bomb.length).toBeLessThan(2000)
    expect(() => decompressUriBounded(bomb, MAX_DECOMPRESSED_LENGTH)).toThrow(DecompressionLimitError)

    const sample = JSON.stringify({ title: 'Тест', text: 'Строка 1\nСтрока 2 — $check' })
    const encoded = LZString.compressToEncodedURIComponent(sample)
    expect(decompressUriBounded(encoded, MAX_DECOMPRESSED_LENGTH)).toBe(sample)
    expect(decompressUriBounded('', 100)).toBeNull()
    expect(decompressUriBounded('!!!', 100)).toBeNull()
  })
})
