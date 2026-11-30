import { useState } from 'react'
import { 
  Plus, 
  BookOpen, 
  Share2, 
  Trash2, 
  Edit, 
  Loader2, 
  X,
  Copy,
  Check
} from 'lucide-react'
import LZString from 'lz-string'
import { sharePoemToSupabase } from '../lib/supabase'
import { copyToClipboard } from '../lib/clipboard'

export default function LibraryView({ 
  poems = [], 
  onOpen, 
  onAdd, 
  onEdit, 
  onDelete 
}) {
  const [copiedId, setCopiedId] = useState(null)
  const [sharingPoemId, setSharingPoemId] = useState(null)
  const [sharePoemModal, setSharePoemModal] = useState(null)

  const handleSharePoem = async (e, poem) => {
    e.stopPropagation()
    if (sharingPoemId) return
    setSharingPoemId(poem.id)

    let shareUrl = ''
    try {
      const shortId = await sharePoemToSupabase(poem.text, poem.title)
      shareUrl = `${window.location.origin}${window.location.pathname}?p=${shortId}`
    } catch (err) {
      console.warn('Supabase share error, falling back to local compression:', err)
      const payload = JSON.stringify({
        title: poem.title || '',
        text: poem.text
      })
      const compressed = LZString.compressToEncodedURIComponent(payload)
      shareUrl = `${window.location.origin}${window.location.pathname}?share=${compressed}`
    }

    const wasCopied = await copyToClipboard(shareUrl)
    if (wasCopied) {
      setCopiedId(poem.id)
      setTimeout(() => setCopiedId(null), 2500)
    } else {
      // Safari blocks clipboard writes after an await (the tap "expires").
      // Show the link so the user can copy/share it with a fresh tap.
      setSharePoemModal({ poem, url: shareUrl, copied: false })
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

  const handleDeletePoem = (e, id) => {
    e.stopPropagation()
    if (window.confirm('Точно удалить этот стих?')) {
      onDelete(id)
    }
  }

  const handleEditPoem = (e, poem) => {
    e.stopPropagation()
    onEdit(poem)
  }

  return (
    <div className="flex flex-col gap-5 animate-in fade-in duration-300">
      


      {/* Header Actions */}
      {poems.length > 0 && (
        <div className="flex items-center justify-between px-1 mb-1">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">Ваша библиотека</h2>
            <span className="text-xs font-medium text-zinc-500 bg-zinc-100 dark:bg-zinc-800 px-2.5 py-0.5 rounded-full">
              {poems.length} {poems.length === 1 ? 'стих' : (poems.length >= 2 && poems.length <= 4) ? 'стиха' : 'стихов'}
            </span>
          </div>
          <button
            id="btn-add-poem"
            type="button"
            onClick={() => onAdd()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-medium text-xs sm:text-sm text-white bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white shadow-sm transition-all active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Добавить стих</span>
          </button>
        </div>
      )}

      {/* Main Poems Grid / Empty States */}
      {poems.length === 0 ? (
        <div className="text-center text-zinc-500 dark:text-zinc-400 mt-10 flex flex-col items-center">
          <BookOpen className="w-12 h-12 mx-auto mb-4 opacity-20" />
          <p className="font-medium text-zinc-800 dark:text-zinc-200">Ваша библиотека пуста.</p>
          <p className="text-sm mt-1 mb-5">Добавьте первый стих, чтобы начать заучивание!</p>
          <button
            type="button"
            onClick={() => onAdd()}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-medium text-sm text-white bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white shadow-sm transition-all active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Добавить стих</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {poems.map((poem) => (
            <div 
              key={poem.id}
              onClick={() => onOpen(poem)}
              className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 flex flex-col gap-3 cursor-pointer hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors shadow-sm group relative"
            >
              <div className="flex justify-between items-start gap-2">
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 leading-snug">
                  {poem.title || 'Без названия'}
                </h3>
              </div>
              
              <p className="text-sm text-zinc-500 dark:text-zinc-400 line-clamp-3 leading-relaxed font-serif whitespace-pre-line">
                {poem.text}
              </p>

              <div className="mt-auto pt-3.5 flex items-center justify-end border-t border-zinc-100 dark:border-zinc-800/50">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => handleEditPoem(e, poem)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                    title="Редактировать"
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => handleSharePoem(e, poem)}
                    disabled={sharingPoemId === poem.id}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors relative cursor-pointer active:scale-90"
                    title="Поделиться стихом"
                  >
                    {sharingPoemId === poem.id ? (
                      <Loader2 className="w-4 h-4 animate-spin text-zinc-600 dark:text-zinc-300" />
                    ) : (
                      <Share2 className="w-4 h-4" />
                    )}
                    {copiedId === poem.id && (
                      <span className="absolute -top-8 left-1/2 -translate-x-1/2 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[10px] font-medium px-2.5 py-1 rounded-lg shadow whitespace-nowrap z-10 animate-in fade-in zoom-in-95">
                        Скопировано!
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => handleDeletePoem(e, poem.id)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                    title="Удалить"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {sharePoemModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4 animate-in fade-in duration-200"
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
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {sharePoemModal.poem.title || 'Без названия'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSharePoemModal(null)}
                className="p-1.5 -m-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              readOnly
              value={sharePoemModal.url}
              onFocus={(e) => e.target.select()}
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/70 border border-zinc-200 dark:border-zinc-700/80 text-sm text-zinc-800 dark:text-zinc-100 outline-none"
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleModalCopy}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl font-medium text-sm text-white bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white transition-all active:scale-[0.98] cursor-pointer"
              >
                {sharePoemModal.copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{sharePoemModal.copied ? 'Скопировано!' : 'Скопировать'}</span>
              </button>
              {canNativeShare && (
                <button
                  type="button"
                  onClick={handleModalNativeShare}
                  className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl font-medium text-sm bg-zinc-100 hover:bg-zinc-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 transition-all active:scale-[0.98] cursor-pointer"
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
