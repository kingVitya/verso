import { useState, useEffect, useRef } from 'react'
import { Cloud, CloudOff, RefreshCw, Mail, ArrowLeft, Loader2, AlertCircle, LogOut, Link2, Trash2, ChevronDown } from 'lucide-react'
import clsx from 'clsx'
import { fetchMySharedPoems, deleteSharedPoem } from '../lib/supabase'

const RESEND_COOLDOWN = 60
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Email sign-in needs custom SMTP in Supabase; set VITE_AUTH_EMAIL=off to hide it until then
const EMAIL_ENABLED = import.meta.env.VITE_AUTH_EMAIL !== 'off'

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.66-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.8z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.38-2.29v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l4.01-3.1z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4.01 3.1C6.22 6.88 8.87 4.77 12 4.77z" />
    </svg>
  )
}

function syncLabel(status, lastSyncedAt, now) {
  if (status === 'syncing') return 'Синхронизация…'
  if (!lastSyncedAt) return 'Стихи сохраняются в облаке'
  const diff = Math.max(0, now - lastSyncedAt)
  if (diff < 60 * 1000) return 'Синхронизировано только что'
  if (diff < 60 * 60 * 1000) return `Синхронизировано ${Math.floor(diff / 60000)} мин назад`
  return `Синхронизировано ${new Date(lastSyncedAt).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
}

const primaryBtn = "flex items-center justify-center gap-2 h-11 px-4 rounded-xl font-semibold text-sm text-white bg-ink hover:bg-ink-hover transition-colors active:scale-[0.98] cursor-pointer disabled:opacity-60 disabled:cursor-default"
const secondaryBtn = "flex items-center justify-center gap-2 h-11 px-4 rounded-xl font-medium text-sm bg-zinc-100 hover:bg-zinc-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 transition-colors active:scale-[0.98] cursor-pointer disabled:opacity-60 disabled:cursor-default"
const inputCls = "w-full h-11 px-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-ink/40 dark:focus:ring-ink-bright/40"
const linkBtn = "text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"

function ErrorNote({ text }) {
  if (!text) return null
  return (
    <div role="alert" className="p-3 rounded-xl text-sm flex items-start gap-2 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200">
      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
      <span>{text}</span>
    </div>
  )
}

function SignInPanel({ account, onCancel }) {
  const [step, setStep] = useState('choose') // 'choose' | 'code'
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(null) // 'google' | 'send' | 'verify'
  const [error, setError] = useState(null)
  const [cooldown, setCooldown] = useState(0)
  const codeInputRef = useRef(null)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  useEffect(() => {
    if (step === 'code') codeInputRef.current?.focus()
  }, [step])

  const handleGoogle = async () => {
    setError(null)
    setBusy('google')
    try {
      await account.signInWithGoogle() // navigates away on success
    } catch {
      setBusy(null)
    }
  }

  const handleSend = async (e) => {
    e?.preventDefault()
    const trimmed = email.trim()
    if (!EMAIL_RE.test(trimmed)) {
      setError('Проверьте адрес почты.')
      return
    }
    setError(null)
    setBusy('send')
    try {
      await account.sendEmailCode(trimmed)
      setEmail(trimmed)
      setCode('')
      setStep('code')
      setCooldown(RESEND_COOLDOWN)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  const handleVerify = async (e) => {
    e?.preventDefault()
    const token = code.replace(/\D/g, '')
    if (token.length < 6) {
      setError('Введите код из письма.')
      return
    }
    setError(null)
    setBusy('verify')
    try {
      await account.verifyEmailCode(email, token)
    } catch (err) {
      setError(err.message)
      setBusy(null)
    }
  }

  if (step === 'code') {
    return (
      <form onSubmit={handleVerify} className="flex flex-col gap-3">
        <p className="text-sm text-zinc-700 dark:text-zinc-300">
          Отправили письмо на <span className="font-semibold text-zinc-900 dark:text-zinc-100 break-all">{email}</span>.
          Введите код из него или нажмите на ссылку в письме.
        </p>
        <input
          ref={codeInputRef}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={10}
          placeholder="Код из письма"
          aria-label="Код из письма"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))}
          className={clsx(inputCls, "text-center text-lg tracking-[0.3em] font-semibold")}
        />
        <ErrorNote text={error} />
        <button type="submit" className={primaryBtn} disabled={busy === 'verify'}>
          {busy === 'verify' && <Loader2 className="w-4 h-4 animate-spin" />}
          Войти
        </button>
        <div className="flex items-center justify-between gap-3">
          <button type="button" className={linkBtn} onClick={() => { setStep('choose'); setError(null) }}>
            Другая почта
          </button>
          <button
            type="button"
            className={clsx(linkBtn, "disabled:opacity-50 disabled:cursor-default")}
            onClick={handleSend}
            disabled={cooldown > 0 || busy === 'send'}
          >
            {cooldown > 0 ? `Отправить ещё раз через ${cooldown} с` : 'Отправить ещё раз'}
          </button>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Письма нет? Проверьте папку «Спам».</p>
      </form>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <button type="button" onClick={handleGoogle} className={secondaryBtn} disabled={busy === 'google'}>
        {busy === 'google' ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />}
        Продолжить с Google
      </button>

      {EMAIL_ENABLED && (
      <>
      <div className="flex items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400">
        <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
        или по почте
        <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
      </div>

      <form onSubmit={handleSend} className="flex flex-col gap-2">
        <input
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="you@example.com"
          aria-label="Почта"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputCls}
        />
        <button type="submit" className={primaryBtn} disabled={busy === 'send'}>
          {busy === 'send' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
          Получить код
        </button>
      </form>
      </>
      )}

      <ErrorNote text={error || account.authError} />

      <div className="flex items-center justify-between gap-3">
        <button type="button" className={clsx(linkBtn, "inline-flex items-center gap-1")} onClick={onCancel}>
          <ArrowLeft className="w-3.5 h-3.5" />
          Не сейчас
        </button>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Пароль не нужен</span>
      </div>
    </div>
  )
}

export default function AccountSection({ account, poemsCount = 0 }) {
  const [open, setOpen] = useState(Boolean(account.authError))
  const [confirm, setConfirm] = useState(null) // 'signout' | 'delete'
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const [linksOpen, setLinksOpen] = useState(false)
  const [linksLoading, setLinksLoading] = useState(false)
  const [linksSupported, setLinksSupported] = useState(true)
  const [sharedLinks, setSharedLinks] = useState([])
  const [linksError, setLinksError] = useState(null)
  const [deletingLinkId, setDeletingLinkId] = useState(null)

  const toggleLinks = async () => {
    const next = !linksOpen
    setLinksOpen(next)
    if (!next || !account.accessToken) return
    setLinksLoading(true)
    setLinksError(null)
    try {
      const { items, supported } = await fetchMySharedPoems(account.accessToken)
      setLinksSupported(supported)
      setSharedLinks(items)
    } catch (err) {
      setLinksError(err.message)
    } finally {
      setLinksLoading(false)
    }
  }

  const handleRevokeLink = async (id) => {
    if (!account.accessToken || deletingLinkId) return
    setDeletingLinkId(id)
    setLinksError(null)
    try {
      await deleteSharedPoem(id, account.accessToken)
      setSharedLinks((prev) => prev.filter((item) => item.id !== id))
    } catch (err) {
      setLinksError(err.message)
    } finally {
      setDeletingLinkId(null)
    }
  }

  // Refresh "N мин назад"
  useEffect(() => {
    if (!account.user) return
    const t = setInterval(() => setNow(Date.now()), 30 * 1000)
    return () => clearInterval(t)
  }, [account.user])

  const { user } = account

  if (!user) {
    return (
      <section className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">Аккаунт</h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
              Необязательно. С аккаунтом стихи хранятся в облаке и доступны на всех ваших устройствах.
            </p>
          </div>
          {!open && (
            <button type="button" onClick={() => setOpen(true)} className={clsx(secondaryBtn, "shrink-0 h-10")}>
              Войти
            </button>
          )}
        </div>
        {open && <SignInPanel account={account} onCancel={() => { setOpen(false); account.clearAuthError() }} />}
      </section>
    )
  }

  const handleSignOut = async (wipeDevice) => {
    setBusy(true)
    setActionError(null)
    try {
      await account.signOut({ wipeDevice })
      setConfirm(null)
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (wipeDevice) => {
    setBusy(true)
    setActionError(null)
    try {
      await account.deleteAccount({ wipeDevice })
      setConfirm(null)
    } catch (err) {
      setActionError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const isError = account.syncStatus === 'error'

  return (
    <section className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5">
      <div>
        <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">Аккаунт</h3>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5 break-all">{user.email}</p>
      </div>

      <div className={clsx(
        "flex items-center gap-2.5 p-3 rounded-xl text-sm",
        isError
          ? "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          : "bg-zinc-50 text-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-300"
      )}>
        {isError ? <CloudOff className="w-4 h-4 shrink-0" /> : <Cloud className="w-4 h-4 shrink-0" />}
        <span className="flex-1 min-w-0">
          {isError ? account.syncError : syncLabel(account.syncStatus, account.lastSyncedAt, now)}
        </span>
        <button
          type="button"
          onClick={() => account.syncNow()}
          disabled={account.syncStatus === 'syncing'}
          aria-label="Синхронизировать сейчас"
          className="shrink-0 p-1.5 -m-1 rounded-lg hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 cursor-pointer disabled:cursor-default"
        >
          <RefreshCw className={clsx("w-4 h-4", account.syncStatus === 'syncing' && "animate-spin")} />
        </button>
      </div>

      {confirm === 'signout' && (
        <div className="flex flex-col gap-2 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800">
          <p className="text-sm text-zinc-700 dark:text-zinc-300">
            Стихи останутся в облаке. Оставить их и на этом устройстве?
          </p>
          <button type="button" className={secondaryBtn} disabled={busy} onClick={() => handleSignOut(false)}>
            Выйти, стихи оставить
          </button>
          <button type="button" className={clsx(secondaryBtn, "text-red-700 dark:text-red-400")} disabled={busy} onClick={() => handleSignOut(true)}>
            Выйти и убрать стихи с устройства
          </button>
          <button type="button" className={clsx(linkBtn, "self-center py-1")} onClick={() => setConfirm(null)}>
            Отмена
          </button>
        </div>
      )}

      {confirm === 'delete' && (
        <div className="flex flex-col gap-2 p-3 rounded-xl border border-red-200 dark:border-red-900/60">
          <p className="text-sm text-zinc-700 dark:text-zinc-300">
            Аккаунт и облачная копия стихов будут удалены навсегда. {poemsCount ? 'Что сделать со стихами на этом устройстве?' : ''}
          </p>
          <ErrorNote text={actionError} />
          <button type="button" className={clsx(secondaryBtn, "text-red-700 dark:text-red-400")} disabled={busy} onClick={() => handleDelete(true)}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Удалить аккаунт и убрать стихи с устройства
          </button>
          {poemsCount > 0 && (
            <button type="button" className={secondaryBtn} disabled={busy} onClick={() => handleDelete(false)}>
              Удалить аккаунт, стихи оставить
            </button>
          )}
          <button type="button" className={clsx(linkBtn, "self-center py-1")} onClick={() => setConfirm(null)}>
            Отмена
          </button>
        </div>
      )}

      {!confirm && (
        <div className="flex flex-col gap-3">
          <div className="border-t border-zinc-100 dark:border-zinc-800 pt-2">
            <button
              type="button"
              onClick={toggleLinks}
              aria-expanded={linksOpen}
              className="w-full flex items-center justify-between py-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Link2 className="w-4 h-4" />
                <span>Мои ссылки на стихи</span>
              </span>
              <ChevronDown className={clsx("w-4 h-4 transition-transform", linksOpen && "rotate-180")} />
            </button>

            {linksOpen && (
              <div className="mt-2 flex flex-col gap-2">
                {linksLoading ? (
                  <div className="flex items-center gap-2 text-xs text-zinc-500 py-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Загружаем…
                  </div>
                ) : !linksSupported ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Управление ссылками будет доступно после обновления SQL-схемы.
                  </p>
                ) : sharedLinks.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Активных ссылок, созданных из этого аккаунта, нет.
                  </p>
                ) : (
                  <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800 rounded-xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden">
                    {sharedLinks.map((link) => (
                      <li key={link.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm bg-zinc-50/50 dark:bg-zinc-800/30">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                            {link.title || `Ссылка ?p=${link.id}`}
                          </p>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">
                            ?p={link.id}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRevokeLink(link.id)}
                          disabled={deletingLinkId === link.id}
                          aria-label={`Удалить ссылку ${link.id}`}
                          className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                        >
                          {deletingLinkId === link.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <ErrorNote text={linksError} />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <button type="button" onClick={() => setConfirm('signout')} className={clsx(secondaryBtn, "h-10")}>
              <LogOut className="w-4 h-4" />
              Выйти
            </button>
            <button type="button" onClick={() => setConfirm('delete')} className={clsx(linkBtn, "text-zinc-500 dark:text-zinc-500")}>
              Удалить аккаунт
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
