import { PAD_COLORS, PARTY } from '../config.js'
import { fontReady } from '../propkit.js'

// Canvas painters for the lobby signs. Each returns { canvas, repaint(...), onRepaint }:
// they draw at once with whatever font is available, then again once Fredoka loads.
const FONT = 'Fredoka, "Arial Rounded MT Bold", "Arial Black", sans-serif'

function roundRect(g, x, y, w, h, r) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

// Text shrunk to fit `maxW`, optionally slanted like the reference's italic sign lettering.
function fitText(g, text, x, y, size, weight, maxW, color, slant = 0) {
  let px = size
  g.font = `${weight} ${px}px ${FONT}`
  const w = g.measureText(text).width
  if (w > maxW) {
    px = Math.floor((size * maxW) / w)
    g.font = `${weight} ${px}px ${FONT}`
  }
  g.save()
  g.translate(x, y)
  if (slant) g.transform(1, 0, -slant, 1, 0, 0)
  g.fillStyle = color
  g.fillText(text, 0, 0)
  g.restore()
}

// --- Pad signs ------------------------------------------------------------------------
// view: { state: free|reserved|open|launching, count, leader, mars, countdown }
export function paintPadSign(width = 1024) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round(width / 2)
  const g = canvas.getContext('2d')
  let last = null
  const api = { canvas, onRepaint: null }

  function draw(v) {
    const W = canvas.width
    const H = canvas.height
    const u = W / 1024 // design units
    g.clearRect(0, 0, W, H)
    g.fillStyle = '#d8dade'
    roundRect(g, 0, 0, W, H, 30 * u)
    g.fill()
    // Coloured band across the top.
    g.save()
    roundRect(g, 0, 0, W, H, 30 * u)
    g.clip()
    g.fillStyle = PAD_COLORS[v.state]
    g.fillRect(0, 0, W, 50 * u)
    const shade = g.createLinearGradient(0, 50 * u, 0, H)
    shade.addColorStop(0, '#eceef1')
    shade.addColorStop(1, '#d3d5da')
    g.fillStyle = shade
    g.fillRect(0, 50 * u, W, H)
    g.restore()

    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const cx = W / 2
    const max = W - 120 * u
    const ink = '#15161c'
    const sub = '#2f3240'
    const lead = '#cf4f16'
    let title = 'PLAY'
    let line1 = 'Step on to start a Mars'
    let line2 = ''
    let filled = 0
    if (v.state === 'reserved') {
      title = 'RESERVED'
      line1 = 'The leader is picking the party...'
      line2 = `Leader: ${v.leader}`
      filled = Math.max(1, v.count)
    } else if (v.state === 'open') {
      title = `${v.count} / ${PARTY.maxSize}`
      line1 = 'Step on to join the party'
      line2 = `Leader: ${v.leader}  ·  ${v.mars}`
      filled = v.count
    } else if (v.state === 'launching') {
      title = `${v.count} / ${PARTY.maxSize}`
      line1 = `Launching in ${Math.max(0, v.countdown)}...`
      line2 = `Leader: ${v.leader}  ·  ${v.mars}`
      filled = v.count
    }
    const big = v.state === 'free' ? 150 : 128
    fitText(g, title, cx, (v.state === 'free' ? 165 : 150) * u, big * u, 700, max, ink, 0.12)
    fitText(g, line1, cx, (v.state === 'free' ? 285 : 262) * u, 52 * u, 600, max, sub, 0.08)
    if (line2) fitText(g, line2, cx, 330 * u, 46 * u, 600, max, lead, 0.08)

    // Seat dots.
    const r = 22 * u
    const gap = 66 * u
    const y = 430 * u
    for (let i = 0; i < PARTY.maxSize; i++) {
      const x = cx + (i - (PARTY.maxSize - 1) / 2) * gap
      g.beginPath()
      g.arc(x, y, r, 0, Math.PI * 2)
      if (i < filled) {
        g.fillStyle = PAD_COLORS[v.state]
        g.fill()
      }
      g.lineWidth = 5 * u
      g.strokeStyle = '#15161c'
      g.stroke()
    }
    api.onRepaint?.()
  }

  api.repaint = (v) => {
    const key = `${v.state}|${v.count}|${v.leader}|${v.mars}|${v.countdown}`
    if (key === last) return
    last = key
    draw(v)
    api.view = v
  }
  fontReady.then(() => {
    if (api.view) {
      last = null
      api.repaint(api.view)
    }
  })
  return api
}

// --- The big title sign -------------------------------------------------------------------
export function paintBigSign(width = 2048) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round((width * 3.4) / 12)
  const g = canvas.getContext('2d')
  const api = { canvas, onRepaint: null }
  function draw() {
    const W = canvas.width
    const H = canvas.height
    const u = W / 2048
    g.fillStyle = '#10131c'
    g.fillRect(0, 0, W, H)
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    fitText(g, 'PLANTING GRASS ON MARS', W / 2, H * 0.36, 190 * u, 700, W - 160 * u, '#ffffff')
    fitText(g, 'GREENHOUSE STATION  ·  STEP ON A PAD TO START A MARS', W / 2, H * 0.64, 70 * u, 700, W - 300 * u, '#5ee0a6')
    fitText(g, 'Everyone can launch a shared Mars again. Step on first to choose.', W / 2, H * 0.83, 46 * u, 600, W - 400 * u, '#f2f4f8')
    api.onRepaint?.()
  }
  draw()
  fontReady.then(draw)
  return api
}

