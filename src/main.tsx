import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChartNoAxesCombined,
  Compass,
  Map as MapIcon,
  Route,
  ArrowLeftRight,
  X,
  RotateCcw,
  Info,
  CalendarDays,
  LoaderCircle,
  SlidersHorizontal,
  BookOpen,
  Projector,
  Moon,
  Sun,
  ChevronDown,
  ArrowUpRight,
} from 'lucide-react'
import {
  type Atlas,
  type Meta,
  type Span,
  type Stat,
  type Segment,
  type Mode,
  type Cell,
  type Camera,
  type Outlook,
  center,
  params,
  useData,
  initView,
  kinds,
  DAY,
  pct,
  fmt,
  observed,
  chartDays,
  reportingWarning,
  range,
  stamp,
  date,
} from './model'
import { Dates, Timeline, HourContext } from './Charts'
import { CompareSummary, Detail, FuturePanel, Rankings } from './Insights'
import AtlasMap, { viewForSegment } from './Atlas'
import Tour, { firstVisit } from './Tour'
import Summary from './Summary'

const choices = [
  ['Explorer', MapIcon],
  ['Compare', ArrowLeftRight],
  ['Forecast', ChartNoAxesCombined],
] as const
const march: Span = [stamp('2024-03-01T00:00'), stamp('2024-03-29T00:00')]
const feb: Span = [stamp('2024-02-01T00:00'), stamp('2024-02-29T00:00')]

function Boot() {
  const m = useData<Meta>('/api/meta'),
    geo = useData<Atlas>('/atlas.json')
  if (m.data && geo.data) return <App meta={m.data} geo={geo.data} />
  return (
    <div className="boot">
      <img src="/mark.svg" width="52" />
      <h2>Signal Atlas</h2>
      {m.error || geo.error ? (
        <>
          <p>{m.error || geo.error}</p>
          <button
            className="btn"
            onClick={() => {
              m.retry()
              geo.retry()
            }}
          >
            Reconnect
          </button>
        </>
      ) : (
        <>
          <LoaderCircle className="spin" />
          <p>Opening the fleet archive…</p>
        </>
      )}
    </div>
  )
}

function Guide({
  meta,
  close,
  stat,
  cell,
}: {
  meta: Meta
  close: () => void
  stat?: Stat
  cell: boolean
}) {
  const d = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    d.current?.showModal()
  }, [])
  const a = meta.audit,
    reported = meta.days.filter(([, n]) => n > 0).length
  return (
    <dialog ref={d} className="guide" onClose={close}>
      <div className="row">
        <h2>Reading the evidence</h2>
        <button className="close" aria-label="Close guide" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <p>
        <b>Only GSM drops below 30% generate a record.</b> Empty map areas could mean strong signal,
        no vehicle traffic or missing logs. High counts may follow busy routes. The fleet’s total
        traffic is unknown.
      </p>
      {cell ? (
        <>
          <h3>Selected cell · days with starts</h3>
          <p>
            Cell start days count dates when a matching drop began in this cell during the selected
            window. Fleet start days count dates with any recorded start anywhere in the fleet,
            before filters. Clear the zone to check missing GPS positions.
          </p>
        </>
      ) : (
        stat &&
        stat.n > 0 && (
          <>
            <h3>Current selection · map visibility</h3>
            <p>
              {fmt(stat.unmapped)} events lack a start position. They contribute{' '}
              <b>{pct(stat.unmappedSeconds / stat.seconds)}</b> of selected time.
            </p>
          </>
        )
      )}
      <h3>How to explore</h3>
      <p>
        Use Present for larger text and stronger contrast. Select Events to filter by movement, or
        Mapped to check how much time lacks a start position. In Explorer, hover over a ranked bar
        or scatterplot point to find it on the map. Both scatterplot axes use log scales. Select a
        zone to update totals, timeline and segments. The Next check panel suggests what to
        investigate first.
      </p>
      <p>
        Use the magnifier to inspect a dense area. Selecting a legend colour limits the map and
        Explorer zone list. The summary and timeline keep their full selection. Choose the colour
        again to clear it.
      </p>
      <p>
        Drag across the timeline to narrow the window. Choose a day, then an hour. At 45 days or
        more, the trend needs seven consecutive days with recorded starts. Switch to bars for
        individual values. Weekly rhythm compares the same hour across dates.
      </p>
      <p>
        Each interval belongs to the H3 cell of its start. Hexagon size increases with log event
        count relative to the largest returned cell. Colour shows mean duration or total time.
        Hollow cells have fewer than 10 observations in Explorer or in either period in Compare.
        Dense views switch to a coarser grid so every mapped start still contributes. Zoom in for
        finer detail. Place names identify the nearest label to a cell centre.
      </p>
      <h3>What the logs contain</h3>
      <div className="qualityGrid">
        {[
          ['Source records', fmt(a.raw_rows)],
          ['Invalid intervals excluded', fmt(a.invalid_interval)],
          ['Valid intervals', fmt(a.events)],
          ['Missing start GPS', fmt(a.unlocated)],
          ['GPS flags', fmt(a.suspect)],
          ['Crossing midnight', fmt(a.cross_midnight)],
          ['Days with starts', fmt(reported)],
          ['Sparse days (<500 starts)', fmt(meta.days.filter(([, n]) => n > 0 && n < 500).length)],
        ].map(([l, n]) => (
          <span key={l}>
            {l}
            <b>{n}</b>
          </span>
        ))}
      </div>
      <p>
        October and November 2023 have no starts. Several December days contain very few records.
        The last date includes carry-in from 30 March. Hatched days use all source starts before
        filters.
      </p>
      <p>
        Time follows the source clock with no time zone conversion. Each overlapping event counts
        once per window. Summed hours clip at the edges and can overlap across vehicles. Weekly
        rhythm sums hourly observations across all weeks.
      </p>
      <h3>Location checks</h3>
      <p>
        Local means endpoints within 100 m. A vehicle may have returned to the same place. Moving
        means more than 100 m apart. A to B shows displacement only. Missing endpoints prevent
        classification. We flag malformed coordinates, points outside the study envelope and speeds
        above 200 km/h for displacements over 100 m. Excluded GPS flags remain available in the
        filter.
      </p>
      <p>
        Compare uses total time in A against B. Check the number of source days in both periods
        before interpreting a change. A source day means at least one start anywhere in the fleet.
        Select Hours excl. top 1 to inspect the largest contribution in A. Each period drops its own
        largest contribution. Forecast shows expected new starts in the week immediately following
        the logs and has its own fixed dates. Both rely on fleet activity.
      </p>
      <small>
        Team Attention · HAICK 2026 · Made with Natural Earth and{' '}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
          GeoNames
        </a>{' '}
        (filtered Algerian places,{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
          CC BY 4.0
        </a>
        ).
      </small>
    </dialog>
  )
}

export function App({ meta, geo }: { meta: Meta; geo: Atlas }) {
  const full: Span = [meta.start, meta.end]
  const [tour, toggleTour] = useState(firstVisit)
  const [presenting, setPresenting] = useState(false)
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark')
  const [lightMap, setLightMap] = useState(!dark)
  function toggleTheme() {
    const theme = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = theme
    setDark(theme === 'dark')
    setLightMap(theme === 'light')
    try {
      localStorage.setItem('signal-atlas.theme', theme)
    } catch {
      // Storage may be unavailable. The current tab still uses the chosen theme.
    }
  }
  const [pointed, pointTo] = useState('')
  const [forecastFilter, filterFuture] = useState('all')
  const [zoneView, setZoneView] = useState<'bars' | 'scatter'>('bars')
  const [mapVersion, restartMap] = useState(0)
  function updateKind(k: string) {
    filter(k)
    if (seg) inspect()
  }
  const [mode, changeMode] = useState<Mode>('Explorer'),
    [kind, filter] = useState('clean')
  const [span, windowA] = useState<Span>(full),
    [second, windowB] = useState<Span>(feb)
  const [history, remember] = useState<Span[]>([]),
    [view, move] = useState<Camera>(initView)
  const [grid, setGrid] = useState<Cell[]>([]),
    [highlight, light] = useState(''),
    [focus, select] = useState('')
  const [showSegments, segments] = useState(false),
    [seg, setSeg] = useState<Segment>(),
    [help, guide] = useState(false)
  const proj = mode === 'Forecast',
    compare = mode === 'Compare'
  const q = params(span, kind, focus),
    qb = compare ? params(second, kind, focus) : ''
  const a = useData<Stat>(!proj ? '/api/stats?' + q : ''),
    b = useData<Stat>(qb ? '/api/stats?' + qb : '')
  const forecast = useData<Outlook>(proj ? '/api/forecast' : '')
  const stat = a.data,
    model = forecast.data,
    v = model?.validation
  const [lastExplorer, save] = useState({ span, kind })
  const [returnTo, back] = useState<Camera>(initView)
  useEffect(() => {
    setGrid([])
    light('')
  }, [q, qb, mode])
  const coverage = {
    a: observed(span, meta),
    totalA: chartDays(span),
    b: compare ? observed(second, meta) : 0,
    totalB: compare ? chartDays(second) : 0,
    unequal: compare && span[1] - span[0] !== second[1] - second[0],
  }
  const warning = compare
    ? reportingWarning(coverage)
    : !proj && !coverage.a
      ? 'No logged starts on these dates. Only earlier events can carry through.'
      : ''
  function clear() {
    select('')
    segments(false)
    setSeg(undefined)
    light('')
    pointTo('')
  }
  function switchTo(next: Mode) {
    if (next === mode) return
    if (mode === 'Explorer') save({ span, kind })
    if (next === 'Compare') {
      windowA(march)
      windowB(feb)
      filter('clean')
    }
    if (next === 'Explorer') {
      windowA(lastExplorer.span)
      filter(lastExplorer.kind)
    }
    changeMode(next)
    filterFuture('all')
    clear()
    remember([])
    move(initView)
  }
  function reset() {
    clear()
    setLightMap(!dark)
    restartMap((n) => n + 1)
    setZoneView('bars')
    filterFuture('all')
    move(initView)
    filter('clean')
    remember([])
    windowA(compare ? march : full)
    windowB(feb)
  }
  function drill(id: string) {
    if (!id) {
      clear()
      move(returnTo)
      return
    }
    if (!focus) back(view)
    select(id)
    setSeg(undefined)
    segments(false)
    light('')
    const cam = center(id)
    move({ ...cam, z: proj ? 8.4 : cam.z })
  }
  function inspect(s?: Segment) {
    setSeg(s)
    move((s && viewForSegment(s)) || (focus ? center(focus) : returnTo))
  }
  function adjust(s: Span) {
    if (s[0] !== span[0] || s[1] !== span[1]) remember((prev) => [...prev.slice(-19), span])
    windowA(s)
    if (seg) inspect()
  }
  function example(id: string) {
    windowA(march)
    windowB(feb)
    filter('clean')
    remember([])
    drill(id)
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !help &&
        !tour &&
        !document.querySelector('dialog[open]') &&
        !document.querySelector('.map.full')
      ) {
        if (seg) inspect()
        else if (focus || showSegments) drill('')
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })
  const details = focus || showSegments
  useEffect(() => {
    if (details && window.matchMedia('(max-width: 900px)').matches) {
      document.querySelector('aside')?.scrollIntoView({ block: 'nearest' })
    }
  }, [details])
  const error = a.error || b.error || forecast.error
  return (
    <>
      <header className={presenting ? 'presenting' : undefined}>
        <div className="barInner">
          <div className="brand">
            <img src="/mark.svg" width="35" height="35" />
            Signal Atlas
          </div>
          <nav>
            {choices.map(([l, Icon]) => (
              <button className={mode === l ? 'active' : ''} key={l} onClick={() => switchTo(l)}>
                <Icon size={16} />
                {l}
              </button>
            ))}
          </nav>
          <div className="headRight">
            <button
              className="presentBtn"
              aria-label="Presentation mode"
              aria-pressed={presenting}
              title={
                presenting
                  ? 'Exit presentation mode'
                  : 'Presentation mode · Larger text and stronger contrast'
              }
              onClick={() => setPresenting(!presenting)}
            >
              <Projector size={17} />
              <span>Present</span>
            </button>
            <button
              className="themeBtn"
              aria-label="Dark theme"
              aria-pressed={dark}
              title={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={toggleTheme}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              className="guideBtn replay"
              aria-label="Start guided tour"
              title="Start guided tour"
              onClick={() => toggleTour(true)}
            >
              <Compass size={16} />
              Tour
            </button>
            <span className="badge">
              <i />
              GSM &lt; 30%
            </span>
            <button
              onClick={() => guide(true)}
              className="guideBtn"
              aria-label="Field guide"
              title="Field guide"
            >
              <BookOpen size={16} />
              Field guide
            </button>
          </div>
        </div>
      </header>
      <main className={presenting ? 'presenting' : undefined}>
        {!proj ? (
          <div className="row toolbar">
            <Dates span={span} meta={meta} prefix={compare ? 'A' : ''} update={adjust} />
            {compare && (
              <>
                <button
                  className="square"
                  title="Swap periods"
                  onClick={() => {
                    windowB(span)
                    adjust(second)
                  }}
                >
                  <ArrowLeftRight size={14} />
                </button>
                <Dates span={second} meta={meta} prefix="B" update={windowB} />
              </>
            )}
            <label className="btn kind">
              <SlidersHorizontal size={15} />
              <select
                aria-label="Event filter"
                value={kind}
                onChange={(e) => updateKind(e.target.value)}
              >
                {Object.entries(kinds).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>
            <button
              className="btn"
              onClick={() => {
                if (details) drill('')
                else {
                  back(view)
                  segments(true)
                }
              }}
            >
              {details ? <X size={16} /> : <Route size={16} />}
              {focus ? 'Clear zone' : showSegments ? 'Close segments' : 'Segments'}
            </button>
            <button className="reset" title="Reset filters" onClick={reset}>
              <RotateCcw size={14} />
              Reset
            </button>
            <div
              className="scope fleetDays"
              title="Dates with a start anywhere in the fleet, before filters. Partial dates count as whole days."
            >
              Fleet start days · {compare && 'A '}
              {coverage.a}/{coverage.totalA}
              {compare && ' · B ' + coverage.b + '/' + coverage.totalB}
            </div>
          </div>
        ) : (
          <div className="row toolbar">
            <h2>Seven-day outlook</h2>
            {model && (
              <>
                <span className="btn">
                  <CalendarDays size={15} />
                  {range([stamp(model.start + 'T00:00'), stamp(model.end + 'T00:00') + DAY])}
                </span>
                <span className="scope">
                  Historical projection · fixed at {date(stamp(model.asOf + 'T00:00'))}
                </span>
              </>
            )}
          </div>
        )}
        {error && (
          <button
            className="warn"
            onClick={() => {
              a.retry()
              b.retry()
              forecast.retry()
            }}
          >
            {error} · Retry
          </button>
        )}
        <Summary
          stat={stat}
          cell={focus && !proj ? { coverage, baseline: b.data } : undefined}
          compare={compare}
          forecast={proj}
          model={model}
          change={adjust}
          filter={updateKind}
          span={span}
          meta={meta}
        />
        <div className="workspace">
          <div className="mapWrap panel">
            <AtlasMap
              key={mapVersion}
              presenting={presenting}
              light={lightMap}
              daylight={setLightMap}
              pointTo={pointTo}
              forecastFilter={forecastFilter}
              clearForecast={() => filterFuture('all')}
              geo={geo}
              mode={mode}
              q={q}
              baseline={compare ? second : undefined}
              coverage={coverage}
              view={view}
              move={move}
              selected={focus}
              select={drill}
              highlight={highlight}
              setGrid={setGrid}
              forecasts={model?.cells ?? empty}
              segment={seg}
              reset={clear}
            />
            <button className={'notice ' + (warning ? 'warning' : '')} onClick={() => guide(true)}>
              <Info size={15} />
              {proj
                ? 'Predictions depend on fleet traffic. Blank areas lack recent evidence.'
                : warning ||
                  (seg
                    ? 'A → B shows endpoint displacement. The route is unknown.'
                    : kind === 'suspect'
                      ? 'Check positions and implied speeds before using GPS flags for a field visit.'
                      : 'Only signal drops are logged. Blank areas may have good signal or no fleet traffic.')}
              <span>
                How to read <ArrowUpRight size={13} />
              </span>
            </button>
          </div>
          <HourContext.Provider value={{ q, meta, change: adjust }}>
            <aside className="panel" key={mode + focus + showSegments}>
              {proj ? (
                model && (
                  <FuturePanel
                    filter={forecastFilter}
                    choose={filterFuture}
                    data={model}
                    focus={focus}
                    geo={geo}
                    select={drill}
                    light={light}
                  />
                )
              ) : details ? (
                <Detail
                  coverage={coverage}
                  geo={geo}
                  focus={focus}
                  a={stat}
                  b={b.data}
                  q={q}
                  qb={qb}
                  close={() => drill('')}
                  segment={seg}
                  inspect={inspect}
                />
              ) : compare ? (
                <CompareSummary a={stat} b={b.data} example={example} coverage={coverage} />
              ) : (
                <Rankings
                  key={mapVersion}
                  presenting={presenting}
                  dark={dark}
                  pointed={pointed}
                  view={zoneView}
                  setView={setZoneView}
                  geo={geo}
                  a={stat}
                  grid={grid}
                  select={drill}
                  light={light}
                />
              )}
            </aside>
          </HourContext.Provider>
        </div>
        {proj ? (
          model &&
          v && (
            <section className="panel validation">
              <div>
                <h2>Rolling backtest</h2>
                <p>
                  {v.n.toLocaleString()} cell-weeks ·{' '}
                  {range([stamp(v.start + 'T00:00'), stamp(v.end + 'T00:00') + DAY])}
                </p>
                <small>{model.model} · four weeks of history</small>
              </div>
              <div className="modelBars">
                {[
                  ['Repeat last week', v.baselineMae],
                  ['Model', v.mae],
                ].map(([l, n]) => (
                  <div key={l}>
                    <span>{l}</span>
                    <div>
                      <i style={{ width: (+n / Math.max(v.mae, v.baselineMae)) * 100 + '%' }} />
                    </div>
                    <b>{(+n).toFixed(2)}</b>
                  </div>
                ))}
                <small>Mean absolute error · lower is better</small>
              </div>
              <p>
                The model ranks new low-signal starts in recently active cells. It reduced mean
                absolute error by <b>{((1 - v.mae / v.baselineMae) * 100).toFixed(2)}%</b> versus
                repeating last week. A change in fleet routes could alter the ranking.
              </p>
            </section>
          )
        ) : (
          <Timeline
            a={stat}
            b={b.data}
            span={span}
            second={compare ? second : undefined}
            meta={meta}
            change={adjust}
            canUndo={!!history.length}
            undo={() => {
              if (history.length) {
                windowA(history.at(-1)!)
                remember(history.slice(0, -1))
                if (seg) inspect()
              }
            }}
          />
        )}
        <div className="pageFoot">
          <span>TEAM ATTENTION &nbsp; / &nbsp; HAICK 2026</span>
          <span>GSM fleet telemetry · Source time · Algeria</span>
        </div>
      </main>
      {tour && (proj ? !!model : !!stat) && (
        <Tour mode={mode} detail={!!details} close={() => toggleTour(false)} />
      )}
      {help && <Guide meta={meta} stat={stat} cell={!!focus && !proj} close={() => guide(false)} />}
    </>
  )
}
const empty: Outlook['cells'] = []
const root = document.getElementById('root')
if (root) createRoot(root).render(<Boot />)
