import { memo, useMemo, useEffect, useState, useRef } from 'react'
import clsx from 'clsx'
import { tokenizeText, getWordIndices } from '../lib/memorization/tokenizer'
import { shuffleArray } from '../lib/memorization/shuffle'
import { getHiddenWordIndices } from '../lib/memorization/hideWords'
import { calculateWordVisibility } from '../lib/memorization/firstLetters'

function MemorizeText({ text, mode, sliderValue, revealDuration = 5, fontSize = 18, wrapLines = true }) {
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

  const activate = (index) => ({
    role: 'button',
    tabIndex: 0,
    onClick: () => toggleRevealWord(index),
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        toggleRevealWord(index)
      }
    },
  })

  // A word the user tapped to peek at; the shrinking bar shows when it hides again
  const renderRevealed = (index, word) => (
    <span
      key={index}
      {...activate(index)}
      className={clsx(
        "relative cursor-pointer select-none text-ink dark:text-ink-bright rounded",
        revealDuration === 0 && "underline decoration-dashed decoration-ink/50 underline-offset-4"
      )}
      title={revealDuration > 0 ? 'Нажмите, чтобы скрыть' : 'Нажмите, чтобы скрыть обратно'}
    >
      {word}
      {revealDuration > 0 && (
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 left-0 h-[2px] w-full bg-ink dark:bg-ink-bright rounded-full origin-left pointer-events-none"
          style={{ animation: `shrinkUnderline ${revealDuration}s linear forwards` }}
        />
      )}
    </span>
  )

  const renderTokens = () => {
    const hiddenIndices = getHiddenWordIndices(shuffledWordIndices, sliderValue)

    return tokens.map((token, index) => {
      if (token.type === 'non-word') {
        // Keep a dash on the same line as the word before it (no orphaned "—" when wrapping)
        return <span key={index}>{token.value.replace(/ (?=[—–])/g, ' ')}</span>
      }

      const word = token.value
      const isRevealed = revealedIndices.has(index)
      
      if (mode === 'eraser') {
        if (!hiddenIndices.has(index)) {
          return <span key={index}>{word}</span>
        }
        if (isRevealed) {
          return renderRevealed(index, word)
        }
        // The blank keeps the word's real width: its length is a useful hint
        return (
          <span
            key={index}
            {...activate(index)}
            aria-label="Скрытое слово, нажмите чтобы подсмотреть"
            className="cursor-pointer select-none text-transparent rounded-[3px] bg-zinc-200/70 dark:bg-zinc-700/70 hover:bg-zinc-300/80 dark:hover:bg-zinc-600 transition-colors box-decoration-clone"
          >
            {word}
          </span>
        )
      } 
      
      if (mode === 'first-letters') {
        if (isRevealed) {
          return renderRevealed(index, word)
        }

        const { visiblePart, hiddenPart } = calculateWordVisibility(word, sliderValue)
        if (!hiddenPart) {
          return <span key={index}>{word}</span>
        }

        return (
          <span
            key={index}
            {...activate(index)}
            aria-label={`${visiblePart}…, нажмите чтобы подсмотреть слово`}
            className="cursor-pointer rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            {visiblePart}
            {/* Hidden letters keep their width and show a dotted line, so gaps read as "missing letters" */}
            <span className="text-transparent select-none border-b-2 border-dotted border-zinc-400 dark:border-zinc-600">
              {hiddenPart}
            </span>
          </span>
        )
      }

      return null
    })
  }

  return (
    <div 
      className={clsx(
        "poem-text text-left select-text text-zinc-900 dark:text-zinc-100",
        wrapLines ? "whitespace-pre-wrap break-words min-w-full" : "whitespace-pre min-w-full w-fit pr-2"
      )}
      style={{ 
        whiteSpace: wrapLines ? 'pre-wrap' : 'pre',
        wordBreak: wrapLines ? 'break-word' : 'normal',
        fontSize: `calc(${fontSize}px * var(--poem-scale))`, 
        lineHeight: 1.9 
      }}
    >
      {renderTokens()}
    </div>
  )
}

// Memoized: the practice screen re-renders every second for its timer
export default memo(MemorizeText)
