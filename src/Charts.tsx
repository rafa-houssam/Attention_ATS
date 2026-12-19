import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  createContext,
  useContext,
} from 'react'
import {
  ChartColumn,
  ChartSpline,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Undo2,
  ArrowUpRight,
  X,
} from 'lucide-react'
import {
  type Span,
  type Stat,
  type Meta,
  type Future,
  DAY,
  HOUR,
  fmt,
  totalDuration,
  iso,
  date,
  dt,
  clock,
  compact,
  clamp,
  weekdays,
  stamp,
  range,
  useData,
} from './model'

export const HourContext = createContext<{
  q: string
  meta: Meta
  change: (s: Span) => void
} | null>(null)

export function Dates({
  span,
  update,
  meta,
  prefix = '',
}: {
  span: Span
  update: (s: Span) => void
  meta: Meta
  prefix?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [a, start] = useState(iso(span[0])),
    [b, end] = useState(iso(span[1]))
  const valid =
    Number.isFinite(stamp(a)) &&
    Number.isFinite(stamp(b)) &&
    stamp(a) >= meta.start &&
    stamp(b) <= meta.end &&
    stamp(b) - stamp(a) >= HOUR &&
    stamp(a) % HOUR === 0 &&
    stamp(b) % HOUR === 0
  return (
    <>
      <button
        className="dateBtn btn"
        onClick={() => {
          start(iso(span[0]))
          end(iso(span[1]))
          dialog.current?.showModal()
        }}
      >
        <CalendarDays size={16} />
        {prefix && <b>{prefix}</b>}
        {range(span)}
      </button>
      <dialog ref={dialog} className="dates">
        <h2>Set {prefix ? 'period ' + prefix : 'time window'}</h2>
        <p>Choose whole hours on the source clock. The end is exclusive.</p>
        <label>
          From
          <input
            type="datetime-local"
            step="3600"
            min={iso(meta.start)}
            max={iso(meta.end - HOUR)}
            value={a}
            onChange={(e) => start(e.target.value)}
          />
        </label>
        <label>
          Until
          <input
            type="datetime-local"
            step="3600"
            min={iso(meta.start + HOUR)}
            max={iso(meta.end)}
            value={b}
            onChange={(e) => end(e.target.value)}
          />
        </label>
        <div className="row wrap">
          {['2023-03', '2023-08', '2024-02', '2024-03'].map((m) => {
            const t = stamp(m + '-01T00:00')
            return (
              t >= meta.start &&
              t < meta.end && (
                <button
                  className="tag"
                  key={m}
                  onClick={() => {
                    start(iso(t))
                    end(
                      iso(
                        Math.min(
                          Date.UTC(dt(t).getUTCFullYear(), dt(t).getUTCMonth() + 1, 1) / 1000,
                          meta.end,
                        ),
                      ),
                    )
                  }}
                >
                  {dt(t).toLocaleDateString('en-GB', {
                    month: 'short',
                    year: '2-digit',
                    timeZone: 'UTC',
                  })}
                </button>
              )
            )
          })}
        </div>
        {!valid && (
          <p className="warn">
            Use a range of at least one hour within {range([meta.start, meta.end])}.
          </p>
        )}
        <footer>
          <button className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!valid}
            onClick={() => {
              update([stamp(a), stamp(b)])
              dialog.current?.close()
            }}
          >
            Apply dates
          </button>
        </footer>
      </dialog>
    </>
  )
}

// The overlay uses complete runs only. Gaps cannot become artificial valleys.
export function trendValues(
  rows: number[][],
  idx: number,
  missing: Map<number, number>,
  period: number,
) {
  let run = 0,
    sum = 0
  return rows.map(([t], i) => {
    if (!missing.get(Math.floor(t / DAY) * DAY)) {
      sum = 0
      run = 0
      return null
    }
    run++
    sum += rows[i][idx]
    if (run > period) sum -= rows[i - period][idx]
    return run >= period ? sum / period : null
  })
}

function Trend({
  values,
  peak,
  area = false,
}: {
  values: (number | null)[]
  peak: number
  area?: boolean
}) {
  const id = useId()
  const graph = useMemo(() => {
    let line = '',
      fill = ''
    values.forEach((value, i) => {
      if (value == null) return
      const x = ((i + 0.5) * 1000) / values.length,
        y = 100 - (value / peak) * 100
      const point = x.toFixed(2) + ',' + y.toFixed(2)
      const start = values[i - 1] == null
      line += (start ? 'M' : 'L') + point
      fill += (start ? 'M' + x + ',100' : '') + 'L' + point
      if (values[i + 1] == null) {
        fill += 'L' + x + ',100Z'
        if (start) line += 'h2'
      }
    })
    return { line, fill }
  }, [values, peak])
  return (
    <svg className="overlay" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      {area && (
        <>
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--chart-teal, #16b49c)" stopOpacity=".32" />
              <stop offset="1" stopColor="var(--chart-teal, #16b49c)" stopOpacity=".025" />
            </linearGradient>
          </defs>
          <path d={graph.fill} fill={'url(#' + id + ')'} />
        </>
      )}
      <path
        d={graph.line}
        fill="none"
        stroke={area ? 'var(--chart-teal, #007b6d)' : 'var(--chart-orange, #d87827)'}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        strokeWidth="2"
      />
    </svg>
  )
}

type Props = {
  a?: Stat
  b?: Stat
  span: Span
  second?: Span
  meta: Meta
  change: (range: Span) => void
  undo: () => void
  canUndo: boolean
}
export function Timeline({ a, b, span, second, meta, change, undo, canUndo }: Props) {
  const [idx, metric] = useState(1)
  const [trend, setTrend] = useState(true)
  const [pos, set] = useState<number | null>(null),
    [drag, begin] = useState<number | null>(null)
  useEffect(() => {
    set(null)
    begin(null)
  }, [a])
  const rows = a?.series ?? [],
    num = rows.length,
    step = a?.step || DAY
  const same = !!b && b.step === a?.step && b.series.length === num
  const peak = Math.max(1, ...rows.map((r) => r[idx]), ...(same ? b.series.map((r) => r[idx]) : []))
  const peakText = (v: number) =>
    idx === 1 ? compact(v) : v > 0 && v < HOUR ? totalDuration(v) : compact(v / HOUR) + 'h'
  const label = (t: number) => date(t, false) + (step < DAY ? ' ' + clock(t) : '')
  const missing = useMemo(() => new Map(meta.days), [meta.days])
  const missingB = useMemo(
    () => b && !b.series.some(([t]) => missing.get(Math.floor(t / DAY) * DAY)),
    [b, missing],
  )
  const period = trend && step === DAY && num >= 45 ? 7 : 1
  const line = useMemo(() => trendValues(rows, idx, missing, period), [rows, idx, missing, period])
  const lineB = useMemo(
    () => trendValues(b?.series ?? [], idx, missing, period),
    [b, idx, missing, period],
  )
  const tt = pos != null ? rows[pos] : undefined
  const length = span[1] - span[0]
  const end = meta.days.findLast(([t, n]) => n > 0 && t < span[1])?.[0]
  const anchor = Math.min(span[1], end == null ? span[1] : end + DAY)
  const slots = [
    ['All', meta.end - meta.start],
    ['90d', 90 * DAY],
    ['30d', 30 * DAY],
    ['7d', 7 * DAY],
    ['24h', DAY],
    ['1h', HOUR],
  ] as const
  const isTrend = trend && num > 1
  const value = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return clamp(Math.floor(((e.clientX - box.left) * num) / box.width), 0, num - 1)
  }
  function finish(i: number) {
    if (drag === null || !rows[i] || !rows[drag]) return
    const left = Math.max(rows[Math.min(i, drag)][0], span[0])
    const right = Math.min(rows[Math.max(i, drag)][0] + step, span[1])
    begin(null)
    set(null)
    if (right - left >= HOUR && (left !== span[0] || right !== span[1])) change([left, right])
  }
  return (
    <section className="panel timePanel">
      <div className="timeHead row">
        <h2>Activity timeline</h2>
        <div className="switch">
          <button className={idx === 1 ? 'on' : ''} onClick={() => metric(1)}>
            Events
          </button>
          <button className={idx === 2 ? 'on' : ''} onClick={() => metric(2)}>
            Hours
          </button>
        </div>
        <div className="switch chartStyle">
          <button
            title="Trend line"
            aria-label="Trend line"
            aria-pressed={trend}
            onClick={() => setTrend(true)}
            className={trend ? 'on' : ''}
          >
            <ChartSpline size={16} />
          </button>
          <button
            title="Bars"
            aria-label="Bars"
            aria-pressed={!trend}
            onClick={() => setTrend(false)}
            className={trend ? '' : 'on'}
          >
            <ChartColumn size={16} />
          </button>
        </div>
        {second ? (
          <span className="comparisonLegend">
            {missingB ? (
              'B has no source starts'
            ) : same ? (
              <>
                <b style={{ color: 'var(--chart-teal, #00867c)' }}>A</b> vs B · aligned by bucket
              </>
            ) : (
              'A only · match period lengths to overlay B'
            )}
          </span>
        ) : (
          <span className="hint">Drag to zoom · Pick {step === DAY ? 'a day' : 'an hour'}</span>
        )}
        <div className="row presets">
          <button title="Undo zoom" disabled={!canUndo} onClick={undo}>
            <Undo2 size={15} />
          </button>
          <button
            title="Previous window"
            disabled={span[0] - length < meta.start}
            onClick={() => change([span[0] - length, span[0]])}
          >
            <ChevronLeft size={16} />
          </button>
          {slots.map(([txt, n]) => (
            <button
              key={txt}
              className={length === n ? 'on' : ''}
              onClick={() => {
                const t = clamp(anchor, meta.start + n, meta.end)
                change(txt === 'All' ? [meta.start, meta.end] : [Math.max(t - n, meta.start), t])
              }}
            >
              {txt}
            </button>
          ))}
          <button
            title="Next window"
            disabled={span[1] + length > meta.end}
            onClick={() => change([span[1], span[1] + length])}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div className="plotWrap">
        <div className="ylabels">
          <span>{peakText(peak)}</span>
          <span>{peakText(peak / 2)}</span>
          <span>0</span>
        </div>
        <div
          className={'plot ' + (isTrend ? 'withTrend' : '')}
          tabIndex={0}
          role="slider"
          aria-label="Timeline. Use arrows to inspect an interval, Enter to zoom"
          aria-valuemin={1}
          aria-valuemax={num || 1}
          aria-valuenow={(pos ?? 0) + 1}
          aria-valuetext={
            rows[pos ?? 0]
              ? label(rows[pos ?? 0][0]) + ' ' + peakText(rows[pos ?? 0][idx])
              : 'No observations'
          }
          onKeyDown={(e) => {
            if (!num) return
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              set(clamp((pos ?? 0) + (e.key === 'ArrowLeft' ? -1 : 1), 0, num - 1))
            }
            if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault()
              set(e.key === 'Home' ? 0 : num - 1)
            }
            if (e.key === 'Enter') {
              e.preventDefault()
              const t = rows[clamp(pos ?? 0, 0, num - 1)][0]
              if (num > 1) change([Math.max(span[0], t), Math.min(t + step, span[1])])
              set(null)
            }
          }}
          onBlur={() => set(null)}
          onPointerDown={(e) => {
            if (!num) return
            e.currentTarget.setPointerCapture(e.pointerId)
            begin(value(e))
            set(value(e))
          }}
          onPointerUp={(e) => finish(value(e))}
          onPointerMove={(e) => {
            if (num) set(value(e))
          }}
          onPointerCancel={() => begin(null)}
          onPointerLeave={() => set(null)}
        >
          {rows.map(([t, n, seconds], i) => {
            const count = missing.get(Math.floor(t / DAY) * DAY) ?? 0
            return (
              <div
                key={i}
                className={
                  'slot ' +
                  (!count ? 'absent ' : count < 500 ? 'low ' : '') +
                  (pos === i ? 'hot' : '')
                }
              >
                <div
                  style={{
                    height: ((idx === 1 ? n : seconds) / peak) * 100 + '%',
                    minHeight: n ? 1 : 0,
                    opacity:
                      isTrend && pos !== i && line[i] != null ? (period > 1 ? 0.15 : 0.035) : 1,
                  }}
                />
              </div>
            )
          })}
          {isTrend && <Trend values={line} peak={peak} area />}
          {same && <Trend values={lineB} peak={peak} />}
          {tt && pos !== null && (
            <div className="crosshair" style={{ left: ((pos + 0.5) / num) * 100 + '%' }}>
              <i style={{ bottom: (100 * tt[idx]) / peak + '%' }} />
            </div>
          )}
          {drag !== null && pos !== null && (
            <div
              className="brush"
              style={{
                left: (Math.min(pos, drag) * 100) / num + '%',
                width: ((Math.abs(pos - drag) + 1) * 100) / num + '%',
              }}
            />
          )}
          {tt && pos !== null && (
            <div
              className="chartTip"
              style={{
                left:
                  'clamp(min(50%, 95px), ' +
                  ((pos + 0.5) * 100) / num +
                  '%, max(50%, 100% - 95px))',
              }}
            >
              <b>{label(tt[0])}</b>
              <div>
                {fmt(tt[1])} events · {totalDuration(tt[2])}
              </div>
              {period > 1 && line[pos] != null && <div>7-day mean · {peakText(line[pos])}</div>}
              {same && (
                <div>
                  B · {label(b.series[pos][0])} · {peakText(b.series[pos][idx])}
                  {!missing.get(Math.floor(b.series[pos][0] / DAY) * DAY) && ' · No source starts'}
                </div>
              )}
              {!missing.get(Math.floor(tt[0] / DAY) * DAY) && (
                <div>No source starts · carry-in only</div>
              )}
            </div>
          )}
          <div className="ticks">
            {rows.map(([t], i) =>
              i % Math.ceil(num / (step === DAY || length <= DAY ? 9 : 6)) === 0 ? (
                <span
                  key={t}
                  style={{
                    left: (i * 100) / num + '%',
                    transform: i / num > 0.89 ? 'translateX(-80%)' : undefined,
                  }}
                >
                  {step === DAY ? date(t, false) : length > DAY ? label(t) : clock(t)}
                </span>
              ) : null,
            )}
          </div>
        </div>
      </div>
      <div className="row timeFoot">
        {period > 1 && <span className="lineKey">7-day mean</span>}
        <span className="hatch" />
        No source starts <span className="hatch low" /> Under 500 starts{' '}
        <span className="right">
          {period > 1 ? 'Faint bars show daily values. ' : ''}Intervals count once per overlapping{' '}
          {step === DAY ? 'day' : 'hour'}.
        </span>
      </div>
    </section>
  )
}

export function Heat({ stat }: { stat: Stat }) {
  const [which, metric] = useState(2)
  const [pos, focus] = useState<number | null>(null)
  const [slot, pick] = useState<number | null>(null)
  const [tabStop, setTabStop] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const control = useContext(HourContext)!
  const chosen = slot ?? 0
  const dates = useData<{ series: number[][] }>(
    slot == null
      ? ''
      : '/api/rhythm?' +
          control.q +
          '&weekday=' +
          Math.floor(chosen / 24) +
          '&hour=' +
          (chosen % 24),
  )
  const values = [...(dates.data?.series ?? [])].sort((x, y) => y[which - 1] - x[which - 1])
  const peak = values[0]?.[which - 1] || 1
  const counts = new Map(control.meta.days)
  const max = Math.max(0, ...stat.heat.map((r) => r[which]))
  const i = pos ?? stat.heat.findIndex((r) => r[which] === max)
  const row = stat.heat[i]
  return (
    <div className="rhythm">
      <div className="row">
        <h3>Weekly rhythm</h3>
        <small>Pick an hour</small>
        <select aria-label="Weekly metric" value={which} onChange={(e) => metric(+e.target.value)}>
          <option value={2}>Events</option>
          <option value={3}>Hours</option>
        </select>
      </div>
      <div className="heat" onMouseLeave={() => focus(null)}>
        {weekdays.map((d, day) => (
          <div key={d}>
            <span>{d.slice(0, 2)}</span>
            {stat.heat.slice(24 * day, 24 * day + 24).map(([k, h, n, t]) => {
              const val = which === 2 ? n : t
              return (
                <button
                  key={h}
                  title="Inspect matching hours"
                  onClick={() => {
                    pick(k * 24 + h)
                    dialog.current?.showModal()
                  }}
                  tabIndex={tabStop === k * 24 + h ? 0 : -1}
                  onFocus={() => {
                    focus(k * 24 + h)
                    setTabStop(k * 24 + h)
                  }}
                  onKeyDown={(e) => {
                    const offsets: Record<string, number> = {
                      ArrowLeft: -1,
                      ArrowRight: 1,
                      ArrowUp: -24,
                      ArrowDown: 24,
                    }
                    const delta = offsets[e.key]
                    if (!delta) return
                    e.preventDefault()
                    const target = k * 24 + h + delta
                    const buttons = e.currentTarget.closest('.heat')?.querySelectorAll('button')
                    buttons?.[target]?.focus()
                  }}
                  onMouseEnter={() => focus(k * 24 + h)}
                  aria-label={
                    d +
                    ' ' +
                    h +
                    'h ' +
                    (which === 2 ? fmt(n) + ' events' : totalDuration(t) + ' event time')
                  }
                  style={{
                    backgroundColor: val
                      ? `rgba(var(--chart-heat, 0, 131, 128), ${0.11 + 0.89 * Math.pow(val / max, 0.68)})`
                      : 'var(--chart-empty, #edf1f5)',
                  }}
                />
              )
            })}
          </div>
        ))}
        <div className="hTicks">
          <span />
          {[0, 6, 12, 18, 23].map((t) => (
            <small key={t} style={{ gridColumn: t + 2 }}>
              {t}
            </small>
          ))}
        </div>
      </div>
      {max > 0 && row ? (
        <small className="peak">
          {pos === null ? 'Peak · ' : ''}
          {weekdays[row[0]]} {String(row[1]).padStart(2, '0')}:00 ·{' '}
          {which === 2
            ? compact(row[2]) + ' active events'
            : row[3] < HOUR
              ? totalDuration(row[3]) + ' event time'
              : compact(row[3] / HOUR) + ' event hours'}
        </small>
      ) : (
        <small>No matching intervals</small>
      )}
      <dialog ref={dialog} className="hours" onClose={() => pick(null)}>
        <div className="row">
          <h2>
            {weekdays[Math.floor(chosen / 24)]} · {String(chosen % 24).padStart(2, '0')}:00–
            {String((chosen % 24) + 1).padStart(2, '0')}:00
          </h2>
          <button
            onClick={() => dialog.current?.close()}
            className="close"
            title="Close hourly breakdown"
          >
            <X size={16} />
          </button>
        </div>
        <p>
          Matching hours in the selected window, ranked by{' '}
          {which === 2 ? 'event count' : 'event time'}. Pick one to update the map and timeline.
        </p>
        {dates.error && <p>{dates.error}</p>}
        {dates.loading && <small>Opening hours…</small>}
        <div className="hourList">
          {values.map(([t, n, seconds]) => (
            <button
              key={t}
              onClick={() => {
                dialog.current?.close()
                control.change([t, t + HOUR])
              }}
            >
              <span>{date(t)}</span>
              {counts.get(Math.floor(t / DAY) * DAY) ? (
                <span className="hourMeter">
                  <i style={{ width: (100 * (which === 2 ? n : seconds)) / peak + '%' }} />
                </span>
              ) : (
                <small>No source starts</small>
              )}
              <b>{fmt(n)}</b>
              <span>{totalDuration(seconds)}</span>
              <ArrowUpRight size={14} />
            </button>
          ))}
        </div>
        {!values.length && !dates.loading && <small>This hour is outside the time window.</small>}
      </dialog>
    </div>
  )
}

export function Projection({ item }: { item: Future }) {
  const peak = Math.max(...item.history, item.hi, 1)
  return (
    <div className="fchart">
      <div className="row">
        <h3>Weekly starts</h3>
        <small>90% prediction band</small>
      </div>
      <div className="bars">
        {[...item.history, item.pred].map((n, i) => (
          <div key={i}>
            <div className="bar" style={{ height: Math.max(1, (n / peak) * 100) + '%' }}>
              <b>{fmt(n)}</b>
            </div>
            {i === 4 && (
              <div
                className="whisker"
                style={{
                  height: ((item.hi - item.lo) / peak) * 100 + '%',
                  bottom: (item.lo / peak) * 100 + '%',
                }}
              />
            )}
            <small>{['−4w', '−3w', '−2w', 'Last', 'Next'][i]}</small>
          </div>
        ))}
      </div>
    </div>
  )
}
