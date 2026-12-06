import { useState, useEffect, useMemo } from 'react'
import {
  Search,
  X,
  BookOpen,
  Play,
  Plus,
  Check,
  RefreshCw,
  ChevronDown,
  Loader2,
  Pencil,
} from 'lucide-react'
import clsx from 'clsx'
import { fetchCatalogPoems, fetchCatalogMetadata, fetchCatalogCollections, fetchCollectionPoems } from '../lib/supabase'
import { PoemEditor, CollectionEditor, TagEditor } from './CatalogAdmin'
import {
  generateCatalogCacheKey,
  getCachedCatalogPage,
  setCachedCatalogPage,
  getCachedCatalogMetadata,
  setCachedCatalogMetadata,
  clearCatalogCache,
  filterCollectionPoems,
} from '../lib/catalogCache'
import { poemTextSignature } from '../lib/poemSignature'
import { pluralRu } from '../lib/format'

const PAGE_SIZE = 20
const AUTHOR_LIST_LIMIT = 200

const COLLECTIONS_CACHE_KEY = 'collections_list'

const SORT_OPTIONS = [
  { id: 'popularity', label: 'Популярные' },
  { id: 'newest', label: 'Новые' },
  { id: 'author', label: 'По автору' },
  { id: 'title', label: 'По названию' },
]

const normalizeTitleForMatch = (title) => {
  return (title || '')
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]/gi, '')
}

const EMPTY_METADATA = {
  sortedAuthors: [],
  counts: {},
  topAuthors: [],
  tags: [],
  totalCount: 0,
}

function AuthorPicker({ authors, counts, totalCount, selected, onSelect, onClose }) {
  const [query, setQuery] = useState('')

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? authors.filter((a) => a.toLowerCase().includes(q)) : authors
    return list.slice(0, AUTHOR_LIST_LIMIT)
  }, [authors, query])

  const rowClass = (isActive) => clsx(
    "w-full flex items-center justify-between gap-3 h-12 px-3 rounded-xl text-left text-[15px] cursor-pointer transition-colors",
    isActive
      ? "bg-ink-soft text-ink dark:bg-ink-deep dark:text-ink-bright font-semibold"
      : "text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
  )

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Выбор автора"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[85vh] flex flex-col bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-3xl shadow-xl"
      >
        <div className="p-4 pb-2 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Найти автора"
              className="w-full h-11 pl-10 pr-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-[15px] outline-none placeholder:text-zinc-500 dark:text-zinc-100"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="w-11 h-11 flex items-center justify-center rounded-xl text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-2 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
          {!query && (
            <button type="button" onClick={() => onSelect('all')} className={rowClass(selected === 'all')}>
              <span>Все авторы</span>
              {totalCount > 0 && <span className="text-sm text-zinc-500 tabular-nums">{totalCount}</span>}
            </button>
          )}
          {matches.map((author) => (
            <button key={author} type="button" onClick={() => onSelect(author)} className={rowClass(selected === author)}>
              <span className="truncate">{author}</span>
              <span className="text-sm text-zinc-500 tabular-nums shrink-0">{counts[author] || 0}</span>
            </button>
          ))}
          {authors.length === 0 ? (
            <p className="px-3 py-6 flex items-center justify-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Загружаем список авторов…</span>
            </p>
          ) : matches.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-zinc-600 dark:text-zinc-400">
              Такого автора нет в каталоге
            </p>
          )}
          {matches.length === AUTHOR_LIST_LIMIT && (
            <p className="px-3 py-3 text-center text-xs text-zinc-500">
              Показаны первые {AUTHOR_LIST_LIMIT}. Уточните поиск, чтобы найти остальных.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function CatalogView({ onPractice, onAddToLibrary, userPoems = [], admin = null, onNotify = () => {} }) {
  const [poems, setPoems] = useState([])
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [isAuthorPickerOpen, setIsAuthorPickerOpen] = useState(false)

  // Filters and pagination state
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [selectedAuthor, setSelectedAuthorState] = useState('all')
  const [selectedTag, setSelectedTagState] = useState('all')
  const [sortBy, setSortByState] = useState('popularity')
  const [page, setPage] = useState(1)

  // Catalog tabs: 'all' or a collection id
  const [collections, setCollections] = useState(() => getCachedCatalogPage(COLLECTIONS_CACHE_KEY) || [])
  const [selectedCollection, setSelectedCollectionState] = useState('all')
  const setSelectedCollection = (value) => {
    setSelectedCollectionState(value)
    setPage(1)
  }
  const activeCollection = collections.find((c) => c.id === selectedCollection) || null

  // Admin editors: { poem } / { collection }; poem/collection null = create new
  const [poemEditor, setPoemEditor] = useState(null)
  const [collectionEditor, setCollectionEditor] = useState(null)
  const [tagEditor, setTagEditor] = useState(null)

  // Any filter change starts from the first page again, in the same render
  // as the filter update (an effect would fire one wasted request).
  const setSelectedAuthor = (value) => {
    setSelectedAuthorState(value)
    setPage(1)
  }
  const setSelectedTag = (value) => {
    setSelectedTagState(value)
    setPage(1)
  }
  const setSortBy = (value) => {
    setSortByState(value)
    setPage(1)
  }

  // Initialized straight from the session cache so a revisit renders instantly
  const [metadata, setMetadata] = useState(() => getCachedCatalogMetadata() || EMPTY_METADATA)

  // Debounce search input by 300ms
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchQuery.trim()
      if (next !== debouncedQuery) {
        setDebouncedQuery(next)
        setPage(1)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery, debouncedQuery])

  const loadMetadata = async () => {
    try {
      const data = await fetchCatalogMetadata()
      setMetadata(data)
      // An empty result usually means a network/server error — don't pin it for an hour
      if (data.totalCount > 0) {
        setCachedCatalogMetadata(data)
      }
    } catch (e) {
      console.warn('Failed to load catalog metadata', e)
    }
  }

  useEffect(() => {
    if (!getCachedCatalogMetadata()) {
      loadMetadata()
    }
  }, [])

  const loadCollections = async () => {
    const list = await fetchCatalogCollections()
    setCollections(list)
    setCachedCatalogPage(COLLECTIONS_CACHE_KEY, list)
    return list
  }

  useEffect(() => {
    if (!getCachedCatalogPage(COLLECTIONS_CACHE_KEY)) {
      loadCollections()
    }
  }, [])

  // A tab deleted by the admin (or gone after a refresh) falls back to "all"
  if (selectedCollection !== 'all' && !activeCollection) {
    setSelectedCollection('all')
  }

  // Load a page (cache first). Page 1 replaces the list, later pages append ("Показать ещё").
  useEffect(() => {
    let isCancelled = false
    const filters = {
      page,
      pageSize: PAGE_SIZE,
      searchQuery: debouncedQuery,
      selectedAuthor,
      selectedTag,
      sortBy,
    }

    const apply = (result) => {
      setPoems((prev) => (page === 1 ? result.poems : [...prev, ...result.poems]))
      setTotalCount(result.totalCount)
    }

    // A tab is loaded whole once, then filtered and paged on the client
    const loadCollectionPage = async () => {
      const cacheKey = `collection_${selectedCollection}`
      let all = getCachedCatalogPage(cacheKey)
      if (!all) {
        setLoading(true)
        try {
          all = await fetchCollectionPoems(selectedCollection)
          setCachedCatalogPage(cacheKey, all)
        } catch (e) {
          console.warn('Failed to load collection', e)
          all = []
        }
      }
      if (isCancelled) return
      const filtered = filterCollectionPoems(all, filters)
      setPoems(filtered.slice(0, page * PAGE_SIZE))
      setTotalCount(filtered.length)
      setLoading(false)
    }

    const loadPage = async () => {
      if (selectedCollection !== 'all') {
        return loadCollectionPage()
      }
      const cacheKey = generateCatalogCacheKey(filters)
      const cached = getCachedCatalogPage(cacheKey)
      if (cached) {
        apply(cached)
        setLoading(false)
        return
      }

      setLoading(true)
      try {
        const result = await fetchCatalogPoems(filters)
        if (!isCancelled) {
          apply(result)
          // Don't cache empty pages: they may be a transient network error
          if (result.poems.length > 0) {
            setCachedCatalogPage(cacheKey, result)
          }
        }
      } finally {
        if (!isCancelled) {
          setLoading(false)
        }
      }
    }

    loadPage()

    return () => {
      isCancelled = true
    }
  }, [page, debouncedQuery, selectedAuthor, selectedTag, sortBy, selectedCollection, reloadKey])

  const handleRetry = () => {
    clearCatalogCache()
    loadMetadata()
    loadCollections()
    setPage(1)
    setReloadKey((k) => k + 1)
  }

  // After an admin change: drop caches so the edit shows up right away
  const handleAdminSaved = (message, newCollectionId) => {
    setPoemEditor(null)
    setCollectionEditor(null)
    setTagEditor(null)
    // Tag renamed or deleted: follow it or go back to all themes
    if (newCollectionId && typeof newCollectionId === 'object' && 'tag' in newCollectionId) {
      setSelectedTag(newCollectionId.tag || 'all')
      newCollectionId = undefined
    }
    onNotify(message)
    clearCatalogCache()
    loadMetadata()
    loadCollections().then(() => {
      if (typeof newCollectionId === 'number') setSelectedCollection(newCollectionId)
    })
    setPage(1)
    setReloadKey((k) => k + 1)
  }

  // Derive library presence from userPoems
  const userLibraryFingerprints = useMemo(() => {
    const textSet = new Set()
    const titleSet = new Set()

    for (const p of userPoems) {
      const textNorm = poemTextSignature(p.text)
      if (textNorm) textSet.add(textNorm)
      const titleNorm = normalizeTitleForMatch(p.title)
      if (titleNorm) titleSet.add(titleNorm)
    }

    return { textSet, titleSet }
  }, [userPoems])

  const checkIsAlreadyAdded = (poem) => {
    const textNorm = poemTextSignature(poem.text)
    if (textNorm && userLibraryFingerprints.textSet.has(textNorm)) {
      return true
    }
    const fullTitleNorm = normalizeTitleForMatch(`${poem.author} ${poem.title}`)
    return Boolean(fullTitleNorm && userLibraryFingerprints.titleSet.has(fullTitleNorm))
  }

  const toLibraryPoem = (poem) => ({
    title: `${poem.author} — ${poem.title}`,
    text: poem.text,
  })

  const hasActiveFilters = debouncedQuery !== '' || selectedAuthor !== 'all' || selectedTag !== 'all'
  const tabClass = (isActive) => clsx(
    "whitespace-nowrap h-10 px-4 rounded-full text-sm font-semibold transition-colors cursor-pointer shrink-0",
    isActive
      ? "bg-ink text-white dark:bg-ink-bright dark:text-zinc-900"
      : "bg-ink-soft/60 text-ink hover:bg-ink-soft dark:bg-ink-deep/60 dark:text-ink-bright dark:hover:bg-ink-deep"
  )
  const hasMore = poems.length < totalCount
  const isFirstPageLoading = loading && page === 1

  const resetFilters = () => {
    setSearchQuery('')
    setDebouncedQuery('')
    setSelectedAuthor('all')
    setSelectedTag('all')
  }

  const chipClass = (isActive) => clsx(
    "whitespace-nowrap h-9 px-3.5 rounded-xl text-sm font-medium transition-colors cursor-pointer shrink-0 border",
    isActive
      ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:border-zinc-100"
      : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-800 dark:hover:bg-zinc-800"
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="font-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
          Каталог
        </h2>
        {admin && (
          <button
            type="button"
            onClick={() => setPoemEditor({ poem: null })}
            className="flex items-center gap-1.5 h-10 px-3.5 rounded-xl text-sm font-semibold text-white bg-ink hover:bg-ink-hover cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Стих</span>
          </button>
        )}
      </div>

      {(collections.length > 0 || admin) && (
        <div className="flex items-center overflow-x-auto gap-2 hide-scrollbar -mx-4 px-4" role="tablist" aria-label="Вкладки каталога">
          <button
            type="button"
            role="tab"
            aria-selected={selectedCollection === 'all'}
            onClick={() => setSelectedCollection('all')}
            className={tabClass(selectedCollection === 'all')}
          >
            Все стихи
          </button>
          {collections.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={selectedCollection === c.id}
              onClick={() => setSelectedCollection(c.id)}
              className={tabClass(selectedCollection === c.id)}
            >
              {c.title}
            </button>
          ))}
          {admin && (
            <button
              type="button"
              onClick={() => setCollectionEditor({ collection: null })}
              aria-label="Новая вкладка"
              className="flex items-center gap-1 h-10 px-3.5 rounded-full text-sm font-medium border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              Вкладка
            </button>
          )}
        </div>
      )}

      {activeCollection && (activeCollection.description || admin) && (
        <div className="flex items-start justify-between gap-3 px-1 -mt-1">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{activeCollection.description}</p>
          {admin && (
            <button
              type="button"
              onClick={() => setCollectionEditor({ collection: activeCollection })}
              className="shrink-0 flex items-center gap-1.5 h-9 px-2.5 -mr-1 rounded-lg text-sm font-medium text-ink dark:text-ink-bright hover:bg-ink-soft dark:hover:bg-ink-deep cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              Вкладка
            </button>
          )}
        </div>
      )}

      {/* Search and filters */}
      <div className="flex flex-col gap-2.5">
        <div className="relative">
          <Search className="w-5 h-5 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            maxLength={100}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Автор, название или строчка"
            aria-label="Поиск по каталогу"
            className="w-full h-12 pl-11 pr-11 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-base focus:border-ink dark:focus:border-ink-bright outline-none transition-colors placeholder:text-zinc-500 dark:text-zinc-100"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
              aria-label="Очистить поиск"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setIsAuthorPickerOpen(true)}
            className={clsx(
              "flex-1 min-w-0 flex items-center justify-between gap-2 h-11 px-3.5 rounded-xl border text-sm cursor-pointer transition-colors",
              selectedAuthor !== 'all'
                ? "bg-ink-soft border-ink/30 text-ink dark:bg-ink-deep dark:border-ink-bright/30 dark:text-ink-bright font-semibold"
                : "bg-white border-zinc-200 text-zinc-800 hover:bg-zinc-50 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-800"
            )}
          >
            <span className="truncate">{selectedAuthor === 'all' ? 'Все авторы' : selectedAuthor}</span>
            <ChevronDown className="w-4 h-4 shrink-0 opacity-70" />
          </button>

          <div className="relative flex-1 min-w-0">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Сортировка"
              className="appearance-none w-full h-11 pl-3.5 pr-9 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm text-zinc-800 dark:text-zinc-200 outline-none cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors truncate"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-zinc-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {metadata.tags.length > 0 && (
          <div className="flex items-center overflow-x-auto gap-2 hide-scrollbar -mx-4 px-4" role="group" aria-label="Темы">
            <button type="button" onClick={() => setSelectedTag('all')} className={chipClass(selectedTag === 'all')}>
              Все темы
            </button>
            {metadata.tags.map((tag) => (
              <button key={tag} type="button" onClick={() => setSelectedTag(tag)} className={chipClass(selectedTag === tag)}>
                {tag}
              </button>
            ))}
          </div>
        )}

        {admin && selectedTag !== 'all' && (
          <div className="flex justify-end -mt-1">
            <button
              type="button"
              onClick={() => setTagEditor({ tag: selectedTag })}
              className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-sm font-medium text-ink dark:text-ink-bright hover:bg-ink-soft dark:hover:bg-ink-deep cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              Тема «{selectedTag}»
            </button>
          </div>
        )}

        {hasActiveFilters && !isFirstPageLoading && (
          <div className="flex items-center justify-between gap-2 px-1 text-sm">
            <span className="text-zinc-600 dark:text-zinc-400">
              Найдено {totalCount} {pluralRu(totalCount, ['стих', 'стиха', 'стихов'])}
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="h-9 px-2 -mr-2 rounded-lg text-ink dark:text-ink-bright font-medium hover:bg-ink-soft dark:hover:bg-ink-deep cursor-pointer"
            >
              Сбросить фильтры
            </button>
          </div>
        )}
      </div>

      {isFirstPageLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" aria-busy="true" aria-label="Загрузка">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 flex flex-col gap-2.5 animate-pulse"
            >
              <div className="h-3 bg-zinc-200 dark:bg-zinc-800 rounded w-1/3" />
              <div className="h-5 bg-zinc-200 dark:bg-zinc-800 rounded w-2/3" />
              <div className="h-3 bg-zinc-100 dark:bg-zinc-800/60 rounded w-5/6" />
            </div>
          ))}
        </div>
      ) : poems.length === 0 ? (
        <div className="text-center py-14 flex flex-col items-center gap-2 px-4">
          <BookOpen className="w-10 h-10 text-zinc-300 dark:text-zinc-700 mb-1" strokeWidth={1.5} />
          <p className="font-medium text-zinc-900 dark:text-zinc-100">
            {hasActiveFilters ? 'Ничего не нашлось' : activeCollection ? 'Во вкладке пока нет стихов' : 'Каталог не загрузился'}
          </p>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-xs">
            {hasActiveFilters
              ? 'Проверьте написание или уберите часть фильтров.'
              : activeCollection
                ? (admin ? 'Откройте стих через «Изменить» и отметьте эту вкладку.' : 'Загляните позже.')
                : 'Проверьте подключение к интернету и попробуйте ещё раз.'}
          </p>
          <button
            type="button"
            onClick={hasActiveFilters ? resetFilters : handleRetry}
            className="mt-3 flex items-center gap-2 h-11 px-4 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-200 rounded-xl text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            {hasActiveFilters ? (
              <span>Сбросить фильтры</span>
            ) : (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>Попробовать снова</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {poems.map((poem) => {
              const isAlreadyAdded = checkIsAlreadyAdded(poem)
              const firstLines = (poem.text || '').split('\n').filter(Boolean).slice(0, 2).join('\n')

              return (
                <li
                  key={poem.id}
                  className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 flex flex-col gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 truncate">{poem.author}</p>
                    <h3 className="font-serif text-lg font-semibold text-zinc-900 dark:text-zinc-100 leading-snug line-clamp-2">
                      {poem.title}
                    </h3>
                    <p className="mt-1 text-[15px] text-zinc-600 dark:text-zinc-400 line-clamp-2 leading-relaxed font-serif whitespace-pre-line">
                      {firstLines}
                    </p>
                  </div>

                  <div className="mt-auto flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPractice(toLibraryPoem(poem))}
                      className="flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl text-sm font-semibold text-ink dark:text-ink-bright bg-ink-soft dark:bg-ink-deep hover:brightness-95 dark:hover:brightness-125 transition cursor-pointer active:scale-95"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Учить</span>
                    </button>

                    {isAlreadyAdded ? (
                      <span className="flex items-center gap-1.5 h-10 px-2 text-sm text-zinc-600 dark:text-zinc-400">
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <span>В моих стихах</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onAddToLibrary(toLibraryPoem(poem))}
                        className="flex items-center justify-center gap-1.5 h-10 px-3 rounded-xl text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors active:scale-95"
                      >
                        <Plus className="w-4 h-4" />
                        <span>В мои стихи</span>
                      </button>
                    )}

                    {admin && (
                      <button
                        type="button"
                        onClick={() => setPoemEditor({ poem })}
                        aria-label={`Изменить «${poem.title}»`}
                        className="ml-auto flex items-center justify-center w-10 h-10 rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>

          <div className="flex flex-col items-center gap-2 pt-2">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Показано {poems.length} из {totalCount}
            </p>
            {hasMore && (
              <button
                type="button"
                onClick={() => setPage((p) => p + 1)}
                disabled={loading}
                className="flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer disabled:cursor-wait"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{loading ? 'Загружаем…' : 'Показать ещё'}</span>
              </button>
            )}
          </div>
        </>
      )}

      {admin && poemEditor && (
        <PoemEditor
          poem={poemEditor.poem}
          collections={collections}
          allTags={metadata.tags}
          defaultCollectionId={poemEditor.poem ? null : activeCollection?.id}
          defaultTag={selectedTag !== 'all' ? selectedTag : null}
          getClient={admin.getClient}
          onClose={() => setPoemEditor(null)}
          onSaved={handleAdminSaved}
        />
      )}

      {admin && collectionEditor && (
        <CollectionEditor
          collection={collectionEditor.collection}
          collections={collections}
          getClient={admin.getClient}
          onClose={() => setCollectionEditor(null)}
          onSaved={handleAdminSaved}
        />
      )}

      {admin && tagEditor && (
        <TagEditor
          tag={tagEditor.tag}
          getClient={admin.getClient}
          onClose={() => setTagEditor(null)}
          onSaved={handleAdminSaved}
        />
      )}

      {isAuthorPickerOpen && (
        <AuthorPicker
          authors={metadata.sortedAuthors}
          counts={metadata.counts}
          totalCount={metadata.totalCount}
          selected={selectedAuthor}
          onSelect={(author) => {
            setSelectedAuthor(author)
            setIsAuthorPickerOpen(false)
          }}
          onClose={() => setIsAuthorPickerOpen(false)}
        />
      )}
    </div>
  )
}
