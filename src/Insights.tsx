import { useEffect, useRef, useState } from 'react'
import {
  ChevronRight,
  X,
  AlertTriangle,
  Route,
  MapPin,
  ArrowUpRight,
  ChevronLeft,
  ChevronDown,
  ListChecks,
} from 'lucide-react'
import { getResolution } from 'h3-js'
import {
  type Atlas,
  type ComparisonCoverage,
  type Stat,
  type Segment,
  type Outlook,
  DAY,
  place,
  fmt,
  compact,
  date,
  duration,
  totalDuration,
  clock,
  pct,
  delta,
  compareDelta,
  useData,
} from './model'
import { Heat, Projection } from './Charts'

import { Spark, Ring, pieces } from './Summary'
export { Rankings } from './Zones'

type Profile = {
  median: number
  p90: number
  longest: number
  longCount: number
  longSeconds: number
}

function sparseSamples(a: Stat, b?: Stat) {
  const samples = b
    ? ([
        ['A', a.n],
        ['B', b.n],
      ] as const)
    : ([['', a.n]] as const)
  return samples
    .filter(([, n]) => n < 10)
    .map(
      ([period, n]) =>
        (period && period + ' has ') + n + ' overlapping interval' + (n === 1 ? '.' : 's.'),
    )
    .join(' ')
}

function Evidence({ a, b }: { a: Stat; b?: Stat }) {
  const samples = sparseSamples(a, b)
  if (!samples) return null
  return (
    <p className="warn">
      <AlertTriangle size={14} /> Sparse evidence · {samples}
    </p>
  )
}

const adjusted = 'Hours excl. top 1'
const segmentDuration = (s: number) => (s >= DAY ? duration(s) : totalDuration(s))
const hours = (seconds: number) =>
  seconds > 0 && seconds < 3600
    ? totalDuration(seconds)
    : seconds < 3600000
      ? (seconds / 3600).toFixed(1)
      : fmt(seconds / 3600)

type ComparisonProps = {
  a: Stat
  b: Stat
  p?: Profile
  pb?: Profile
  coverage: ComparisonCoverage
  inspectTop?: () => void
  samplesInHeader?: boolean
  cell?: boolean
}

export function Comparison({
  a,
  b,
  p,
  pb,
  coverage,
  inspectTop,
  samplesInHeader,
  cell,
}: ComparisonProps) {
  const [values, showValues] = useState(false)
  const reporting = coverage.a > 0 && coverage.b > 0
  const canCompare = reporting && b.n > 0
  const list: [string, number, number, ((n: number) => string)?][] = [
    ['Events', a.n, b.n],
    ['Event hours', a.seconds, b.seconds, hours],
    ['Mean', a.seconds / a.n, b.seconds / b.n, duration],
    [cell ? 'Cell start days' : 'Start days', a.activeDays, b.activeDays],
  ]
  if (p && pb)
    list.push(
      ['Median', a.n ? p.median : NaN, b.n ? pb.median : NaN, duration],
      ['Longest', a.n ? p.longest : NaN, b.n ? pb.longest : NaN, duration],
      [adjusted, a.seconds - p.longest, b.seconds - pb.longest, hours],
    )
  const rows = list.map(([label, x, y, show = fmt]) => {
    const known = Number.isFinite(x + y)
    const value = canCompare && known && y ? x / y - 1 : 0
    const change = !canCompare || !known ? '–' : !y ? 'No baseline' : compareDelta(x, y, coverage)
    const action = label === adjusted && inspectTop
    const name = action ? (
      <button
        className="inspectTop"
        onClick={action}
        title="Inspect the interval removed from A. B excludes its own longest overlap."
      >
        {label} <ArrowUpRight size={13} aria-hidden="true" />
      </button>
    ) : (
      <span>{label}</span>
    )
    return {
      label,
      name,
      value,
      change,
      action,
      first: Number.isFinite(x) && (coverage.a || a.n) ? show(x) : '–',
      second: Number.isFinite(y) && (coverage.b || b.n) ? show(y) : '–',
    }
  })
  // Same scale across rows. Extreme ratios are capped visually, never numerically.
  const extent = Math.min(1, Math.max(0.1, ...rows.map(({ value }) => Math.abs(value))))
  return (
    <>
      {!samplesInHeader && <Evidence a={a} b={b} />}
      <div className="row comparisonControls">
        <small>
          {canCompare
            ? 'Change from B to A'
            : reporting
              ? 'No B events'
              : compareDelta(a.n, b.n, coverage)}
        </small>
        {canCompare && (
          <button className="right" aria-pressed={values} onClick={() => showValues(!values)}>
            {values ? 'Show bars' : 'Exact values'}
          </button>
        )}
      </div>
      {!values && canCompare ? (
        <div className="changes">
          {rows.map(({ label, name, action, value, first, second, change }) => {
            const note = 'A  ' + first + '  ·  B  ' + second
            return (
              <div
                key={label}
                tabIndex={action ? undefined : 0}
                title={note}
                aria-label={action ? undefined : label + ' ' + note}
              >
                {name}
                <span className="diverge">
                  <i
                    className={value > 0 ? 'rise' : ''}
                    style={{ width: Math.min(1, Math.abs(value) / extent) * 50 + '%' }}
                  />
                </span>
                <b>{change}</b>
              </div>
            )
          })}
          <small>← Decrease　 |　 Increase →{extent === 1 ? ' · capped at 100%' : ''}</small>
        </div>
      ) : (
        <div className="diff">
          <div>
            <b>Measure</b>
            <b>A</b>
            <b>B</b>
            <b>Change</b>
          </div>
          {rows.map(({ label, name, first, second, value, change }) => (
            <div key={label}>
              {name}
              <span>{first}</span>
              <span>{second}</span>
              <b
                style={{
                  color:
                    value > 0
                      ? 'var(--chart-orange, #ad510a)'
                      : value < 0
                        ? 'var(--chart-teal, #087672)'
                        : undefined,
                }}
              >
                {change}
              </b>
            </div>
          ))}
        </div>
      )}
      {p && pb && inspectTop && (
        <small>Each period drops its longest overlap. Select the row to inspect A.</small>
      )}
    </>
  )
}

export function CompareSummary({
  a,
  b,
  coverage,
  example,
}: {
  a?: Stat
  b?: Stat
  coverage: ComparisonCoverage
  example: (id: string) => void
}) {
  return (
    <div className="pad compareSummary">
      <h2>Period comparison</h2>
      <p>Fleet totals · Select a cell for local results.</p>
      {a && b && <Comparison a={a} b={b} coverage={coverage} />}
      <h3>Investigate a reversal</h3>
      <p>1–28 March vs 1–28 February 2024 · GPS flags excluded</p>
      <div className="examples">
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
      </div>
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
  coverage: ComparisonCoverage
  q: string
  qb: string
  close: () => void
  segment?: Segment
  inspect: (s?: Segment) => void
}

function recommendation(a: Stat, p: Profile, coverage: ComparisonCoverage, b?: Stat, pb?: Profile) {
  const check = (fact: string, action: string, caution = false) => ({ fact, action, caution })
  const thin = sparseSamples(a, b)
  if (!coverage.a || (b && (coverage.a < coverage.totalA || coverage.b < coverage.totalB)))
    return check(
      'Reporting gaps',
      (thin && thin + ' ') + 'Check source logs before comparing dates.',
      true,
    )
  if (thin)
    return check('Sparse evidence', thin + ' Collect more observations before dispatch.', true)
  const share = (n: number) => pct(n / a.n) + (b ? ' of A' : '')
  if (a.suspect > a.n / 2)
    return check(
      'GPS flags · ' + share(a.suspect),
      'Verify GPS fixes before choosing a test site.',
      true,
    )
  if (b && coverage.unequal)
    return check('Unequal periods', 'Match the window lengths before comparing total hours.', true)
  const hoursShare = (s: number) => pct(s / a.seconds) + (b ? ' of A’s hours' : ' of hours')
  const longest = 'Longest · ' + hoursShare(p.longest)
  if (b && pb) {
    const before = a.seconds - b.seconds
    const after = a.seconds - p.longest - (b.seconds - pb.longest)
    if (before * after < 0)
      return check(
        longest,
        'The change in hours reverses from ' +
          delta(a.seconds, b.seconds) +
          ' to ' +
          delta(a.seconds - p.longest, b.seconds - pb.longest) +
          ' without each period’s longest drop. Verify recovery times.',
        true,
      )
  }
  if (p.longCount)
    return check(
      '≥24 h · ' + hoursShare(p.longSeconds),
      fmt(p.longCount) +
        (p.longCount === 1 ? ' interval spans' : ' intervals span') +
        ' at least a day in this window. Verify recovery timestamps.',
      true,
    )
  if (p.longest >= a.seconds / 4)
    return check(longest, 'Verify the longest interval’s recovery time before dispatch.', true)
  if (a.unknown > a.n / 2)
    return check(
      'Missing fixes · ' + share(a.unknown),
      'Check missing endpoints before inferring movement.',
      true,
    )
  if (a.local > a.n / 2)
    return check('Local · ' + share(a.local), 'Check for parked vehicles and test signal on site.')
  if (a.moving > a.n / 2)
    return check('Moving · ' + share(a.moving), 'Repeat a drive test nearby at the busiest hour.')
  return check('Mixed activity', 'Compare busy hours with fleet schedules before dispatch.')
}

export function Detail({
  geo,
  focus,
  a,
  b,
  coverage,
  q,
  qb,
  close,
  segment,
  inspect,
}: DetailProps) {
  const profile = useData<Profile>(focus ? '/api/profile?' + q : '')
  const profileB = useData<Profile>(focus && qb ? '/api/profile?' + qb : '')
  const [order, setOrder] = useState('contribution')
  const seg = useData<{ rows: Segment[] }>('/api/segments?' + q + '&order=' + order)
  const info = focus ? place(focus, geo.cities) : null
  const p = profile.data
  const parts = a ? pieces(a) : []
  const card = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [requested, request] = useState<string | null>(null)
  const top = order === 'contribution' ? seg.data?.rows[0] : undefined
  const inspectTop = !p?.longest
    ? undefined
    : () => {
        setOrder('contribution')
        request(q)
      }
  // The excluded record might not be in the latest or longest 100 full intervals.
  useEffect(() => request(null), [q, qb])
  useEffect(() => {
    if (requested !== q || !top || top.selectedSeconds !== p?.longest) return
    if (segment?.id !== top.id) {
      inspect(top)
      return
    }
    if (list.current) list.current.scrollTop = 0
    card.current?.focus({ preventScroll: true })
    card.current?.scrollIntoView?.({ block: 'center' })
    request(null)
  }, [requested, q, p, top, segment, inspect])
  const advice =
    a && p && (!qb || (b && profileB.data))
      ? recommendation(a, p, coverage, b, profileB.data)
      : null
  return (
    <div className="pad detail">
      <div className="detailHead">
        <div className="row">
          <div>
            <h2>{info ? 'Near ' + info.name : 'Fleet segments'}</h2>
            {info && (
              <small>
                H3 r{getResolution(focus)} · {focus} · {info.km.toFixed(1)} km to label
              </small>
            )}
          </div>
          <button className="close" aria-label="Close details" onClick={close}>
            <X size={17} />
          </button>
        </div>
        {advice && (
          <details className={advice.caution ? 'nextCheck warn' : 'nextCheck'} open>
            <summary>
              <ListChecks size={16} aria-hidden="true" />
              <strong>Next check</strong>
              <span>{advice.fact}</span>
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <p>{advice.action}</p>
          </details>
        )}
      </div>
      <div className="detailScroll">
        {a && (
          <>
            {!qb && !advice && <Evidence a={a} />}
            {qb
              ? b && (
                  <Comparison
                    a={a}
                    b={b}
                    p={p}
                    pb={profileB.data}
                    coverage={coverage}
                    inspectTop={inspectTop}
                    samplesInHeader={!!advice}
                    cell={!!focus}
                  />
                )
              : p &&
                a.n > 0 && (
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
                )}
            {a.n > 0 && (
              <div className="breakdown donutDetails">
                <Ring parts={parts} />
                <div>
                  {parts.map(({ key, name, value, color }) => (
                    <span key={key} title={fmt(value) + ' events'}>
                      <i style={{ background: color }} />
                      {name} <b>{pct(value / a.n)}</b>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
        <div className="row wrap">
          <h3>{qb ? 'Period A · ' : ''}Segments</h3>
          <select
            aria-label="Sort segments"
            value={order}
            onChange={(e) => {
              request(null)
              setOrder(e.target.value)
              inspect()
            }}
          >
            <option value="contribution">Longest in selection</option>
            <option value="longest">Longest overall</option>
            <option value="recent">Latest</option>
          </select>
        </div>
        <small>Up to 100 intervals · straight-line displacement</small>
        {segment && (
          <article className="segCard" ref={card} tabIndex={-1} aria-label="Selected segment">
            <div className="row">
              <b>
                {segmentDuration(segment.selectedSeconds)}
                {segment.selectedSeconds !== segment.dur && ' in selection'} · {segment.kind}
              </b>
              <button onClick={() => inspect()} title="Clear segment">
                <X size={15} />
              </button>
            </div>
            {segment.selectedSeconds !== segment.dur && (
              <small>Full interval · {segmentDuration(segment.dur)}</small>
            )}
            {qb && top?.id === segment.id && (
              <small>
                Removed from A in “Hours excl. top 1”. B excludes its own longest overlap.
              </small>
            )}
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
        <div className="segments" ref={list}>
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
              <b>
                {segmentDuration(s.selectedSeconds)}
                {s.selectedSeconds !== s.dur && <small>of {segmentDuration(s.dur)} full</small>}
              </b>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
        {seg.error && <p>{seg.error}</p>}
        {a && <Heat stat={a} />}
      </div>
    </div>
  )
}

export function FuturePanel({
  filter,
  choose,
  data,
  focus,
  geo,
  select,
  light,
}: {
  filter: string
  choose: (v: string) => void
  data: Outlook
  focus: string
  geo: Atlas
  select: (id: string) => void
  light: (id: string) => void
}) {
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
        {fmt(list.length)} zones · Last week against its prior 90% band. Lines show four observed
        weeks.
      </p>
      <div className="futureList" onMouseLeave={() => light('')}>
        {list.slice(0, 100).map((f) => (
          <button
            onClick={() => select(f.cell)}
            onMouseEnter={() => light(f.cell)}
            onFocus={() => light(f.cell)}
            onBlur={() => light('')}
            key={f.cell}
            title={'90% range · ' + fmt(f.lo) + ' to ' + fmt(f.hi)}
          >
            <span>
              <b>{place(f.cell, geo.cities).name}</b>
              <small>{delta(f.pred, f.last)} expected change</small>
            </span>
            <Spark data={f.history} forecast />
            <b>{compact(f.pred)}</b>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      <small>Top {Math.min(100, list.length)} cells by expected count · Select to inspect</small>
    </div>
  )
}
