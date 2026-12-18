import { useState } from 'react'
import {
  ChevronRight,
  X,
  AlertTriangle,
  Route,
  MapPin,
  ArrowUpRight,
  ChevronLeft,
} from 'lucide-react'
import { getResolution } from 'h3-js'
import {
  type Atlas,
  type Cell,
  type Stat,
  type Segment,
  type Outlook,
  place,
  fmt,
  compact,
  date,
  duration,
  clock,
  ramp,
  pct,
  delta,
  useData,
} from './model'
import { Heat, Projection } from './Charts'

type Info = {
  geo: Atlas
  grid: Cell[]
  a?: Stat
  b?: Stat
  select: (id: string) => void
  light: (id: string) => void
}
export function Rankings({ geo, grid, a, select, light }: Info) {
  const [order, set] = useState(2)
  const score = (c: Cell) => (order === 1 ? c[1] : order === 2 ? c[2] : c[2] / c[1])
  const top = [...grid]
    .filter((c) => c[1] > 0)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 40)
  const max = top.length ? score(top[0]) : 0
  return (
    <div className="rankings">
      <div className="row rankHead">
        <h2>Priority zones</h2>
        <select aria-label="Rank zones by" value={order} onChange={(e) => set(+e.target.value)}>
          <option value={2}>Total time</option>
          <option value={1}>Events</option>
          <option value={3}>Mean time</option>
        </select>
      </div>
      <div className="row micro">
        <span>Nearest place</span>
        <span>Events</span>
        <span>{order === 3 ? 'Mean' : 'Hours'}</span>
      </div>
      <div className="list" onMouseLeave={() => light('')}>
        {top.map((c, i) => {
          const here = place(c[0], geo.cities)
          return (
            <button
              className="rank"
              key={c[0]}
              title={
                'H3 ' +
                c[0] +
                ' · ' +
                here.km.toFixed(1) +
                ' km from nearest place · ' +
                fmt(c[1]) +
                ' events'
              }
              onMouseEnter={() => light(c[0])}
              onFocus={() => light(c[0])}
              onBlur={() => light('')}
              onClick={() => select(c[0])}
            >
              <span className="num">{String(i + 1).padStart(2, '0')}</span>
              <span className="zone">
                {here.name}
                {c[1] < 10 && ' †'}
                <span className="meter">
                  <i
                    style={{
                      background: ramp(c[2] / c[1]),
                      width: Math.max(2, (score(c) / max) * 100) + '%',
                    }}
                  />
                </span>
              </span>
              <span>{compact(c[1])}</span>
              <b>{order === 3 ? duration(score(c)) : compact(c[2] / 3600)}</b>
              <ChevronRight size={14} />
            </button>
          )
        })}
        {!top.length && <p className="empty">No event starts mapped in this view.</p>}
      </div>
      <small className="caption">
        Top {top.length} of {fmt(grid.length)} cells in view · † sparse
      </small>
      {a && <Heat stat={a} />}
    </div>
  )
}

type Profile = {
  median: number
  p90: number
  longest: number
  longCount: number
  longSeconds: number
}
export function Comparison({ a, b, p, pb }: { a: Stat; b: Stat; p?: Profile; pb?: Profile }) {
  const list: [string, number, number, ((n: number) => string)?][] = [
    ['Events', a.n, b.n],
    ['Event hours', a.seconds / 3600, b.seconds / 3600, (n) => (n < 1000 ? n.toFixed(1) : fmt(n))],
    ['Mean', a.seconds / a.n, b.seconds / b.n, duration],
    ['Start days', a.activeDays, b.activeDays],
  ]
  if (p && pb)
    list.push(
      ['Median', p.median, pb.median, duration],
      ['Longest', p.longest, pb.longest, duration],
      [
        'Hours excl. top 1',
        (a.seconds - p.longest) / 3600,
        (b.seconds - pb.longest) / 3600,
        (n) => n.toFixed(1),
      ],
    )
  return (
    <div className="diff">
      <div>
        <b>Measure</b>
        <b>A</b>
        <b>B</b>
        <b>Change</b>
      </div>
      {list.map(([label, x, y, show = fmt]) => (
        <div key={label}>
          <span>{label}</span>
          <span>{isFinite(x) ? show(x) : '—'}</span>
          <span>{isFinite(y) ? show(y) : '—'}</span>
          <b style={{ color: x > y ? '#ad510a' : '#087672' }}>
            {isFinite(x + y) ? delta(x, y) : '—'}
          </b>
        </div>
      ))}
    </div>
  )
}

export function CompareSummary({
  a,
  b,
  example,
}: {
  a?: Stat
  b?: Stat
  example: (id: string) => void
}) {
  return (
    <div className="pad">
      <h2>Period comparison</h2>
      <p>Compare A against B across the fleet. Choose a hexagon for a local breakdown.</p>
      {a && b && <Comparison a={a} b={b} />}
      <h3>Investigate a reversal</h3>
      <p>Match the first four weeks of March and February 2024, excluding GPS flags.</p>
      {[
        ['855974c3fffffff', 'Tamanghasset', 'Fewer events, more hours'],
        ['85382987fffffff', 'Chebli', 'More events, fewer hours'],
      ].map(([id, name, title]) => (
        <button className="example" key={id} onClick={() => example(id)}>
          <span>
            <b>{name}</b>
            <small>{title}</small>
          </span>
          <ArrowUpRight size={17} />
        </button>
      ))}
      <small>
        Changes in routes, reporting and activity can move both metrics. Blank cells carry no
        evidence of healthy coverage.
      </small>
    </div>
  )
}

type DetailProps = {
  geo: Atlas
  focus: string
  a?: Stat
  b?: Stat
  q: string
  qb: string
  close: () => void
  segment?: Segment
  inspect: (s?: Segment) => void
}
export function Detail({ geo, focus, a, b, q, qb, close, segment, inspect }: DetailProps) {
  const profile = useData<Profile>(focus ? '/api/profile?' + q : '')
  const profileB = useData<Profile>(focus && qb ? '/api/profile?' + qb : '')
  const [order, set] = useState('longest')
  const seg = useData<{ rows: Segment[] }>('/api/segments?' + q + '&order=' + order)
  const info = focus ? place(focus, geo.cities) : null
  const p = profile.data
  const parts = a
    ? ([
        ['local', a.local],
        ['moving', a.moving],
        ['unknown', a.unknown],
        ['suspect', a.suspect],
      ] as const)
    : []
  return (
    <div className="pad detail">
      <div className="row">
        <h2>{info ? 'Near ' + info.name : 'Fleet segments'}</h2>
        <button className="close" aria-label="Close details" onClick={close}>
          <X size={17} />
        </button>
      </div>
      {info && (
        <small>
          H3 r{getResolution(focus)} · {focus} · {info.km.toFixed(1)} km to label
        </small>
      )}
      {a && (
        <>
          {a.n < 10 && (
            <p className="warn">
              <AlertTriangle size={14} />{' '}
              {a.n ? 'Sparse evidence · fewer than ten intervals.' : 'No overlapping intervals.'}
            </p>
          )}
          {b ? (
            <Comparison a={a} b={b} p={p} pb={profileB.data} />
          ) : (
            p && (
              <div className="profile">
                {[
                  ['Median', duration(p.median)],
                  ['P90', duration(p.p90)],
                  ['Longest', duration(p.longest)],
                ].map(([l, t]) => (
                  <div key={l}>
                    <small>{l}</small>
                    <b>{t}</b>
                  </div>
                ))}
              </div>
            )
          )}
          {p && p.longCount > 0 && (
            <p className="warn">
              {p.longCount} interval{p.longCount !== 1 ? 's' : ''} ≥ 24 h account
              {p.longCount === 1 ? 's' : ''} for <b>{pct(p.longSeconds / a.seconds)}</b> of{' '}
              {b ? 'A’s ' : ''}time. Verify recovery timestamps.
            </p>
          )}
          <div className="split">
            {parts.map(([k, n]) => (
              <span key={k} className={k} style={{ width: pct(n / a.n) }} />
            ))}
          </div>
          <div className="breakdown">
            {parts
              .filter(([, n]) => n > 0)
              .map(([k, n]) => (
                <span key={k} title={fmt(n) + ' events'}>
                  <i className={k} />
                  {k} {pct(n / a.n)}
                </span>
              ))}
          </div>
        </>
      )}
      <div className="row">
        <h3>{qb ? 'Period A · ' : ''}Segments</h3>
        <select
          aria-label="Sort segments"
          value={order}
          onChange={(e) => {
            set(e.target.value)
            inspect()
          }}
        >
          <option value="longest">Longest</option>
          <option value="recent">Latest</option>
        </select>
      </div>
      <small>Up to 100 full intervals · straight-line displacement</small>
      {segment && (
        <article className="segCard">
          <div className="row">
            <b>
              {duration(segment.dur)} · {segment.kind}
            </b>
            <button onClick={() => inspect()} title="Clear segment">
              <X size={15} />
            </button>
          </div>
          {(
            [
              [segment.ts, segment.lat, segment.lon],
              [segment.te, segment.elat, segment.elon],
            ] as const
          ).map(([t, y, x], i) => (
            <div className="endpoint" key={i}>
              <b>{i ? 'B' : 'A'}</b>
              <span>
                {date(t)} · {clock(t)}:{String(t % 60).padStart(2, '0')}
                <small>
                  {x == null || y == null
                    ? 'Coordinates missing'
                    : y.toFixed(5) + ', ' + x.toFixed(5)}
                </small>
              </span>
            </div>
          ))}
          <div>
            {segment.meters == null
              ? 'Movement unknown'
              : fmt(segment.meters) +
                ' m · ' +
                ((segment.meters / segment.dur) * 3.6).toFixed(1) +
                ' km/h implied'}
          </div>
          {segment.kind === 'suspect' && (
            <small>Flagged location or implausible speed. Check GPS quality.</small>
          )}
        </article>
      )}
      <div className="segments">
        {seg.data?.rows.map((s) => (
          <button
            key={s.id}
            className={segment?.id === s.id ? 'chosen' : ''}
            onClick={() => inspect(s)}
          >
            {s.kind === 'moving' ? (
              <Route size={15} />
            ) : s.kind === 'suspect' ? (
              <AlertTriangle size={15} />
            ) : (
              <MapPin size={15} />
            )}
            <span>
              {date(s.ts, false)} · {clock(s.ts)}
              <small>
                {s.kind} · {s.meters == null ? '—' : fmt(s.meters) + ' m'}
              </small>
            </span>
            <b>{duration(s.dur)}</b>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      {seg.error && <p>{seg.error}</p>}
      {a && <Heat stat={a} />}
    </div>
  )
}

export function FuturePanel({
  data,
  focus,
  geo,
  select,
  light,
}: {
  data: Outlook
  focus: string
  geo: Atlas
  select: (id: string) => void
  light: (id: string) => void
}) {
  const [filter, choose] = useState('all')
  const item = data.cells.find((f) => f.cell === focus)
  const list = data.cells.filter((f) => filter === 'all' || f.surprise === filter)
  if (item)
    return (
      <div className="pad">
        <button className="back" onClick={() => select('')}>
          <ChevronLeft size={14} />
          All forecasts
        </button>
        <h2>Near {place(focus, geo.cities).name}</h2>
        <small>
          {focus} · starts on {item.days} of 28 days
        </small>
        <div className="forecastNum">
          {fmt(item.pred)} <small>{delta(item.pred, item.last)} vs last week</small>
        </div>
        <p>
          Expected starts · 90% range {fmt(item.lo)} to {fmt(item.hi)}
        </p>
        <Projection item={item} />
        <p>
          Latest week · {fmt(item.last)} starts.{' '}
          {item.surprise === 'high'
            ? 'Above'
            : item.surprise === 'low'
              ? 'Below'
              : item.surprise === 'within'
                ? 'Within'
                : 'No comparison with'}{' '}
          the prior prediction band.
        </p>
        <small>
          Check changes in fleet traffic and reporting before scheduling a field test. The model
          assumes similar activity.
        </small>
      </div>
    )
  return (
    <div className="pad forecasts">
      <div className="row">
        <h2>Expected starts</h2>
        <select
          aria-label="Filter by last week surprise"
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="all">All zones</option>
          <option value="high">Above band</option>
          <option value="low">Below band</option>
          <option value="new">New</option>
        </select>
      </div>
      <p>
        {fmt(list.length)} zones nationally · filter compares last week’s actual count with its
        prior 90% band.
      </p>
      <div className="futureList" onMouseLeave={() => light('')}>
        {list.slice(0, 100).map((f) => (
          <button onClick={() => select(f.cell)} onMouseEnter={() => light(f.cell)} key={f.cell}>
            <span>
              <b>{place(f.cell, geo.cities).name}</b>
              <small>
                {fmt(f.lo)} – {fmt(f.hi)} · 90%
              </small>
            </span>
            <span>
              <b>{fmt(f.pred)}</b>
              <small>{delta(f.pred, f.last)}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      <small>Top {Math.min(100, list.length)} cells by expected count · Select to inspect</small>
    </div>
  )
}
