import { useEffect, useState } from 'react'
import { cellToLatLng, getResolution } from 'h3-js'

export const DAY = 86400,
  HOUR = 3600
export type Span = [number, number]
export type Stat = {
  n: number
  seconds: number
  unmapped: number
  unmappedSeconds: number
  activeDays: number
  local: number
  moving: number
  suspect: number
  unknown: number
  step: number
  series: number[][]
  heat: number[][]
}
export type Meta = { start: number; end: number; days: Span[]; audit: Record<string, number> }
export type City = [string, number, number, number, string]
export type Atlas = {
  cities: City[]
  land: number[][][]
  roads: number[][][]
  region: number[][][]
}
export type Segment = {
  id: number
  ts: number
  te: number
  dur: number
  selectedSeconds: number
  lon: number | null
  lat: number | null
  elon: number | null
  elat: number | null
  meters: number | null
  kind: string
}
export type Future = {
  cell: string
  lat: number
  lon: number
  pred: number
  lo: number
  hi: number
  last: number
  days: number
  history: number[]
  surprise: string
}
export type Outlook = {
  asOf: string
  start: string
  end: string
  model: string
  cells: Future[]
  validation: {
    byWeek: {
      start: string
      n: number
      mae: number
      baselineMae: number
      top10Recall: number
      coverage: number
    }[]
    mae: number
    baselineMae: number
    top10Recall: number
    coverage: number
    n: number
    start: string
    end: string
  }
}
export type Cell = [string, number, number, number, number]
export type Grid = { cells: Cell[]; baseline?: Cell[]; resolution: number; truncated: boolean }
export type ComparisonCoverage = {
  a: number
  b: number
  totalA: number
  totalB: number
  unequal: boolean
}
export type Camera = { lon: number; lat: number; z: number }
export type Mode = 'Explorer' | 'Compare' | 'Forecast'
export const initView = { lon: 3.07, lat: 35.03, z: 6.12 }
export const dt = (sec: number) => new Date(sec * 1000)
export const stamp = (day: string) => Date.parse(day + 'Z') / 1000
export const iso = (sec: number) => dt(sec).toISOString().slice(0, 16)
export const date = (sec: number, year = true) =>
  dt(sec).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: year ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
export const clock = (sec: number) => iso(sec).slice(11)
export const range = ([a, b]: Span) =>
  a % DAY || b % DAY
    ? date(a) +
      ' ' +
      clock(a) +
      ' – ' +
      (Math.floor(b / DAY) !== Math.floor(a / DAY)
        ? date(b, dt(a).getUTCFullYear() !== dt(b).getUTCFullYear()) + ' '
        : '') +
      clock(b)
    : (b - a <= DAY ? '' : date(a, dt(a).getUTCFullYear() !== dt(b - 1).getUTCFullYear()) + ' – ') +
      date(b - 1)
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const shortNumber = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
})
export const compact = (n: number) => shortNumber.format(n)
export const pct = (n: number) => (Number.isFinite(n) ? (n * 100).toFixed(1) + '%' : '—')
export const delta = (a: number, b: number) =>
  b ? (a >= b ? '+' : '−') + pct(Math.abs(a / b - 1)) : a ? 'New' : '—'
export function compareDelta(x: number, y: number, coverage: ComparisonCoverage) {
  if (!coverage.a) return 'No reporting'
  if (!coverage.b) return 'No baseline'
  if (!Number.isFinite(x + y)) return '—'
  if (!y) return x ? 'No B events' : '—'
  return delta(x, y)
}
export function reportingWarning(c: ComparisonCoverage) {
  if (!c.a && !c.b) return 'No source starts in either period. Changes are unavailable.'
  if (!c.a) return 'No reporting in A. Only earlier events can carry through.'
  if (!c.b) return 'No baseline. Period B has no source starts.'
  if (c.a < c.totalA || c.b < c.totalB) {
    const counts = 'A ' + c.a + '/' + c.totalA + ' · B ' + c.b + '/' + c.totalB
    return (
      'Partial reporting · ' +
      counts +
      (c.unequal
        ? ' source days. Unequal periods, raw totals.'
        : ' source days. Totals are unadjusted.')
    )
  }
  return c.unequal ? 'Periods differ in length. Total hours are unadjusted.' : ''
}
// Retain hours for large fleet totals while keeping short contributions visible.
export function totalDuration(seconds: number) {
  const s = Math.round(seconds)
  if (s < 60) return s + 's'
  if (s < HOUR) return Math.floor(s / 60) + 'm' + (s % 60 ? ' ' + (s % 60) + 's' : '')
  if (s < DAY) {
    const minutes = Math.round(s / 60)
    return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '')
  }
  return (
    (s / HOUR).toLocaleString('en-US', { maximumFractionDigits: s < 1000 * HOUR ? 1 : 0 }) + ' h'
  )
}
export const duration = (s: number) =>
  s >= 86400
    ? (s / DAY).toFixed(1) + 'd'
    : s >= 3600
      ? (s / HOUR).toFixed(1) + 'h'
      : s >= 60
        ? Math.floor(Math.round(s) / 60) + 'm ' + (Math.round(s) % 60) + 's'
        : Math.round(s) + 's'
export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))
export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const kinds: Record<string, string> = {
  clean: 'Exclude GPS flags',
  all: 'All events',
  local: 'Local ≤ 100 m',
  moving: 'Moving > 100 m',
  unknown: 'Missing endpoint',
  suspect: 'GPS flags only',
}
export const durationBin = (s: number) => (s < 120 ? 0 : s < 240 ? 1 : s < 420 ? 2 : 3)
export const sparse = (c: Cell, baseline?: number) =>
  c[1] < 10 || (baseline != null && baseline < 10)
export const center = (hex: string): Camera => {
  const [lat, lon] = cellToLatLng(hex)
  return {
    lat,
    lon,
    z: ({ 3: 8.35, 5: 11.25, 7: 14, 9: 16 } as Record<number, number>)[getResolution(hex)],
  }
}
type Place = { name: string; km: number; lat: number; lon: number }
const nearby = new WeakMap<City[], Map<string, Place>>()
export function place(hex: string, cities: City[]) {
  let cache = nearby.get(cities)
  if (!cache) {
    cache = new Map()
    nearby.set(cities, cache)
  }
  const found = cache.get(hex)
  if (found) return found
  const { lat, lon } = center(hex)
  const scale = 111 * Math.cos((lat * Math.PI) / 180)
  let best = Infinity,
    name = ''
  for (const [n, x, y] of cities) {
    const km = Math.hypot((lat - y) * 111, (lon - x) * scale)
    if (km < best) {
      best = km
      name = n
    }
  }
  const result = {
    name: best < 110 ? name : lat.toFixed(2) + '°, ' + lon.toFixed(2) + '°',
    km: best,
    lat,
    lon,
  }
  if (cache.size > 8000) cache.clear()
  cache.set(hex, result)
  return result
}
export function useData<T>(url: string) {
  const [result, set] = useState<{ url: string; data?: T; error?: string }>({ url: '' })
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!url) return
    const abort = new AbortController()
    fetch(url, { signal: abort.signal })
      .then(async (r) => {
        if (!r.ok) throw Error((await r.json()).detail || r.statusText)
        return r.json()
      })
      .then((data) => set({ url, data }))
      .catch((e) => {
        if (!abort.signal.aborted) set({ url, error: String(e.message) })
      })
    return () => abort.abort()
  }, [url, attempt])
  return {
    data: url && result.url === url ? result.data : undefined,
    loading: !!url && url !== result.url,
    error: url === result.url ? result.error : '',
    retry: () => {
      set({ url: '' })
      retry((x) => x + 1)
    },
  }
}
export const params = ([start, end]: Span, kind: string, focus = '') =>
  'start=' + start + '&end=' + end + '&kind=' + kind + (focus ? '&focus=' + focus : '')
export const observed = (span: Span, meta: Meta) =>
  meta.days.filter(([t, n]) => t >= span[0] - DAY + 1 && t < span[1] && n > 0).length
export const chartDays = (span: Span) => Math.ceil(span[1] / DAY) - Math.floor(span[0] / DAY)
