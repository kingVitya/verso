import { useState, useEffect, useRef } from 'react'
import { Home, Settings, BookOpen, Check, AlertCircle } from 'lucide-react'
import clsx from 'clsx'
import InputView from './components/InputView'
import PracticeView from './components/PracticeView'
import LibraryView from './components/LibraryView'
import ProfileView from './components/ProfileView'
import CatalogView from './components/CatalogView'
import AdminView from './components/AdminView'
import { startUsageTracking, trackPracticeSession } from './lib/usageTracker'
import { useLibrary, LAST_EXPORT_KEY, BACKUP_DISMISSED_KEY } from './hooks/useLibrary'
import { useTheme } from './hooks/useTheme'
import { useSettings } from './hooks/useSettings'
import { useAccount } from './hooks/useAccount'
import { parseAndFetchPoem } from './lib/shareParser'
import { findPoemByText } from './lib/poemSignature'

const BACKUP_REMINDER_INTERVAL = 14 * 24 * 60 * 60 * 1000
const BACKUP_REMINDER_MIN_POEMS = 3

const readTimestamp = (key) => {
  try {
    return Number(localStorage.getItem(key)) || 0
  } catch {
    return 0
  }
}

function App() {
  const {
    poems,
    poemsRef,
    replacePoems,
    clearLibrary,
    addPoem,
    updatePoem,
    deletePoem,
    restorePoem,
    recordPracticeSession,
    exportLibrary,
    importLibrary
  } = useLibrary()
  const account = useAccount({ poems, poemsRef, replacePoems, clearLibrary })

  // Anonymous active-time statistics (production only)
  useEffect(() => {
    startUsageTracking()
  }, [])
  const { theme, setTheme } = useTheme()
  const {
    sliderStep,
    revealDuration,
    setRevealDuration,
    fontSize,
    setFontSize,
    wrapLines,
    setWrapLines
  } = useSettings()

  // activeTab: which bottom tab is selected ('main' | 'catalog' | 'settings' | 'admin')
  // route: what the "main" tab shows ('library' | 'input' | 'practice')
  const [activeTab, setActiveTab] = useState('main')
  const [route, setRoute] = useState('library')
  const [activePoem, setActivePoem] = useState(null)
  // Where "Назад" from practice should lead: the library or the catalog
  const [returnTo, setReturnTo] = useState('library')
  const catalogScrollRef = useRef(0)
  // Mount the catalog lazily on first visit, then keep it mounted
  const [catalogMounted, setCatalogMounted] = useState(false)
  if (activeTab === 'catalog' && !catalogMounted) {
    setCatalogMounted(true)
  }

  const [toast, setToast] = useState(null)
  const toastTimerRef = useRef(null)

  const showToast = (text, { type = 'success', action = null, duration = 4000 } = {}) => {
    clearTimeout(toastTimerRef.current)
    setToast({ text, type, action })
    toastTimerRef.current = setTimeout(() => setToast(null), duration)
  }

  // Backup reminder: poems live only in this browser's storage
  const [backupCheckedAt, setBackupCheckedAt] = useState(() => Math.max(
    readTimestamp(LAST_EXPORT_KEY),
    readTimestamp(BACKUP_DISMISSED_KEY)
  ))
  // Date.now() is read once per mount, so the reminder doesn't flicker on re-render
  const [mountedAt] = useState(() => Date.now())
  const showBackupReminder =
    !account.user &&
    poems.length >= BACKUP_REMINDER_MIN_POEMS &&
    mountedAt - backupCheckedAt > BACKUP_REMINDER_INTERVAL

  const handleExport = () => {
    const ok = exportLibrary()
    if (ok) setBackupCheckedAt(Date.now())
    return ok
  }

  const dismissBackupReminder = () => {
    const now = Date.now()
    try {
      localStorage.setItem(BACKUP_DISMISSED_KEY, String(now))
    } catch {
      // ignore
    }
    setBackupCheckedAt(now)
  }

  // Ask the browser not to evict our storage (Safari clears site data after
  // 7 days without visits unless storage is persisted / the app is installed)
  const hasPoems = poems.length > 0
  useEffect(() => {
    if (!hasPoems || !navigator.storage?.persist) return
    navigator.storage.persisted?.().then((already) => {
      if (!already) navigator.storage.persist().catch(() => {})
    }).catch(() => {})
  }, [hasPoems])

  // Open a shared poem from ?p=... / ?share=... / #share=... once on startup.
  // Opened without saving automatically so untrusted links don't pollute localStorage or cloud sync.
  const handledShareRef = useRef(false)
  useEffect(() => {
    if (handledShareRef.current) return
    handledShareRef.current = true

    const url = new URL(window.location.href)
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''))
    const hasShareParam =
      url.searchParams.get('p') ||
      url.searchParams.get('share') ||
      hashParams.get('share')

    if (hasShareParam) {
      parseAndFetchPoem(window.location.href)
        .then((result) => {
          if (result.text) {
            const existing = findPoemByText(poemsRef.current, result.text)
            if (existing) {
              setActivePoem(existing)
            } else {
              setActivePoem({
                id: null,
                text: result.text,
                title: result.title || '',
                isTransient: true,
              })
            }
            setReturnTo('library')
            setRoute('practice')
            setActiveTab('main')
          }
        })
        .catch((err) => {
          console.error('Failed to parse shared item from URL', err)
          showToast(err.message || 'Не удалось открыть ссылку', { type: 'error' })
        })
        .finally(() => {
          const cleanUrl = new URL(window.location.href)
          let dirty = false
          if (cleanUrl.searchParams.has('p')) {
            cleanUrl.searchParams.delete('p')
            dirty = true
          }
          if (cleanUrl.searchParams.has('share')) {
            cleanUrl.searchParams.delete('share')
            dirty = true
          }
          if (/(^|[&#])share=/.test(cleanUrl.hash)) {
            cleanUrl.hash = ''
            dirty = true
          }
          if (dirty) {
            window.history.replaceState(window.history.state, '', cleanUrl.toString())
          }
        })
    }
    // Runs once on mount: poemsRef is read intentionally for duplicate check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Feedback after returning from Google / the email link
  const redirectHandledRef = useRef(false)
  const signedInEmail = account.user?.email
  useEffect(() => {
    if (!account.cameFromRedirect || redirectHandledRef.current) return
    if (signedInEmail) {
      redirectHandledRef.current = true
      showToast(`Вы вошли: ${signedInEmail}`)
    } else if (account.authError) {
      redirectHandledRef.current = true
      setActiveTab('settings')
    }
    // showToast is recreated every render; the ref makes this run once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.cameFromRedirect, signedInEmail, account.authError])

  // Scroll to top whenever the visible screen changes
  useEffect(() => {
    if (activeTab === 'catalog') {
      window.scrollTo(0, catalogScrollRef.current)
    } else {
      window.scrollTo(0, 0)
    }
  }, [activeTab, route])

  const startPractice = (poem, from = 'library') => {
    if (from === 'catalog') {
      catalogScrollRef.current = window.scrollY
    }
    setActivePoem(poem)
    setReturnTo(from)
    setRoute('practice')
    setActiveTab('main')
  }

  const handleSavePoem = ({ text, title }) => {
    if (activePoem && activePoem.id) {
      updatePoem(activePoem.id, text, title)
      startPractice({ ...activePoem, text, title })
    } else {
      const newId = addPoem(text, title)
      if (!newId) {
        showToast('Достигнут предел библиотеки (1000 стихов)', { type: 'error' })
        return
      }
      startPractice({ id: newId, text, title })
    }
  }

  const goToLibrary = () => {
    setActivePoem(null)
    setRoute('library')
    setActiveTab('main')
  }

  const leavePractice = () => {
    if (returnTo === 'catalog') {
      setActivePoem(null)
      setRoute('library')
      setActiveTab('catalog')
    } else {
      goToLibrary()
    }
  }

  const handleDeletePoem = (poem) => {
    const index = poems.findIndex((p) => p.id === poem.id)
    deletePoem(poem.id)
    showToast(`«${poem.title || 'Без названия'}» удалён`, {
      duration: 6000,
      action: {
        label: 'Отменить',
        onClick: () => restorePoem(poem, index),
      },
    })
  }

  const showTabBar = (activeTab === 'main' && route === 'library') || activeTab !== 'main'

  return (
    <div className={clsx(
      "min-h-screen w-full max-w-full overflow-x-clip font-sans selection:bg-ink-soft selection:text-zinc-900 dark:selection:bg-ink-deep dark:selection:text-white",
      showTabBar && "pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))]"
    )}>
      <header className="px-4 py-3 text-center bg-white/90 dark:bg-zinc-900/90 backdrop-blur-md border-b border-zinc-200/60 dark:border-zinc-800/60 sticky top-0 z-10 w-full max-w-full overflow-x-clip">
        <h1 className="font-serif text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 select-none">
          Verso
        </h1>
      </header>

      <main className={clsx(
        "max-w-3xl w-full mx-auto p-4 sm:p-6",
        showTabBar ? "pb-28 sm:pb-24" : "pb-10"
      )}>
        {(activeTab === 'settings' || (activeTab === 'admin' && !account.isAdmin)) && (
          <ProfileView
            theme={theme}
            setTheme={setTheme}
            poemsCount={poems.length}
            revealDuration={revealDuration}
            setRevealDuration={setRevealDuration}
            fontSize={fontSize}
            setFontSize={setFontSize}
            wrapLines={wrapLines}
            setWrapLines={setWrapLines}
            onExport={handleExport}
            onImport={importLibrary}
            account={account}
            onOpenAdmin={() => setActiveTab('admin')}
          />
        )}

        {activeTab === 'admin' && account.isAdmin && (
          <AdminView getClient={account.getClient} onBack={() => setActiveTab('settings')} />
        )}

        {/* The catalog stays mounted so search, filters and loaded pages
            survive a trip to practice and back */}
        {catalogMounted && (
        <div hidden={activeTab !== 'catalog'}>
          <CatalogView
            userPoems={poems}
            admin={account.isAdmin ? { getClient: account.getClient } : null}
            onNotify={(text) => showToast(text)}
            onPractice={({ title, text }) => {
              const existing = findPoemByText(poems, text)
              if (existing) {
                startPractice(existing, 'catalog')
              } else {
                const newId = addPoem(text, title)
                if (!newId) {
                  startPractice({ id: null, text, title, isTransient: true }, 'catalog')
                  showToast('Библиотека заполнена (1000 стихов) — открыто без сохранения', { type: 'error' })
                } else {
                  startPractice({ id: newId, text, title }, 'catalog')
                }
              }
            }}
            onAddToLibrary={({ title, text }) => {
              const newId = addPoem(text, title)
              if (!newId) {
                showToast('Достигнут предел библиотеки (1000 стихов)', { type: 'error' })
                return
              }
              showToast(`«${title || 'Без названия'}» добавлен в «Мои стихи»`)
            }}
          />
        </div>
        )}

        {activeTab === 'main' && (
          <>
            {route === 'library' && (
              <LibraryView
                poems={poems}
                onOpen={(poem) => startPractice(poem, 'library')}
                onAdd={() => {
                  setActivePoem(null)
                  setRoute('input')
                }}
                onEdit={(poem) => {
                  setActivePoem(poem)
                  setRoute('input')
                }}
                onDelete={handleDeletePoem}
                onBrowseCatalog={() => setActiveTab('catalog')}
                onNotify={(text) => showToast(text)}
                showBackupReminder={showBackupReminder}
                onBackupNow={handleExport}
                onDismissBackup={dismissBackupReminder}
                accessToken={account.accessToken}
              />
            )}

            {route === 'input' && (
              <InputView
                key={activePoem?.id || 'new'}
                isEditing={Boolean(activePoem?.id)}
                initialText={activePoem ? activePoem.text : ''}
                initialTitle={activePoem ? activePoem.title : ''}
                onSave={handleSavePoem}
                onCancel={goToLibrary}
                onSelectFromCatalog={() => setActiveTab('catalog')}
              />
            )}

            {route === 'practice' && activePoem && (
              <PracticeView
                key={activePoem.id || 'shared-preview'}
                poemId={activePoem.id}
                title={activePoem.title}
                text={activePoem.text}
                onBack={leavePractice}
                backLabel={returnTo === 'catalog' ? 'Каталог' : 'Мои стихи'}
                sliderStep={sliderStep}
                revealDuration={revealDuration}
                fontSize={fontSize}
                setFontSize={setFontSize}
                wrapLines={wrapLines}
                onSaveToLibrary={activePoem.isTransient ? () => {
                  const newId = addPoem(activePoem.text, activePoem.title)
                  if (!newId) {
                    showToast('Достигнут предел библиотеки (1000 стихов)', { type: 'error' })
                    return
                  }
                  setActivePoem({ id: newId, text: activePoem.text, title: activePoem.title })
                  showToast('Стих сохранён в «Мои стихи»')
                } : null}
                onCompleteSession={() => {
                  if (activePoem.id) recordPracticeSession(activePoem.id)
                  trackPracticeSession()
                  showToast('Повтор засчитан')
                }}
              />
            )}
          </>
        )}
      </main>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={clsx(
            "fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md pl-4 pr-2 py-2 rounded-2xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-sm font-medium shadow-xl flex items-center gap-2.5 animate-in fade-in slide-in-from-bottom-4 duration-300",
            showTabBar ? "bottom-[calc(5rem+env(safe-area-inset-bottom,0px))]" : "bottom-[calc(8.5rem+env(safe-area-inset-bottom,0px))]"
          )}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-400 dark:text-red-600 shrink-0" />
          ) : (
            <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          )}
          <span className="flex-1 min-w-0 py-1.5">{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action.onClick()
                setToast(null)
              }}
              className="shrink-0 px-3 py-2 rounded-xl font-semibold text-ink-bright dark:text-ink hover:bg-white/10 dark:hover:bg-zinc-900/10 cursor-pointer"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}

      {showTabBar && (
        <nav className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border-t border-zinc-200/80 dark:border-zinc-800 pb-[env(safe-area-inset-bottom,0px)]">
          <div className="max-w-md mx-auto h-16 flex items-stretch justify-around px-2">
            {[
              { id: 'main', label: 'Мои стихи', icon: Home },
              { id: 'catalog', label: 'Каталог', icon: BookOpen },
              { id: 'settings', label: 'Настройки', icon: Settings },
            ].map(({ id, label, icon: Icon }) => {
              const isActive = activeTab === id || (id === 'settings' && activeTab === 'admin')
              return (
                <button
                  key={id}
                  id={`tab-${id}`}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    if (id === 'main') {
                      goToLibrary()
                    } else {
                      setActiveTab(id)
                    }
                  }}
                  className={clsx(
                    "flex flex-col items-center justify-center gap-1 flex-1 rounded-xl transition-colors cursor-pointer select-none",
                    isActive
                      ? "text-zinc-900 dark:text-zinc-50 font-semibold"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 font-medium"
                  )}
                >
                  <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 1.8} />
                  <span className="text-[11px] sm:text-xs">{label}</span>
                </button>
              )
            })}
          </div>
        </nav>
      )}
    </div>
  )
}

export default App
