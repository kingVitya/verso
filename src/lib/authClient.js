import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabaseConfig'

// supabase-js is loaded only for people who use accounts:
// everyone else never downloads it.

export const AUTH_STORAGE_KEY = 'verso-auth'
const AUTH_URL_PARAMS = ['code', 'error', 'error_code', 'error_description', 'sb']

let clientPromise = null

export function getAuthClient() {
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          storageKey: AUTH_STORAGE_KEY,
          flowType: 'pkce', // auth codes in redirects instead of tokens in the URL
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    ).catch((err) => {
      clientPromise = null
      throw err
    })
  }
  return clientPromise
}

export function hasStoredSession() {
  try {
    return Boolean(localStorage.getItem(AUTH_STORAGE_KEY))
  } catch {
    return false
  }
}

/** Reads ?code / ?error_description left by a Google or email-link redirect. */
export function readAuthRedirect() {
  if (typeof window === 'undefined') return { isRedirect: false, error: null }
  const search = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const errorDescription = search.get('error_description') || hash.get('error_description')
  const errorCode = search.get('error_code') || hash.get('error_code') || search.get('error') || hash.get('error')
  return {
    isRedirect: Boolean(search.get('code') || errorCode),
    error: errorCode ? { code: errorCode, description: errorDescription || '' } : null,
  }
}

export function cleanAuthParamsFromUrl() {
  const url = new URL(window.location.href)
  let dirty = false
  for (const key of AUTH_URL_PARAMS) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key)
      dirty = true
    }
  }
  if (/error_description|access_token/.test(url.hash)) {
    url.hash = ''
    dirty = true
  }
  if (dirty) window.history.replaceState(window.history.state, '', url.toString())
}

export function authRedirectUrl() {
  return `${window.location.origin}/`
}

/** Human-readable Russian message for Supabase auth / network errors. */
export function authErrorMessage(error) {
  if (!error) return ''
  const code = error.code || ''
  const status = error.status
  const message = String(error.message || error.description || '')

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Нет подключения к интернету.'
  }
  if (status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || /rate limit/i.test(message)) {
    return 'Слишком много попыток. Подождите минуту и попробуйте снова.'
  }
  if (code === 'otp_expired' || (/expired|invalid/i.test(message) && /token|otp|code|link/i.test(message))) {
    return 'Код неверный или устарел. Запросите новый.'
  }
  if (code === 'email_address_invalid' || /invalid.*email|email.*invalid/i.test(message)) {
    return 'Проверьте адрес почты.'
  }
  if (code === 'signup_disabled') {
    return 'Регистрация новых аккаунтов сейчас отключена.'
  }
  if (code === 'provider_disabled' || /provider is not enabled/i.test(message)) {
    return 'Этот способ входа пока не включён.'
  }
  if (code === 'access_denied') {
    return 'Вход отменён.'
  }
  if (/fetch|network/i.test(message)) {
    return 'Не удалось связаться с сервером. Проверьте интернет.'
  }
  return 'Не получилось войти. Попробуйте ещё раз.'
}
