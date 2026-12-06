// Admin writes to the public catalog. They go through the signed-in
// supabase-js client; the database rejects them unless is_admin() is true.

const MAX_TAGS = 12

export function parseTags(input) {
  const seen = new Set()
  return String(input || '')
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t && t.length <= 40 && !seen.has(t) && seen.add(t))
    .slice(0, MAX_TAGS)
}

// RLS hides rows instead of failing: an UPDATE/DELETE that touched nothing means "no rights"
function checkTouched(data, error, message) {
  check(error, message)
  if (!Array.isArray(data) || data.length === 0) throw new Error('Нет прав администратора или запись уже удалена.')
}

function check(error, message) {
  if (!error) return
  console.error(message, error)
  const denied = error.code === '42501' || /row-level security|permission denied/i.test(error.message || '')
  throw new Error(denied ? 'Нет прав администратора.' : message)
}

export async function fetchPoemCollectionIds(client, poemId) {
  const { data, error } = await client
    .from('catalog_collection_poems')
    .select('collection_id')
    .eq('poem_id', poemId)
  check(error, 'Не удалось загрузить вкладки стиха.')
  return (data || []).map((r) => r.collection_id)
}

/** Creates or updates a catalog poem and its tab membership. Returns the poem id. */
export async function saveCatalogPoem(client, { id, author, title, text, tags, popularity }, collectionIds) {
  const payload = {
    author: author.trim(),
    title: title.trim(),
    text: text.replace(/\r\n/g, '\n').trim(),
    tags,
  }
  if (Number.isFinite(popularity)) payload.popularity = Math.max(0, Math.round(popularity))

  let poemId = id
  if (poemId) {
    const { data, error } = await client.from('catalog_poems').update(payload).eq('id', poemId).select('id')
    checkTouched(data, error, 'Не удалось сохранить стих.')
  } else {
    const { data, error } = await client.from('catalog_poems').insert(payload).select('id').single()
    check(error, 'Не удалось добавить стих.')
    poemId = data.id
  }

  const current = id ? await fetchPoemCollectionIds(client, poemId) : []
  const wanted = new Set(collectionIds)
  const toAdd = [...wanted].filter((c) => !current.includes(c))
  const toRemove = current.filter((c) => !wanted.has(c))

  if (toAdd.length) {
    const position = Math.floor(Date.now() / 1000) // new poems go to the end of a tab
    const { error } = await client
      .from('catalog_collection_poems')
      .insert(toAdd.map((collection_id) => ({ collection_id, poem_id: poemId, position })))
    check(error, 'Стих сохранён, но не добавился во вкладку.')
  }
  if (toRemove.length) {
    const { error } = await client
      .from('catalog_collection_poems')
      .delete()
      .eq('poem_id', poemId)
      .in('collection_id', toRemove)
    check(error, 'Стих сохранён, но не убрался из вкладки.')
  }
  return poemId
}

export async function deleteCatalogPoem(client, id) {
  const { data, error } = await client.from('catalog_poems').delete().eq('id', id).select('id')
  checkTouched(data, error, 'Не удалось удалить стих.')
}

export async function saveCollection(client, { id, title, description }) {
  const payload = { title: title.trim(), description: (description || '').trim() }
  if (id) {
    const { data, error } = await client.from('catalog_collections').update(payload).eq('id', id).select('id')
    checkTouched(data, error, 'Не удалось сохранить вкладку.')
    return id
  }
  payload.position = Math.floor(Date.now() / 1000)
  const { data, error } = await client.from('catalog_collections').insert(payload).select('id').single()
  check(error, 'Не удалось создать вкладку.')
  return data.id
}

export async function deleteCollection(client, id) {
  const { data, error } = await client.from('catalog_collections').delete().eq('id', id).select('id')
  checkTouched(data, error, 'Не удалось удалить вкладку.')
}

/** Swaps a tab with its neighbour (direction -1 = left, +1 = right). */
export async function moveCollection(client, collections, id, direction) {
  const list = [...collections]
  const index = list.findIndex((c) => c.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target], list[index]]
  // Renumber everything: positions may be equal or sparse
  const updates = list.map((c, i) => ({ id: c.id, position: (i + 1) * 10 }))
  for (const u of updates) {
    const { error } = await client.from('catalog_collections').update({ position: u.position }).eq('id', u.id)
    check(error, 'Не удалось переставить вкладку.')
  }
}

function tagFunctionError(error, message) {
  if (error?.code === 'PGRST202' || /admin_(rename|delete)_tag/.test(error?.message || '')) {
    throw new Error('Управление темами ещё не настроено: выполните supabase/admin_tags.sql.')
  }
  check(error, message)
}

/** Renames (or merges) a theme in every catalog poem. Returns the number of poems changed. */
export async function renameTag(client, oldTag, newTag) {
  const { data, error } = await client.rpc('admin_rename_tag', { p_old: oldTag, p_new: newTag })
  tagFunctionError(error, 'Не удалось переименовать тему.')
  return Number(data) || 0
}

/** Removes a theme from every catalog poem (the poems stay). */
export async function deleteTag(client, tag) {
  const { data, error } = await client.rpc('admin_delete_tag', { p_tag: tag })
  tagFunctionError(error, 'Не удалось удалить тему.')
  return Number(data) || 0
}
