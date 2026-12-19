import { compact, fmt } from './model'

// Each cool or warm pair also changes lightness, including on the dark basemap.
const dayTones = ['#007a75', '#163d8d', '#ae6600', '#872405']
const nightTones = ['#62e4d2', '#5ea0ff', '#ffd45d', '#ff824b']

export function durationTones(light: boolean): string[] {
  return light ? dayTones : nightTones
}

// The radius is a fraction of the projected cell radius, not a fixed pixel size.
export function hexScale(n: number, peak: number): number {
  return 0.29 + 0.63 * (Math.log1p(n) / Math.log1p(Math.max(1, peak)))
}

function examples(peak: number) {
  if (peak <= 1) return [1]
  if (peak < 20) return [1, peak]
  // Halfway between 1 and the peak on the log(1 + n) scale, to one significant digit.
  const middle = Math.sqrt(2 * (peak + 1)) - 1
  return [1, Number(middle.toPrecision(1)), peak]
}

function Hex({ size, hollow }: { size: number; hollow: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <polygon
        points="10,1 18,5.5 18,14.5 10,19 2,14.5 2,5.5"
        fill={hollow ? 'none' : 'currentColor'}
        stroke={hollow ? 'currentColor' : 'none'}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export function SizeLegend({ peak, compare }: { peak: number; compare: boolean }) {
  const counts = examples(peak)
  const measure = compare ? 'Larger event count in A or B' : 'Event count'
  const sparse = compare
    ? 'Hollow cells have fewer than 10 events in either period.'
    : 'Hollow cells have fewer than 10 events.'
  const description = `${measure} on a logarithmic scale. The symbols represent ${counts.map(fmt).join(' / ')}. ${sparse}`
  return (
    <div className="legendFoot sizeLegend" role="img" aria-label={description} title={description}>
      <span>{compare ? 'Max events' : 'Events'} · log</span>
      {counts.map((n) => (
        <span className="countExample" key={n} data-middle={n > 1 && n < peak}>
          <Hex size={20 * hexScale(n, peak)} hollow={n < 10} />
          {compact(n)}
        </span>
      ))}
      <span className="sparseKey">
        <Hex size={12} hollow />
        &lt;10
      </span>
    </div>
  )
}
