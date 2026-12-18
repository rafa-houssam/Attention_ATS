import { useId, useRef, useState } from 'react'
import { ArrowUpRight, ChevronRight, X } from 'lucide-react'
import {
  compact,
  fmt,
  pct,
  duration,
  weekdays,
  HOUR,
  date,
  clock,
  type Stat,
  type Span,
  type Outlook,
  type Meta,
  DAY,
} from './model'

export type Slice = { name: string; value: number; color: string; key: string }
export const pieces = (s: Stat): Slice[] =>
  [
    { name: 'Moving', value: s.moving, key: 'moving', color: 'var(--series)' },
    { name: 'Local', value: s.local, key: 'local', color: 'var(--secondary)' },
    { name: 'Missing endpoint', value: s.unknown, key: 'unknown', color: '#b0b0b0' },
    { name: 'GPS flags', value: s.suspect, key: 'suspect', color: 'var(--accent-strong)' },
  ].filter((x) => x.value > 0)
const share = (value: number, total: number) => (total ? pct(value / total) : '—')
export function Ring({
  parts,
  hover,
  pick,
  active,
}: {
  parts: Slice[]
  hover?: (k: string) => void
  pick?: (k: string) => void
  active?: string
}) {
  const sum = parts.reduce((n, row) => n + row.value, 0)
  let offset = 0
  return (
    <svg className="ring" viewBox="0 0 100 100" aria-hidden="true" onMouseLeave={() => hover?.('')}>
      <circle cx={50} cy={50} r={39} stroke="var(--track)" strokeWidth={14} fill="none" />
      {sum > 0 &&
        parts.map(({ key, color, value }) => {
          const size = (100 * value) / sum,
            start = offset
          offset += size
          return (
            value > 0 && (
              <circle
                key={key}
                r={39}
                cx={50}
                cy={50}
                pathLength={100}
                stroke={color}
                transform="rotate(-90 50 50)"
                fill="none"
                strokeWidth={active === key ? 18 : 14}
                opacity={active && active !== key ? 0.4 : 1}
                strokeDasharray={size + ' ' + (100 - size)}
                strokeDashoffset={-start}
                style={{
                  cursor: pick ? 'pointer' : undefined,
                  pointerEvents: pick ? 'visibleStroke' : 'none',
                }}
                onMouseEnter={() => hover?.(key)}
                onClick={() => pick?.(key)}
              />
            )
          )
        })}
    </svg>
  )
}

export function Spark({
  data,
  colour = 'var(--series)',
  forecast = false,
}: {
  data: (number | null)[]
  colour?: string
  forecast?: boolean
}) {
  const id = useId()
  const max = Math.max(...data.map((n) => n ?? 0), 1)
  const x = (i: number) => 3 + (i * 94) / Math.max(1, data.length - 1)
  const y = (n: number) => 33 - (n * 28) / max
  let line = '',
    area = ''
  for (let i = 0; i < data.length; i++) {
    const n = data[i]
    if (n == null) continue
    const start = data[i - 1] == null
    const point = x(i) + ',' + y(n)
    line += (start ? 'M' : 'L') + point
    area += (start ? 'M' + x(i) + ',34' : '') + 'L' + point
    if (data[i + 1] == null) {
      area += 'L' + x(i) + ',34Z'
      if (start) line += 'h0.5'
    }
  }
  const last = data.at(-1)
  return (
    <svg className="spark" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={colour} stopOpacity=".24" />
          <stop offset="1" stopColor={colour} stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path d={area} fill={'url(#' + id + ')'} />
      <path
        d={line}
        stroke={colour}
        fill="none"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {forecast && last != null && (
        <circle cx={x(data.length - 1)} cy={y(last)} r="3" fill={colour} />
      )}
    </svg>
  )
}

function mapping(s: Stat, byTime = false) {
  const total = byTime ? s.seconds : s.n
  const missing = byTime ? s.unmappedSeconds : s.unmapped
  return [
    { key: 'located', name: 'Mapped', value: total - missing, color: 'var(--series)' },
    { key: 'missing', name: 'Unlocated', value: missing, color: 'var(--track)' },
  ]
}
function Mix({ s, filter }: { s: Stat; filter: (k: string) => void }) {
  const [key, hover] = useState('')
  const parts = pieces(s)
  const item = parts.find((p) => p.key === key)
  return (
    <>
      <h2>What kind of drops were logged?</h2>
      <p>
        Choose a segment type to filter the map and timeline. The group depends on the distance
        between the two recorded endpoints.
      </p>
      <div className="mix">
        <div className="pie">
          <Ring parts={parts} hover={hover} pick={filter} active={key} />
          <div>
            <b>{item ? share(item.value, s.n) : compact(s.n)}</b>
            <small>{item ? item.name : 'Events'}</small>
          </div>
        </div>
        <div className="mixKeys">
          {parts.map((item) => (
            <button
              key={item.key}
              onFocus={() => hover(item.key)}
              onBlur={() => hover('')}
              onMouseEnter={() => hover(item.key)}
              onMouseLeave={() => hover('')}
              onClick={() => filter(item.key)}
            >
              <i style={{ background: item.color }} />
              <span>
                {item.name}
                <small>{fmt(item.value)} events</small>
              </span>
              <b>{share(item.value, s.n)}</b>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      </div>
      <p>
        Local endpoints are within 100 m. They can still represent a round trip. GPS flags indicate
        questionable positions or speeds.
      </p>
      <button className="btn" onClick={() => filter('all')}>
        Show all event types
      </button>
    </>
  )
}

function Coverage({ s }: { s: Stat }) {
  return (
    <>
      <h2>What does the map leave out?</h2>
      <p>
        Only events with a start position can be mapped. The timeline also counts intervals with
        missing starts.
      </p>
      <div className="mapShares">
        {[false, true].map((time) => {
          const missing = time ? s.unmappedSeconds : s.unmapped,
            total = time ? s.seconds : s.n
          return (
            <div key={String(time)}>
              <div className="pie">
                <Ring parts={mapping(s, time)} />
                <div>
                  <b>{share(total - missing, total)}</b>
                  <small>Mapped</small>
                </div>
              </div>
              <h3>{time ? 'Event hours' : 'Events'}</h3>
              <small>
                {time
                  ? (missing / HOUR).toLocaleString('en-US', { maximumFractionDigits: 1 })
                  : fmt(missing)}{' '}
                unlocated
              </small>
            </div>
          )
        })}
      </div>
      <p>
        A cell selection already requires a known start. Clear the zone to see the missing share
        across the fleet.
      </p>
    </>
  )
}

export function MiniBars({
  rows,
  display,
  choose,
  colour = 'var(--series)',
}: {
  rows: { name: string; n: number }[]
  display: (n: number) => string
  choose?: (i: number) => void
  colour?: string
}) {
  const peak = Math.max(...rows.map((r) => r.n), Number.EPSILON)
  return (
    <div className="miniBars">
      {rows.map(({ name, n }, i) => {
        const bar = (
          <>
            <span>{name}</span>
            <div>
              <i style={{ width: (100 * n) / peak + '%', background: colour }} />
            </div>
            <b>{display(n)}</b>
            {choose && <ChevronRight size={14} />}
          </>
        )
        return choose ? (
          <button key={i} onClick={() => choose(i)}>
            {bar}
          </button>
        ) : (
          <div key={i}>{bar}</div>
        )
      })}
    </div>
  )
}

function ForecastDetail({ model, index }: { model: Outlook; index: number }) {
  const v = model.validation
  const text = [
    [
      'Which zones are included?',
      'Zones need a mapped, unflagged start in the last 28 days. These bars count zones by their last observed week relative to its earlier prediction band.',
    ],
    [
      'Did we find the busiest zones?',
      'Share of the ten busiest eligible zones in each held-out week that the model ranked in its top ten. Higher is better.',
    ],
    [
      'How far off were the predictions?',
      'Average absolute error in starts per zone. Lower is better. The baseline repeats the previous week.',
    ],
    [
      'Did the bands cover the outcomes?',
      'Percentage of observed weekly counts inside the predicted ranges. The target is 90%.',
    ],
  ][index]
  const rows =
    index === 0
      ? [
          ['within', 'Within band'],
          ['high', 'Above band'],
          ['low', 'Below band'],
          ['new', 'New'],
        ].map(([key, name]) => ({ name, n: model.cells.filter((c) => c.surprise === key).length }))
      : v.byWeek.map((r) => ({
          name: date(Date.parse(r.start) / 1000, false) + ' week',
          n: index === 1 ? r.top10Recall : index === 2 ? r.mae : r.coverage,
        }))
  return (
    <>
      <h2>{text[0]}</h2>
      <p>{text[1]}</p>
      <MiniBars rows={rows} display={index === 0 ? fmt : index === 2 ? (n) => n.toFixed(2) : pct} />
      <p>
        Forecasts refer to logged starts. New fleet routes and gaps in reporting can change the
        result.
      </p>
    </>
  )
}

type Props = {
  stat?: Stat
  compare: boolean
  forecast: boolean
  model?: Outlook
  filter: (k: string) => void
  change: (s: Span) => void
  span: Span
  meta: Meta
}
export default function Summary({
  stat: s,
  compare,
  forecast,
  model,
  filter,
  change,
  span,
  meta,
}: Props) {
  const [selected, show] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const v = model?.validation
  const hours = Array.from(
    { length: 24 },
    (_, h) => s?.heat.reduce((sum, r) => sum + (r[1] === h ? r[3] : 0), 0) ?? 0,
  )
  const days = Array.from(
    { length: 7 },
    (_, d) => s?.heat.reduce((sum, r) => sum + (r[0] === d ? r[3] : 0), 0) ?? 0,
  )
  const source = new Map(meta.days)
  const avg =
    s?.series.map(([t, n, secs]) =>
      n && source.get(Math.floor(t / DAY) * DAY) ? secs / n : null,
    ) ?? []
  const bucket = s?.step === DAY ? 'day' : 'hour'
  const peaks =
    s?.series
      .filter((r) => r[1])
      .sort((a, b) => b[2] / b[1] - a[2] / a[1])
      .slice(0, 7) ?? []
  const cards = forecast
    ? ([
        [
          'Forecast zones',
          model && fmt(model.cells.length),
          'Recent activity by zone',
          <Spark data={v?.byWeek.map((r) => r.n) ?? []} forecast />,
        ],
        [
          'Top 10 recall',
          v && pct(v.top10Recall),
          'Busiest zones found each week',
          <Ring parts={fraction(v?.top10Recall)} />,
        ],
        [
          'Mean absolute error',
          v?.mae.toFixed(2),
          'Starts per zone per week',
          <Spark data={v?.byWeek.map((r) => r.mae) ?? []} colour="var(--secondary)" forecast />,
        ],
        [
          'Band coverage',
          v && pct(v.coverage),
          'Observed inside the 90% prediction bands',
          <Ring parts={fraction(v?.coverage)} />,
        ],
      ] as const)
    : ([
        [
          'Events',
          s && compact(s.n),
          s && fmt(s.n) + ' overlapping events · View movement mix',
          <Ring parts={s ? pieces(s) : []} />,
        ],
        [
          'Event hours',
          s && (s.seconds < HOUR ? (s.seconds / HOUR).toFixed(2) : compact(s.seconds / HOUR)),
          s && fmt(s.seconds / HOUR) + ' h · Profile by hour of day',
          <Spark data={hours} />,
        ],
        [
          'Mean duration',
          s?.n ? duration(s.seconds / s.n) : '—',
          'Mean time per ' + bucket + ' · Open the longest averages',
          <Spark data={reduceSpark(avg)} colour="var(--secondary)" />,
        ],
        [
          'Mapped',
          s?.n ? share(s.n - s.unmapped, s.n) : '—',
          s && fmt(s.unmapped) + ' missing starts · See what is missing',
          <Ring parts={s ? mapping(s) : []} />,
        ],
      ] as const)
  const close = () => dialog.current?.close()
  return (
    <>
      <section className="stats" aria-label="Selection summary">
        {cards.map(([label, value, info, visual], i) => (
          <button
            className="stat"
            key={label}
            disabled={forecast ? !model : !s}
            onClick={() => {
              show(i)
              dialog.current?.showModal()
            }}
            title={info}
            aria-haspopup="dialog"
          >
            <span className="statText">
              <small>
                {compare ? 'A · ' : ''}
                {label}
                <ArrowUpRight size={13} />
              </small>
              <strong>{value ?? '—'}</strong>
            </span>
            <span className="tinyVisual">{visual}</span>
          </button>
        ))}
      </section>
      <dialog className="summaryModal" ref={dialog} aria-label={cards[selected][0]}>
        <div className="row">
          <span className="summaryTag">
            {compare ? 'Period A · ' : ''}
            {cards[selected][0]}
          </span>
          <button className="close" title="Close summary" onClick={close}>
            <X size={17} />
          </button>
        </div>
        {forecast
          ? model && <ForecastDetail model={model} index={selected} />
          : s &&
            (selected === 0 ? (
              <Mix
                s={s}
                filter={(k) => {
                  close()
                  filter(k)
                }}
              />
            ) : selected === 3 ? (
              <Coverage s={s} />
            ) : !s.n ? (
              <p>No matching intervals in this window.</p>
            ) : selected === 1 ? (
              <>
                <h2>When does low signal add up?</h2>
                <p>
                  Summed event hours by weekday across this window. Multiple vehicles can contribute
                  at the same time.
                </p>
                <MiniBars
                  rows={days.map((n, d) => ({ name: weekdays[d], n: n / HOUR }))}
                  display={(n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' h'}
                />
                <p>
                  Totals depend on how many of each weekday were recorded and how often the fleet
                  travelled.
                </p>
              </>
            ) : (
              <>
                <h2>Longest average drops</h2>
                <p>
                  Top {bucket}s by mean time inside each {bucket}. A few long events can raise this
                  average. Select a row to inspect it.
                </p>
                <MiniBars
                  rows={peaks.map(([t, n, d]) => ({
                    name:
                      date(t, false) +
                      (s.step === HOUR
                        ? ' ' + clock(t)
                        : ' ' + new Date(t * 1000).getUTCFullYear()),
                    n: d / n,
                  }))}
                  display={duration}
                  colour="var(--secondary)"
                  choose={(i) => {
                    close()
                    const t = peaks[i][0]
                    change([Math.max(t, span[0]), Math.min(span[1], t + s.step)])
                  }}
                />
              </>
            ))}
      </dialog>
    </>
  )
}

function fraction(n = 0) {
  return [
    { name: 'Share', value: n, color: 'var(--series)', key: 'filled' },
    { name: 'Rest', value: 1 - n, color: 'var(--track)', key: 'rest' },
  ]
}
// Keep gaps as gaps, even in a thumbnail that only has room for 42 samples.
export function reduceSpark(values: (number | null)[]) {
  const count = Math.ceil(values.length / 42) || 1
  const reduced: (number | null)[] = []
  for (let i = 0; i < values.length; i += count) {
    const sample = values.slice(i, i + count)
    reduced.push(
      sample.includes(null)
        ? null
        : sample.reduce<number>((sum, n) => sum + (n ?? 0), 0) / sample.length,
    )
  }
  return reduced
}
