import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react'
import { clamp, type Mode } from './model'

const storageKey = 'signal-atlas.tour.v1'
export function firstVisit() {
  try {
    return localStorage.getItem(storageKey) !== 'done'
  } catch {
    return true
  }
}

export function tourSteps(mode: Mode, detail: boolean) {
  const forecast = mode === 'Forecast',
    compare = mode === 'Compare'
  const introduction = [
    'nav',
    'Welcome to Signal Atlas',
    'Explore recorded GSM drops below 30%, compare two periods or see the forecast for the week after the logs end.',
  ]
  const filters = [
    '.toolbar',
    'Set the scope',
    compare
      ? 'Pick A and B, then compare the same number of days. Use the arrows to swap periods.'
      : 'Choose dates, filter by movement or check flagged GPS readings. Reset brings back the full archive.',
  ]
  const summary = [
    '.stats',
    'Read the selection',
    forecast
      ? 'These scores come from four weeks held out for testing. Select a metric to see how the model performed each week.'
      : 'Select Events to filter by movement. Mapped shows missing GPS positions. Select a zone and the last card switches to days with starts in that cell.',
  ]
  const map = [
    '.map',
    'Read the map',
    forecast
      ? 'Larger cells predict more starts. Colour compares the forecast with the last observed week. Click a cell for its range.'
      : compare
        ? 'Colour shows how total event time changed in A relative to B. Choose a cell to check whether a long event drives the difference.'
        : 'Larger hexagons mean more events. Colour shows duration. Blank areas may have no traffic or good signal. Click a zone to investigate.',
  ]
  const lens = [
    '.mapTools',
    'Look closer',
    'Turn on the magnifier and move over dense cells. You can also zoom, fit Algeria or return to the starting view.',
  ]
  const side = [
    'aside',
    forecast
      ? 'Check a prediction'
      : detail
        ? 'Inspect an interval'
        : compare
          ? 'Test a reversal'
          : 'Explore the patterns',
    forecast
      ? 'Pick a location to compare its last four weeks with a forecast and prediction band.'
      : detail
        ? 'Read Next check for a suggested action. Choose a segment to see its two recorded endpoints. The route between them is unknown.'
        : compare
          ? 'Try a matched four-week example and compare the change before and after removing the longest event.'
          : 'Switch between ranked bars and the scatterplot. Hover to locate a zone, then select it. Pick a heatmap square to compare that hour across dates.',
  ]
  const timeline = [
    forecast ? '.validation' : '.timePanel',
    forecast ? 'Check the baseline' : 'Zoom through time',
    forecast
      ? 'Compare model error to repeating last week. Lower error is better. Replay this tour from the top bar.'
      : 'Drag a range or pick a day and then an hour. Hatched dates have no recorded starts. Use Undo to step back or All for the full history.',
  ]
  return [introduction, ...(forecast ? [] : [filters]), summary, map, lens, side, timeline]
}

// Find a free edge of the screen. On small phones use a bottom sheet.
export function positionCard(
  target: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>,
  width: number,
  height: number,
  cw: number,
  ch: number,
) {
  const midX = clamp((target.left + target.right - cw) / 2, 12, width - cw - 12)
  const midY = clamp((target.top + target.bottom - ch) / 2, 12, height - ch - 12)
  const gap = 22
  if (height - target.bottom >= ch + gap + 12) return { left: midX, top: target.bottom + gap }
  if (target.top >= ch + gap + 12) return { left: midX, top: target.top - ch - gap }
  if (width - target.right >= cw + gap + 12) return { left: target.right + gap, top: midY }
  if (target.left >= cw + gap + 12) return { left: target.left - cw - gap, top: midY }
  return {
    left: midX,
    top: target.top > height - target.bottom ? 12 : Math.max(12, height - ch - 12),
  }
}

export default function Tour({
  mode,
  detail,
  close,
}: {
  mode: Mode
  detail: boolean
  close: () => void
}) {
  const [index, setIndex] = useState(0)
  const steps = tourSteps(mode, detail)
  const [selector, title, description] = steps[index]
  const modal = useRef<HTMLDialogElement>(null),
    ring = useRef<HTMLDivElement>(null),
    card = useRef<HTMLDivElement>(null)
  const last = index === steps.length - 1
  const finish = () => {
    try {
      localStorage.setItem(storageKey, 'done')
    } catch {
      /* Storage may be disabled. */
    }
    close()
  }
  function next() {
    if (last) finish()
    else setIndex(index + 1)
  }
  useLayoutEffect(() => {
    const dialog = modal.current!
    const previous = document.activeElement as HTMLElement | null
    const scroll = window.scrollY
    const oldOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    dialog.showModal()
    return () => {
      dialog.close()
      document.documentElement.style.overflow = oldOverflow
      previous?.focus({ preventScroll: true })
      window.scrollTo({ top: scroll, behavior: 'instant' })
    }
  }, [])
  useLayoutEffect(() => {
    const target = document.querySelector<HTMLElement>(selector)
    if (!target) return
    const highlight = ring.current!,
      box = card.current!
    let raf = 0
    const position = () => {
      const r = target.getBoundingClientRect()
      const w = window.innerWidth,
        h = window.innerHeight
      const p = positionCard(r, w, h, box.offsetWidth, box.offsetHeight)
      Object.assign(highlight.style, {
        top: r.top - 5 + 'px',
        left: r.left - 5 + 'px',
        width: r.width + 10 + 'px',
        height: r.height + 10 + 'px',
      })
      Object.assign(box.style, { left: p.left + 'px', top: p.top + 'px' })
    }
    const update = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(position)
    }
    const r = target.getBoundingClientRect()
    if (r.top < 12 || r.bottom > window.innerHeight - 12 || window.innerWidth < 900) {
      const offset =
        window.innerWidth < 900 ? 18 : Math.max(16, (window.innerHeight - r.height) / 2)
      window.scrollTo({ top: Math.max(0, window.scrollY + r.top - offset), behavior: 'instant' })
    }
    box.scrollTop = 0
    position()
    const watcher = new ResizeObserver(update)
    watcher.observe(target)
    watcher.observe(box)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      watcher.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      cancelAnimationFrame(raf)
    }
  }, [selector])
  useEffect(() => {
    modal.current?.querySelector<HTMLButtonElement>('.nextStep')?.focus({ preventScroll: true })
  }, [index])
  return (
    <dialog
      ref={modal}
      className="tour"
      aria-labelledby="tourTitle"
      aria-describedby="tourText"
      onCancel={(e) => {
        e.preventDefault()
        finish()
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' && index > 0) setIndex(index - 1)
        if (e.key === 'ArrowRight') next()
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          finish()
        }
      }}
    >
      <div className="spotlight" aria-hidden ref={ring} />
      <div className="tourCard" ref={card}>
        <div className="row tourCaption">
          <Compass size={16} />
          Quick tour · {index + 1} of {steps.length}
          <button title="Skip tour" aria-label="Close tour" className="right" onClick={finish}>
            <X size={18} />
          </button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 id="tourTitle">{title}</h2>
          <p id="tourText">{description}</p>
        </div>
        <div className="tourProgress" aria-hidden>
          {steps.map(([key], i) => (
            <i key={key} className={i <= index ? 'reached' : ''} />
          ))}
        </div>
        <div className="row">
          <button className="skip" onClick={finish}>
            Skip tour
          </button>
          {index > 0 && (
            <button className="prevStep" onClick={() => setIndex(index - 1)}>
              <ArrowLeft size={14} />
              Back
            </button>
          )}
          <button className="primary nextStep" onClick={next}>
            {last ? 'Finish' : 'Next'}
            {last ? <Check size={15} /> : <ArrowRight size={15} />}
          </button>
        </div>
      </div>
    </dialog>
  )
}
