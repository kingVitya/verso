import { useState, useMemo, useRef, useEffect } from 'react'
import { ArrowLeft, Eraser, Type, Check, Minus, Plus } from 'lucide-react'
import clsx from 'clsx'
import MemorizeText from './MemorizeText'
import { normalizePoemText } from '../lib/supabase'
import { pluralRu } from '../lib/format'

// Spending this long with a poem in one visit counts as a repetition.
// Only time while the page is actually on screen is counted.
const SESSION_GOAL_SECONDS = 10 * 60
const MIN_FONT = 12
const MAX_FONT = 24

export default function PracticeView({
  title = '',
  text,
  onBack,
  backLabel = 'Назад',
  sliderStep = 5,
  revealDuration = 5,
  fontSize = 18,
  setFontSize = () => {},
  wrapLines = true,
  onCompleteSession = () => {}
}) {
  const [sliderValue, setSliderValue] = useState(0)
  const [mode, setMode] = useState('eraser') // 'eraser' | 'first-letters'

  // Visible time spent on this poem during this visit
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const sessionRecorded = elapsedSeconds >= SESSION_GOAL_SECONDS
  // Keep the latest callback without restarting the timer on every parent render
  const onCompleteRef = useRef(onCompleteSession)
  useEffect(() => {
    onCompleteRef.current = onCompleteSession
  })

  useEffect(() => {
    if (sessionRecorded) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        setElapsedSeconds((s) => s + 1)
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [sessionRecorded])

  useEffect(() => {
    if (sessionRecorded) {
      onCompleteRef.current()
    }
  }, [sessionRecorded])

  const minutesLeft = Math.ceil((SESSION_GOAL_SECONDS - elapsedSeconds) / 60)
  const handleBack = onBack

  // Split into stanzas by blank lines
  const chunks = useMemo(() => {
    const normalizedText = normalizePoemText(text)
    const parts = normalizedText.split(/\n\s*\n/)
    return parts.filter(p => p.trim().length > 0)
  }, [text])

  // One part at a time, or the whole poem ('all')
  const [activeChunk, setActiveChunk] = useState(0)
  const displayedText = activeChunk === 'all'
    ? chunks.join('\n\n')
    : (chunks[activeChunk] ?? chunks[0] ?? '')

  const tabClass = (isActive) => clsx(
    "whitespace-nowrap h-10 px-4 rounded-xl text-sm font-medium transition-colors shrink-0 cursor-pointer",
    isActive
      ? "bg-white text-zinc-900 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-700 dark:text-white dark:ring-zinc-600"
      : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
  )

  return (
    <>
      <div className="flex flex-col gap-4 pb-44">

        {/* Top bar: back, poem title, font size */}
        <div className="flex items-center gap-2 -ml-2">
          <button
            type="button"
            onClick={handleBack}
            className="shrink-0 flex items-center gap-1.5 h-10 pl-2 pr-3 rounded-xl text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="text-sm font-medium">{backLabel}</span>
          </button>

          <div className="ml-auto flex items-center bg-zinc-100 dark:bg-zinc-800/80 rounded-xl p-0.5" role="group" aria-label="Размер текста">
            <button
              type="button"
              onClick={() => setFontSize(Math.max(MIN_FONT, fontSize - 1))}
              disabled={fontSize <= MIN_FONT}
              className="w-10 h-9 flex items-center justify-center rounded-lg text-zinc-700 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
              aria-label="Уменьшить текст"
            >
              <span className="font-serif text-sm">А</span>
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setFontSize(Math.min(MAX_FONT, fontSize + 1))}
              disabled={fontSize >= MAX_FONT}
              className="w-10 h-9 flex items-center justify-center rounded-lg text-zinc-700 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
              aria-label="Увеличить текст"
            >
              <span className="font-serif text-lg leading-none">А</span>
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        {title && (
          <h2 className="font-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-100 leading-tight px-1">
            {title}
          </h2>
        )}

        {/* Mode: neutral segmented control (accent is reserved for actions) */}
        <div className="flex p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-2xl" role="tablist" aria-label="Способ скрытия">
          {[
            { id: 'eraser', label: 'Скрывать слова', icon: Eraser },
            { id: 'first-letters', label: 'Первые буквы', icon: Type },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => setMode(id)}
              className={clsx(tabClass(mode === id), "flex-1 flex items-center justify-center gap-2")}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Parts: pick one stanza, or the whole poem */}
        {chunks.length > 1 && (
          <div className="flex overflow-x-auto w-full max-w-full hide-scrollbar gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-2xl" role="tablist" aria-label="Часть стиха">
            {chunks.map((_, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={activeChunk === i}
                onClick={() => setActiveChunk(i)}
                className={tabClass(activeChunk === i)}
              >
                Часть {i + 1}
              </button>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={activeChunk === 'all'}
              onClick={() => setActiveChunk('all')}
              className={tabClass(activeChunk === 'all')}
            >
              Весь стих
            </button>
          </div>
        )}

        {/* Poem */}
        <div
          className={clsx(
            "bg-white dark:bg-zinc-900 rounded-3xl px-5 py-6 sm:px-8 sm:py-8 border border-zinc-200/80 dark:border-zinc-800 font-serif",
            wrapLines ? "overflow-x-hidden" : "overflow-x-auto"
          )}
        >
          <MemorizeText
            text={displayedText}
            mode={mode}
            sliderValue={sliderValue}
            revealDuration={revealDuration}
            fontSize={fontSize}
            wrapLines={wrapLines}
          />
        </div>

        <p className="text-sm text-zinc-600 dark:text-zinc-400 px-1">
          Нажмите на скрытое слово, чтобы подсмотреть его.
        </p>
      </div>

      {/* Bottom panel: how much is hidden, and finishing the repetition */}
      <div className="fixed bottom-0 left-0 right-0 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border-t border-zinc-200/80 dark:border-zinc-800/80 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-30">
        <div className="max-w-2xl mx-auto flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSliderValue(prev => Math.max(0, prev - sliderStep))}
              disabled={sliderValue <= 0}
              aria-label={`Показать больше на ${sliderStep}%`}
              className="w-10 h-10 shrink-0 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white rounded-xl transition-colors active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Minus className="w-4 h-4" />
            </button>
            <label className="flex-1 flex flex-col gap-1 min-w-0">
              <span className="flex justify-between text-xs text-zinc-600 dark:text-zinc-400">
                <span>Скрыто</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">{sliderValue}%</span>
              </span>
              <input
                type="range"
                min="0"
                max="100"
                value={sliderValue}
                onChange={(e) => setSliderValue(Number(e.target.value))}
                className="w-full h-2 rounded-lg cursor-pointer accent-ink dark:accent-ink-bright touch-none"
              />
            </label>
            <button
              type="button"
              onClick={() => setSliderValue(prev => Math.min(100, prev + sliderStep))}
              disabled={sliderValue >= 100}
              aria-label={`Скрыть ещё ${sliderStep}%`}
              className="w-10 h-10 shrink-0 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white rounded-xl transition-colors active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <p className="flex items-center justify-center gap-1.5 text-center text-sm text-zinc-600 dark:text-zinc-400">
            {sessionRecorded ? (
              <>
                <Check className="w-4 h-4 text-ink dark:text-ink-bright" />
                <span>Повтор засчитан</span>
              </>
            ) : (
              <span>
                Повтор засчитается через {minutesLeft} {pluralRu(minutesLeft, ['минуту', 'минуты', 'минут'])} занятий
              </span>
            )}
          </p>
        </div>
      </div>
    </>
  )
}
