// Helpers shared by the link-preview middleware and /api/og.
// Files starting with "_" inside /api are not deployed as functions.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/lib/supabaseConfig.js'

export const SHARE_ID_RE = /^[A-Za-z0-9_-]{6,16}$/

/** Fetches a shared poem through the same locked-down RPC the app uses. */
export async function fetchSharedPoem(id) {
  if (!SHARE_ID_RE.test(id || '')) return null
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_shared_poem`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_id: id }),
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok) return null
    const data = await res.json()
    const item = Array.isArray(data) ? data[0] : null
    if (!item || typeof item.text !== 'string') return null
    return { title: String(item.title || ''), text: item.text }
  } catch {
    return null
  }
}

/** Non-empty lines, with escaped "\n" sequences from old shares turned into breaks. */
export function poemLines(text) {
  return String(text || '')
    .replace(/\\r\\n|\\n|\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

export function truncate(str, max) {
  const s = String(str || '').trim()
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
}

/** Title for previews: the poem's own title, else its first line. */
export function previewTitle(poem) {
  return truncate(poem.title || poemLines(poem.text)[0] || 'Стихотворение', 90)
}

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
