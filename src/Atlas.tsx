import { useEffect, useMemo, useRef, useState } from 'react'
import { cellToBoundary, cellToLatLng, getResolution, isValidCell } from 'h3-js'
import {
  Plus,
  Minus,
  Crosshair,
  Maximize2,
  Minimize2,
  Search,
  Layers,
  ChevronDown,
  MapPin,
  Expand,
  LoaderCircle,
  ZoomIn,
  Sun,
  Moon,
  X,
} from 'lucide-react'
import {
  type Camera,
  type Atlas,
  type Cell,
  type ComparisonCoverage,
  type Grid,
  type Span,
  type Future,
  type Mode,
  type Segment,
  initView,
  useData,
  clamp,
  place,
  durationBin,
  fmt,
  duration,
  compareDelta,
  totalDuration,
  sparse,
  pct,
} from './model'
import { SizeLegend, durationTones, hexScale } from './MapLegend'

const rad = Math.PI / 180,
  merc = (lat: number) => Math.asinh(Math.tan(lat * rad)) / rad
const inv = (y: number) => Math.atan(Math.sinh(y * rad)) / rad
const scale = (z: number) => (256 * 2 ** z) / 360
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
const border = (g: Cell) => cellToBoundary(g[0])
const colors = ['#61c6f8', '#9eafbf', '#ff9759', '#ce96f3']
const diffColor = (a: number, b: number) =>
  !b ? colors[3] : a < b * 0.9 ? colors[0] : a > b * 1.1 ? colors[2] : colors[1]
export function viewForSegment(s: Segment): Camera | null {
  const a = s.lon ?? s.elon,
    b = s.lat ?? s.elat
  if (a == null || b == null) return null
  const c = s.elon ?? a,
    d = s.elat ?? b
  return {
    lon: (a + c) / 2,
    lat: inv((merc(b) + merc(d)) / 2),
    z: clamp(
      Math.log2((230 * 360) / 256 / Math.max(0.003, Math.abs(c - a), Math.abs(merc(d) - merc(b)))),
      2,
      16,
    ),
  }
}
// Group nearby features once. At city zoom, only draw batches whose bounds
// intersect the viewport. Keep whole coast polygons together to preserve fills.
function paths(lines: number[][][]) {
  const batches = new Map<
    string,
    { path: Path2D; left: number; right: number; top: number; bottom: number }
  >()
  for (const line of lines) {
    if (!line.length) continue
    const a = line[0]
    const key = Math.floor(a[0] / 3) + ',' + Math.floor(a[1] / 3)
    let b = batches.get(key)
    if (!b) {
      b = { path: new Path2D(), left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
      batches.set(key, b)
    }
    for (let i = 0; i < line.length; i++) {
      const x = line[i][0],
        y = -merc(line[i][1])
      if (i) b.path.lineTo(x, y)
      else b.path.moveTo(x, y)
      b.left = Math.min(b.left, x)
      b.right = Math.max(b.right, x)
      b.top = Math.min(b.top, y)
      b.bottom = Math.max(b.bottom, y)
    }
  }
  return Array.from(batches.values())
}
type Props = {
  presenting: boolean
  light: boolean
  daylight: (light: boolean) => void
  pointTo: (cell: string) => void
  forecastFilter: string
  clearForecast: () => void
  geo: Atlas
  mode: Mode
  q: string
  baseline?: Span
  coverage: ComparisonCoverage
  view: Camera
  move: (v: Camera) => void
  selected: string
  select: (id: string) => void
  highlight: string
  setGrid: (g: Cell[]) => void
  forecasts: Future[]
  segment?: Segment
  reset: () => void
}
export default function AtlasMap({
  presenting,
  light,
  daylight,
  pointTo,
  forecastFilter,
  clearForecast,
  geo,
  mode,
  q,
  baseline,
  coverage,
  view,
  move,
  selected,
  select,
  highlight,
  setGrid,
  forecasts,
  segment,
  reset,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null),
    frame = useRef<HTMLDivElement>(null)
  const [size, resize] = useState([0, 0]),
    [w, h] = size
  const [hover, point] = useState<{ x: number; y: number; c: Cell } | null>(null)
  const [magnify, lens] = useState(false)
  const [band, selectBand] = useState<number | null>(null)
  const [cursor, track] = useState<{ x: number; y: number } | null>(null)
  const magnifier = useRef<HTMLCanvasElement>(null)
  const [full, enlarge] = useState(false),
    [text, type] = useState(''),
    [search, open] = useState(false)
  const [menu, toggle] = useState(false),
    [roads, lines] = useState(true),
    [labels, names] = useState(true),
    [thin, showThin] = useState(true)
  const [metric, measure] = useState<'Mean' | 'Total'>('Mean')
  const ref = useRef<{ x: number; y: number; v: Camera; moved: boolean } | null>(null)
  const hits = useRef<{ x: number; y: number; r: number; c: Cell }[]>([])
  const s = scale(view.z),
    my = merc(view.lat)
  const proj = mode === 'Forecast',
    compare = mode === 'Compare'
  const qb = baseline ? '&startB=' + baseline[0] + '&endB=' + baseline[1] : ''
  const unavailable = compare && (!coverage.a || !coverage.b)
  const res = proj ? 5 : view.z < 5.85 ? 3 : view.z < 9 ? 5 : view.z < 12 ? 7 : 9
  const bounds =
    res < 7
      ? ''
      : '&west=' +
        (view.lon - w / s / 2) +
        '&east=' +
        (view.lon + w / s / 2) +
        '&south=' +
        inv(my - h / s / 2) +
        '&north=' +
        inv(my + h / s / 2)
  const tones = durationTones(light)
  const differences = light ? ['#275fae', '#788b94', '#bf5008', '#7048ac'] : colors
  const query = '&res=' + res + bounds
  const [area, lookup] = useState(query)
  useEffect(() => {
    point(null)
    track(null)
    pointTo('')
  }, [q, qb, mode, area, view, pointTo, band, forecastFilter, thin])
  useEffect(() => {
    lens(false)
    toggle(false)
    open(false)
  }, [mode])
  useEffect(() => {
    selectBand(null)
    showThin(true)
  }, [mode, selected, unavailable])
  useEffect(() => {
    pointTo(hover?.c[0] ?? '')
  }, [hover?.c[0], pointTo])
  useEffect(() => {
    const t = setTimeout(() => lookup(query), 120)
    return () => clearTimeout(t)
  }, [query])
  const map = useData<Grid>(!proj && w && h ? '/api/map?' + q + qb + area : '')
  // When the viewport changes within the same selection, keep the old grid
  // visible during the fetch. Never reuse cells across time or event filters.
  const scope = mode + q + qb
  const lastGrid = useRef<{ scope: string; data?: Grid }>({ scope: '' })
  const waiting = map.loading
  const currentGrid =
    map.data ?? (waiting && lastGrid.current.scope === scope ? lastGrid.current.data : undefined)
  const actualRes = currentGrid?.resolution ?? res
  const baselineGrid = currentGrid?.baseline
  useEffect(() => {
    if (map.data) lastGrid.current = { scope, data: map.data }
  }, [map.data, scope])
  const previous = useMemo(() => new Map(baselineGrid?.map((c) => [c[0], c])), [baselineGrid])
  const future = useMemo(() => new Map(forecasts.map((f) => [f.cell, f])), [forecasts])
  const records = useMemo(() => {
    if (proj)
      return forecasts
        .filter((f) => forecastFilter === 'all' || f.surprise === forecastFilter)
        .map((f): Cell => [f.cell, f.pred, 0, f.days, 0])
    const rows = currentGrid?.cells ?? []
    if (!baselineGrid) return rows
    const ids = new Set(rows.map((c) => c[0]))
    return rows.concat(
      baselineGrid.filter((c) => !ids.has(c[0])).map((c): Cell => [c[0], 0, 0, 0, 0]),
    )
  }, [proj, forecasts, forecastFilter, currentGrid, baselineGrid])
  const cells = useMemo(
    () =>
      records.map((c) => {
        const [lat, lon] = cellToLatLng(c[0])
        return { c, lat, lon, y: merc(lat), pts: border(c).map(([b, a]) => [a, merc(b)]) }
      }),
    [records],
  )
  const bucket = (c: Cell) => {
    if (unavailable) return 3
    if (proj || compare) {
      const base = proj ? future.get(c[0])?.last : previous.get(c[0])?.[2]
      return colors.indexOf(diffColor(c[proj ? 1 : 2], base || 0))
    }
    return metric === 'Mean'
      ? durationBin(c[2] / c[1])
      : c[2] < 3600
        ? 0
        : c[2] < 86400
          ? 1
          : c[2] < 864000
            ? 2
            : 3
  }
  const isSparse = (c: Cell) => sparse(c, compare ? (previous.get(c[0])?.[1] ?? 0) : undefined)
  const shown = useMemo(
    () => cells.filter(({ c }) => (thin || !isSparse(c)) && (band === null || bucket(c) === band)),
    [cells, previous, thin, metric, band, proj, compare, future, unavailable],
  )
  const visible = useMemo(
    () =>
      shown.filter(
        ({ lon, y }) => Math.abs(lon - view.lon) * s < w / 2 && Math.abs(y - my) * s < h / 2,
      ),
    [shown, s, w, h, view, my],
  )
  useEffect(() => {
    // Keep linked charts out of the pan loop and coalesce repeated wheel events.
    if (waiting || (!proj && query !== area)) return
    const timer = setTimeout(() => setGrid(visible.map((o) => o.c)), 60)
    return () => clearTimeout(timer)
  }, [visible, setGrid, waiting, proj, query, area])
  const layers = useMemo(
    () => ({ land: paths(geo.land), roads: paths(geo.roads), region: paths(geo.region) }),
    [geo],
  )
  useEffect(() => {
    const obs = new ResizeObserver(([r]) => resize([r.contentRect.width, r.contentRect.height]))
    obs.observe(frame.current!)
    function esc(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        enlarge(false)
        lens(false)
        open(false)
        toggle(false)
      }
    }
    window.addEventListener('keydown', esc)
    return () => {
      obs.disconnect()
      window.removeEventListener('keydown', esc)
    }
  }, [])
  // Animate deliberate button zooms. Wheel and drag gestures follow input directly.
  const animation = useRef(0)
  const lastFrame = useRef(view)
  const stop = () => cancelAnimationFrame(animation.current)
  useEffect(() => stop, [])
  useEffect(() => {
    if (lastFrame.current !== view) stop()
  }, [view])
  const zoom = (amount: number, x = w / 2, y = h / 2, ease = false) => {
    stop()
    const z = clamp(view.z + amount, 3.6, proj ? 10 : 16)
    if (ease && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const from = performance.now()
      const step = (now: number) => {
        const t = clamp((now - from) / 210, 0, 1)
        lastFrame.current = { ...view, z: view.z + (z - view.z) * (1 - (1 - t) ** 3) }
        move(lastFrame.current)
        if (t < 1) animation.current = requestAnimationFrame(step)
      }
      animation.current = requestAnimationFrame(step)
      return
    }
    move({
      lon: view.lon + (x - w / 2) * (1 / s - 1 / scale(z)),
      lat: inv(my - (y - h / 2) * (1 / s - 1 / scale(z))),
      z,
    })
    point(null)
  }
  useEffect(() => {
    const el = canvas.current!
    const wheel = (ev: WheelEvent) => {
      if (ev.ctrlKey) return
      ev.preventDefault()
      zoom(clamp(-ev.deltaY * 0.004, -1.2, 1.2), ev.offsetX, ev.offsetY)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  const peak = useMemo(
    () => Math.max(1, ...records.map((c) => Math.max(c[1], previous.get(c[0])?.[1] ?? 0))),
    [records, previous],
  )
  const color = (c: Cell) => (proj || compare ? differences : tones)[bucket(c)]
  useEffect(() => {
    if (!w || !h) return
    const el = canvas.current!,
      g = el.getContext('2d')!,
      dpr = Math.min(window.devicePixelRatio || 1, 2)
    el.width = Math.round(w * dpr)
    el.height = Math.round(h * dpr)
    g.scale(dpr, dpr)
    const xy = (lon: number, lat: number) => [
      w / 2 + (lon - view.lon) * s,
      h / 2 + (my - merc(lat)) * s,
    ]
    const draw = (
      layer: ReturnType<typeof paths>,
      stroke: string,
      width: number,
      fill?: string,
    ) => {
      g.save()
      g.translate(w / 2 - view.lon * s, h / 2 + my * s)
      g.scale(s, s)
      if (fill) g.fillStyle = fill
      g.strokeStyle = stroke
      g.lineWidth = width / s
      const dx = (w / 2 + width) / s,
        dy = (h / 2 + width) / s
      for (const b of layer) {
        if (
          b.left > view.lon + dx ||
          b.right < view.lon - dx ||
          b.top > -my + dy ||
          b.bottom < -my - dy
        )
          continue
        if (fill) g.fill(b.path)
        g.stroke(b.path)
      }
      g.restore()
    }
    const sea = g.createLinearGradient(0, 0, 0, h)
    sea.addColorStop(0, light ? '#c2dfe9' : '#081c32')
    sea.addColorStop(1, light ? '#d2eaf3' : '#14344b')
    g.fillStyle = sea
    g.fillRect(0, 0, w, h)
    draw(layers.land, light ? '#abccdb' : '#2a4e65', 5)
    draw(layers.land, light ? '#86aab5' : '#6e8ca1', 1.12, light ? '#f4f1e9' : '#20394b')
    draw(layers.region, light ? '#c3c9c5' : '#455e6e', 0.75)
    if (roads) draw(layers.roads, light ? '#d1b995' : '#86919b8c', view.z > 9 ? 1.6 : 0.65)
    g.lineWidth = 0.6
    g.strokeStyle = light ? '#53798a18' : '#ccedff10'
    const spacing = 10 ** Math.round(Math.log10(125 / s))
    for (
      let a = Math.ceil((view.lon - w / 2 / s) / spacing) * spacing;
      a < view.lon + w / 2 / s;
      a += spacing
    ) {
      const x = xy(a, 0)[0]
      g.beginPath()
      g.moveTo(x, 0)
      g.lineTo(x, h)
      g.stroke()
    }
    for (
      let b = Math.ceil(inv(my - h / 2 / s) / spacing) * spacing;
      b < inv(my + h / 2 / s);
      b += spacing
    ) {
      const y = xy(0, b)[1]
      g.beginPath()
      g.moveTo(0, y)
      g.lineTo(w, y)
      g.stroke()
    }
    if (labels && view.z < 8) {
      g.textAlign = 'center'
      g.fillStyle = light ? '#536774a8' : '#b9cde6a1'
      g.font = presenting ? '650 14px Montserrat, sans-serif' : '600 11px Montserrat, sans-serif'
      for (const [txt, a, b] of [
        ['A L G E R I A', 2.5, 31.87],
        ['T U N I S I A', 9.65, 34.1],
        ['M O R O C C O', -5.9, 32.2],
        ['L I B Y A', 14.7, 30.7],
        ['S P A I N', -3, 39.4],
        ['M e d i t e r r a n e a n   S e a', 2.3, 38.2],
      ] as [string, number, number][]) {
        const [x, y] = xy(a, b)
        const half = g.measureText(txt).width / 2
        if (
          x - half >= 8 &&
          x + half < w - 8 &&
          y >= 16 &&
          y < h - 9 &&
          !(x - half < 280 && y < 58) &&
          !(x - half < (proj ? 250 : 280) && y > h - (actualRes < res ? 150 : 128)) &&
          !(x + half > w - 60 && y < 286)
        )
          g.fillText(txt, x, y)
      }
    }
    hits.current = []
    const polygon = (points: number[][], factor: number, x: number, y: number) => {
      g.beginPath()
      points.forEach(([a, b], i) => {
        const u = x + (w / 2 + (a - view.lon) * s - x) * factor,
          v = y + (h / 2 + (my - b) * s - y) * factor
        i ? g.lineTo(u, v) : g.moveTo(u, v)
      })
      g.closePath()
    }
    for (const { c, lon, lat, pts } of shown) {
      const [x, y] = xy(lon, lat)
      const r = Math.hypot(pts[0][0] - lon, pts[0][1] - merc(lat)) * s
      if (x < -r || y < -r || x > w + r || y > h + r) continue
      const n = Math.max(c[1], previous.get(c[0])?.[1] ?? 0)
      const factor = hexScale(n, peak)
      const active = selected === c[0]
      polygon(pts, 0.99, x, y)
      g.strokeStyle = active ? (light ? '#113943' : '#fff') : light ? '#46647826' : '#adcdd729'
      g.lineWidth = active ? 1.7 : 0.55
      g.stroke()
      polygon(pts, factor, x, y)
      g.fillStyle = color(c)
      if (isSparse(c)) {
        g.globalAlpha = proj ? 0.6 : 0.85
        g.strokeStyle = g.fillStyle
        g.lineWidth = 1
        g.stroke()
      } else {
        g.globalAlpha = active ? 1 : 0.93
        g.fill()
      }
      g.globalAlpha = 1
      hits.current.push({ x, y, r, c })
    }
    if (selected) {
      polygon(
        cellToBoundary(selected).map(([b, a]) => [a, merc(b)]),
        1,
        0,
        0,
      )
      g.lineWidth = 1.7
      g.strokeStyle = light ? '#073e46' : '#fff'
      g.setLineDash([6, 4])
      g.stroke()
      g.setLineDash([])
    }
    if (labels) {
      const used: number[][] = []
      g.textAlign = 'left'
      g.lineJoin = 'round'
      for (const [name, a, b, pop, cc] of geo.cities) {
        const [x, y] = xy(a, b)
        if (
          x < 0 ||
          y < 0 ||
          x > w ||
          y > h ||
          pop < 160000 * 2 ** (6.3 - view.z) * (cc === 'DZA' ? 1 : 2.8)
        )
          continue
        const big = pop >= 500000 || view.z > 9
        const font = presenting ? (big ? '750 18px' : '650 15px') : big ? '700 14px' : '580 12px'
        g.font = font + ' Roboto, sans-serif'
        const length = g.measureText(name).width + 12,
          ty = y - 10
        if (
          x + length > w - 8 ||
          ty < 15 ||
          ty > h - 10 ||
          (ty < (presenting ? 74 : 60) && x < (presenting ? 360 : 310)) ||
          (presenting ? x + length > w - 58 && ty < 345 : x > w - 115 && ty < 290) ||
          (presenting && x + length > w - 176 && ty > h - 60) ||
          (presenting
            ? x < 380 && ty > h - 156
            : x < (proj ? 244 : 280) && ty > h - (actualRes < res ? 150 : 124))
        )
          continue
        if (used.some(([x0, y0, x1]) => x - 8 < x1 && x + length > x0 && Math.abs(ty - y0) < 36))
          continue
        used.push([x - 8, ty, x + length + 10])
        g.strokeStyle = light ? '#fffefaed' : '#112238dc'
        g.lineWidth = presenting ? 4 : 3
        g.strokeText(name, x + 5, ty)
        g.fillStyle = light ? '#213c47' : big ? '#f1f7ff' : '#cfdae8'
        g.fillText(name, x + 5, ty)
        g.beginPath()
        g.arc(x, y, 2.2, 0, 2 * Math.PI)
        g.stroke()
        g.fill()
      }
    }
    if (segment) {
      const { lon, lat, elon, elat } = segment
      const a = lon != null && lat != null ? xy(lon, lat) : null,
        b = elon != null && elat != null ? xy(elon, elat) : null
      if (a && b) {
        g.beginPath()
        g.moveTo(a[0], a[1])
        g.lineTo(b[0], b[1])
        g.lineWidth = 5
        g.strokeStyle = '#0a192d'
        g.stroke()
        g.setLineDash([6, 4])
        g.lineWidth = 2.5
        g.strokeStyle = 'white'
        g.stroke()
        g.setLineDash([])
      }
      for (const [p, txt, dx] of [
        [a, 'A', -12],
        [b, 'B', 12],
      ] as [number[] | null, string, number][]) {
        if (!p) continue
        g.beginPath()
        g.arc(p[0], p[1], 4, 0, Math.PI * 2)
        g.fillStyle = '#fff'
        g.fill()
        g.beginPath()
        g.arc(p[0] + dx, p[1] - 13, 10, 0, Math.PI * 2)
        g.fillStyle = dx > 0 ? '#ffbd68' : '#38d9bb'
        g.fill()
        g.textAlign = 'center'
        g.fillStyle = '#092039'
        g.font = presenting ? 'bold 16px sans-serif' : 'bold 12px sans-serif'
        g.fillText(txt, p[0] + dx, p[1] - 9)
      }
    }
  }, [
    size,
    presenting,
    view,
    layers,
    labels,
    roads,
    shown,
    light,
    peak,
    selected,
    segment,
    metric,
    previous,
    unavailable,
    actualRes,
    res,
  ])
  // The lens samples the already rendered surface, without reprojecting or
  // changing the H3 aggregation, the camera, or the map hit coordinates.
  useEffect(() => {
    const glass = magnifier.current,
      source = canvas.current
    if (!magnify || !cursor || !glass || !source || !w || !h) return
    const ctx = glass.getContext('2d')!
    const r = glass.width / 2
    ctx.fillStyle = light ? '#d2eaf3' : '#0d2239'
    ctx.fillRect(0, 0, glass.width, glass.height)
    const span = glass.clientWidth / 2.5
    const ratio = source.width / w
    ctx.drawImage(
      source,
      (cursor.x - span / 2) * ratio,
      (cursor.y - span / 2) * ratio,
      span * ratio,
      span * ratio,
      0,
      0,
      glass.width,
      glass.height,
    )
    ctx.beginPath()
    ctx.arc(r, r, 8, 0, 2 * Math.PI)
    ctx.lineWidth = 4
    ctx.strokeStyle = '#112636'
    ctx.stroke()
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 2
    ctx.stroke()
  }, [cursor, magnify, w, h, shown, light, metric, labels, roads, presenting])
  function hit(x: number, y: number) {
    let best = Infinity,
      result
    for (const item of hits.current) {
      const d = Math.hypot(item.x - x, item.y - y)
      if (d < Math.max(5, item.r) && d < best) {
        result = item.c
        best = d
      }
    }
    return result
  }
  const at = hover?.c
  const highlighted = highlight || at?.[0]
  const indicator = useMemo(() => {
    if (!highlighted) return
    const [lat, lon] = cellToLatLng(highlighted)
    return { left: w / 2 + (lon - view.lon) * s, top: h / 2 + (my - merc(lat)) * s }
  }, [highlighted, view, s, my, w, h])
  const tip = at && place(at[0], geo.cities)
  const f = at && future.get(at[0]),
    prior = at && previous.get(at[0])
  const km = (111.32 * Math.cos(rad * view.lat)) / s
  const bar =
    [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]
      .filter((x) => x <= km * 86)
      .at(-1) || 0.01
  const loading = waiting || (!proj && area !== query)
  const id = text.trim().toLowerCase()
  const validCell =
    /^[0-9a-f]{15}$/.test(id) &&
    isValidCell(id) &&
    [3, 5, 7, 9].includes(getResolution(id)) &&
    (!proj || future.has(id))
  const searchResults = useMemo(
    () =>
      geo.cities
        .filter(
          (c) =>
            c[4] === 'DZA' &&
            normalize(c[0]).includes(normalize(text).replace('tamanrasset', 'tamanghasset')),
        )
        .slice(0, 6),
    [geo.cities, text],
  )
  const goToCell = () => {
    selectBand(null)
    clearForecast()
    select(id)
    open(false)
    type('')
    enlarge(false)
  }
  const go = (entry: Atlas['cities'][0]) => {
    if (selected || segment) reset()
    selectBand(null)
    move({ lon: entry[1], lat: entry[2], z: proj ? 8 : 10.6 })
    open(false)
    type('')
  }
  return (
    <section
      className={
        'map' + (full ? ' full' : '') + (light ? ' daylight' : '') + (magnify ? ' magnify' : '')
      }
      ref={frame}
      aria-label="Interactive low signal map"
    >
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="Map. Drag to pan, scroll to zoom or use arrow and plus or minus keys. Select a zone using the ranked list."
        onPointerDown={(e) => {
          stop()
          track(null)
          point(null)
          ref.current = { x: e.clientX, y: e.clientY, v: view, moved: false }
          e.currentTarget.setPointerCapture(e.pointerId)
          toggle(false)
          open(false)
        }}
        onPointerMove={(e) => {
          const p = ref.current,
            { offsetX: x, offsetY: y } = e.nativeEvent
          if (p) {
            const dx = p.x - e.clientX,
              dy = p.y - e.clientY
            if (Math.hypot(dx, dy) > 3) p.moved = true
            if (p.moved) {
              move({
                ...p.v,
                lon: clamp(p.v.lon + dx / s, -34, 40),
                lat: clamp(inv(merc(p.v.lat) - dy / s), -3, 58),
              })
              point(null)
            }
          } else {
            if (magnify) track({ x, y })
            const c = hit(x, y)
            point(c ? { x, y, c } : null)
          }
        }}
        onPointerLeave={() => {
          point(null)
          track(null)
        }}
        onPointerCancel={() => (ref.current = null)}
        onPointerUp={(e) => {
          const p = ref.current
          ref.current = null
          const { offsetX, offsetY } = e.nativeEvent
          if (p && !p.moved && !loading) {
            const c = hit(offsetX, offsetY)
            if (c) {
              selectBand(null)
              track(null)
              select(c[0])
              point(null)
              enlarge(false)
            }
          }
        }}
        onKeyDown={(e) => {
          if (['+', '=', '-'].includes(e.key)) zoom(e.key === '-' ? -1 : 1)
          if (e.key.startsWith('Arrow')) {
            e.preventDefault()
            move({
              ...view,
              lon:
                view.lon + ((e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) * 80) / s,
              lat: inv(my + ((e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0) * 80) / s),
            })
          }
        }}
        style={{ cursor: hover ? 'pointer' : 'grab' }}
      />
      {indicator && (!cursor || !magnify) && !loading && (
        <span className="locationHalo" style={indicator} />
      )}
      {magnify && cursor && (
        <canvas
          className="loupe"
          aria-hidden="true"
          width={320}
          height={320}
          ref={magnifier}
          style={{ left: cursor.x, top: cursor.y }}
        />
      )}
      <div className="mapTop">
        <div className="mapsearch">
          <Search size={15} />
          <input
            aria-label="Find a city or H3 cell"
            placeholder="City or H3 cell"
            value={text}
            onFocus={() => open(true)}
            onClick={() => open(true)}
            onChange={(e) => {
              type(e.target.value)
              open(true)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (validCell) goToCell()
                else if (searchResults.length) go(searchResults[0])
              }
            }}
          />
          {search && (
            <>
              <button
                aria-label="Close search"
                onClick={() => {
                  open(false)
                  type('')
                }}
              >
                <X size={14} />
              </button>
              <div className="popup cities">
                {validCell ? (
                  <button onClick={goToCell}>
                    <MapPin size={14} />
                    {id}
                  </button>
                ) : (
                  searchResults.map((c) => (
                    <button key={c.slice(0, 3).join()} onClick={() => go(c)}>
                      <MapPin size={14} />
                      {c[0]}
                    </button>
                  ))
                )}
                {!validCell && !searchResults.length && <p>No matching city or supported cell</p>}
              </div>
            </>
          )}
        </div>
        <button
          className="glass"
          onClick={() => {
            toggle(!menu)
            open(false)
          }}
        >
          <Layers size={15} />
          Layers
          <ChevronDown size={13} />
        </button>
        {menu && (
          <div className="popup layerMenu">
            <b>Map layers · H3 resolution {actualRes}</b>
            {(
              [
                [labels, names, 'Place labels'],
                [roads, lines, 'Major roads'],
                [thin, showThin, 'Sparse cells'],
              ] as const
            ).map(([val, fn, label]) => (
              <label key={label}>
                <input type="checkbox" checked={val} onChange={() => fn(!val)} />
                {label}
              </label>
            ))}
            <small>
              {actualRes < res
                ? 'Dense area. Zoom in to see finer cells.'
                : 'H3 resolution adapts to zoom.'}{' '}
              Place labels use the closest gazetteer entry to the cell centre.
            </small>
          </div>
        )}
        {loading && <LoaderCircle className="spin" size={18} />}
      </div>
      <div className="mapTools">
        <button title={full ? 'Exit full screen' : 'Full screen'} onClick={() => enlarge(!full)}>
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button
          title="Magnify 2.5×"
          aria-label="Magnify 2.5×"
          aria-pressed={magnify}
          onClick={() => {
            lens(!magnify)
            track(null)
          }}
        >
          <ZoomIn />
        </button>
        <button
          title={light ? 'Dark map' : 'Light map'}
          aria-label={light ? 'Dark map' : 'Light map'}
          onClick={() => daylight(!light)}
        >
          {light ? <Moon /> : <Sun />}
        </button>
        <button title="Zoom in" onClick={() => zoom(1, w / 2, h / 2, true)}>
          <Plus />
        </button>
        <button title="Zoom out" onClick={() => zoom(-1, w / 2, h / 2, true)}>
          <Minus />
        </button>
        <button
          title="Fit Algeria"
          onClick={() =>
            move({
              lon: 2,
              lat: 28.2,
              z: Math.max(3.6, Math.log2((Math.min(w / 23, h / 24) * 360) / 256)),
            })
          }
        >
          <Expand />
        </button>
        <button
          title="Reset map and zone"
          onClick={() => {
            reset()
            clearForecast()
            selectBand(null)
            showThin(true)
            move(initView)
          }}
        >
          <Crosshair />
        </button>
      </div>
      <div className="glass legend">
        <div className="legendHead">
          {proj ? (
            'Expected vs last week'
          ) : compare ? (
            'Total time · A vs B'
          ) : (
            <>
              <button
                className={metric === 'Mean' ? 'on' : ''}
                onClick={() => {
                  selectBand(null)
                  measure('Mean')
                }}
              >
                Mean duration
              </button>
              <button
                className={metric === 'Total' ? 'on' : ''}
                onClick={() => {
                  selectBand(null)
                  measure('Total')
                }}
              >
                Total time
              </button>
            </>
          )}
        </div>
        <div className="key">
          {unavailable ? (
            <span className="noComparison">
              <i style={{ background: differences[3] }} />{' '}
              {!coverage.a ? 'No reporting in A' : 'No baseline in B'} · No change estimate
            </span>
          ) : (
            (proj || compare
              ? ['−10%↓', '±10%', '+10%↑', proj ? 'No base' : 'No B events']
              : metric === 'Mean'
                ? ['<2m', '2–4m', '4–7m', '7m+']
                : ['<1h', '1–24h', '1–10d', '10d+']
            ).map((k, i) => (
              <button
                key={k}
                className="legendBin"
                aria-pressed={band === i}
                title={band === i ? 'Clear map colour filter' : 'Isolate this colour on the map'}
                onClick={() => selectBand(band === i ? null : i)}
              >
                <i style={{ background: (proj || compare ? differences : tones)[i] }} />
                {k}
              </button>
            ))
          )}
        </div>
        {proj ? (
          <div className="legendFoot">
            <span className="scaleDots">
              ⬢ <b>⬢</b>
            </span>
            Starts · log size <i /> &lt;10
          </div>
        ) : (
          <SizeLegend peak={peak} compare={compare} />
        )}
        {!loading && actualRes < res && (
          <div className="gridScale" role="status">
            H3 r{actualRes} · Zoom in for finer cells
          </div>
        )}
      </div>
      {(band != null || !thin) && (
        <button
          className="mapFilter glass"
          title="Show all map values"
          onClick={() => {
            selectBand(null)
            showThin(true)
          }}
        >
          Map filtered <X size={12} />
        </button>
      )}
      {magnify && !cursor && <div className="mapNotice">Move over the map · 2.5× lens</div>}
      <div className="source">
        <div style={{ width: bar / km }}>{bar < 1 ? fmt(bar * 1000) + ' m' : bar + ' km'}</div>
        Natural Earth ·{' '}
        <a target="_blank" rel="noreferrer" href="https://www.geonames.org/">
          GeoNames
        </a>
      </div>
      {map.error ? (
        <button className="mapNotice" onClick={map.retry}>
          Map unavailable · Retry
        </button>
      ) : !loading && !visible.length && !segment ? (
        <div className="mapNotice">No {thin ? '' : 'dense '}cells in view · Coverage unknown</div>
      ) : null}
      {hover && at && tip && !loading && (
        <div
          className="mapTip"
          style={{
            left: clamp(
              hover.x > w / 2
                ? hover.x - (presenting ? 303 : 239) - (magnify ? 80 : 0)
                : hover.x + (magnify ? 92 : 16),
              8,
              w - (presenting ? 300 : 236),
            ),
            top: clamp(
              hover.y + (magnify && w < 660 ? (hover.y > h / 2 ? -245 : 90) : 12),
              8,
              h - (presenting ? (compare ? 246 : 198) : compare ? 211 : 170),
            ),
          }}
        >
          <b>Near {tip.name}</b>
          <small>{at[0]}</small>
          {proj && f ? (
            <>
              <p>{fmt(f.pred)} expected starts</p>90% band · {fmt(f.lo)} – {fmt(f.hi)}
            </>
          ) : (
            <>
              <p>
                {compare && 'A · '}
                {fmt(at[1])} events · {totalDuration(at[2])}
              </p>
              {at[1] > 0 && (
                <div>
                  Mean {duration(at[2] / at[1])} · {fmt(at[3])} start days
                </div>
              )}
              {compare && (
                <>
                  <div>
                    B · {fmt(prior?.[1] ?? 0)} events · {totalDuration(prior?.[2] ?? 0)}
                  </div>
                  <div>{compareDelta(at[2], prior?.[2] ?? 0, coverage)}</div>
                </>
              )}
              {at[4] > 0 && <div>{pct(at[4] / at[1])} GPS flags</div>}
            </>
          )}
          <small>
            {isSparse(at)
              ? compare
                ? 'Sparse in ' +
                  [at[1] < 10 && 'A', (prior?.[1] ?? 0) < 10 && 'B'].filter(Boolean).join(' and ')
                : 'Sparse evidence'
              : 'Click to inspect'}{' '}
            · H3 r{getResolution(at[0])}
          </small>
        </div>
      )}
    </section>
  )
}
