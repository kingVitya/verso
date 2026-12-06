import { describe, it, expect } from 'vitest'
import {
  mergeRemote,
  collectPushRows,
  applyPushed,
  chunkRows,
  poemToRow,
  rowToPoem,
  tombstoneToRow,
  isCrossAccountSwitch,
  MAX_PRACTICE_COUNT,
} from '../cloudSync'

const poem = (id, modifiedAt, extra = {}) => ({
  id,
  title: `Title ${id}`,
  text: `Text of poem ${id}`,
  createdAt: 1000,
  modifiedAt,
  practiceCount: 0,
  lastPracticedAt: null,
  ...extra,
})
const row = (id, modifiedAt, extra = {}) => ({ ...poemToRow(poem(id, modifiedAt, extra), 'u1'), ...extra })

describe('mergeRemote', () => {
  it('adds poems that exist only in the cloud', () => {
    const res = mergeRemote({ poems: [poem('a', 10)], rows: [row('b', 20)] })
    expect(res.poems.map((p) => p.id)).toEqual(['b', 'a'])
    expect(res.synced).toEqual({ b: 20 })
    expect(res.changed).toBe(true)
  })

  it('takes the newer version on conflict, keeping position', () => {
    const local = [poem('x', 1), poem('a', 10, { title: 'local' }), poem('y', 1)]
    const newer = mergeRemote({ poems: local, rows: [row('a', 20, { title: 'remote' })] })
    expect(newer.poems.map((p) => p.title)).toEqual(['Title x', 'remote', 'Title y'])

    const older = mergeRemote({ poems: local, rows: [row('a', 5, { title: 'remote' })] })
    expect(older.poems).toBe(local)
    expect(older.synced.a).toBeUndefined() // still needs a push
  })

  it('marks equal versions as synced without changing anything', () => {
    const local = [poem('a', 10)]
    const res = mergeRemote({ poems: local, rows: [row('a', 10)] })
    expect(res.poems).toBe(local)
    expect(res.synced).toEqual({ a: 10 })
  })

  it('applies remote deletions unless edited here later', () => {
    const del = tombstoneToRow('a', 20, 'u1')
    expect(mergeRemote({ poems: [poem('a', 10)], rows: [del], synced: { a: 10 } }).poems).toEqual([])
    const kept = mergeRemote({ poems: [poem('a', 30)], rows: [del] })
    expect(kept.poems.map((p) => p.id)).toEqual(['a'])
  })

  it('local tombstones win over older cloud versions', () => {
    const res = mergeRemote({ poems: [], tombstones: { a: 50 }, rows: [row('a', 40)] })
    expect(res.poems).toEqual([])
    expect(res.tombstones).toEqual({ a: 50 })

    const revived = mergeRemote({ poems: [], tombstones: { a: 50 }, rows: [row('a', 60)] })
    expect(revived.poems.map((p) => p.id)).toEqual(['a'])
    expect(revived.tombstones).toEqual({})
  })

  it('on first sync folds duplicates by text and drops unknown tombstones', () => {
    const local = [{ ...poem('local-id', 10), text: 'Мороз и солнце; день чудесный!', practiceCount: 5, lastPracticedAt: 900 }]
    const remote = { ...row('cloud-id', 20), text: 'Мороз и солнце, день чудесный', practice_count: 2 }
    const res = mergeRemote({ poems: local, tombstones: { gone: 5 }, rows: [remote], full: true })
    expect(res.poems.map((p) => p.id)).toEqual(['cloud-id'])
    expect(res.poems[0].practiceCount).toBe(5)
    expect(res.poems[0].modifiedAt).toBeGreaterThan(20) // combined stats get pushed back
    expect(res.tombstones).toEqual({})
  })

  it('does not fold duplicates on incremental syncs', () => {
    const local = [{ ...poem('l', 10), text: 'same text' }]
    const res = mergeRemote({ poems: local, rows: [{ ...row('r', 20), text: 'same text' }] })
    expect(res.poems.map((p) => p.id).sort()).toEqual(['l', 'r'])
  })
})

describe('push bookkeeping', () => {
  it('collects only changed poems and tombstones', () => {
    const rows = collectPushRows({
      poems: [poem('a', 10), poem('b', 20), poem('bad id!', 1), { ...poem('empty', 1), text: '  ' }],
      tombstones: { c: 30 },
      synced: { a: 10, b: 15 },
      userId: 'u1',
    })
    expect(rows.map((r) => [r.id, r.deleted])).toEqual([['b', false], ['c', true]])
    expect(rows[1]).toMatchObject({ text: '', title: '', modified_at: 30, user_id: 'u1' })
  })

  it('confirms pushed rows, keeping tombstones re-created meanwhile', () => {
    const rows = [poemToRow(poem('a', 10), 'u1'), tombstoneToRow('c', 30, 'u1'), tombstoneToRow('d', 40, 'u1')]
    const res = applyPushed({ tombstones: { c: 30, d: 99 }, synced: { c: 1 }, rows })
    expect(res.synced).toEqual({ a: 10 })
    expect(res.tombstones).toEqual({ d: 99 })
  })

  it('treats legacy poems without modifiedAt as changed', () => {
    const legacy = { id: 'old', title: 't', text: 'x', createdAt: 77 }
    const rows = collectPushRows({ poems: [legacy], synced: {}, userId: 'u1' })
    expect(rows[0].modified_at).toBe(77)
  })

  it('splits large uploads into chunks', () => {
    const big = Array.from({ length: 5 }, (_, i) => ({ id: String(i), text: 'x'.repeat(200_000) }))
    const chunks = chunkRows(big)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.flat()).toHaveLength(5)
  })
})

describe('cross-account isolation & sanitization', () => {
  it('detects switching between two distinct signed-in accounts', () => {
    expect(isCrossAccountSwitch('user-a', 'user-b')).toBe(true)
    expect(isCrossAccountSwitch('user-a', 'user-a')).toBe(false)
    expect(isCrossAccountSwitch(null, 'user-b')).toBe(false)
    expect(isCrossAccountSwitch('user-a', null)).toBe(false)
  })

  it('clamps practice_count and sanitizes invalid timestamps in poemToRow / rowToPoem', () => {
    const dirty = {
      id: 'p1',
      title: 'T',
      text: 'Body',
      createdAt: 'not-a-number',
      modifiedAt: -50,
      lastPracticedAt: Infinity,
      practiceCount: 99_999_999,
    }
    const r = poemToRow(dirty, 'u1')
    expect(r.practice_count).toBe(MAX_PRACTICE_COUNT)
    expect(r.created_at).toBe(0)
    expect(r.modified_at).toBe(0)
    expect(r.last_practiced_at).toBeNull()

    const back = rowToPoem({
      id: 'p1',
      title: 'T',
      text: 'Body',
      created_at: 1000,
      modified_at: 2000,
      last_practiced_at: -10,
      practice_count: -5,
    })
    expect(back.practiceCount).toBe(0)
    expect(back.lastPracticedAt).toBeNull()
  })

  it('ignores reserved prototype keys in mergeRemote, collectPushRows, and applyPushed', () => {
    const dirtyPoems = [poem('toString', 10), poem('constructor', 10), poem('safe-1', 10)]
    const dirtyRows = [row('hasOwnProperty', 20), row('__proto__', 20), row('safe-2', 20)]
    const merged = mergeRemote({
      poems: dirtyPoems,
      tombstones: { toString: 99, constructor: 99 },
      synced: { valueOf: 10 },
      rows: dirtyRows,
    })
    expect(merged.poems.map((p) => p.id)).toContain('safe-2')
    expect(merged.poems.map((p) => p.id)).not.toContain('hasOwnProperty')
    expect(Object.hasOwn(merged.tombstones, 'toString')).toBe(false)
    expect(Object.hasOwn(merged.synced, 'valueOf')).toBe(false)

    const pushed = collectPushRows({
      poems: dirtyPoems,
      tombstones: { toString: 30, 'safe-3': 30 },
      synced: {},
      userId: 'u1',
    })
    expect(pushed.map((r) => r.id)).toEqual(['safe-1', 'safe-3'])

    const applied = applyPushed({
      tombstones: { 'safe-3': 30 },
      synced: {},
      rows: [tombstoneToRow('toString', 30, 'u1'), tombstoneToRow('safe-3', 30, 'u1')],
    })
    expect(applied.tombstones).toEqual({})
  })
})
