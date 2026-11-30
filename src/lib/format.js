/**
 * Russian plural form: pluralRu(21, ['стих', 'стиха', 'стихов']) → 'стих'
 */
export function pluralRu(n, [one, few, many]) {
  const abs = Math.abs(n) % 100
  const last = abs % 10
  if (abs > 10 && abs < 20) return many
  if (last === 1) return one
  if (last >= 2 && last <= 4) return few
  return many
}

const DAY = 24 * 60 * 60 * 1000

/**
 * Human relative date for "last practiced": «сегодня», «вчера», «3 дня назад», «12 марта».
 */
export function relativeDayRu(timestamp, now = Date.now()) {
  if (!timestamp) return ''
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const diffDays = Math.floor((startOfToday.getTime() - timestamp) / DAY) + 1

  if (timestamp >= startOfToday.getTime()) return 'сегодня'
  if (diffDays === 1) return 'вчера'
  if (diffDays < 7) return `${diffDays} ${pluralRu(diffDays, ['день', 'дня', 'дней'])} назад`
  return new Date(timestamp).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}
