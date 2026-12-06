// Vercel Routing Middleware: link previews for shared poems.
//
// Telegram, WhatsApp, VK, iMessage and others don't run JavaScript, so they
// can't see the poem in a single-page app. When one of their bots opens
// /?p=<id> (or an offline /?share=... link) we answer with a tiny HTML page
// that carries Open Graph tags. People are never affected: for them the
// middleware does nothing and the app loads as usual.
import { decompressUriBounded } from './src/lib/lzDecompressBounded.js'
import { fetchSharedPoem, poemLines, previewTitle, truncate, escapeHtml, SHARE_ID_RE } from './api/_shared.js'

export const config = { matcher: '/' }

const PREVIEW_BOT_RE =
  /bot\b|bot\/|crawler|spider|facebookexternalhit|facebot|whatsapp|telegram|slack|discord|vkshare|linkedin|skype|viber|embedly|pinterest|redditbot|applebot|yandex|google|bingpreview|mastodon|bluesky|preview/i

const GENERIC = {
  title: 'Verso — учите стихи наизусть',
  description: 'Слова скрываются по одному, а вы вспоминаете. Бесплатно, без рекламы и регистрации.',
}

const MAX_COMPRESSED_SHARE_LEN = 16000
const MAX_DECOMPRESSED_SHARE_LEN = 35000

function decodeCompressedShare(data) {
  if (!data || data.length > MAX_COMPRESSED_SHARE_LEN) return null
  try {
    const raw = decompressUriBounded(data, MAX_DECOMPRESSED_SHARE_LEN)
    if (!raw || raw.length > MAX_DECOMPRESSED_SHARE_LEN) return null
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.text === 'string') {
        return {
          title: String(parsed.title || '').slice(0, 150),
          text: parsed.text.slice(0, 30000),
        }
      }
    } catch {
      // older links carried plain text
    }
    return { title: '', text: raw.slice(0, 30000) }
  } catch {
    return null
  }
}

function renderPreview({ url, title, description, image, lines }) {
  const t = escapeHtml(title)
  const d = escapeHtml(description)
  const u = escapeHtml(url)
  const img = escapeHtml(image)
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<meta name="description" content="${d}">
<meta name="robots" content="noindex">
<link rel="canonical" href="${u}">
<meta property="og:site_name" content="Verso">
<meta property="og:locale" content="ru_RU">
<meta property="og:type" content="article">
<meta property="og:title" content="${t}">
<meta property="og:description" content="${d}">
<meta property="og:url" content="${u}">
<meta property="og:image" content="${img}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${t}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${t}">
<meta name="twitter:description" content="${d}">
<meta name="twitter:image" content="${img}">
</head>
<body>
<h1>${t}</h1>
${lines.length ? `<p>${lines.map(escapeHtml).join('<br>')}</p>` : ''}
<p><a href="${u}">Открыть в Verso</a></p>
</body>
</html>`
}

export default async function middleware(request) {
  const ua = request.headers.get('user-agent') || ''
  if (!PREVIEW_BOT_RE.test(ua)) return // a person: serve the app untouched

  const url = new URL(request.url)
  const id = url.searchParams.get('p')
  const compressed = url.searchParams.get('share')
  if (!id && !compressed) return // the home page has static tags in index.html

  let poem = null
  let image = `${url.origin}/api/og`
  if (id && SHARE_ID_RE.test(id)) {
    poem = await fetchSharedPoem(id)
    if (poem) {
      image = `${url.origin}/api/og?p=${encodeURIComponent(id)}`
    }
  } else if (compressed && compressed.length <= MAX_COMPRESSED_SHARE_LEN) {
    poem = decodeCompressedShare(compressed)
  }
  if (!poem) return

  const lines = poemLines(poem.text)
  const title = previewTitle(poem)
  const bodyLines = lines[0] === title ? lines.slice(1) : lines
  const excerpt = truncate(bodyLines.slice(0, 4).join(' / '), 180)
  const description = excerpt ? `${excerpt} — учите наизусть в Verso` : GENERIC.description

  const html = renderPreview({
    url: url.toString(),
    title,
    description,
    image,
    lines: bodyLines.slice(0, 8).map((l) => truncate(l, 120)),
  })

  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'vary': 'User-Agent',
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex',
      'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    },
  })
}
