// GET /api/og?p=<id> — 1200×630 preview image for a shared poem.
// GET /api/og        — generic Verso card.
import { ImageResponse } from '@vercel/og'
import { fetchSharedPoem, poemLines, previewTitle, truncate, SHARE_ID_RE } from './_shared.js'

export const config = { runtime: 'edge' }

const INK = '#2f5a46'
const PAPER = '#faf8f3'

// Fixed glyph subset: prevents leaking user poem text to Google Fonts and allows caching per isolate.
const STATIC_GLYPHS =
  'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ' +
  'абвгдеёжзийклмнопрстуфхцчшщъыьэюя' +
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ' +
  'abcdefghijklmnopqrstuvwxyz' +
  '0123456789' +
  ' .,;:!?—–-«»"\'()…·/#+'

let fontsPromise = null

async function loadFont(family, weight, italic) {
  const axis = italic ? `ital,wght@1,${weight}` : `wght@${weight}`
  const cssUrl = `https://fonts.googleapis.com/css2?family=${family}:${axis}&text=${encodeURIComponent(STATIC_GLYPHS)}`
  const css = await (await fetch(cssUrl, { signal: AbortSignal.timeout(4000) })).text()
  const match = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)
  if (!match || !match[1].startsWith('https://fonts.gstatic.com/')) {
    throw new Error('Font not found')
  }
  const res = await fetch(match[1], { signal: AbortSignal.timeout(4000) })
  if (!res.ok) throw new Error('Font download failed')
  return res.arrayBuffer()
}

function getFonts() {
  if (!fontsPromise) {
    fontsPromise = Promise.all([
      loadFont('Lora', 400, false),
      loadFont('Lora', 600, false),
      loadFont('Lora', 400, true),
    ]).catch((err) => {
      fontsPromise = null
      throw err
    })
  }
  return fontsPromise
}

// Tiny hyperscript: satori takes plain { type, props } objects, no JSX needed
const h = (type, style, ...children) => ({
  type,
  props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children },
})

function card({ title, lines, host, tagline }) {
  return h('div', {
    width: '100%', height: '100%', display: 'flex', background: PAPER,
  },
    h('div', { width: 18, height: '100%', background: INK }),
    h('div', {
      flex: 1, display: 'flex', flexDirection: 'column', padding: '64px 80px 56px 72px',
    },
      h('div', { fontFamily: 'Lora', fontWeight: 600, fontSize: 30, color: INK, letterSpacing: 1 }, 'Verso'),
      h('div', {
        marginTop: 36, fontFamily: 'Lora', fontWeight: 600, fontSize: title.length > 40 ? 54 : 64,
        lineHeight: 1.15, color: '#18181b',
      }, title),
      h('div', {
        marginTop: 32, display: 'flex', flexDirection: 'column', fontFamily: 'Lora', fontStyle: 'italic',
        fontSize: 34, lineHeight: 1.45, color: '#52525b',
      }, ...lines.map((line) => h('div', { display: 'flex' }, line))),
      h('div', {
        marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        fontFamily: 'Lora', fontSize: 26, color: '#71717a',
      },
        h('div', { display: 'flex' }, tagline),
        h('div', { display: 'flex', color: INK }, host),
      ),
    ),
  )
}

export default async function handler(request) {
  const url = new URL(request.url)
  const id = url.searchParams.get('p')

  let title = 'Учите стихи наизусть'
  let lines = ['Слова скрываются по одному —', 'а вы вспоминаете.']
  let found = false
  let tagline = 'Бесплатно и без рекламы'

  if (id) {
    const poem = SHARE_ID_RE.test(id) ? await fetchSharedPoem(id) : null
    if (!poem) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: new URL('/api/og', url).toString(),
          'cache-control': 'public, max-age=300',
        },
      })
    }
    found = true
    tagline = 'Учите наизусть'
    title = truncate(previewTitle(poem), 70)
    const all = poemLines(poem.text)
    const body = all[0] === previewTitle(poem) ? all.slice(1) : all
    lines = body.slice(0, title.length > 40 ? 3 : 4).map((l) => truncate(l, 48))
  }

  const host = url.host
  try {
    const [regular, semibold, italic] = await getFonts()
    return new ImageResponse(card({ title, lines, host, tagline }), {
      width: 1200,
      height: 630,
      fonts: [
        { name: 'Lora', data: regular, weight: 400, style: 'normal' },
        { name: 'Lora', data: semibold, weight: 600, style: 'normal' },
        { name: 'Lora', data: italic, weight: 400, style: 'italic' },
      ],
      headers: {
        'cache-control': found
          ? 'public, max-age=3600, s-maxage=86400'
          : 'public, max-age=86400, s-maxage=604800, immutable',
      },
    })
  } catch (err) {
    console.error('OG image failed', err)
    return Response.redirect(new URL('/icon-512.png', url), 302)
  }
}
