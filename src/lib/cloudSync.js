import { poemTextSignature } from './poemSignature'

/**
 * Pure helpers for syncing the local library with the `user_poems` table.
 *
 * Model: local-first, last-writer-wins per poem.
 * - Every local change bumps `poem.modifiedAt` (ms).
 * - Deleted poems leave a tombstone `{ [id]: deletedAt }` until the server knows.
 * - `synced` remembers `{ [id]: modifiedAt }` the server last confirmed,
 *   so only poems that changed since then are pushed.
 */

export const POEM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
export const RESERVED_POEM_IDS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
])
export const MAX_PRACTICE_COUNT = 1_000_000

export function isValidPoemId(id) {
  return typeof id === 'string' && POEM_ID_RE.test(id) && !RESERVED_POEM_IDS.has(id)
}

function copyValidEntries(source) {
  const out = {}
  if (!source || typeof source !== 'object') return out
  for (const [k, v] of Object.entries(source)) {
    if (isValidPoemId(k)) out[k] = v
  }
  return out
}

const MAX_TITLE = 150
const MAX_TEXT = 30000

function sanitizeInt(val, min, max, fallback = 0) {
  const num = Number(val)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, Math.round(num)))
}

function sanitizeTimestamp(val, fallback = 0) {
  const num = Number(val)
  if (!Number.isFinite(num) || num < 0) return fallback
  return Math.round(num)
}

export function isCrossAccountSwitch(prevOwner, nextUserId) {
  return Boolean(prevOwner && nextUserId && prevOwner !== nextUserId)
}

export const modifiedAtOf = (poem) =>
  sanitizeTimestamp(poem?.modifiedAt ?? poem?.updatedAt ?? poem?.createdAt ?? 0, 0)

export function poemToRow(poem, userId) {
  const lastPracticedAt = poem.lastPracticedAt ? sanitizeTimestamp(poem.lastPracticedAt, 0) : 0
  return {
    user_id: userId,
    id: poem.id,
    title: String(poem.title || '').slice(0, MAX_TITLE),
    text: String(poem.text || '').slice(0, MAX_TEXT),
    created_at: sanitizeTimestamp(poem.createdAt, 0),
    last_practiced_at: lastPracticedAt > 0 ? lastPracticedAt : null,
    practice_count: sanitizeInt(poem.practiceCount, 0, MAX_PRACTICE_COUNT, 0),
    modified_at: modifiedAtOf(poem),
    deleted: false,
  }
}

export function tombstoneToRow(id, deletedAt, userId) {
  return {
    user_id: userId,
    id,
    title: '',
    text: '',
    created_at: 0,
    last_practiced_at: null,
    practice_count: 0,
    modified_at: sanitizeTimestamp(deletedAt, 0),
    deleted: true,
  }
}

export function rowToPoem(row) {
  const modifiedAt = sanitizeTimestamp(row.modified_at, 0)
  const createdAt = sanitizeTimestamp(row.created_at, 0) || modifiedAt || Date.now()
  const lastPracticedAt = row.last_practiced_at ? sanitizeTimestamp(row.last_practiced_at, 0) : 0
  return {
    id: String(row.id),
    title: String(row.title || '').slice(0, MAX_TITLE),
    text: String(row.text || '').slice(0, MAX_TEXT),
    createdAt,
    lastPracticedAt: lastPracticedAt > 0 ? lastPracticedAt : null,
    practiceCount: sanitizeInt(row.practice_count, 0, MAX_PRACTICE_COUNT, 0),
    modifiedAt,
  }
}

/**
 * Applies rows pulled from the server to the local state.
 * `full` means `rows` is the user's entire cloud library (first sync on this
 * device): then local poems that duplicate a cloud poem by text are folded
 * into it, and local tombstones the server never heard of are dropped.
 *
 * Returns new { poems, tombstones, synced, changed } without mutating inputs.
 */
export function mergeRemote({ poems, tombstones = {}, synced = {}, rows = [], full = false }) {
  const tombs = copyValidEntries(tombstones)
  const syncedNext = copyValidEntries(synced)
  const byId = new Map(poems.map((p) => [p.id, p]))
  const replaced = new Map()
  const removed = new Set()
  const added = []
  const remoteIds = new Set(rows.map((r) => String(r.id)))
  let changed = false

  for (const row of rows) {
    const id = String(row.id)
    if (!isValidPoemId(id)) continue
    const remoteAt = Number(row.modified_at) || 0
    const local = replaced.get(id) || (removed.has(id) ? undefined : byId.get(id))

    if (row.deleted) {
      if (local && modifiedAtOf(local) > remoteAt) continue // edited here after the delete
      if (local) {
        removed.add(id)
        replaced.delete(id)
        changed = true
      }
      if (Object.hasOwn(tombs, id) && tombs[id] <= remoteAt) delete tombs[id]
      delete syncedNext[id]
      continue
    }

    if (Object.hasOwn(tombs, id)) {
      if (tombs[id] >= remoteAt) continue // deleted here later: our tombstone wins
      delete tombs[id]
    }

    if (local && modifiedAtOf(local) >= remoteAt) {
      if (modifiedAtOf(local) === remoteAt) syncedNext[id] = remoteAt
      continue
    }

    let poem = rowToPoem(row)
    syncedNext[id] = remoteAt

    if (!local && full) {
      // Same poem added on two devices before signing in: keep one copy
      const sig = poemTextSignature(poem.text)
      const dup = sig && poems.find((p) =>
        !remoteIds.has(p.id) && !removed.has(p.id) && poemTextSignature(p.text) === sig
      )
      if (dup) {
        removed.add(dup.id)
        const practiceCount = Math.max(poem.practiceCount, Number(dup.practiceCount) || 0)
        const lastPracticedAt = Math.max(poem.lastPracticedAt || 0, Number(dup.lastPracticedAt) || 0) || null
        if (practiceCount !== poem.practiceCount || lastPracticedAt !== poem.lastPracticedAt) {
          // Stats from this device are newer: push the combined version back
          poem = { ...poem, practiceCount, lastPracticedAt, modifiedAt: Math.max(Date.now(), remoteAt + 1) }
        }
      }
    }

    changed = true
    if (byId.has(id) && !removed.has(id)) {
      replaced.set(id, poem)
    } else {
      removed.delete(id)
      replaced.delete(id)
      const existingIdx = added.findIndex((p) => p.id === id)
      if (existingIdx >= 0) added.splice(existingIdx, 1)
      added.push(poem)
    }
  }

  if (full) {
    for (const id of Object.keys(tombs)) {
      if (!remoteIds.has(id)) {
        delete tombs[id] // never reached the server: nothing to delete there
        changed = true
      }
    }
  }

  const kept = poems
    .filter((p) => !removed.has(p.id))
    .map((p) => replaced.get(p.id) || p)
  added.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  const nextPoems = added.length || removed.size || replaced.size ? [...added, ...kept] : poems

  return { poems: nextPoems, tombstones: tombs, synced: syncedNext, changed }
}

/** Rows that the server does not have yet (new/edited poems and deletions). */
export function collectPushRows({ poems, tombstones = {}, synced = {}, userId }) {
  const rows = []
  for (const poem of poems) {
    if (!poem || !isValidPoemId(poem.id) || !String(poem.text || '').trim()) continue
    const syncedAt = Object.hasOwn(synced, poem.id) ? synced[poem.id] : undefined
    if (syncedAt !== modifiedAtOf(poem)) rows.push(poemToRow(poem, userId))
  }
  for (const [id, deletedAt] of Object.entries(tombstones)) {
    if (isValidPoemId(id)) rows.push(tombstoneToRow(id, deletedAt, userId))
  }
  return rows
}

/** Marks pushed rows as confirmed by the server. */
export function applyPushed({ tombstones = {}, synced = {}, rows }) {
  const tombs = copyValidEntries(tombstones)
  const syncedNext = copyValidEntries(synced)
  for (const row of rows) {
    if (!isValidPoemId(row?.id)) continue
    if (row.deleted) {
      if (Object.hasOwn(tombs, row.id) && tombs[row.id] === row.modified_at) delete tombs[row.id]
      delete syncedNext[row.id]
    } else {
      syncedNext[row.id] = row.modified_at
    }
  }
  return { tombstones: tombs, synced: syncedNext }
}

/** Splits rows into batches that keep each request well under ~1 MB. */
export function chunkRows(rows, maxBytes = 800_000, maxRows = 200) {
  const chunks = []
  let current = []
  let size = 0
  for (const row of rows) {
    const rowSize = (row.text?.length || 0) * 2 + 300
    if (current.length && (size + rowSize > maxBytes || current.length >= maxRows)) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(row)
    size += rowSize
  }
  if (current.length) chunks.push(current)
  return chunks
}
