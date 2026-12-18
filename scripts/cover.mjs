// Render a synthetic hexagon field. No fleet records are read by this script.
import { Resvg } from '@resvg/resvg-js'
import { writeFileSync } from 'node:fs'
const width = 1600,
  height = 800
const tiles = []
function hex(x, y, r) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI * (i + 0.5)) / 3
    return [Math.round(x + r * Math.cos(a)), Math.round(y + r * Math.sin(a))].join(',')
  }).join(' ')
}
const peaks = [
  [1040, 375, 96],
  [1290, 254, 116],
  [1450, 402, 75],
  [1150, 551, 79],
  [1520, 140, 75],
]
for (let j = -1; j < 18; j++) {
  for (let i = 0; i < 21; i++) {
    const x = 740 + 48 * i + (j % 2) * 24,
      y = 15 + j * 41.57
    const intensity = Math.max(
      ...peaks.map(([a, b, r]) => Math.exp(-((x - a) ** 2 + (y - b) ** 2) / (2 * r * r))),
    )
    const noise = (Math.sin(11 * i + j * 46) * 6543) % 1
    const v = Math.max(0.02, Math.min(1, intensity + noise * 0.17))
    const color =
      v > 0.91
        ? '#ff9869'
        : v > 0.78
          ? '#ffd37d'
          : v > 0.53
            ? '#50e0c5'
            : v > 0.32
              ? '#28999e'
              : v > 0.18
                ? '#265578'
                : '#193a55'
    tiles.push('<polygon points="' + hex(x, y, 9 + v * 17) + '" fill="' + color + '"/>')
  }
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">
<defs><linearGradient id="fade"><stop offset="0" stop-color="#0b2138"/><stop offset=".45" stop-color="#0b2138"/><stop offset=".63" stop-color="#0b2138" stop-opacity="0"/></linearGradient>
<radialGradient id="glow"><stop stop-color="#1c4059"/><stop offset="1" stop-color="#0b2138"/></radialGradient></defs>
<path d="M0 0H1600V800H0Z" fill="url(#glow)"/>
${tiles.join('')}
<path d="M0 0H1600V800H0Z" fill="url(#fade)"/>
<g fill="#f4f8fa" font-family="Segoe UI, Arial, sans-serif">
<g transform="translate(96 106) scale(2.05)">
<rect width="40" height="40" rx="12" fill="#17425a"/>
<path d="M7 24h4l4-11 6 16 5-19 4 14h3" stroke="#50e0c5" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
</g>
<text x="209" y="157" font-size="28" letter-spacing="5" font-weight="700" fill="#75e1cf">TEAM ATTENTION</text>
<text x="88" y="374" font-size="125" letter-spacing="-6" font-weight="700">Signal Atlas</text>
<text x="96" y="458" font-size="43" font-weight="400" fill="#dbe9f4">Mapping GSM drops below 30%</text>
<text x="96" y="521" font-size="43" font-weight="400" fill="#dbe9f4">across Algeria</text>
<path d="M100 638H694" stroke="#44617b" stroke-width="2"/>
<text x="96" y="708" font-weight="600" font-size="28" fill="#9ab5ca" letter-spacing="2">HAICK 2026    /    DATA VISUALIZATION</text>
</g></svg>`
writeFileSync('docs/cover.png', new Resvg(svg).render().asPng())
