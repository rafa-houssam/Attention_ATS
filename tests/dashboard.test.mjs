// These tests run in Node, using a simulated DOM and a real 2D canvas. No browser.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createCanvas, Path2D } from '@napi-rs/canvas'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { latLngToCell } from 'h3-js'

const { window } = new JSDOM('<body></body>', {
  url: 'http://127.0.0.1:8765/',
  pretendToBeVisual: true,
})
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  Path2D,
  HTMLElement: window.HTMLElement,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  ResizeObserver: class {
    constructor(handler) {
      this.notify = handler
    }
    observe(el) {
      this.notify([
        {
          contentRect: {
            width: el.matches('.map') ? 850 : 310,
            height: el.matches('.map') ? 405 : 164,
          },
        },
      ])
    }
    disconnect() {}
  },
})
window.scrollTo = () => {}
window.matchMedia = () => ({ matches: false })
const { prototype: dialog } = window.HTMLDialogElement
dialog.showModal = function () {
  this.open = true
}
dialog.close = function () {
  this.open = false
  this.dispatchEvent(new window.Event('close'))
}
const nativeCanvas = new WeakMap()
window.HTMLCanvasElement.prototype.getContext = function () {
  if (!nativeCanvas.has(this)) {
    const canvas = createCanvas(this.clientWidth || 850, this.clientHeight || 405)
    const ctx = canvas.getContext('2d')
    const draw = ctx.drawImage.bind(ctx)
    ctx.drawImage = (other, ...args) => draw(nativeCanvas.get(other) || other, ...args)
    for (const key of ['width', 'height']) {
      Object.defineProperty(this, key, { get: () => canvas[key], set: (v) => (canvas[key] = v) })
    }
    nativeCanvas.set(this, canvas)
  }
  return nativeCanvas.get(this).getContext('2d')
}
const { cleanup, render, fireEvent, waitFor } = await import('@testing-library/react')
const { App } = await import('../src/main.tsx')
const { default: Summary } = await import('../src/Summary.tsx')
const { trendValues } = await import('../src/Charts.tsx')
const { scatterLayout } = await import('../src/Zones.tsx')
const { positionCard, firstVisit } = await import('../src/Tour.tsx')
const { DAY, HOUR, compareDelta, reportingWarning, sparse, totalDuration } =
  await import('../src/model.ts')
const { Comparison } = await import('../src/Insights.tsx')
const { hexScale } = await import('../src/MapLegend.tsx')
const live = process.env.ATLAS_LIVE === '1'
const previews = live && process.env.ATLAS_PREVIEWS === '1'
if (previews) mkdirSync('.scratch', { recursive: true })
const realFetch = globalThis.fetch
const requests = []
const days = Array.from({ length: 56 }, (_, i) => [1706745600 + i * DAY, i === 10 ? 0 : 1250])
const stats = {
  n: 100,
  local: 15,
  moving: 80,
  unknown: 5,
  suspect: 0,
  seconds: 24000,
  unmapped: 4,
  unmappedSeconds: 720,
  activeDays: 17,
  step: DAY,
  series: days.map(([t, n]) => [t, n, n * 200]),
  heat: Array.from({ length: 168 }, (_, i) => [Math.floor(i / 24), i % 24, i, i * 600]),
}
const cells = [
  [latLngToCell(36.75, 3.04, 5), 100, 23000, 10, 0],
  [latLngToCell(35.69, -0.64, 5), 4, 1900, 1, 0],
]
const topSegment = {
  id: 1,
  ts: days[0][0],
  te: days[0][0] + 450,
  dur: 450,
  selectedSeconds: 450,
  lon: 3.04,
  lat: 36.75,
  elon: 3.04,
  elat: 36.75,
  kind: 'local',
  meters: 0,
}
const mock = {
  '/api/meta': { days, start: days[0][0], end: days.at(-1)[0] + DAY, audit: {} },
  '/api/stats': stats,
  '/api/map': { cells, resolution: 5, truncated: false },
  '/api/segments': { rows: [topSegment] },
  '/api/profile': { median: 125, longest: 450, p90: 250, longCount: 0, longSeconds: 0 },
  '/api/rhythm': { series: [[days[0][0], 59, 600]] },
  '/api/forecast': {
    start: '2024-03-31',
    end: '2024-04-06',
    asOf: '2024-03-30',
    model: 'Smoothing',
    validation: {
      n: 42,
      mae: 5,
      baselineMae: 7,
      coverage: 0.9,
      top10Recall: 1,
      start: '2024-03-03',
      end: '2024-03-30',
      byWeek: [],
    },
    cells: cells.map(([cell], i) => ({
      cell,
      pred: 62,
      lo: 50,
      hi: 75,
      last: 55,
      history: [41, 39, 50, 55],
      surprise: i ? 'high' : 'within',
      days: 4,
    })),
  },
}
globalThis.fetch = (url, opts) => {
  requests.push(url)
  if (live) return realFetch(new URL(url, window.location.href), opts)
  const path = url.split('?')[0]
  assert.ok(mock[path], 'Unexpected ' + path)
  if (path === '/api/map' && url.includes('startB=')) {
    return Promise.resolve(Response.json({ ...mock[path], baseline: cells }))
  }
  if (path === '/api/segments' && url.includes('order=longest')) {
    const clipped = {
      ...topSegment,
      id: 2,
      ts: topSegment.ts - 600,
      selectedSeconds: 14,
      dur: 614,
      te: topSegment.ts + 14,
    }
    return Promise.resolve(Response.json({ rows: [clipped] }))
  }
  return Promise.resolve(Response.json(mock[path]))
}
const meta = await (await fetch('/api/meta')).json()
const geo = live
  ? JSON.parse(readFileSync('public/atlas.json', 'utf-8'))
  : {
      land: [],
      roads: [],
      region: [],
      cities: [
        ['Algiers', 3, 36.7, 350000, 'DZA'],
        ['Oran', -0.64, 35.7, 320000, 'DZA'],
      ],
    }
const get = (sel) => document.querySelector(sel)
const click = (sel) => {
  const el = get(sel)
  assert.ok(el, sel)
  fireEvent.click(el)
}
const change = (sel, value) => fireEvent.change(get(sel), { target: { value } })
async function ready(selector) {
  await waitFor(() => assert.ok(get(selector), selector), { timeout: 6000, onTimeout: (e) => e })
}
async function mount() {
  render(createElement(App, { meta, geo }))
  await ready('.rank')
  await ready('.stats .stat:enabled')
}
afterEach(() => {
  cleanup()
  localStorage.clear()
  delete document.documentElement.dataset.theme
  requests.length = 0
})

test('Closed windows and trend gaps', () => {
  const r = days.map(([t, n]) => [t, n, 10])
  const line = trendValues(r, 1, new Map(days), 7)
  assert.equal(line[6], 1250)
  assert.equal(line[10], null)
  assert.equal(line[16], null)
  assert.equal(line[17], 1250)
  assert.equal(trendValues(r, 2, new Map(days), 1)[10], null)
})

test('Short totals, logarithmic symbols and two-period sparse evidence', () => {
  assert.equal(totalDuration(45), '45s')
  assert.equal(totalDuration(750), '12m 30s')
  assert.equal(totalDuration(8100), '2h 15m')
  assert.equal(totalDuration(1255 * HOUR), '1,255 h')
  assert.ok(hexScale(1, 100) < hexScale(10, 100))
  assert.ok(hexScale(10, 100) < hexScale(100, 100))
  assert.ok(sparse(cells[0], 1))
  assert.ok(sparse(cells[1], 100))
  assert.equal(sparse(cells[0], 10), false)
})

test('Reporting gaps and zero matching events have distinct comparison states', () => {
  const coverage = { a: 28, b: 28, totalA: 28, totalB: 28, unequal: false }
  assert.equal(compareDelta(10, 5, coverage), '+100.0%')
  assert.equal(compareDelta(10, 0, coverage), 'No B events')
  assert.match(reportingWarning({ ...coverage, b: 19 }), /Partial reporting.*B 19\/28/)
  assert.match(reportingWarning({ ...coverage, unequal: true }), /differ in length/)
  for (const [a, b, label] of [
    [0, 28, 'No reporting'],
    [28, 0, 'No baseline'],
  ]) {
    render(createElement(Comparison, { a: stats, b: stats, coverage: { ...coverage, a, b } }))
    assert.equal(get('.comparisonControls small').textContent, label)
    assert.equal(get('.changes'), null)
    assert.doesNotMatch(get('.diff').textContent, /New|%/)
    cleanup()
  }
  render(createElement(Comparison, { a: stats, b: { ...stats, n: 1 }, coverage }))
  assert.match(get('.warn').textContent, /B has 1 overlapping interval/)
})

test('Missing baseline suppresses map changes and uses a single paired grid', async () => {
  const noFeb = {
    ...meta,
    days: meta.days.map(([t, n]) => [t, t >= 1706745600 && t < 1709164800 ? 0 : n]),
  }
  render(createElement(App, { meta: noFeb, geo }))
  await ready('.skip')
  click('.skip')
  requests.length = 0
  click('nav button:nth-child(2)')
  await ready('.diff')
  assert.match(get('.notice').textContent, /No baseline/)
  assert.match(get('.noComparison').textContent, /No baseline/)
  assert.equal(get('.legendBin'), null)
  assert.ok(
    requests.some(
      (url) => url.startsWith('/api/map?') && url.includes('startB=1706745600&endB=1709164800'),
    ),
  )
  click('[title="Swap periods"]')
  await ready('.diff')
  assert.match(get('.notice').textContent, /No reporting in A/)
})

test('An event carried into the window adds hours without a new start day', () => {
  const t = days[0][0]
  render(
    createElement(Summary, {
      meta,
      span: [t, t + DAY],
      compare: false,
      forecast: false,
      stat: {
        ...stats,
        n: 1,
        moving: 1,
        unknown: 0,
        local: 0,
        unmapped: 0,
        unmappedSeconds: 0,
        activeDays: 0,
        seconds: 7200,
        series: [[t, 1, 7200]],
        heat: [
          [3, 0, 1, 3600],
          [3, 1, 1, 3600],
        ],
      },
      cell: { coverage: { a: 1, totalA: 1, b: 0, totalB: 0, unequal: false } },
    }),
  )
  assert.equal(get('.stat:nth-child(2) strong').textContent, '2')
  assert.equal(get('.stat:last-child strong').textContent, '0/1')
  click('.stat:last-child')
  assert.match(get('.summaryModal[open]').textContent, /Earlier drops can still add event hours/)
  assert.equal(get('.startDays tbody tr:last-child td').textContent, '1/1')
})

test('Presentation mode preserves the selection and cell days stay distinct from fleet reporting', async () => {
  await mount()
  click('.skip')
  const toggle = '[aria-label="Presentation mode"]'
  const card = '.stats .stat:last-child'
  const daysTable = '.summaryModal[open] .startDays'
  assert.equal(get(toggle).getAttribute('aria-pressed'), 'false')
  assert.match(get(card).textContent, /Mapped/)
  const fleet = get('.fleetDays').textContent
  assert.match(fleet, /Fleet start days/)
  click('.rank')
  await ready('.detailHead .nextCheck[open]')
  const title = get('.detailHead h2').textContent
  assert.match(get(card).textContent, /Cell start days/)
  assert.equal(get('.fleetDays').textContent, fleet)
  click(toggle)
  assert.ok(get('main.presenting'))
  assert.equal(get(toggle).getAttribute('aria-pressed'), 'true')
  assert.equal(get('.detailHead h2').textContent, title)
  click(card)
  assert.equal(get(daysTable + ' thead tr').children.length, 2)
  assert.equal(get(daysTable + ' tbody td').textContent, get(card + ' strong').textContent)
  assert.ok(fleet.includes(get(daysTable + ' tbody tr:last-child td').textContent))
  if (!live) {
    assert.equal(get(card + ' strong').textContent, '17/56')
    assert.match(fleet, /55\/56/)
  }
  click('.summaryModal .close')
  click('.nextCheck summary')
  assert.equal(get('.nextCheck').open, false)
  click('.nextCheck summary')
  assert.equal(get('.nextCheck').open, true)
  click('[aria-label="Close details"]')
  await ready('.stats .stat:last-child:enabled')
  assert.match(get(card).textContent, /Mapped/)
  click('nav button:nth-child(2)')
  click('.example')
  await ready('.detailHead .nextCheck[open]')
  assert.ok(get('.detailHead + .detailScroll .comparisonControls'))
  click(card)
  assert.equal(get(daysTable + ' thead tr').children.length, 3)
  const [cellRow, fleetRow] = get(daysTable + ' tbody').rows
  assert.equal(cellRow.cells[1].textContent, get(card + ' strong').textContent)
  assert.equal(cellRow.cells[2].textContent, live ? '28/28' : '17/28')
  assert.equal(fleetRow.cells[2].textContent, live ? '28/28' : '27/28')
  click('.summaryModal .close')
  assert.equal(get(toggle).getAttribute('aria-pressed'), 'true')
  click(toggle)
  assert.ok(!get('main.presenting'))
  assert.ok(get('.detailHead .nextCheck[open]'))
})

test('The excluded event is reachable from bars and exact values after another sort', async () => {
  await mount()
  click('.skip')
  assert.ok(get('.sizeLegend .countExample'))
  click('nav button:nth-child(2)')
  await ready('.example')
  click('.example')
  await ready('.changes .inspectTop')
  assert.equal(get('[aria-label="Sort segments"]').value, 'contribution')
  change('[aria-label="Sort segments"]', 'longest')
  await ready('.segments button')
  if (!live) {
    assert.match(get('.segments button b').textContent, /14s.*10m 14s/)
    click('.segments button')
    assert.match(get('.segCard').textContent, /14s in selection.*Full interval/)
  }
  click('.inspectTop')
  await ready('.segCard:focus')
  assert.equal(get('[aria-label="Sort segments"]').value, 'contribution')
  assert.ok(get('.segments button:first-child.chosen'))
  assert.match(get('.segCard').textContent, /Removed from A/)
  click('.comparisonControls button')
  change('[aria-label="Sort segments"]', 'recent')
  click('.diff .inspectTop')
  await ready('.segCard:focus')
  assert.ok(get('.segments button:first-child.chosen'))
  assert.ok(get('.detailHead .nextCheck[open]'))
  if (live) assert.match(get('.nextCheck.warn').textContent, /43\.4%.*reverses.*\+47\.5%.*−16\.2%/)
})

test('Spotlight positions stay on screen and preserve side space', () => {
  const r = { top: 125, bottom: 580, left: 16, right: 830 }
  assert.ok(positionCard(r, 1330, 710, 360, 260).left > r.right)
  const p = positionCard(r, 360, 640, 336, 270)
  assert.ok(p.left >= 0 && p.top >= 0 && p.left + 336 <= 360 && p.top + 270 <= 640)
})
test('Scatter axes, empty and single-zone cases', () => {
  const plot = scatterLayout(cells, 300, 172)
  assert.ok(plot.dots[0].x > plot.dots[1].x && plot.dots[0].y > plot.dots[1].y)
  assert.ok(Number.isFinite(scatterLayout([['a', 1, 1]], 300, 172).dots[0].x))
  assert.equal(scatterLayout([], 300, 172).dots.length, 0)
})

test('First visit, Back, Next, Finish, saved preference, replay and Escape', async () => {
  await mount()
  assert.ok(firstVisit())
  assert.ok(get('dialog.tour[open]'))
  click('.nextStep')
  click('.prevStep')
  assert.match(get('#tourTitle').textContent, /Welcome/)
  for (let i = 0; i < 7; i++) click('.nextStep')
  assert.equal(get('dialog.tour'), null)
  assert.equal(firstVisit(), false)
  cleanup()
  await mount()
  assert.equal(get('dialog.tour'), null)
  click('.replay')
  fireEvent.keyDown(get('.tour'), { key: 'Escape' })
  assert.equal(get('.tour'), null)
})
test('Movement filtering, reset and missing GPS', async () => {
  await mount()
  click('.skip')
  click('.stats .stat')
  assert.ok(get('.summaryModal[open] .mix'))
  click('.mixKeys button')
  assert.equal(get('.kind select').value, 'moving')
  await ready('.stats .stat:enabled')
  assert.ok(requests.some((url) => url.startsWith('/api/stats?') && url.includes('kind=moving')))
  click('.reset')
  await ready('.stats .stat:enabled')
  click('.stats .stat:last-child')
  assert.equal(document.querySelectorAll('.mapShares .ring').length, 2)
})
test('Minimum count, reset and keyboard navigation of weekly activity', async () => {
  await mount()
  click('.skip')
  change('[aria-label="Minimum events per zone"]', '1000')
  assert.equal(get('[aria-label="Minimum events per zone"]').value, '1000')
  click('.reset')
  await ready('.rank')
  assert.equal(get('[aria-label="Minimum events per zone"]').value, '0')
  assert.equal(document.querySelectorAll('.heat button[tabindex="0"]').length, 1)
  fireEvent.keyDown(get('.heat button'), { key: 'ArrowDown' })
  assert.equal(document.activeElement, document.querySelectorAll('.heat button')[24])
  fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' })
  assert.equal(document.activeElement, document.querySelectorAll('.heat button')[25])
})
test('Dashboard theme follows the saved choice and supports a separate map background', async () => {
  document.documentElement.dataset.theme = 'dark'
  await mount()
  click('.skip')
  const toggle = '[aria-label="Dark theme"]'
  assert.equal(get(toggle).getAttribute('aria-pressed'), 'true')
  assert.ok(!get('.map.daylight'))
  click('[aria-label="Light map"]')
  assert.ok(get('.map.daylight'))
  assert.equal(document.documentElement.dataset.theme, 'dark')
  click('.reset')
  assert.ok(!get('.map.daylight'))
  await ready('.rank')
  click('.rank')
  await ready('.nextCheck')
  const heading = get('.detailHead h2')
  click('.presentBtn')
  click(toggle)
  assert.ok(get('main.presenting .map.daylight'))
  assert.equal(localStorage.getItem('signal-atlas.theme'), 'light')
  assert.equal(document.documentElement.dataset.theme, 'light')
  assert.equal(get(toggle).getAttribute('aria-pressed'), 'false')
  click(toggle)
  assert.ok(!get('.map.daylight'))
  assert.equal(localStorage.getItem('signal-atlas.theme'), 'dark')
  assert.equal(get('.detailHead h2'), heading)
  click('nav button:nth-child(2)')
  assert.equal(get(toggle).getAttribute('aria-pressed'), 'true')
  assert.ok(!get('.map.daylight'))
})
test('Map controls, scatter selection, timeline and undo', async () => {
  await mount()
  click('.skip')
  const canvas = get('.map canvas')
  assert.ok(get('.map.daylight'), 'The map starts in light mode')
  if (previews)
    writeFileSync('.scratch/map-light.png', nativeCanvas.get(canvas).toBuffer('image/png'))
  const dayColour = get('.legendBin i').style.background
  click('[aria-label="Dark map"]')
  assert.equal(get('.map.daylight'), null)
  assert.notEqual(get('.legendBin i').style.background, dayColour)
  if (previews)
    writeFileSync('.scratch/map-preview.png', nativeCanvas.get(canvas).toBuffer('image/png'))
  click('[aria-label="Light map"]')
  assert.ok(get('.map.daylight'))
  assert.equal(get('.legendBin i').style.background, dayColour)
  click('[aria-label="Magnify 2.5×"]')
  fireEvent.pointerMove(canvas, { clientX: 224, clientY: 176 })
  assert.ok(get('.loupe'))
  click('.legendBin')
  assert.ok(get('.mapFilter'))
  click('.mapFilter')
  click('[aria-label="Scatterplot"]')
  await ready('.scatter canvas')
  const scatter = get('.scatter canvas')
  if (previews)
    writeFileSync('.scratch/scatter.png', nativeCanvas.get(scatter).toBuffer('image/png'))
  fireEvent.keyDown(scatter, { key: 'ArrowRight' })
  assert.ok(get('.locationHalo'))
  fireEvent.keyDown(scatter, { key: 'Enter' })
  await ready('.detail')
  click('[aria-label="Close details"]')
  await ready('.plot .slot')
  click('[aria-label="Bars"]')
  assert.equal(get('.plot.withTrend'), null)
  fireEvent.keyDown(get('.plot'), { key: 'Enter' })
  assert.equal(get('[title="Undo zoom"]').disabled, false)
  click('[title="Undo zoom"]')
  await ready('.plot .slot')
  assert.equal(get('[title="Undo zoom"]').disabled, true)
})
test('Matched periods, exact values, forecast map filtering and backtest', async () => {
  await mount()
  click('.skip')
  click('nav button:nth-child(2)')
  await ready('.changes')
  click('.comparisonControls button')
  assert.ok(get('.diff'))
  click('.example')
  await ready('.detail .changes')
  click('nav button:last-child')
  await ready('.futureList button')
  const initial = document.querySelectorAll('.futureList button').length
  change('.forecasts select', 'high')
  assert.ok(document.querySelectorAll('.futureList button').length < initial)
  click('.futureList button')
  assert.ok(get('.fchart'))
  click('.back')
  assert.equal(get('.forecasts select').value, 'high')
  click('.stats .stat:nth-child(2)')
  assert.ok(get('.summaryModal[open] .miniBars'))
})
