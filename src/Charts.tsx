import { useRef, useState, type PointerEvent, createContext, useContext } from 'react'
import { ChevronLeft, ChevronRight, CalendarDays, Undo2, ArrowUpRight, X } from 'lucide-react'
import {
  type Span,
  type Stat,
  type Meta,
  type Future,
  DAY,
  HOUR,
  fmt,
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
  const [pos, set] = useState<number | null>(null),
    [drag, begin] = useState<number | null>(null)
  const rows = a?.series ?? [],
    num = rows.length,
    step = a?.step || DAY
  const same = !!b && b.step === a?.step && b.series.length === num
  const peak = Math.max(1, ...rows.map((r) => r[idx]), ...(same ? b.series.map((r) => r[idx]) : []))
  const peakText = (v: number) => (idx === 1 ? compact(v) : compact(v / HOUR) + 'h')
  const label = (t: number) => date(t, false) + (step < DAY ? ' ' + clock(t) : '')
  const missing = new Map(meta.days)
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
  const value = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return clamp(Math.floor(((e.clientX - box.left) * num) / box.width), 0, num - 1)
  }
  function finish(i: number) {
    if (!rows[i] || drag === null) return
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
        {second ? (
          <span className="comparisonLegend">
            {same ? (
              <>
                <b style={{ color: '#00867c' }}>A ▰</b>　 B ━　 · aligned by bucket
              </>
            ) : (
              'A only · match period lengths to overlay B'
            )}
          </span>
        ) : (
          <span className="hint">Drag to zoom · Click a {step === DAY ? 'day' : 'bar'}</span>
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
          className="plot"
          onPointerDown={(e) => {
            if (!num) return
            e.currentTarget.setPointerCapture(e.pointerId)
            begin(value(e))
            set(value(e))
          }}
          onPointerUp={(e) => finish(value(e))}
          onPointerMove={(e) => set(value(e))}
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
                  }}
                />
              </div>
            )
          })}
          {same && (
            <svg className="overlay" viewBox="0 0 1000 100" preserveAspectRatio="none">
              <polyline
                points={b.series
                  .map((r, i) => [((i + 0.5) * 1000) / num, 100 - (r[idx] / peak) * 100].join(','))
                  .join(' ')}
                fill="none"
                stroke="#e78a40"
                vectorEffect="non-scaling-stroke"
                strokeWidth="1.7"
              />
            </svg>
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
              style={{ left: clamp(((pos + 0.5) * 100) / num, 12, 88) + '%' }}
            >
              <b>{label(tt[0])}</b>
              <div>
                {fmt(tt[1])} events · {(tt[2] / 3600).toFixed(1)} h
              </div>
              {same && (
                <div>
                  B · {label(b.series[pos][0])} · {peakText(b.series[pos][idx])}
                </div>
              )}
              {!missing.get(Math.floor(tt[0] / DAY) * DAY) && (
                <div>No source starts · carry-in only</div>
              )}
            </div>
          )}
          <div className="ticks">
            {rows.map(([t], i) =>
              i % Math.ceil(num / 10) === 0 ? (
                <span key={t} style={{ left: (i * 100) / num + '%' }}>
                  {step === DAY ? date(t, false) : length > DAY ? label(t) : clock(t)}
                </span>
              ) : null,
            )}
          </div>
        </div>
      </div>
      <div className="row timeFoot">
        <span className="hatch" />
        No starts in source day <span className="hatch low" /> Fewer than 500{' '}
        <span className="right">
          Each interval counts once per overlapping {step === DAY ? 'day' : 'hour'}. Hours split at
          boundaries.
        </span>
      </div>
    </section>
  )
}

export function Heat({ stat }: { stat: Stat }) {
  const [which, metric] = useState(2)
  const [pos, focus] = useState<number | null>(null)
  const [slot, pick] = useState<number | null>(null)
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
                  onFocus={() => focus(k * 24 + h)}
                  onMouseEnter={() => focus(k * 24 + h)}
                  aria-label={d + ' ' + h + 'h ' + fmt(n) + ' events'}
                  style={{
                    backgroundColor: val
                      ? 'rgba(0,131,128,' + (0.11 + 0.89 * Math.pow(val / max, 0.68)) + ')'
                      : '#edf1f5',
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
          {weekdays[row[0]]} {String(row[1]).padStart(2, '0')}:00 · {fmt(row[2])} active events ·{' '}
          {fmt(row[3] / HOUR)} h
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
              <span>{(seconds / HOUR).toFixed(1)} h</span>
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
