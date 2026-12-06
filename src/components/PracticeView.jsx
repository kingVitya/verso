import { useState, useMemo, useRef, useEffect } from 'react'
import { ArrowLeft, Eraser, Type, Check, Minus, Plus } from 'lucide-react'
import clsx from 'clsx'
import MemorizeText from './MemorizeText'
import { normalizePoemText } from '../lib/supabase'
import { isValidPoemId } from '../lib/cloudSync'
import { pluralRu } from '../lib/format'
import { SELECTED_PARTS_KEY } from '../lib/syncStorage'

// Spending this long with a poem in one visit counts as a repetition.
// Only time while the page is actually on screen is counted.
const SESSION_GOAL_SECONDS = 10 * 60
const MIN_FONT = 12
const MAX_FONT = 24

function readSelectedPartsMap() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SELECTED_PARTS_KEY) || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function loadSelectedParts(poemId) {
  if (!isValidPoemId(poemId)) return []
  const map = readSelectedPartsMap()
  const saved = Object.hasOwn(map, poemId) ? map[poemId] : undefined
  return Array.isArray(saved) ? saved.filter((i) => Number.isInteger(i) && i >= 0) : []
}

function saveSelectedParts(poemId, indices) {
  if (!isValidPoemId(poemId)) return
  try {
    const map = readSelectedPartsMap()
    // Only the first part selected is the default — no need to store it
    if (indices.length === 1 && indices[0] === 0) {
      delete map[poemId]
    } else {
      map[poemId] = [...indices].sort((a, b) => a - b)
    }
    localStorage.setItem(SELECTED_PARTS_KEY, JSON.stringify(map))
  } catch {
    // Storage unavailable — selection just won't be remembered
  }
}

export default function PracticeView({
  poemId,
  title = '',
  text,
  onBack,
  backLabel = 'Назад',
  sliderStep = 5,
  revealDuration = 5,
  fontSize = 18,
  setFontSize = () => {},
  wrapLines = true,
  onCompleteSession = () => {},
  onSaveToLibrary = null,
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

  // Parts accumulate: tapping "Часть 2" adds it to "Часть 1", tapping a selected
  // part removes it (at least one always stays). "Весь стих" selects everything;
  // tapping it again goes back to the first part.
  const [selectedChunks, setSelectedChunks] = useState(() => {
    const saved = loadSelectedParts(poemId).filter((i) => i < chunks.length)
    return new Set(saved.length ? saved : [0])
  })

  // Remember the chosen parts for this poem, so the next visit opens the same selection
  useEffect(() => {
    saveSelectedParts(poemId, [...selectedChunks])
  }, [poemId, selectedChunks])
  const sortedSelection = [...selectedChunks].filter((i) => i < chunks.length).sort((a, b) => a - b)
  const isAllSelected = chunks.length > 0 && sortedSelection.length === chunks.length
  const displayedText = (sortedSelection.length ? sortedSelection : [0])
    .map((i) => chunks[i] ?? '')
    .join('\n\n')

  // Keep the part the user just added (or returned to) visible in the scrollable row
  const chunkButtonsRef = useRef([])
  const revealChunkButton = (index) => {
    chunkButtonsRef.current[index]?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' })
  }

  const toggleChunk = (index) => {
    if (!selectedChunks.has(index)) revealChunkButton(index)
    setSelectedChunks((prev) => {
      const next = new Set(prev)
      if (next.has(index)) {
        if (next.size > 1) next.delete(index)
      } else {
        next.add(index)
      }
      return next
    })
  }

  const toggleAllChunks = () => {
    if (isAllSelected) revealChunkButton(0)
    setSelectedChunks(isAllSelected ? new Set([0]) : new Set(chunks.map((_, i) => i)))
  }

  // The part to suggest next: right after the last selected one, or the first gap
  const lastSelected = sortedSelection[sortedSelection.length - 1] ?? 0
  const nextChunk = lastSelected + 1 < chunks.length
    ? lastSelected + 1
    : chunks.findIndex((_, i) => !selectedChunks.has(i))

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

        {onSaveToLibrary && (
          <div className="rounded-2xl border border-ink/20 bg-ink-soft dark:bg-ink-deep dark:border-ink-bright/20 p-3.5 flex items-center justify-between gap-3">
            <p className="text-sm text-zinc-800 dark:text-zinc-200">
              Стих открыт по ссылке и ещё не сохранён в библиотеку.
            </p>
            <button
              type="button"
              onClick={onSaveToLibrary}
              className="shrink-0 h-9 px-3.5 rounded-xl text-sm font-semibold text-white bg-ink hover:bg-ink-hover transition-colors active:scale-95 cursor-pointer"
            >
              Сохранить
            </button>
          </div>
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

        {/* Parts: build up stanza by stanza, or take the whole poem */}
        {chunks.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <div className="flex overflow-x-auto w-full max-w-full hide-scrollbar gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-2xl" role="group" aria-label="Части стиха">
              {chunks.map((_, i) => (
                <button
                  key={i}
                  ref={(el) => { chunkButtonsRef.current[i] = el }}
                  type="button"
                  aria-pressed={selectedChunks.has(i)}
                  onClick={() => toggleChunk(i)}
                  className={tabClass(selectedChunks.has(i))}
                >
                  Часть {i + 1}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={isAllSelected}
                onClick={toggleAllChunks}
                className={tabClass(isAllSelected)}
                title={isAllSelected ? 'Нажмите ещё раз, чтобы вернуться к первой части' : undefined}
              >
                Весь стих
              </button>
            </div>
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

        {chunks.length > 1 && !isAllSelected && nextChunk >= 0 && (
          <button
            type="button"
            onClick={() => toggleChunk(nextChunk)}
            className="flex items-center justify-center gap-2 h-12 rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-700 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-white hover:border-zinc-400 dark:hover:bg-zinc-900 dark:hover:border-zinc-600 transition-colors cursor-pointer active:scale-[0.99]"
          >
            <Plus className="w-4 h-4" />
            <span>Добавить часть {nextChunk + 1}</span>
          </button>
        )}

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
