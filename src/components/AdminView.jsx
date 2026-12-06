import { useState, useEffect, useCallback } from 'react'
import { ArrowLeft, RefreshCw, Loader2, AlertCircle } from 'lucide-react'
import clsx from 'clsx'
import { pluralRu } from '../lib/format'

const fmt = (n) => (Number(n) || 0).toLocaleString('ru-RU')

function formatMinutes(min) {
  const m = Number(min) || 0
  if (m < 60) return `${fmt(m)} мин`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest ? `${fmt(h)} ч ${rest} мин` : `${fmt(h)} ч`
}

const dayLabel = (iso, opts = { day: 'numeric', month: 'short' }) =>
  new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('ru-RU', opts)

function Tile({ label, value, sub }) {
  return (
    <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 flex flex-col gap-1 min-w-0">
      <span className="text-sm text-zinc-600 dark:text-zinc-400 truncate">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 truncate">{value}</span>
      {sub && <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate">{sub}</span>}
    </div>
  )
}

function Group({ title, children }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400 px-1">{title}</h3>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">{children}</div>
    </section>
  )
}

/** Single-series bar chart, one hue (the app's ink), hover/tap tooltip per bar. */
function DailyChart({ title, data, valueKey, format }) {
  const [active, setActive] = useState(null)
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0))
  const total = data.reduce((s, d) => s + (Number(d[valueKey]) || 0), 0)
  const shown = active !== null ? data[active] : null

  const W = 600
  const H = 160
  const gap = 2
  const barW = data.length ? W / data.length : W
  const ticks = [max, Math.round(max / 2)]

  return (
    <section className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
        <span className="text-sm tabular-nums text-zinc-600 dark:text-zinc-400" aria-live="polite">
          {shown ? `${dayLabel(shown.day)}: ${format(shown[valueKey])}` : `за 30 дней: ${format(total)}`}
        </span>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="w-full h-40 block"
          role="img"
          aria-label={`${title} по дням за 30 дней`}
          onMouseLeave={() => setActive(null)}
        >
          {ticks.map((t) => (
            <line
              key={t}
              x1="0"
              x2={W}
              y1={H - (t / max) * (H - 8)}
              y2={H - (t / max) * (H - 8)}
              className="stroke-zinc-200 dark:stroke-zinc-800"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {data.map((d, i) => {
            const v = Number(d[valueKey]) || 0
            const h = v > 0 ? Math.max(2, (v / max) * (H - 8)) : 0
            const x = i * barW + gap / 2
            const w = Math.max(1, barW - gap)
            const r = Math.min(4, w / 2, h)
            return (
              <g key={d.day} onMouseEnter={() => setActive(i)} onClick={() => setActive(active === i ? null : i)}>
                {/* Hit target: the whole column, bigger than the bar */}
                <rect x={i * barW} y="0" width={barW} height={H} fill="transparent" />
                {h > 0 && (
                  <path
                    d={`M${x},${H} V${H - h + r} Q${x},${H - h} ${x + r},${H - h} H${x + w - r} Q${x + w},${H - h} ${x + w},${H - h + r} V${H} Z`}
                    className={clsx(
                      "transition-opacity",
                      "fill-ink dark:fill-ink-bright",
                      active !== null && active !== i && "opacity-40"
                    )}
                  />
                )}
              </g>
            )
          })}
        </svg>
        <span className="absolute top-0 left-0 text-[11px] tabular-nums text-zinc-500 bg-white/80 dark:bg-zinc-900/80 pr-1">
          {format(max)}
        </span>
      </div>

      <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
        <span>{data[0] ? dayLabel(data[0].day) : ''}</span>
        <span>{data.length ? dayLabel(data[data.length - 1].day) : ''}</span>
      </div>

      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}><th scope="row">{dayLabel(d.day)}</th><td>{format(d[valueKey])}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

export default function AdminView({ getClient, onBack }) {
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const client = await getClient()
      const { data, error: rpcError } = await client.rpc('admin_stats')
      if (rpcError) throw rpcError
      setStats(data)
    } catch (err) {
      console.error('admin_stats failed', err)
      setError(err?.code === '42501'
        ? 'Нет прав администратора.'
        : err?.code === 'PGRST202' || /admin_stats/.test(err?.message || '')
          ? 'Статистика ещё не настроена: выполните supabase/admin_schema.sql.'
          : 'Не удалось загрузить статистику.')
    } finally {
      setLoading(false)
    }
  }, [getClient])

  useEffect(() => {
    load()
  }, [load])

  const a = stats?.accounts || {}
  const p = stats?.poems || {}
  const u = stats?.usage || {}
  const daily = stats?.daily || []
  const avgPerDevice = u.devices_7d ? Math.round(u.minutes_7d / u.devices_7d) : 0

  return (
    <div className="flex flex-col gap-5 max-w-3xl mx-auto">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 h-10 px-2 -ml-2 rounded-xl text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Настройки
        </button>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          aria-label="Обновить"
          className="w-10 h-10 flex items-center justify-center rounded-xl text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <RefreshCw className={clsx("w-4 h-4", loading && "animate-spin")} />
        </button>
      </div>

      <h2 className="font-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-100 px-1 -mt-2">Статистика</h2>

      {error && (
        <div role="alert" className="p-3 rounded-xl text-sm flex items-start gap-2 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading && !stats && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-zinc-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Считаем…
        </div>
      )}

      {stats && (
        <>
          <Group title="Аккаунты">
            <Tile label="Всего" value={fmt(a.total)} sub={`Google ${fmt(a.google)} · почта ${fmt(a.email)}`} />
            <Tile label="Новые за 7 дней" value={fmt(a.new_7d)} sub={`за 30 дней: ${fmt(a.new_30d)}`} />
            <Tile label="Входили за 7 дней" value={fmt(a.active_7d)} />
          </Group>

          <Group title="Использование">
            <Tile label="Устройств сегодня" value={fmt(u.devices_today)} sub={`7 дней: ${fmt(u.devices_7d)} · 30: ${fmt(u.devices_30d)}`} />
            <Tile label="Время сегодня" value={formatMinutes(u.minutes_today)} sub={`7 дней: ${formatMinutes(u.minutes_7d)}`} />
            <Tile label="В среднем на устройство" value={formatMinutes(avgPerDevice)} sub="за 7 дней" />
            <Tile label="Время всего" value={formatMinutes(u.minutes_all)} sub={`${fmt(u.devices_all)} ${pluralRu(u.devices_all || 0, ['устройство', 'устройства', 'устройств'])}`} />
            <Tile label="Повторов за 7 дней" value={fmt(u.practice_7d)} sub={`всего: ${fmt(u.practice_all)}`} />
          </Group>

          <Group title="Стихи">
            <Tile label="В каталоге" value={fmt(p.catalog)} sub={`вкладок: ${fmt(p.collections)}`} />
            <Tile label="В облаке у пользователей" value={fmt(p.cloud)} sub={p.cloud_avg ? `в среднем ${p.cloud_avg} на аккаунт` : undefined} />
            <Tile label="Поделились ссылкой" value={fmt(p.shared)} sub={`за 7 дней: ${fmt(p.shared_7d)}`} />
          </Group>

          <DailyChart title="Время в приложении" data={daily} valueKey="minutes" format={formatMinutes} />
          <DailyChart title="Устройства в день" data={daily} valueKey="devices" format={fmt} />

          {stats.top_catalog?.length > 0 && (
            <section className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 flex flex-col gap-2">
              <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">Чаще всего добавляют из каталога</h3>
              <ol className="flex flex-col">
                {stats.top_catalog.map((t, i) => (
                  <li key={`${t.author}-${t.title}`} className="flex items-baseline gap-3 py-2 border-t first:border-t-0 border-zinc-100 dark:border-zinc-800">
                    <span className="w-5 text-sm tabular-nums text-zinc-500">{i + 1}</span>
                    <span className="flex-1 min-w-0 truncate text-sm text-zinc-900 dark:text-zinc-100">
                      {t.title} <span className="text-zinc-500">· {t.author}</span>
                    </span>
                    <span className="text-sm tabular-nums text-zinc-700 dark:text-zinc-300">{fmt(t.added)}</span>
                  </li>
                ))}
              </ol>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Считаются только аккаунты с синхронизацией.</p>
            </section>
          )}

          <p className="text-xs text-zinc-500 dark:text-zinc-400 px-1">
            Время считается, только пока приложение открыто и им пользуются. Статистика анонимная: случайный ID устройства, без имён и почты. Дни по московскому времени.
          </p>
        </>
      )}
    </div>
  )
}
