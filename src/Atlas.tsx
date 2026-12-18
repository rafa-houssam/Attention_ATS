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
  X,
} from 'lucide-react'
import {
  type Camera,
  type Atlas,
  type Cell,
  type Grid,
  type Future,
  type Mode,
  type Segment,
  initView,
  useData,
  clamp,
  place,
  ramp,
  fmt,
  duration,
  palette,
  delta,
  sparse,
  pct,
} from './model'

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
function paths(lines: number[][][]) {
  const p = new Path2D()
  lines.forEach((line) =>
    line.forEach(([x, y], i) => (i ? p.lineTo(x, -merc(y)) : p.moveTo(x, -merc(y)))),
  )
  return p
}
type Props = {
  geo: Atlas
  mode: Mode
  q: string
  qb: string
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
  geo,
  mode,
  q,
  qb,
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
  const query = '&res=' + res + bounds
  const [area, lookup] = useState(query)
  useEffect(() => point(null), [q, qb, mode, area, view])
  useEffect(() => {
    const t = setTimeout(() => lookup(query), 120)
    return () => clearTimeout(t)
  }, [query])
  const map = useData<Grid>(!proj && w && h ? '/api/map?' + q + area : '')
  const old = useData<Grid>(compare && w && h ? '/api/map?' + qb + area : '')
  const previous = useMemo(() => new Map(old.data?.cells.map((c) => [c[0], c])), [old.data])
  const future = useMemo(() => new Map(forecasts.map((f) => [f.cell, f])), [forecasts])
  const records = useMemo(() => {
    if (proj) return forecasts.map((f): Cell => [f.cell, f.pred, 0, f.days, 0])
    const rows = map.data?.cells ?? []
    if (!compare || !old.data) return rows
    const ids = new Set(rows.map((c) => c[0]))
    return rows.concat(
      old.data.cells.filter((c) => !ids.has(c[0])).map((c): Cell => [c[0], 0, 0, 0, 0]),
    )
  }, [proj, forecasts, map.data, compare, old.data])
  const cells = useMemo(
    () =>
      records.map((c) => {
        const [lat, lon] = cellToLatLng(c[0])
        return { c, lat, lon, y: merc(lat), pts: border(c).map(([b, a]) => [a, merc(b)]) }
      }),
    [records],
  )
  const shown = useMemo(
    () => cells.filter(({ c }) => thin || Math.max(c[1], previous.get(c[0])?.[1] ?? 0) >= 10),
    [cells, previous, thin],
  )
  const visible = useMemo(
    () =>
      shown.filter(
        ({ lon, y }) => Math.abs(lon - view.lon) * s < w / 2 && Math.abs(y - my) * s < h / 2,
      ),
    [shown, s, w, h, view, my],
  )
  useEffect(() => {
    setGrid(visible.map((o) => o.c))
  }, [visible, setGrid])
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
  const zoom = (amount: number, x = w / 2, y = h / 2) => {
    const z = clamp(view.z + amount, 3.6, proj ? 10 : 16)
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
      ev.preventDefault()
      zoom(clamp(-ev.deltaY * 0.004, -1.2, 1.2), ev.offsetX, ev.offsetY)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  const peak = Math.max(1, ...records.map((c) => Math.max(c[1], previous.get(c[0])?.[1] ?? 0)))
  const color = (c: Cell) => {
    if (proj) return diffColor(c[1], future.get(c[0])?.last || 0)
    if (compare) return diffColor(c[2], previous.get(c[0])?.[2] || 0)
    return metric === 'Mean'
      ? ramp(c[2] / c[1])
      : palette[c[2] < 3600 ? 0 : c[2] < 86400 ? 1 : c[2] < 864000 ? 2 : 3]
  }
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
    const draw = (layer: Path2D, stroke: string, width: number, fill?: string) => {
      g.save()
      g.translate(w / 2 - view.lon * s, h / 2 + my * s)
      g.scale(s, s)
      if (fill) {
        g.fillStyle = fill
        g.fill(layer)
      }
      g.strokeStyle = stroke
      g.lineWidth = width / s
      g.stroke(layer)
      g.restore()
    }
    g.fillStyle = '#0a1c32'
    g.fillRect(0, 0, w, h)
    draw(layers.land, '#536a80', 1.2, '#20354a')
    draw(layers.region, '#40546a', 0.7)
    if (roads) draw(layers.roads, '#60738a99', view.z > 9 ? 1.7 : 0.7)
    g.lineWidth = 0.6
    g.strokeStyle = '#ccedff10'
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
      g.fillStyle = '#98b4cd86'
      g.font = '600 11px Inter Variable'
      for (const [txt, a, b] of [
        ['A L G E R I A', 2.5, 31.87],
        ['T U N I S I A', 9.65, 34.1],
        ['M O R O C C O', -5.9, 32.2],
        ['L I B Y A', 14.7, 30.7],
        ['S P A I N', -3, 39.4],
        ['M e d i t e r r a n e a n   S e a', 2.3, 38.2],
      ] as [string, number, number][]) {
        const [x, y] = xy(a, b)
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
      const n = Math.max(c[1], previous.get(c[0])?.[1] ?? 0),
        amount = Math.log1p(n) / Math.log1p(peak)
      const factor = 0.29 + 0.63 * amount
      const active = c[0] === highlight || hover?.c[0] === c[0] || selected === c[0]
      polygon(pts, 0.99, x, y)
      g.strokeStyle = active ? '#fff' : '#a7c1d22e'
      g.lineWidth = active ? 1.7 : 0.55
      g.stroke()
      polygon(pts, factor, x, y)
      g.fillStyle = color(c)
      if (n < 10) {
        g.globalAlpha = 0.6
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
      g.strokeStyle = '#fff'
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
        g.font = (big ? '650 13px' : '550 11px') + ' "Inter Variable", sans-serif'
        const length = g.measureText(name).width + 12,
          ty = y - 10
        if (used.some(([x0, y0, x1]) => x - 8 < x1 && x + length > x0 && Math.abs(ty - y0) < 36))
          continue
        used.push([x - 8, ty, x + length + 10])
        g.strokeStyle = '#112238cc'
        g.lineWidth = 3
        g.strokeText(name, x + 5, ty)
        g.fillStyle = big ? '#f1f7ff' : '#cfdae8'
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
        g.font = 'bold 12px sans-serif'
        g.fillText(txt, p[0] + dx, p[1] - 9)
      }
    }
  }, [
    size,
    view,
    layers,
    labels,
    roads,
    shown,
    highlight,
    hover?.c[0],
    selected,
    segment,
    metric,
    previous,
  ])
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
  const tip = at && place(at[0], geo.cities)
  const f = at && future.get(at[0]),
    prior = at && previous.get(at[0])
  const km = (111.32 * Math.cos(rad * view.lat)) / s
  const bar =
    [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]
      .filter((x) => x <= km * 86)
      .at(-1) || 0.01
  const loading = map.loading || old.loading || (!proj && area !== query)
  const id = text.trim().toLowerCase()
  const validCell =
    /^[0-9a-f]{15}$/.test(id) &&
    isValidCell(id) &&
    [3, 5, 7, 9].includes(getResolution(id)) &&
    (!proj || future.has(id))
  const searchResults = geo.cities
    .filter(
      (c) =>
        c[4] === 'DZA' &&
        normalize(c[0]).includes(normalize(text).replace('tamanrasset', 'tamanghasset')),
    )
    .slice(0, 6)
  const goToCell = () => {
    select(id)
    open(false)
    type('')
    enlarge(false)
  }
  const go = (entry: Atlas['cities'][0]) => {
    move({ lon: entry[1], lat: entry[2], z: proj ? 8 : 10.6 })
    open(false)
    type('')
  }
  return (
    <section
      className={'map' + (full ? ' full' : '')}
      ref={frame}
      aria-label="Interactive low signal map"
    >
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="Map. Drag to pan, scroll to zoom or use arrow and plus or minus keys. Select a zone using the ranked list."
        onPointerDown={(e) => {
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
            const c = hit(x, y)
            point(c ? { x, y, c } : null)
          }
        }}
        onPointerLeave={() => point(null)}
        onPointerCancel={() => (ref.current = null)}
        onPointerUp={(e) => {
          const p = ref.current
          ref.current = null
          const { offsetX, offsetY } = e.nativeEvent
          if (p && !p.moved && !loading) {
            const c = hit(offsetX, offsetY)
            if (c) {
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
          H3 · {res}
          <ChevronDown size={13} />
        </button>
        {menu && (
          <div className="popup layerMenu">
            <b>Map layers</b>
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
              H3 resolution adapts to zoom. Place labels use the closest gazetteer entry to the cell
              centre.
            </small>
          </div>
        )}
        {loading && <LoaderCircle className="spin" size={18} />}
      </div>
      <div className="mapTools">
        <button title={full ? 'Exit full screen' : 'Full screen'} onClick={() => enlarge(!full)}>
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button title="Zoom in" onClick={() => zoom(1)}>
          <Plus />
        </button>
        <button title="Zoom out" onClick={() => zoom(-1)}>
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
              <button className={metric === 'Mean' ? 'on' : ''} onClick={() => measure('Mean')}>
                Mean duration
              </button>
              <button className={metric === 'Total' ? 'on' : ''} onClick={() => measure('Total')}>
                Total time
              </button>
            </>
          )}
        </div>
        <div className="key">
          {(proj || compare
            ? ['−10%↓', '±10%', '+10%↑', 'No base']
            : metric === 'Mean'
              ? ['<2m', '2–4m', '4–7m', '7m+']
              : ['<1h', '1–24h', '1–10d', '10d+']
          ).map((k, i) => (
            <span key={k}>
              <i style={{ background: (proj || compare ? colors : palette)[i] }} />
              {k}
            </span>
          ))}
        </div>
        <div className="legendFoot">
          <span className="scaleDots">
            ⬢ <b>⬢</b>
          </span>
          {proj ? 'Starts' : compare ? 'Max events' : 'Events'} · log size <i /> &lt;10
        </div>
      </div>
      <div className="source">
        <div style={{ width: bar / km }}>{bar < 1 ? fmt(bar * 1000) + ' m' : bar + ' km'}</div>
        Natural Earth ·{' '}
        <a target="_blank" rel="noreferrer" href="https://www.geonames.org/">
          GeoNames
        </a>
      </div>
      {map.error || old.error ? (
        <button
          className="mapNotice"
          onClick={() => {
            map.retry()
            old.retry()
          }}
        >
          Map unavailable · Retry
        </button>
      ) : !loading && !visible.length && !segment ? (
        <div className="mapNotice">No {thin ? '' : 'dense '}cells in view · Coverage unknown</div>
      ) : (
        (map.data?.truncated || old.data?.truncated) && (
          <div className="mapNotice">Top 5,000 cells by time · Zoom in</div>
        )
      )}
      {hover && at && tip && !loading && (
        <div
          className="mapTip"
          style={{ left: clamp(hover.x + 14, 8, w - 238), top: clamp(hover.y + 16, 8, h - 170) }}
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
                {fmt(at[1])} events · {fmt(at[2] / 3600)} h
              </p>
              {at[1] > 0 && (
                <div>
                  Mean {duration(at[2] / at[1])} · {fmt(at[3])} start days
                </div>
              )}
              {compare && (
                <div>
                  B · {fmt((prior?.[2] || 0) / 3600)} h · {delta(at[2], prior?.[2] || 0)}
                </div>
              )}
              {at[4] > 0 && <div>{pct(at[4] / at[1])} GPS flags</div>}
            </>
          )}
          <small>
            {sparse(at) ? 'Sparse evidence' : 'Click to inspect'} · H3 r{getResolution(at[0])}
          </small>
        </div>
      )}
    </section>
  )
}
