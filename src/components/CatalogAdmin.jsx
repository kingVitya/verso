import { useState, useEffect } from 'react'
import { X, Loader2, AlertCircle, Trash2, ChevronLeft, ChevronRight } from 'lucide-react'
import clsx from 'clsx'
import {
  parseTags,
  fetchPoemCollectionIds,
  saveCatalogPoem,
  deleteCatalogPoem,
  saveCollection,
  deleteCollection,
  moveCollection,
  renameTag,
  deleteTag,
} from '../lib/catalogAdmin'
import { pluralRu } from '../lib/format'

const inputCls = "w-full px-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700 text-[15px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-ink dark:focus:border-ink-bright"
const primaryBtn = "flex items-center justify-center gap-2 h-11 px-5 rounded-xl font-semibold text-sm text-white bg-ink hover:bg-ink-hover transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default"
const ghostBtn = "flex items-center justify-center gap-2 h-11 px-4 rounded-xl font-medium text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-60"
const dangerBtn = "flex items-center justify-center gap-2 h-11 px-4 rounded-xl font-medium text-sm text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-60"

function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full sm:max-w-lg max-h-[92vh] flex flex-col bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-3xl shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          <h3 className="font-serif text-lg font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="w-10 h-10 -mr-2 flex items-center justify-center rounded-xl text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-3 flex flex-col gap-3.5">{children}</div>
        <div className="px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] border-t border-zinc-100 dark:border-zinc-800 flex items-center gap-2">
          {footer}
        </div>
      </div>
    </div>
  )
}

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">{label}</span>
      {children}
      {hint && <span className="text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>}
    </label>
  )
}

function ErrorNote({ text }) {
  if (!text) return null
  return (
    <div role="alert" className="p-3 rounded-xl text-sm flex items-start gap-2 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200">
      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
      <span>{text}</span>
    </div>
  )
}

/** Add or edit a catalog poem. `poem` is null for a new one. */
function ChipToggle({ on, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={clsx(
        "h-9 px-3.5 rounded-xl text-sm font-medium border cursor-pointer transition-colors",
        on
          ? "bg-ink-soft text-ink border-ink/30 dark:bg-ink-deep dark:text-ink-bright dark:border-ink-bright/30"
          : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-800"
      )}
    >
      {children}
    </button>
  )
}

export function PoemEditor({ poem, collections, allTags = [], defaultCollectionId, defaultTag, getClient, onClose, onSaved }) {
  const isNew = !poem?.id
  const [author, setAuthor] = useState(poem?.author || '')
  const [title, setTitle] = useState(poem?.title || '')
  const [text, setText] = useState(poem?.text || '')
  const [tags, setTags] = useState(() => parseTags([...(poem?.tags || []), ...(defaultTag && !poem ? [defaultTag] : [])].join(',')))
  const [newTag, setNewTag] = useState('')
  const tagOptions = [...new Set([...allTags, ...tags])]
  const toggleTag = (tag) => setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  const addNewTag = () => {
    const added = parseTags(newTag)
    if (added.length) setTags((prev) => parseTags([...prev, ...added].join(',')))
    setNewTag('')
  }
  const [popularity, setPopularity] = useState(poem?.popularity ?? '')
  const [selected, setSelected] = useState(() => new Set(defaultCollectionId ? [defaultCollectionId] : []))
  const [loadingTabs, setLoadingTabs] = useState(!isNew && collections.length > 0)
  const [busy, setBusy] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (isNew || collections.length === 0) return
    let active = true
    getClient()
      .then((client) => fetchPoemCollectionIds(client, poem.id))
      .then((ids) => active && setSelected(new Set(ids)))
      .catch((err) => active && setError(err.message))
      .finally(() => active && setLoadingTabs(false))
    return () => {
      active = false
    }
  }, [isNew, poem?.id, collections.length, getClient])

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const handleSave = async () => {
    if (!author.trim() || !title.trim() || !text.trim()) {
      setError('Заполните автора, название и текст.')
      return
    }
    setError(null)
    setBusy('save')
    try {
      const client = await getClient()
      await saveCatalogPoem(client, {
        id: poem?.id,
        author,
        title,
        text,
        tags: parseTags([...tags, newTag].join(',')),
        popularity: popularity === '' ? undefined : Number(popularity),
      }, [...selected])
      onSaved(isNew ? 'Стих добавлен в каталог' : 'Изменения сохранены')
    } catch (err) {
      setError(err.message)
      setBusy(null)
    }
  }

  const handleDelete = async () => {
    setError(null)
    setBusy('delete')
    try {
      const client = await getClient()
      await deleteCatalogPoem(client, poem.id)
      onSaved('Стих удалён из каталога')
    } catch (err) {
      setError(err.message)
      setBusy(null)
    }
  }

  return (
    <Modal
      title={isNew ? 'Новый стих в каталоге' : 'Редактировать стих'}
      onClose={onClose}
      footer={confirmDelete ? (
        <>
          <span className="flex-1 text-sm text-zinc-700 dark:text-zinc-300">Удалить из каталога для всех?</span>
          <button type="button" className={ghostBtn} onClick={() => setConfirmDelete(false)} disabled={Boolean(busy)}>Нет</button>
          <button type="button" className={dangerBtn} onClick={handleDelete} disabled={Boolean(busy)}>
            {busy === 'delete' && <Loader2 className="w-4 h-4 animate-spin" />}
            Удалить
          </button>
        </>
      ) : (
        <>
          {!isNew && (
            <button type="button" className={clsx(dangerBtn, "px-3")} onClick={() => setConfirmDelete(true)} aria-label="Удалить стих" disabled={Boolean(busy)}>
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <span className="flex-1" />
          <button type="button" className={ghostBtn} onClick={onClose}>Отмена</button>
          <button type="button" className={primaryBtn} onClick={handleSave} disabled={Boolean(busy)}>
            {busy === 'save' && <Loader2 className="w-4 h-4 animate-spin" />}
            Сохранить
          </button>
        </>
      )}
    >
      <Field label="Автор">
        <input className={clsx(inputCls, "h-11")} value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} placeholder="Александр Пушкин" />
      </Field>
      <Field label="Название">
        <input className={clsx(inputCls, "h-11")} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder="Зимнее утро" />
      </Field>
      <Field label="Текст" hint="Пустая строка разделяет строфы.">
        <textarea
          className={clsx(inputCls, "py-3 min-h-56 font-serif leading-relaxed resize-y")}
          value={text}
          maxLength={30000}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Темы</span>
        {tagOptions.length > 0 && (
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
            {tagOptions.map((tag) => (
              <ChipToggle key={tag} on={tags.includes(tag)} onClick={() => toggleTag(tag)}>{tag}</ChipToggle>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <input
            className={clsx(inputCls, "h-10 flex-1")}
            value={newTag}
            placeholder="Новая тема"
            maxLength={40}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addNewTag()
              }
            }}
          />
          <button type="button" className={clsx(ghostBtn, "h-10")} onClick={addNewTag} disabled={!newTag.trim()}>
            Добавить
          </button>
        </div>
      </div>
      <Field label="Популярность" hint="Чем больше, тем выше в «Популярных». Классика — около 1000.">
        <input className={clsx(inputCls, "h-11")} type="number" min="0" inputMode="numeric" value={popularity} onChange={(e) => setPopularity(e.target.value)} placeholder="0" />
      </Field>

      {collections.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Вкладки</span>
          {loadingTabs ? (
            <span className="flex items-center gap-2 text-sm text-zinc-500"><Loader2 className="w-4 h-4 animate-spin" /> Загружаем…</span>
          ) : (
            <div className="flex flex-wrap gap-2">
              {collections.map((c) => (
                <ChipToggle key={c.id} on={selected.has(c.id)} onClick={() => toggle(c.id)}>{c.title}</ChipToggle>
              ))}
            </div>
          )}
        </div>
      )}

      <ErrorNote text={error} />
    </Modal>
  )
}

/** Create, rename, reorder or delete a catalog tab. */
export function CollectionEditor({ collection, collections, getClient, onClose, onSaved }) {
  const isNew = !collection?.id
  const [title, setTitle] = useState(collection?.title || '')
  const [description, setDescription] = useState(collection?.description || '')
  const [busy, setBusy] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState(null)

  const index = isNew ? -1 : collections.findIndex((c) => c.id === collection.id)

  const run = async (kind, action, message) => {
    setError(null)
    setBusy(kind)
    try {
      const client = await getClient()
      const result = await action(client)
      onSaved(message, result)
    } catch (err) {
      setError(err.message)
      setBusy(null)
    }
  }

  const handleSave = () => {
    if (!title.trim()) {
      setError('Введите название вкладки.')
      return
    }
    run('save', (client) => saveCollection(client, { id: collection?.id, title, description }),
      isNew ? 'Вкладка создана' : 'Вкладка сохранена')
  }

  return (
    <Modal
      title={isNew ? 'Новая вкладка каталога' : 'Вкладка каталога'}
      onClose={onClose}
      footer={confirmDelete ? (
        <>
          <span className="flex-1 text-sm text-zinc-700 dark:text-zinc-300">Удалить вкладку? Стихи останутся в каталоге.</span>
          <button type="button" className={ghostBtn} onClick={() => setConfirmDelete(false)} disabled={Boolean(busy)}>Нет</button>
          <button
            type="button"
            className={dangerBtn}
            disabled={Boolean(busy)}
            onClick={() => run('delete', (client) => deleteCollection(client, collection.id), 'Вкладка удалена')}
          >
            {busy === 'delete' && <Loader2 className="w-4 h-4 animate-spin" />}
            Удалить
          </button>
        </>
      ) : (
        <>
          {!isNew && (
            <button type="button" className={clsx(dangerBtn, "px-3")} onClick={() => setConfirmDelete(true)} aria-label="Удалить вкладку" disabled={Boolean(busy)}>
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <span className="flex-1" />
          <button type="button" className={ghostBtn} onClick={onClose}>Отмена</button>
          <button type="button" className={primaryBtn} onClick={handleSave} disabled={Boolean(busy)}>
            {busy === 'save' && <Loader2 className="w-4 h-4 animate-spin" />}
            {isNew ? 'Создать' : 'Сохранить'}
          </button>
        </>
      )}
    >
      <Field label="Название" hint="Коротко: «5 класс», «К ЕГЭ», «О зиме»">
        <input className={clsx(inputCls, "h-11")} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} autoFocus={isNew} />
      </Field>
      <Field label="Описание (необязательно)" hint="Показывается над списком стихов вкладки.">
        <textarea className={clsx(inputCls, "py-3 min-h-20 resize-y")} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
      </Field>

      {!isNew && collections.length > 1 && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Порядок</span>
          <div className="flex gap-1">
            <button
              type="button"
              className={ghostBtn}
              disabled={index <= 0 || Boolean(busy)}
              onClick={() => run('move', (client) => moveCollection(client, collections, collection.id, -1), 'Вкладка перемещена')}
            >
              <ChevronLeft className="w-4 h-4" /> Левее
            </button>
            <button
              type="button"
              className={ghostBtn}
              disabled={index >= collections.length - 1 || Boolean(busy)}
              onClick={() => run('move', (client) => moveCollection(client, collections, collection.id, 1), 'Вкладка перемещена')}
            >
              Правее <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Чтобы добавить стих во вкладку, откройте его через «Изменить» и отметьте вкладку.
      </p>

      <ErrorNote text={error} />
    </Modal>
  )
}

/** Rename or delete a theme (tag) in every catalog poem. */
export function TagEditor({ tag, getClient, onClose, onSaved }) {
  const [name, setName] = useState(tag)
  const [busy, setBusy] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState(null)

  const poemsWord = (n) => `${n} ${pluralRu(n, ['стихе', 'стихах', 'стихах'])}`

  const handleRename = async () => {
    const next = parseTags(name)[0]
    if (!next) {
      setError('Введите название темы.')
      return
    }
    if (next === tag) {
      onClose()
      return
    }
    setError(null)
    setBusy('save')
    try {
      const client = await getClient()
      const n = await renameTag(client, tag, next)
      onSaved(`Тема переименована в ${poemsWord(n)}`, { tag: next })
    } catch (err) {
      setError(err.message)
      setBusy(null)
    }
  }

  const handleDelete = async () => {
    setError(null)
    setBusy('delete')
    try {
      const client = await getClient()
      const n = await deleteTag(client, tag)
      onSaved(`Тема убрана из ${n} ${pluralRu(n, ['стиха', 'стихов', 'стихов'])}`, { tag: null })
    } catch (err) {
      setError(err.message)
      setBusy(null)
    }
  }

  return (
    <Modal
      title="Тема каталога"
      onClose={onClose}
      footer={confirmDelete ? (
        <>
          <span className="flex-1 text-sm text-zinc-700 dark:text-zinc-300">Убрать тему у всех стихов? Сами стихи останутся.</span>
          <button type="button" className={ghostBtn} onClick={() => setConfirmDelete(false)} disabled={Boolean(busy)}>Нет</button>
          <button type="button" className={dangerBtn} onClick={handleDelete} disabled={Boolean(busy)}>
            {busy === 'delete' && <Loader2 className="w-4 h-4 animate-spin" />}
            Удалить
          </button>
        </>
      ) : (
        <>
          <button type="button" className={clsx(dangerBtn, "px-3")} onClick={() => setConfirmDelete(true)} aria-label="Удалить тему" disabled={Boolean(busy)}>
            <Trash2 className="w-4 h-4" />
          </button>
          <span className="flex-1" />
          <button type="button" className={ghostBtn} onClick={onClose}>Отмена</button>
          <button type="button" className={primaryBtn} onClick={handleRename} disabled={Boolean(busy)}>
            {busy === 'save' && <Loader2 className="w-4 h-4 animate-spin" />}
            Сохранить
          </button>
        </>
      )}
    >
      <Field label="Название" hint="Если такая тема уже есть, темы объединятся.">
        <input className={clsx(inputCls, "h-11")} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </Field>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Темы хранятся в самих стихах. Чтобы добавить стих в тему, откройте его карандашом и отметьте тему.
      </p>
      <ErrorNote text={error} />
    </Modal>
  )
}
