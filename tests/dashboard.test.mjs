// These tests run in Node, using a simulated DOM and a real 2D canvas. No browser.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createCanvas, GlobalFonts, Path2D } from '@napi-rs/canvas'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { latLngToCell } from 'h3-js'

GlobalFonts.registerFromPath(
  'node_modules/@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2',
  'Montserrat',
)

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
const { trendValues } = await import('../src/Charts.tsx')
const { scatterLayout } = await import('../src/Zones.tsx')
const { positionCard, firstVisit } = await import('../src/Tour.tsx')
const { DAY, HOUR } = await import('../src/model.ts')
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
  activeDays: 50,
  step: DAY,
  series: days.map(([t, n]) => [t, n, n * 200]),
  heat: Array.from({ length: 168 }, (_, i) => [Math.floor(i / 24), i % 24, i, i * 600]),
}
const cells = [
  [latLngToCell(36.75, 3.04, 5), 100, 23000, 10, 0],
  [latLngToCell(35.69, -0.64, 5), 4, 1900, 1, 0],
]
const mock = {
  '/api/meta': { days, start: days[0][0], end: days.at(-1)[0] + DAY, audit: {} },
  '/api/stats': stats,
  '/api/map': { cells, truncated: false },
  '/api/segments': { rows: [] },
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
