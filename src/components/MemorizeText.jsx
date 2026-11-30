import { useMemo, useEffect, useState, useRef } from 'react'
import clsx from 'clsx'
import { tokenizeText, getWordIndices } from '../lib/memorization/tokenizer'
import { shuffleArray } from '../lib/memorization/shuffle'
import { getHiddenWordIndices } from '../lib/memorization/hideWords'
import { calculateWordVisibility } from '../lib/memorization/firstLetters'

export default function MemorizeText({ text, mode, sliderValue, revealDuration = 5, fontSize = 15, wrapLines = true }) {
  const tokens = useMemo(() => {
    return tokenizeText(text)
  }, [text])

  // We need a stable shuffle per text so hidden words don't jump around when
  // the slider moves. Recomputed during render when the text changes
  // ("adjust state on prop change" pattern) instead of in an effect, so the
  // first frame never flashes the full, unhidden text.
  const [shuffledWordIndices, setShuffledWordIndices] = useState(() => shuffleArray(getWordIndices(tokens)))
  const [revealedIndices, setRevealedIndices] = useState(() => new Set())
  const [prevTokens, setPrevTokens] = useState(tokens)
  const [prevMode, setPrevMode] = useState(mode)
  const timeoutsRef = useRef(new Map())

  if (tokens !== prevTokens) {
    setPrevTokens(tokens)
    setShuffledWordIndices(shuffleArray(getWordIndices(tokens)))
    setRevealedIndices(new Set())
  }
  if (mode !== prevMode) {
    setPrevMode(mode)
    setRevealedIndices(new Set())
  }

  // Cancel pending auto-hide timers when the text or mode changes, and on unmount
  useEffect(() => {
    const timeouts = timeoutsRef.current
    return () => {
      timeouts.forEach((timer) => clearTimeout(timer))
      timeouts.clear()
    }
  }, [tokens, mode])

  const clearWordTimer = (index) => {
    const timer = timeoutsRef.current.get(index)
    if (timer !== undefined) {
      clearTimeout(timer)
      timeoutsRef.current.delete(index)
    }
  }

  const hideWord = (index) => {
    clearWordTimer(index)
    setRevealedIndices((prev) => {
      if (!prev.has(index)) return prev
      const next = new Set(prev)
      next.delete(index)
      return next
    })
  }

  // Side effects (timers) live here, not inside the setState updater:
  // React may call updaters twice (StrictMode), which used to create orphan timers.
  const toggleRevealWord = (index) => {
    if (revealedIndices.has(index)) {
      // Clicked again while revealed: hide immediately and cancel timer
      hideWord(index)
      return
    }

    clearWordTimer(index)
    setRevealedIndices((prev) => new Set(prev).add(index))

    // If revealDuration > 0, auto-hide after revealDuration seconds
    if (revealDuration > 0) {
      const timerId = setTimeout(() => hideWord(index), revealDuration * 1000)
      timeoutsRef.current.set(index, timerId)
    }
  }

  const renderTokens = () => {
    const hiddenIndices = getHiddenWordIndices(shuffledWordIndices, sliderValue)

    return tokens.map((token, index) => {
      if (token.type === 'non-word') {
        return <span key={index}>{token.value}</span>
      }

      const word = token.value
      const isRevealed = revealedIndices.has(index)
      
      if (mode === 'eraser') {
        if (hiddenIndices.has(index)) {
          if (isRevealed) {
            return (
              <span
                key={index}
                role="button"
                tabIndex={0}
                onClick={() => toggleRevealWord(index)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    toggleRevealWord(index)
                  }
                }}
                className={clsx(
                  "relative inline-block cursor-pointer select-none px-0.5 text-zinc-900 dark:text-zinc-100 hover:opacity-80 transition-opacity",
                  revealDuration === 0 && "underline decoration-dashed decoration-zinc-400 dark:decoration-zinc-500 underline-offset-4"
                )}
                title={revealDuration > 0 ? `Нажмите, чтобы скрыть раньше (исчезнет через ${revealDuration} сек)` : "Нажмите, чтобы скрыть обратно"}
              >
                <span>{word}</span>
                {revealDuration > 0 && (
                  <span
                    className="absolute bottom-0 left-0 h-[2px] w-full bg-zinc-900 dark:bg-zinc-100 rounded-full origin-left pointer-events-none"
                    style={{
                      animation: `shrinkUnderline ${revealDuration}s linear forwards`,
                    }}
                  />
                )}
              </span>
            )
          }

          return (
            <span
              key={index}
              role="button"
              tabIndex={0}
              onClick={() => toggleRevealWord(index)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  toggleRevealWord(index)
                }
              }}
              className="cursor-pointer select-none text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 px-1 py-0.5 rounded transition-all inline-block font-mono tracking-wider"
              title={revealDuration > 0 ? `Нажмите, чтобы подсмотреть на ${revealDuration} сек` : "Нажмите, чтобы подсмотреть"}
            >
              {'___'}
            </span>
          )
        }
        return <span key={index}>{word}</span>
      } 
      
      if (mode === 'first-letters') {
        if (isRevealed) {
          return (
            <span
              key={index}
              role="button"
              tabIndex={0}
              onClick={() => toggleRevealWord(index)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  toggleRevealWord(index)
                }
              }}
              className={clsx(
                "relative inline-block cursor-pointer select-none px-0.5 text-zinc-900 dark:text-zinc-100 hover:opacity-80 transition-opacity",
                revealDuration === 0 && "underline decoration-dashed decoration-zinc-400 dark:decoration-zinc-500 underline-offset-4"
              )}
              title={revealDuration > 0 ? `Нажмите, чтобы скрыть раньше (исчезнет через ${revealDuration} сек)` : "Нажмите, чтобы скрыть обратно"}
            >
              <span>{word}</span>
              {revealDuration > 0 && (
                <span
                  className="absolute bottom-0 left-0 h-[2px] w-full bg-zinc-900 dark:bg-zinc-100 rounded-full origin-left pointer-events-none"
                  style={{
                    animation: `shrinkUnderline ${revealDuration}s linear forwards`,
                  }}
                />
              )}
            </span>
          )
        }

        const { visiblePart, hiddenPart } = calculateWordVisibility(word, sliderValue)

        return (
          <span
            key={index}
            role={hiddenPart.length > 0 ? "button" : undefined}
            tabIndex={hiddenPart.length > 0 ? 0 : undefined}
            onClick={hiddenPart.length > 0 ? () => toggleRevealWord(index) : undefined}
            onKeyDown={hiddenPart.length > 0 ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                toggleRevealWord(index)
              }
            } : undefined}
            className={clsx(
              hiddenPart.length > 0 && "cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800/80 rounded px-0.5 transition-colors"
            )}
            title={hiddenPart.length > 0 ? "Нажмите, чтобы подсмотреть на время" : undefined}
          >
            {visiblePart}
            {hiddenPart.length > 0 && (
              <span className="opacity-0">{hiddenPart}</span>
            )}
          </span>
        )
      }

      return null
    })
  }

  return (
    <div 
      className={clsx(
        "text-left font-medium select-text",
        wrapLines ? "whitespace-pre-wrap break-words min-w-full" : "whitespace-pre min-w-full w-fit pr-2"
      )}
      style={{ 
        whiteSpace: wrapLines ? 'pre-wrap' : 'pre',
        wordBreak: wrapLines ? 'break-word' : 'normal',
        fontSize: `${fontSize}px`, 
        lineHeight: 1.75 
      }}
    >
      {renderTokens()}
    </div>
  )
}
