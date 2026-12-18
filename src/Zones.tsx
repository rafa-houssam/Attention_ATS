import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChartBar, ChartScatter, ChevronRight } from 'lucide-react'
import { clamp, compact, duration, totalDuration, fmt, place, type Atlas, type Cell } from './model'
import { Heat } from './Charts'
import type { Stat } from './model'

type Link = {
  presenting: boolean
  dark: boolean
  geo: Atlas
  pointed: string
  select: (id: string) => void
  light: (id: string) => void
}
type Props = Link & {
  grid: Cell[]
  a?: Stat
  view: 'bars' | 'scatter'
  setView: (v: 'bars' | 'scatter') => void
}
const score = (c: Cell, order: number) => (order === 1 ? c[1] : order === 2 ? c[2] : c[2] / c[1])
const describe = (c: Cell) =>
  fmt(c[1]) + ' events · ' + duration(c[2] / c[1]) + ' mean · ' + totalDuration(c[2]) + ' total'
const labels = ['', 'Events', 'Total time', 'Mean time']

export function Rankings({
  geo,
  grid,
  a,
  pointed,
  select,
  light,
  view,
  setView,
  presenting,
  dark,
}: Props) {
  const [order, set] = useState(2)
  const [min, threshold] = useState(0)
  const rows = useMemo(
    () =>
      grid.filter((c) => c[1] > 0 && c[1] >= min).sort((a, b) => score(b, order) - score(a, order)),
    [grid, order, min],
  )
  const max = rows.length ? score(rows[0], order) : 0
  const scatter = view === 'scatter'
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [order, min, grid])
  return (
    <div className="rankings">
      <div className="row rankHead">
        <h2>{scatter ? 'Zone patterns' : 'Priority zones'}</h2>
        <div className="switch" aria-label="Zone chart">
          <button
            title="Ranked bars"
            aria-label="Ranked bars"
            aria-pressed={!scatter}
            className={scatter ? '' : 'on'}
            onClick={() => {
              light('')
              setView('bars')
            }}
          >
            <ChartBar size={16} />
          </button>
          <button
            title="Scatterplot"
            aria-label="Scatterplot"
            aria-pressed={scatter}
            className={scatter ? 'on' : ''}
            onClick={() => {
              light('')
              setView('scatter')
            }}
          >
            <ChartScatter size={16} />
          </button>
        </div>
      </div>
      <div className="row zoneFilters">
        {scatter ? (
          <span>Count vs mean · log axes</span>
        ) : (
          <select aria-label="Rank zones by" value={order} onChange={(e) => set(+e.target.value)}>
            {[2, 1, 3].map((i) => (
              <option key={i} value={i}>
                {labels[i]}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Minimum events per zone"
          value={min}
          onChange={(e) => threshold(+e.target.value)}
        >
          <option value="0">All in view</option>
          {[10, 100, 1000].map((n) => (
            <option key={n} value={n}>
              {fmt(n)}+ events
            </option>
          ))}
        </select>
      </div>
      {!rows.length ? (
        <div className="empty">
          No matching zones in view.
          {min > 0 && <button onClick={() => threshold(0)}>Clear minimum</button>}
        </div>
      ) : scatter ? (
        <Scatter
          rows={rows}
          geo={geo}
          pointed={pointed}
          select={select}
          light={light}
          presenting={presenting}
          dark={dark}
        />
      ) : (
        <div ref={list} className="list" onMouseLeave={() => light('')}>
          {rows.slice(0, 40).map((c) => {
            const here = place(c[0], geo.cities)
            const n = score(c, order)
            const value =
              order === 3
                ? duration(n)
                : order === 2
                  ? n < 3600
                    ? duration(n)
                    : compact(n / 3600) + ' h'
                  : compact(n)
            const tip =
              'Near ' + here.name + ' · ' + describe(c) + (c[1] < 10 ? ' · Sparse evidence' : '')
            return (
              <button
                key={c[0]}
                className={'rank ' + (pointed === c[0] ? 'pointed' : '')}
                title={tip}
                aria-label={tip}
                onMouseEnter={() => light(c[0])}
                onFocus={() => light(c[0])}
                onBlur={() => light('')}
                onClick={() => select(c[0])}
              >
                <span className="zoneName">
                  {here.name}
                  {c[1] < 10 && ' †'}
                </span>
                <span className="meter">
                  <i style={{ width: (100 * n) / max + '%' }} />
                </span>
                <b>{value}</b>
                <ChevronRight size={14} />
              </button>
            )
          })}
        </div>
      )}
      {!scatter && (
        <small className="caption">
          {rows.length > 40 ? 'Top 40 · ' : ''}Nearest place to each cell
          {rows.slice(0, 40).some((c) => c[1] < 10) && ' · † under 10 events'}
        </small>
      )}
      {a && <Heat stat={a} />}
    </div>
  )
}

const log = (v: number, max: number) => Math.log(Math.max(1, v)) / Math.log(max)
export function scatterLayout(rows: Cell[], w: number, h: number, presenting = false) {
  const maxX = Math.max(10, ...rows.map((r) => r[1])),
    maxY = Math.max(60, ...rows.map((r) => r[2] / r[1]))
  const left = presenting ? 54 : 46,
    top = 12,
    bottom = h - 27,
    right = w - (presenting ? 31 : 24)
  const x = (n: number) => left + log(n, maxX) * (right - left)
  const y = (n: number) => bottom - log(n, maxY) * (bottom - top)
  return {
    left,
    top,
    bottom,
    right,
    x,
    y,
    maxX,
    maxY,
    dots: rows.map((row) => ({ row, x: x(row[1]), y: y(row[2] / row[1]) })),
  }
}
function Scatter({ geo, rows, pointed, select, light, presenting, dark }: Link & { rows: Cell[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [pos, set] = useState('')
  const [size, resize] = useState([0, 0])
  const [w, h] = size
  useLayoutEffect(() => {
    const obs = new ResizeObserver(([r]) => resize([r.contentRect.width, r.contentRect.height]))
    obs.observe(ref.current!)
    return () => obs.disconnect()
  }, [])
  const layout = useMemo(() => scatterLayout(rows, w, h, presenting), [rows, w, h, presenting])
  const chosen = layout.dots.find((d) => d.row[0] === (pos || pointed))
  useEffect(() => {
    if (!w || !h) return
    const el = ref.current!,
      g = el.getContext('2d')!,
      dpr = Math.min(window.devicePixelRatio || 1, 2)
    el.width = Math.round(w * dpr)
    el.height = Math.round(h * dpr)
    g.scale(dpr, dpr)
    const { left, top, bottom, right, x, y, maxX, maxY, dots } = layout
    g.font = presenting ? '600 14px Roboto, sans-serif' : '11px Roboto, sans-serif'
    g.fillStyle = dark ? (presenting ? '#eaf3fa' : '#acc1d0') : presenting ? '#243f4b' : '#4e6975'
    g.strokeStyle = dark ? '#354e63' : '#dfe8ec'
    g.lineWidth = 1
    g.textAlign = 'center'
    const xticks = w >= 350 ? 4 : 3,
      yticks = h >= 162 ? 4 : 3
    for (let i = 0; i < xticks; i++) {
      const n = Math.round(maxX ** (i / (xticks - 1))),
        a = x(n)
      g.beginPath()
      g.moveTo(a, top)
      g.lineTo(a, bottom)
      g.stroke()
      g.fillText(compact(n), a, bottom + 16)
    }
    g.textAlign = 'right'
    for (let i = 0; i < yticks; i++) {
      const n = Math.round(maxY ** (i / (yticks - 1))),
        b = y(n)
      g.beginPath()
      g.moveTo(left, b)
      g.lineTo(right, b)
      g.stroke()
      g.fillText(
        n >= 86400
          ? (n / 86400).toFixed(1) + 'd'
          : n >= 3600
            ? (n / 3600).toFixed(1) + 'h'
            : n >= 60
              ? Math.round(n / 60) + 'm'
              : n + 's',
        left - 6,
        b + 4,
      )
    }
    const orange = dark ? '#ffad66cc' : '#de7639b8'
    const teal = dark ? '#4ddbc0a3' : '#00887888'
    for (const p of dots) {
      g.beginPath()
      g.arc(p.x, p.y, rows.length < 80 ? 4 : 2.75, 0, Math.PI * 2)
      g.fillStyle = p.row[2] / p.row[1] >= 420 ? orange : teal
      if (p.row[1] < 10) {
        g.strokeStyle = dark ? '#a4b7c9b8' : '#93a9b580'
        g.stroke()
      } else g.fill()
    }
    if (chosen) {
      g.beginPath()
      g.arc(chosen.x, chosen.y, 5, 0, Math.PI * 2)
      g.fillStyle = dark ? '#eaf3fa' : '#153451'
      g.fill()
      g.strokeStyle = dark ? '#112333' : 'white'
      g.lineWidth = 1.7
      g.stroke()
    }
  }, [layout, w, h, chosen, presenting, dark])
  function inspect(id: string) {
    set(id)
    light(id)
  }
  function pick(x: number, y: number) {
    let best = 12,
      id = ''
    for (const dot of layout.dots) {
      const d = Math.hypot(dot.x - x, dot.y - y)
      if (d < best) {
        id = dot.row[0]
        best = d
      }
    }
    return id
  }
  return (
    <div className="scatter">
      <canvas
        ref={ref}
        tabIndex={0}
        role="group"
        aria-label="Zone scatterplot. Events increase to the right, mean duration increases upwards. Use left and right to browse, then Enter to select."
        onPointerMove={(e) => inspect(pick(e.nativeEvent.offsetX, e.nativeEvent.offsetY))}
        onClick={(e) => {
          const id = pick(e.nativeEvent.offsetX, e.nativeEvent.offsetY)
          if (id) select(id)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && chosen) select(chosen.row[0])
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            const i = rows.findIndex((c) => c[0] === pos)
            inspect(rows[clamp(i + (e.key === 'ArrowRight' ? 1 : -1), 0, rows.length - 1)][0])
          }
        }}
        onPointerLeave={() => inspect('')}
        onBlur={() => inspect('')}
      />
      <small aria-live="polite">
        {chosen ? (
          <>
            <b>{place(chosen.row[0], geo.cities).name}</b> · {compact(chosen.row[1])} events ·{' '}
            {duration(chosen.row[2] / chosen.row[1])} mean
          </>
        ) : (
          '↑ Mean duration　→ Events · Orange ≥ 7 min'
        )}
      </small>
    </div>
  )
}
