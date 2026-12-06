import { useState, useRef } from 'react'
import {
  Sun,
  Moon,
  Monitor,
  Check,
  Download,
  Upload,
  AlertCircle,
} from 'lucide-react'
import clsx from 'clsx'
import { pluralRu } from '../lib/format'
import { MAX_IMPORT_FILE_BYTES } from '../hooks/useLibrary'
import AccountSection from './AccountSection'

const THEME_OPTIONS = [
  { id: 'light', label: 'Светлая', icon: Sun },
  { id: 'dark', label: 'Тёмная', icon: Moon },
  { id: 'system', label: 'Авто', icon: Monitor },
]

const REVEAL_OPTIONS = [
  { value: 2, label: '2 с' },
  { value: 3, label: '3 с' },
  { value: 5, label: '5 с' },
  { value: 10, label: '10 с' },
  { value: 0, label: '∞', ariaLabel: 'Пока не нажму снова' },
]

const FONT_OPTIONS = [14, 16, 18, 20, 22]

function Section({ title, description, children }) {
  return (
    <section className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5">
      <div>
        <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
        {description && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">{description}</p>
        )}
      </div>
      {children}
    </section>
  )
}

function Segmented({ options, value, onChange, label, renderOption }) {
  return (
    <div className="flex p-1 gap-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl" role="radiogroup" aria-label={label}>
      {options.map((opt) => {
        const isActive = opt.value === value
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={isActive}
            aria-label={opt.ariaLabel}
            onClick={() => onChange(opt.value)}
            className={clsx(
              "flex-1 min-w-0 flex items-center justify-center gap-1.5 h-10 px-1.5 rounded-lg text-sm transition-colors cursor-pointer",
              isActive
                ? "bg-white text-zinc-900 font-semibold shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-700 dark:text-white dark:ring-zinc-600"
                : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            )}
          >
            {renderOption ? renderOption(opt, isActive) : <span className="truncate">{opt.label}</span>}
          </button>
        )
      })}
    </div>
  )
}

export default function ProfileView({
  theme,
  setTheme,
  poemsCount = 0,
  revealDuration = 5,
  setRevealDuration = () => {},
  fontSize = 18,
  setFontSize = () => {},
  wrapLines = true,
  setWrapLines = () => {},
  onExport = () => {},
  onImport = () => {},
  account = null,
  onOpenAdmin = () => {},
}) {
  const [backupMessage, setBackupMessage] = useState(null)
  const fileInputRef = useRef(null)
  const messageTimerRef = useRef(null)

  const showMessage = (message, duration = 4000) => {
    clearTimeout(messageTimerRef.current)
    setBackupMessage(message)
    messageTimerRef.current = setTimeout(() => setBackupMessage(null), duration)
  }

  const handleExport = () => {
    const ok = onExport()
    showMessage(ok
      ? { type: 'success', text: 'Копия скачана. Храните файл там, где не потеряете.' }
      : { type: 'info', text: 'Пока нечего сохранять: добавьте хотя бы один стих.' })
  }

  const handleFileChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      showMessage({ type: 'error', text: 'Файл слишком большой (максимум 5 МБ)' }, 6000)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      return
    }

    const reader = new FileReader()
    reader.onload = (event) => {
      try {
        const result = onImport(event.target.result)
        const added = `${result.importedCount} ${pluralRu(result.importedCount, ['стих', 'стиха', 'стихов'])}`
        showMessage({
          type: 'success',
          text: result.skippedCount
            ? `Добавлено ${added}. Уже были в библиотеке: ${result.skippedCount}.`
            : `Добавлено ${added}.`
        }, 6000)
      } catch (err) {
        showMessage({ type: 'error', text: err.message || 'Не удалось загрузить копию' }, 6000)
      } finally {
        if (fileInputRef.current) {
          fileInputRef.current.value = ''
        }
      }
    }
    reader.onerror = () => {
      showMessage({ type: 'error', text: 'Не удалось прочитать файл' }, 6000)
    }
    reader.readAsText(file)
  }

  // Older saved sizes (e.g. 15) still show which preset is closest
  const closestFont = FONT_OPTIONS.reduce((best, s) => (Math.abs(s - fontSize) < Math.abs(best - fontSize) ? s : best), FONT_OPTIONS[0])

  return (
    <div className="flex flex-col gap-3 max-w-2xl mx-auto">
      <h2 className="font-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-100 px-1 mb-1">
        Настройки
      </h2>

      <Section title="Тема" description={theme === 'system' ? 'Светлая днём или тёмная — как настроено на устройстве.' : undefined}>
        <Segmented
          label="Тема"
          value={theme}
          onChange={setTheme}
          options={THEME_OPTIONS.map((o) => ({ ...o, value: o.id }))}
          renderOption={(opt) => {
            const Icon = opt.icon
            return (
              <>
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{opt.label}</span>
              </>
            )
          }}
        />
      </Section>

      <Section
        title="Подсмотренное слово"
        description={revealDuration === 0
          ? 'Слово остаётся видимым, пока вы не нажмёте на него снова.'
          : `Слово снова скроется через ${revealDuration} с.`}
      >
        <Segmented label="Сколько показывать слово" value={revealDuration} onChange={setRevealDuration} options={REVEAL_OPTIONS} />
      </Section>

      <Section title="Текст стихов">
        <Segmented
          label="Размер текста"
          value={closestFont}
          onChange={setFontSize}
          options={FONT_OPTIONS.map((s) => ({ value: s, label: `Размер ${s}` }))}
          renderOption={(opt) => (
            <span className="font-serif leading-none" style={{ fontSize: `${opt.value}px` }} aria-label={opt.label}>
              Аа
            </span>
          )}
        />

        <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
          <span>
            <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">Переносить длинные строки</span>
            <span className="block text-sm text-zinc-600 dark:text-zinc-400">
              {wrapLines ? 'Строка не помещается — переносится ниже' : 'Каждая строка целиком, листайте вбок'}
            </span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={wrapLines}
            onClick={() => setWrapLines(prev => !prev)}
            className={clsx(
              "relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full transition-colors",
              wrapLines ? "bg-ink dark:bg-ink-bright" : "bg-zinc-300 dark:bg-zinc-700"
            )}
          >
            <span
              className={clsx(
                "pointer-events-none absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform",
                wrapLines ? "translate-x-5" : "translate-x-0"
              )}
            />
          </button>
        </label>

        <div className="p-4 bg-zinc-50 dark:bg-zinc-800/40 rounded-xl overflow-x-auto">
          <div
            className="font-serif text-zinc-900 dark:text-zinc-100"
            style={{
              whiteSpace: wrapLines ? 'pre-wrap' : 'pre',
              wordBreak: wrapLines ? 'break-word' : 'normal',
              fontSize: `${fontSize}px`,
              lineHeight: 1.7
            }}
          >
            А судьи кто? — За древностию лет{'\n'}К свободной жизни их вражда непримирима,
          </div>
        </div>
      </Section>

      {account && <AccountSection account={account} poemsCount={poemsCount} />}

      {account?.isAdmin && (
        <Section title="Администратор" description="Статистика приложения. Править каталог можно прямо во вкладке «Каталог».">
          <button
            type="button"
            onClick={onOpenAdmin}
            className="flex items-center justify-center gap-2 h-11 px-4 rounded-xl font-semibold text-sm text-white bg-ink hover:bg-ink-hover transition-colors active:scale-[0.98] cursor-pointer"
          >
            Открыть статистику
          </button>
        </Section>
      )}

      <Section
        title="Копия библиотеки"
        description={account?.user
          ? 'Стихи синхронизируются с аккаунтом. Копию в файл можно скачать на всякий случай.'
          : `${poemsCount} ${pluralRu(poemsCount, ['стих хранится', 'стиха хранятся', 'стихов хранятся'])} только в этом браузере. Скачайте копию, чтобы перенести их на другое устройство или не потерять.`}
      >
        <input
          type="file"
          ref={fileInputRef}
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="flex items-center justify-center gap-2 h-11 px-3 rounded-xl font-semibold text-sm text-white bg-ink hover:bg-ink-hover transition-colors active:scale-[0.98] cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Скачать копию</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-2 h-11 px-3 rounded-xl font-medium text-sm bg-zinc-100 hover:bg-zinc-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 transition-colors active:scale-[0.98] cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Загрузить</span>
          </button>
        </div>

        {backupMessage && (
          <div
            role="status"
            className={clsx(
              "p-3 rounded-xl text-sm flex items-start gap-2",
              backupMessage.type === 'success' && "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
              backupMessage.type === 'error' && "bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200",
              backupMessage.type === 'info' && "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200"
            )}
          >
            {backupMessage.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{backupMessage.text}</span>
          </div>
        )}

        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          На iPhone добавьте Verso на экран «Домой» (Поделиться → На экран «Домой»): так Safari не удалит стихи, если вы долго не открываете приложение.
        </p>
      </Section>
    </div>
  )
}
