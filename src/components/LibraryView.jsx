import { useState } from 'react'
import {
  Plus,
  BookOpen,
  Share2,
  Trash2,
  Pencil,
  Loader2,
  X,
  Copy,
  Check,
  Play,
  MoreHorizontal,
  Download,
} from 'lucide-react'
import clsx from 'clsx'
import LZString from 'lz-string'
import { sharePoemToSupabase } from '../lib/supabase'
import { MAX_COMPRESSED_LENGTH } from '../lib/shareParser'
import { copyToClipboard } from '../lib/clipboard'
import { pluralRu, relativeDayRu } from '../lib/format'

function practiceSummary(poem) {
  const count = poem.practiceCount || 0
  if (count === 0) return 'Ещё не повторяли'
  const times = `${count} ${pluralRu(count, ['повтор', 'повтора', 'повторов'])}`
  const when = relativeDayRu(poem.lastPracticedAt)
  return when ? `${times}, последний ${when}` : times
}

export default function LibraryView({
  poems = [],
  onOpen,
  onAdd,
  onEdit,
  onDelete,
  onBrowseCatalog,
  onNotify = () => {},
  showBackupReminder = false,
  onBackupNow = () => {},
  onDismissBackup = () => {},
  accessToken = null,
}) {
  const [menuPoemId, setMenuPoemId] = useState(null)
  const [sharingPoemId, setSharingPoemId] = useState(null)
  const [sharePoemModal, setSharePoemModal] = useState(null)

  const handleSharePoem = async (poem) => {
    setMenuPoemId(null)
    if (sharingPoemId) return
    setSharingPoemId(poem.id)

    let shareUrl = ''
    let usedOfflineFallback = false
    try {
      const shortId = await sharePoemToSupabase(poem.text, poem.title, accessToken)
      shareUrl = `${window.location.origin}${window.location.pathname}?p=${shortId}`
    } catch (err) {
      console.warn('Supabase share error, falling back to local compression:', err)
      const payload = JSON.stringify({
        title: poem.title || '',
        text: poem.text
      })
      const compressed = LZString.compressToEncodedURIComponent(payload)
      if (compressed.length > MAX_COMPRESSED_LENGTH) {
        onNotify('Не удалось создать ссылку: нет связи с сервером, а стих слишком длинный для автономной ссылки')
        setSharingPoemId(null)
        return
      }
      // Put compressed payload in URL fragment (#share=...) so poem text is never sent to server/CDN logs
      shareUrl = `${window.location.origin}${window.location.pathname}#share=${compressed}`
      usedOfflineFallback = true
    }

    const wasCopied = await copyToClipboard(shareUrl)
    if (wasCopied) {
      onNotify(
        usedOfflineFallback
          ? 'Нет связи с сервером: скопирована автономная ссылка (текст внутри ссылки)'
          : 'Ссылка скопирована'
      )
    } else {
      // Safari blocks clipboard writes after an await (the tap "expires").
      // Show the link so the user can copy/share it with a fresh tap.
      setSharePoemModal({ poem, url: shareUrl, copied: false, isOfflineFallback: usedOfflineFallback })
    }
    setSharingPoemId(null)
  }

  const handleModalCopy = async () => {
    if (!sharePoemModal) return
    const ok = await copyToClipboard(sharePoemModal.url)
    setSharePoemModal((prev) => (prev ? { ...prev, copied: ok } : prev))
  }

  const handleModalNativeShare = async () => {
    if (!sharePoemModal) return
    try {
      await navigator.share({
        title: sharePoemModal.poem.title || 'Стих',
        url: sharePoemModal.url,
      })
      setSharePoemModal(null)
    } catch {
      // User cancelled the share sheet — keep the modal open
    }
  }

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  if (poems.length === 0) {
    return (
      <div className="text-center mt-12 flex flex-col items-center px-4">
        <BookOpen className="w-12 h-12 mb-5 text-zinc-300 dark:text-zinc-700" strokeWidth={1.5} />
        <h2 className="font-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
          Здесь будут ваши стихи
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-2 mb-6 max-w-xs">
          Вставьте текст, сфотографируйте страницу или возьмите стих из каталога.
        </p>
        <div className="flex flex-col gap-2.5 w-full max-w-xs">
          <button
            type="button"
            onClick={() => onAdd()}
            className="flex items-center justify-center gap-2 h-12 rounded-2xl font-semibold text-[15px] text-white bg-ink hover:bg-ink-hover transition-colors active:scale-[0.98] cursor-pointer"
          >
            <Plus className="w-5 h-5" />
            <span>Добавить стих</span>
          </button>
          {onBrowseCatalog && (
            <button
              type="button"
              onClick={onBrowseCatalog}
              className="flex items-center justify-center gap-2 h-12 rounded-2xl font-medium text-[15px] text-zinc-800 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors active:scale-[0.98] cursor-pointer"
            >
              <BookOpen className="w-5 h-5" />
              <span>Открыть каталог</span>
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 className="font-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-100 leading-tight">
            Мои стихи
          </h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
            {poems.length} {pluralRu(poems.length, ['стих', 'стиха', 'стихов'])}
          </p>
        </div>
        <button
          id="btn-add-poem"
          type="button"
          onClick={() => onAdd()}
          className="shrink-0 whitespace-nowrap flex items-center gap-1.5 h-10 px-4 rounded-xl font-semibold text-sm text-white bg-ink hover:bg-ink-hover transition-colors active:scale-95 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Добавить</span>
        </button>
      </div>

      {showBackupReminder && (
        <div className="rounded-2xl border border-ink/20 bg-ink-soft dark:bg-ink-deep dark:border-ink-bright/20 p-4 flex flex-col gap-3">
          <div>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Сохраните копию библиотеки
            </p>
            <p className="text-sm text-zinc-700 dark:text-zinc-300 mt-1">
              Стихи хранятся только в этом браузере. Если очистить его данные или долго не заходить, они могут пропасть.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onBackupNow}
              className="flex items-center gap-1.5 h-10 px-4 rounded-xl text-sm font-semibold text-white bg-ink hover:bg-ink-hover cursor-pointer active:scale-95 transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Скачать копию</span>
            </button>
            <button
              type="button"
              onClick={onDismissBackup}
              className="h-10 px-4 rounded-xl text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-white/60 dark:hover:bg-white/5 cursor-pointer"
            >
              Позже
            </button>
          </div>
        </div>
      )}

      <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {poems.map((poem) => {
          const isMenuOpen = menuPoemId === poem.id
          const isSharing = sharingPoemId === poem.id
          return (
            <li
              key={poem.id}
              className="relative bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl flex flex-col hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors"
            >
              <button
                type="button"
                onClick={() => onOpen(poem)}
                className="text-left p-4 pb-3 flex flex-col gap-1.5 cursor-pointer rounded-t-2xl"
              >
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 leading-snug pr-8">
                  {poem.title || 'Без названия'}
                </h3>
                <p className="text-[15px] text-zinc-600 dark:text-zinc-400 line-clamp-2 leading-relaxed font-serif whitespace-pre-line">
                  {poem.text}
                </p>
              </button>

              <div className="mt-auto px-4 pb-3 flex items-center justify-between gap-3">
                <span className={clsx(
                  "text-xs truncate",
                  poem.practiceCount ? "text-zinc-600 dark:text-zinc-400" : "text-zinc-500 dark:text-zinc-500"
                )}>
                  {practiceSummary(poem)}
                </span>
                <button
                  type="button"
                  onClick={() => onOpen(poem)}
                  className="shrink-0 flex items-center gap-1.5 h-10 px-4 rounded-xl text-sm font-semibold text-ink dark:text-ink-bright bg-ink-soft dark:bg-ink-deep hover:brightness-95 dark:hover:brightness-125 transition cursor-pointer active:scale-95"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Учить</span>
                </button>
              </div>

              {/* Secondary actions live in a menu, away from the main tap area */}
              <button
                type="button"
                onClick={() => setMenuPoemId(isMenuOpen ? null : poem.id)}
                aria-label="Действия со стихом"
                aria-expanded={isMenuOpen}
                className="absolute top-2 right-2 w-10 h-10 flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                {isSharing ? <Loader2 className="w-5 h-5 animate-spin" /> : <MoreHorizontal className="w-5 h-5" />}
              </button>

              {isMenuOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setMenuPoemId(null)} aria-hidden="true" />
                  <div
                    role="menu"
                    className="absolute top-12 right-2 z-30 w-60 p-1.5 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuPoemId(null)
                        onEdit(poem)
                      }}
                      className="w-full flex items-center gap-3 h-11 px-3 rounded-xl text-left whitespace-nowrap text-sm text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                      <span>Изменить</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleSharePoem(poem)}
                      className="w-full flex items-center gap-3 h-11 px-3 rounded-xl text-left whitespace-nowrap text-sm text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Share2 className="w-4 h-4" />
                      <span>Поделиться ссылкой</span>
                    </button>
                    <div className="my-1 h-px bg-zinc-100 dark:bg-zinc-800" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuPoemId(null)
                        onDelete(poem)
                      }}
                      className="w-full flex items-center gap-3 h-11 px-3 rounded-xl text-left whitespace-nowrap text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Удалить</span>
                    </button>
                  </div>
                </>
              )}
            </li>
          )
        })}
      </ul>

      {sharePoemModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4"
          onClick={() => setSharePoemModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Ссылка на стих"
            className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 flex flex-col gap-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">Ссылка на стих</h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 truncate">
                  {sharePoemModal.poem.title || 'Без названия'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSharePoemModal(null)}
                className="w-10 h-10 -m-2 flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                aria-label="Закрыть"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <input
              type="text"
              readOnly
              value={sharePoemModal.url}
              onFocus={(e) => e.target.select()}
              className="w-full px-3.5 h-11 rounded-xl bg-zinc-50 dark:bg-zinc-800/70 border border-zinc-200 dark:border-zinc-700/80 text-sm text-zinc-800 dark:text-zinc-100 outline-none"
            />
            {sharePoemModal.isOfflineFallback && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 -mt-2">
                Сервер недоступен — создана автономная ссылка (текст передаётся в адресе).
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleModalCopy}
                className="flex-1 flex items-center justify-center gap-2 h-11 px-4 rounded-xl font-semibold text-sm text-white bg-ink hover:bg-ink-hover transition-colors active:scale-[0.98] cursor-pointer"
              >
                {sharePoemModal.copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{sharePoemModal.copied ? 'Скопировано' : 'Скопировать'}</span>
              </button>
              {canNativeShare && (
                <button
                  type="button"
                  onClick={handleModalNativeShare}
                  className="flex items-center justify-center gap-2 h-11 px-4 rounded-xl font-medium text-sm bg-zinc-100 hover:bg-zinc-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 transition-colors active:scale-[0.98] cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Отправить</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
