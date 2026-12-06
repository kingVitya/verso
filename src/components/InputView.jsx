import { useState, useRef } from 'react'
import { createWorker } from 'tesseract.js'
import { Camera, Loader2, Play, Link2, Check, AlertCircle, BookOpen, ArrowLeft } from 'lucide-react'
import clsx from 'clsx'
import { parseAndFetchPoem } from '../lib/shareParser'
import { MAX_TITLE_LENGTH, MAX_TEXT_LENGTH } from '../hooks/useLibrary'

const MAX_IMAGE_FILE_BYTES = 15 * 1024 * 1024

const preprocessImage = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        const MAX_DIM = 2500
        let width = img.width
        let height = img.height
        
        if (width > height && width > MAX_DIM) {
          height = Math.round((height * MAX_DIM) / width)
          width = MAX_DIM
        } else if (height > MAX_DIM) {
          width = Math.round((width * MAX_DIM) / height)
          height = MAX_DIM
        }
        
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, width, height)
        
        // Apply Grayscale and Contrast to improve OCR on skewed/shadowed photos
        const imgData = ctx.getImageData(0, 0, width, height)
        const data = imgData.data
        const contrast = 70 // High contrast
        const factor = (259 * (contrast + 255)) / (255 * (259 - contrast))
        
        for (let i = 0; i < data.length; i += 4) {
           const avg = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
           const c = Math.min(255, Math.max(0, factor * (avg - 128) + 128))
           data[i] = c
           data[i+1] = c
           data[i+2] = c
        }
        ctx.putImageData(imgData, 0, 0)
        
        resolve(canvas.toDataURL('image/jpeg', 0.9))
      }
      img.onerror = reject
      img.src = e.target.result
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

const OCR_STAGES = {
  'loading tesseract core': 'Готовим распознавание',
  'initializing tesseract': 'Готовим распознавание',
  'loading language traineddata': 'Загружаем русский словарь',
  'initializing api': 'Готовим распознавание',
  'recognizing text': 'Распознаём текст',
}

export default function InputView({ 
  initialText = '', 
  initialTitle = '', 
  isEditing = false,
  onSave, 
  onCancel, 
  onSelectFromCatalog
}) {
  const [text, setText] = useState(initialText)
  const [title, setTitle] = useState(initialTitle)
  const fileInputRef = useRef(null)

  // OCR state
  const [ocr, setOcr] = useState(null) // { label, progress } while running
  const [ocrError, setOcrError] = useState('')
  const loading = ocr !== null

  // Link import state
  const [showLinkForm, setShowLinkForm] = useState(false)
  const [linkInput, setLinkInput] = useState('')
  const [loadingLink, setLoadingLink] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [linkSuccess, setLinkSuccess] = useState('')

  const isDirty = text !== initialText || title !== initialTitle

  const handleBack = () => {
    if (isDirty && text.trim() && !window.confirm('Выйти без сохранения? Введённый текст пропадёт.')) {
      return
    }
    onCancel()
  }

  const handleImportFromLink = async (e) => {
    if (e) e.preventDefault()
    if (!linkInput.trim() || loadingLink) return

    setLoadingLink(true)
    setLinkError('')
    setLinkSuccess('')

    try {
      const data = await parseAndFetchPoem(linkInput)
      const cleanText = (data.text || '').slice(0, MAX_TEXT_LENGTH)
      const cleanTitle = (data.title || '').slice(0, MAX_TITLE_LENGTH)
      setText(cleanText)
      if (cleanTitle) {
        setTitle(cleanTitle)
      }
      setLinkSuccess(`Стих ${cleanTitle ? `«${cleanTitle}» ` : ''}загружен. Проверьте текст и сохраните.`)
      setLinkInput('')
    } catch (err) {
      setLinkError(err.message || 'Не удалось загрузить стих по этой ссылке')
    } finally {
      setLoadingLink(false)
    }
  }

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.type && !file.type.startsWith('image/')) {
      setOcrError('Выберите файл изображения.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    if (file.size > MAX_IMAGE_FILE_BYTES) {
      setOcrError('Фото слишком большое (максимум 15 МБ).')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    setOcr({ label: 'Готовим фото', progress: 0 })
    setOcrError('')
    let worker = null
    try {
      const processedImage = await preprocessImage(file)
      
      worker = await createWorker('rus', 1, {
        workerPath: '/tesseract/worker.min.js',
        corePath: '/tesseract',
        workerBlobURL: false,
        langPath: 'https://tessdata.projectnaptha.com/4.0.0_best',
        logger: (m) => {
          const label = OCR_STAGES[m.status]
          if (label) {
            setOcr({ label, progress: Math.round((m.progress || 0) * 100) })
          }
        },
      })
      
      await worker.setParameters({
        tessedit_pageseg_mode: '1',
      })

      const { data } = await worker.recognize(processedImage)
      const recognized = data.text ? data.text.trim() : ''
      if (!recognized) {
        setOcrError('Текст на фото не найден. Снимите страницу ближе и при хорошем свете.')
      }
      setText(prev => {
        const combined = prev ? prev + '\n\n' + recognized : recognized
        return combined.slice(0, MAX_TEXT_LENGTH)
      })
    } catch (error) {
      console.error(error)
      setOcrError('Не удалось распознать фото. Проверьте интернет и попробуйте ещё раз.')
    } finally {
      if (worker) {
        try {
          await worker.terminate()
        } catch (termErr) {
          console.warn('Worker terminate error', termErr)
        }
      }
      setOcr(null)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const sourceButtonClass = "flex-1 min-w-0 flex flex-col items-center justify-center gap-1.5 h-[4.5rem] px-2 rounded-2xl text-xs font-medium border transition-colors cursor-pointer active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
  const sourceIdle = "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"
  const sourceActive = "bg-ink-soft dark:bg-ink-deep border-ink/30 dark:border-ink-bright/30 text-ink dark:text-ink-bright"

  return (
    <>
      <div className="flex flex-col gap-5 pb-28">
        <div className="flex items-center gap-2 -ml-2">
          <button 
            type="button"
            onClick={handleBack}
            aria-label="Назад"
            className="w-10 h-10 rounded-xl text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer flex items-center justify-center"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
            {isEditing ? 'Изменить стих' : 'Новый стих'}
          </h2>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="poem-title" className="text-sm font-medium text-zinc-700 dark:text-zinc-300 ml-1 flex justify-between">
            <span>Название <span className="font-normal text-zinc-500">(можно не заполнять)</span></span>
            {title.length > 100 && (
              <span className="text-xs text-zinc-500 tabular-nums">
                {title.length}/{MAX_TITLE_LENGTH}
              </span>
            )}
          </label>
          <input
            id="poem-title"
            value={title}
            maxLength={MAX_TITLE_LENGTH}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Пушкин — Зимнее утро"
            className="w-full h-12 px-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 focus:border-ink dark:focus:border-ink-bright transition-colors text-base placeholder:text-zinc-500 dark:text-zinc-100 outline-none"
            disabled={loading}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="poem-text" className="text-sm font-medium text-zinc-700 dark:text-zinc-300 ml-1 flex justify-between">
            <span>Текст стиха</span>
            {text.length > 20000 && (
              <span className="text-xs text-zinc-500 tabular-nums">
                {text.length}/{MAX_TEXT_LENGTH}
              </span>
            )}
          </label>
          <textarea
            id="poem-text"
            value={text}
            maxLength={MAX_TEXT_LENGTH}
            onChange={(e) => setText(e.target.value)}
            placeholder={'Вставьте текст сюда.\nПустая строка между строфами разделит стих на части.'}
            className="w-full h-[34vh] min-h-[220px] p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 focus:border-ink dark:focus:border-ink-bright resize-none transition-colors text-[17px] leading-relaxed font-serif placeholder:font-sans placeholder:text-[15px] placeholder:text-zinc-500 dark:text-zinc-100"
            disabled={loading}
          />
        </div>

        <div className="flex flex-col gap-2.5">
          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300 ml-1">Или возьмите текст отсюда</p>

          <input 
            type="file" 
            accept="image/*" 
            capture="environment" 
            className="hidden" 
            ref={fileInputRef}
            onChange={handleImageUpload}
          />

          <div className="flex gap-2">
            {onSelectFromCatalog && (
              <button type="button" onClick={onSelectFromCatalog} className={clsx(sourceButtonClass, sourceIdle)} disabled={loading}>
                <BookOpen className="w-5 h-5" />
                <span>Каталог</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className={clsx(sourceButtonClass, loading ? sourceActive : sourceIdle)}
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Camera className="w-5 h-5" />}
              <span>Фото страницы</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLinkForm((v) => !v)}
              aria-expanded={showLinkForm}
              disabled={loading}
              className={clsx(sourceButtonClass, showLinkForm ? sourceActive : sourceIdle)}
            >
              <Link2 className="w-5 h-5" />
              <span>По ссылке</span>
            </button>
          </div>

          {ocr && (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 p-3.5 flex flex-col gap-2" role="status">
              <div className="flex justify-between text-sm">
                <span className="text-zinc-800 dark:text-zinc-200">{ocr.label}…</span>
                <span className="text-zinc-500 tabular-nums">{ocr.progress}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                <div className="h-full bg-ink dark:bg-ink-bright transition-[width] duration-300" style={{ width: `${ocr.progress}%` }} />
              </div>
              <p className="text-xs text-zinc-500">Первый раз загрузка словаря занимает до минуты.</p>
            </div>
          )}

          {ocrError && (
            <div className="flex items-start gap-2 text-sm text-red-600 dark:text-red-400" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{ocrError}</span>
            </div>
          )}

          {showLinkForm && (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 p-3.5 flex flex-col gap-2.5">
              <form onSubmit={handleImportFromLink} className="flex gap-2">
                <input 
                  type="text"
                  value={linkInput}
                  autoFocus
                  onChange={(e) => {
                    setLinkInput(e.target.value)
                    setLinkError('')
                    setLinkSuccess('')
                  }}
                  placeholder="Ссылка на стих из Verso"
                  aria-label="Ссылка на стих"
                  disabled={loadingLink}
                  className="flex-1 min-w-0 px-3.5 h-11 rounded-xl bg-zinc-50 dark:bg-zinc-800/70 border border-zinc-200 dark:border-zinc-700/80 text-[15px] focus:border-ink dark:focus:border-ink-bright outline-none transition-colors placeholder:text-zinc-500 dark:text-zinc-100"
                />
                <button
                  type="submit"
                  disabled={loadingLink || !linkInput.trim()}
                  className="h-11 px-4 rounded-xl font-semibold text-sm text-white bg-ink hover:bg-ink-hover disabled:bg-zinc-200 disabled:text-zinc-500 dark:disabled:bg-zinc-800 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {loadingLink && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Загрузить</span>
                </button>
              </form>

              {linkError && (
                <div className="flex items-start gap-1.5 text-sm text-red-600 dark:text-red-400" role="alert">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{linkError}</span>
                </div>
              )}

              {linkSuccess && (
                <div className="flex items-start gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
                  <Check className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{linkSuccess}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="fixed bottom-0 left-0 right-0 p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border-t border-zinc-200/80 dark:border-zinc-800 z-30 flex justify-center">
        <button
          type="button"
          onClick={() => onSave({ text, title })}
          disabled={loading || !text.trim()}
          className="flex items-center justify-center gap-2 w-full max-w-md h-12 px-6 rounded-2xl font-semibold text-[15px] transition-colors active:scale-[0.98] cursor-pointer text-white bg-ink hover:bg-ink-hover disabled:bg-zinc-200 disabled:text-zinc-500 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500 disabled:cursor-not-allowed"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>{isEditing ? 'Сохранить и учить' : 'Сохранить и начать учить'}</span>
        </button>
      </div>
    </>
  )
}
