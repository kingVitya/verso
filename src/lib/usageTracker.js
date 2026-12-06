import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabaseConfig'

/**
 * Anonymous usage statistics for the admin dashboard.
 *
 * What is sent: a random device ID (made here, not tied to any person),
 * active seconds and the number of finished practice sessions.
 * No names, emails, poem texts or pages visited.
 *
 * "Active" means the page is visible and the person touched, scrolled or typed
 * in the last 2 minutes, so a forgotten open tab doesn't count.
 */

const DEVICE_KEY = 'verso_device_id'
const TICK_MS = 15 * 1000
const FLUSH_MS = 60 * 1000
const IDLE_AFTER_MS = 2 * 60 * 1000
const MAX_PER_REPORT = 300 // the server clamps to this too

let pendingSeconds = 0
let pendingSessions = 0
let lastActivity = Date.now()
let lastTick = Date.now()
let accessToken = null
let started = false
let flushing = false

function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY)
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      id = crypto.randomUUID()
      localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch {
    return null
  }
}

function tick() {
  const now = Date.now()
  const elapsed = Math.min(now - lastTick, TICK_MS * 2)
  lastTick = now
  if (document.visibilityState === 'visible' && now - lastActivity < IDLE_AFTER_MS) {
    pendingSeconds += elapsed / 1000
  }
}

async function flush() {
  if (flushing) return
  const seconds = Math.min(Math.floor(pendingSeconds), MAX_PER_REPORT)
  const sessions = pendingSessions
  if (seconds < 1 && sessions === 0) return
  const device = deviceId()
  if (!device) return

  pendingSeconds -= seconds
  pendingSessions = 0
  flushing = true
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/track_usage`, {
      method: 'POST',
      keepalive: true, // lets the request finish when the tab is closing
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken || SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_device: device, p_seconds: seconds, p_sessions: sessions }),
    })
    if (res.status === 401) accessToken = null // expired token: report as a guest next time
    if (!res.ok && res.status !== 404) throw new Error(String(res.status))
  } catch {
    // Offline: keep the numbers for the next try (bounded, so it can't grow forever)
    pendingSeconds = Math.min(pendingSeconds + seconds, 3600)
    pendingSessions = Math.min(pendingSessions + sessions, 50)
  } finally {
    flushing = false
  }
}

const markActive = () => {
  lastActivity = Date.now()
}

export function startUsageTracking() {
  if (started || typeof window === 'undefined') return
  // Local development shouldn't pollute real statistics
  if (import.meta.env.DEV) return
  started = true

  for (const event of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll']) {
    window.addEventListener(event, markActive, { passive: true, capture: true })
  }
  document.addEventListener('visibilitychange', () => {
    tick()
    if (document.visibilityState === 'hidden') {
      flush()
    } else {
      lastTick = Date.now()
      markActive()
    }
  })
  window.addEventListener('pagehide', () => {
    tick()
    flush()
  })
  setInterval(tick, TICK_MS)
  setInterval(flush, FLUSH_MS)
}

export function trackPracticeSession() {
  pendingSessions += 1
}

/** Signed-in reports are marked as such (counts accounts vs guests). */
export function setUsageAccessToken(token) {
  accessToken = token || null
}
