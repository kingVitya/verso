import { decompressUriBounded, DecompressionLimitError } from './lzDecompressBounded'
import { fetchSharedPoemFromSupabase } from './supabase'

export const MAX_COMPRESSED_LENGTH = 16000
export const MAX_DECOMPRESSED_LENGTH = 35000

/**
 * Parses an input string (full URL, query string, or short code)
 * and retrieves the poem data from Supabase or decompresses legacy shares.
 * 
 * Supported formats:
 * - http://192.168.x.x:5173/?p=abcdef12
 * - https://verso.app/?p=abcdef12
 * - http://.../?share=compressedData
 * - ?share=compressedData
 */
export async function parseAndFetchPoem(input) {
  if (!input || !input.trim()) {
    throw new Error('Пожалуйста, введите ссылку или код стиха')
  }

  const raw = input.trim()
  let shortId = null
  let compressedData = null

  // 1. Try URL parsing
  try {
    const urlString = raw.startsWith('http://') || raw.startsWith('https://')
      ? raw
      : `https://verso.app/${raw.startsWith('?') || raw.startsWith('#') ? raw : '?' + raw}`
    const url = new URL(urlString)
    shortId = url.searchParams.get('p')
    compressedData =
      url.searchParams.get('share') ||
      new URLSearchParams(url.hash.replace(/^#/, '')).get('share')
  } catch {
    // URL constructor failed, continue with regex parsing
  }

  // 2. Fallback regex checks
  if (!shortId && !compressedData) {
    const pMatch = raw.match(/[?&]p=([a-zA-Z0-9_-]+)/)
    if (pMatch) {
      shortId = pMatch[1]
    } else {
      const shareMatch = raw.match(/[?&#]share=([a-zA-Z0-9_.~+$-]+)/)
      if (shareMatch) {
        compressedData = shareMatch[1]
      } else if (/^[a-zA-Z0-9_-]{5,24}$/.test(raw)) {
        // Direct ID without URL formatting
        shortId = raw
      }
    }
  }

  // 3. Retrieve from Supabase if shortId exists
  if (shortId) {
    const data = await fetchSharedPoemFromSupabase(shortId)
    if (data && data.text) {
      return {
        type: 'poem',
        text: data.text,
        title: data.title || '',
        source: 'supabase',
      }
    }
    throw new Error(`Стих с кодом «${shortId}» не найден в базе данных. Проверьте правильность ссылки.`)
  }

  // 4. Decompress from LZString fallback (supports JSON {title, text}, and legacy plain text)
  if (compressedData) {
    if (compressedData.length > MAX_COMPRESSED_LENGTH) {
      throw new Error('Ссылка слишком длинная и не может быть открыта')
    }
    let decompressed
    try {
      decompressed = decompressUriBounded(compressedData, MAX_DECOMPRESSED_LENGTH)
    } catch (e) {
      if (e instanceof DecompressionLimitError) {
        throw new Error('Данные в ссылке превышают допустимый размер')
      }
      console.warn('Failed to decompress LZString', e)
    }
    if (decompressed && decompressed.length > MAX_DECOMPRESSED_LENGTH) {
      throw new Error('Данные в ссылке превышают допустимый размер')
    }
    if (decompressed) {
      // Try parsing JSON format
      try {
        const parsed = JSON.parse(decompressed)
        if (parsed && typeof parsed.text === 'string') {
          return {
            type: 'poem',
            text: parsed.text.slice(0, 30000),
            title: String(parsed.title || '').slice(0, 150),
            source: 'compressed',
          }
        }
      } catch {
        // Backward compatibility: old format was a raw text string
      }

      return {
        type: 'poem',
        text: decompressed.slice(0, 30000),
        title: '',
        source: 'compressed',
      }
    }
    throw new Error('Не удалось расшифровать данные из ссылки')
  }

  throw new Error('Не удалось распознать ссылку или код. Вставьте ссылку вида ?p=...')
}
