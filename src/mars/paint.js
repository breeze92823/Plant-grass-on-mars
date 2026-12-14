import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace } from 'three'
import { fbm, heightToNormal, mulberry32, toTexture } from '../textures.js'

// Canvas painters for Mars: wind-rippled sand (colour + normal), the speckled
// concrete pad, soil clods, grass-root ground and a tiling noise for the soil
// mesh's clumps. Painted once on load; every map tiles seamlessly.

function canvas(w, h = w) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

// Sand ripples: wavy crests across the map, warped by noise, each crest with a
// sharp lee side (what makes Mars dunes read as wind-blown). Returns heights 0..1.
function rippleField(size, seed) {
  const warp = fbm(size, 4, 3, seed)
  const warp2 = fbm(size, 8, 2, seed + 1)
  const h = new Float32Array(size * size)
  const waves = 9 // crests per tile
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const u = y / size + (warp[i] - 0.5) * 0.22 + (warp2[i] - 0.5) * 0.05 + Math.sin((x / size) * Math.PI * 2 * 2) * 0.02
      const t = (((u * waves) % 1) + 1) % 1
      // Saw-tooth with a soft crest: slow rise, quick drop.
      const ridge = t < 0.78 ? t / 0.78 : 1 - (t - 0.78) / 0.22
      h[i] = Math.pow(clamp01(ridge), 1.6) * 0.85 + warp2[i] * 0.15
    }
  }
  return h
}

export function paintSand(size = 512) {
  const heights = rippleField(size, 77)
  const tint = fbm(size, 3, 4, 91)
  const grain = fbm(size, 64, 1, 93)
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(size, size)
  const lo = [212, 96, 44]
  const hi = [240, 130, 66]
  for (let i = 0; i < heights.length; i++) {
    const t = clamp01(heights[i] * 0.35 + tint[i] * 0.55 + 0.1 + (grain[i] - 0.5) * 0.16)
    img.data[i * 4] = lo[0] + (hi[0] - lo[0]) * t
    img.data[i * 4 + 1] = lo[1] + (hi[1] - lo[1]) * t
    img.data[i * 4 + 2] = lo[2] + (hi[2] - lo[2]) * t
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  const map = toTexture(c, { srgb: true })
  const normalMap = toTexture(heightToNormal(heights, size, 1.6))
  return { map, normalMap }
}

// Big, soft colour variation laid over the whole desert (one tile = the whole ground).
export function paintSandTint(size = 256) {
  const n = fbm(size, 4, 4, 512)
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(size, size)
  for (let i = 0; i < n.length; i++) {
    const v = 0.82 + n[i] * 0.36
    img.data[i * 4] = Math.min(255, 255 * v)
    img.data[i * 4 + 1] = Math.min(255, 238 * v)
    img.data[i * 4 + 2] = Math.min(255, 225 * v)
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return toTexture(c, { srgb: true })
}

// Concrete pad: warm grey with dark and light speckles.
export function paintConcrete(size = 512) {
  const rand = mulberry32(31)
  const n = fbm(size, 8, 4, 33)
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(size, size)
  for (let i = 0; i < n.length; i++) {
    const v = 168 + n[i] * 40
    img.data[i * 4] = v + 14
    img.data[i * 4 + 1] = v + 2
    img.data[i * 4 + 2] = v - 10
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  for (let k = 0; k < size * 7; k++) {
    const x = rand() * size
    const y = rand() * size
    const r = 0.6 + rand() * 1.6
    const dark = rand() < 0.75
    ctx.fillStyle = dark ? `rgba(70,58,50,${0.25 + rand() * 0.5})` : `rgba(255,248,236,${0.3 + rand() * 0.4})`
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  return toTexture(c, { srgb: true })
}

// Soil: dark brown earth with clods and little pebbles (colour; the mesh does the relief).
export function paintSoil(size = 512) {
  const rand = mulberry32(55)
  const n = fbm(size, 6, 5, 57)
  const fine = fbm(size, 48, 2, 58)
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(size, size)
  for (let i = 0; i < n.length; i++) {
    const t = clamp01(n[i] * 0.7 + fine[i] * 0.45 - 0.1)
    img.data[i * 4] = 92 + t * 70
    img.data[i * 4 + 1] = 48 + t * 38
    img.data[i * 4 + 2] = 28 + t * 22
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  // Clods: lit top, shaded underside (wrap-around so the tile stays seamless).
  const blob = (x, y, r, fill) => {
    for (const ox of [-size, 0, size])
      for (const oy of [-size, 0, size]) {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.ellipse(x + ox, y + oy, r, r * 0.8, rand() * 3, 0, Math.PI * 2)
        ctx.fill()
      }
  }
  for (let k = 0; k < 520; k++) {
    const x = rand() * size
    const y = rand() * size
    const r = 1.5 + rand() * 4.5
    blob(x + 1, y + 1.5, r, 'rgba(40,20,10,0.55)')
    blob(x, y, r * 0.9, `rgba(${150 + rand() * 40},${88 + rand() * 30},${55 + rand() * 20},0.85)`)
  }
  for (let k = 0; k < 900; k++) {
    ctx.fillStyle = rand() < 0.5 ? 'rgba(30,16,8,0.6)' : 'rgba(200,150,110,0.45)'
    ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5)
  }
  return toTexture(c, { srgb: true })
}

// The ground between grass blades: green-brown roots and short tufts.
export function paintTurf(size = 256) {
  const rand = mulberry32(71)
  const n = fbm(size, 6, 4, 73)
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(size, size)
  for (let i = 0; i < n.length; i++) {
    const t = n[i]
    img.data[i * 4] = 70 + t * 50
    img.data[i * 4 + 1] = 110 + t * 60
    img.data[i * 4 + 2] = 28 + t * 20
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  for (let k = 0; k < 2400; k++) {
    const x = rand() * size
    const y = rand() * size
    const len = 2 + rand() * 5
    ctx.strokeStyle = rand() < 0.5 ? `rgba(150,200,60,${0.4 + rand() * 0.4})` : `rgba(40,80,20,${0.4 + rand() * 0.3})`
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + (rand() - 0.5) * 2, y - len)
    ctx.stroke()
  }
  return toTexture(c, { srgb: true })
}

// Plain tiling noise (R) for the soil mesh's lumps, as a mipmapped data texture.
export function noiseTexture(size = 128) {
  const n = fbm(size, 8, 3, 101)
  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < n.length; i++) {
    const v = Math.round(clamp01(n[i]) * 255)
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v
    data[i * 4 + 3] = 255
  }
  const t = new DataTexture(data, size, size, RGBAFormat)
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}

// A 4-point glint for the sand sparkles.
export function paintGlint(size = 64) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const m = size / 2
  const g = ctx.createRadialGradient(m, m, 0, m, m, m * 0.35)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  ctx.globalCompositeOperation = 'lighter'
  for (const [w, h] of [[size * 0.05, size * 0.5], [size * 0.5, size * 0.05]]) {
    const r = ctx.createRadialGradient(m, m, 0, m, m, Math.max(w, h))
    r.addColorStop(0, 'rgba(255,255,255,1)')
    r.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = r
    ctx.beginPath()
    ctx.ellipse(m, m, w, h, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  const t = new CanvasTexture(c)
  return t
}

// A sign face: dark board, optional icon painter, big bold label (and a sub line).
export function paintSign(text, { w = 512, h = 160, color = '#ffffff', sub = '', subColor = '#43d36b', bg = '#0d1017', icon = null, font = 'Fredoka' } = {}) {
  const c = canvas(w, h)
  const ctx = c.getContext('2d')
  const draw = () => {
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, w, h)
    let x = h * 0.18
    if (icon) {
      icon(ctx, x, h * 0.12, h * 0.76)
      x += h * 0.9
    }
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    const size = sub ? h * 0.36 : h * 0.5
    ctx.font = `700 ${size}px ${font}, "Arial Black", sans-serif`
    const avail = w - x - h * 0.15
    const tw = ctx.measureText(text).width
    if (tw > avail) ctx.font = `700 ${(size * avail) / tw}px ${font}, "Arial Black", sans-serif`
    ctx.fillText(text, x, sub ? h * 0.36 : h * 0.53)
    if (sub) {
      ctx.fillStyle = subColor
      ctx.font = `700 ${h * 0.3}px ${font}, "Arial Black", sans-serif`
      ctx.fillText(sub, x, h * 0.74)
    }
  }
  draw()
  const tex = new CanvasTexture(c)
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  document.fonts?.load?.(`700 40px ${font}`).then(() => {
    draw()
    tex.needsUpdate = true
  }).catch(() => {})
  return { tex, canvas: c, redraw(nextText, nextSub, nextSubColor) {
    text = nextText ?? text
    sub = nextSub ?? sub
    subColor = nextSubColor ?? subColor
    draw()
    tex.needsUpdate = true
  } }
}

// Icon painters for signs.
export const ICONS = {
  drop(ctx, x, y, s) {
    const g = ctx.createLinearGradient(x, y, x + s, y + s)
    g.addColorStop(0, '#9be3ff')
    g.addColorStop(1, '#1d86e0')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(x + s / 2, y)
    ctx.bezierCurveTo(x + s * 0.95, y + s * 0.5, x + s * 0.9, y + s, x + s / 2, y + s)
    ctx.bezierCurveTo(x + s * 0.1, y + s, x + s * 0.05, y + s * 0.5, x + s / 2, y)
    ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.8)'
    ctx.beginPath()
    ctx.ellipse(x + s * 0.38, y + s * 0.62, s * 0.07, s * 0.14, 0.4, 0, Math.PI * 2)
    ctx.fill()
  },
  soil(ctx, x, y, s) {
    ctx.fillStyle = '#e8622c'
    ctx.beginPath()
    ctx.moveTo(x, y + s * 0.85)
    ctx.lineTo(x + s * 0.5, y + s * 0.2)
    ctx.lineTo(x + s, y + s * 0.85)
    ctx.fill()
    ctx.fillStyle = '#7a3d1d'
    ctx.beginPath()
    ctx.moveTo(x + s * 0.25, y + s * 0.85)
    ctx.lineTo(x + s * 0.5, y + s * 0.5)
    ctx.lineTo(x + s * 0.75, y + s * 0.85)
    ctx.fill()
  },
  wrench(ctx, x, y, s) {
    ctx.save()
    ctx.translate(x + s / 2, y + s / 2)
    ctx.rotate(-Math.PI / 4)
    ctx.fillStyle = '#e9edf4'
    ctx.fillRect(-s * 0.08, -s * 0.42, s * 0.16, s * 0.84)
    ctx.beginPath()
    ctx.arc(0, -s * 0.38, s * 0.16, 0, Math.PI * 2)
    ctx.fill()
    ctx.rotate(Math.PI / 2)
    ctx.fillStyle = '#ff7a1a'
    ctx.fillRect(-s * 0.09, -s * 0.44, s * 0.18, s * 0.5)
    ctx.fillStyle = '#3ccf5b'
    ctx.beginPath()
    ctx.moveTo(-s * 0.2, s * 0.06)
    ctx.lineTo(s * 0.2, s * 0.06)
    ctx.lineTo(0, s * 0.42)
    ctx.fill()
    ctx.restore()
  },
  coin(ctx, x, y, s) {
    ctx.fillStyle = '#f7c531'
    ctx.beginPath()
    ctx.arc(x + s / 2, y + s / 2, s * 0.42, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#c98a12'
    ctx.font = `700 ${s * 0.6}px Fredoka, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('$', x + s / 2, y + s * 0.54)
    ctx.textAlign = 'left'
  },
}
