import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  Points,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { SPACE } from '../config.js'
import { fbm, mulberry32 } from '../textures.js'
import { rand } from './geo.js'

// Outer space around the station: Mars (painted, with a dusty atmosphere rim),
// its little moon, a twinkling starfield with coloured stars, and the odd
// shooting star. All of it ignores fog and follows the camera where it must.

// --- Mars painter (also used for the Pick a Mars cards) -----------------------------
// Equirectangular when w = 2h: rusty fbm terrain, wind streaks, craters, pale poles.
export function paintMars(w, h, seed = 11, hue = 0) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  const N = 256
  const field = fbm(N, 4, 5, seed)
  const detail = fbm(N, 16, 3, seed + 1)
  const img = g.createImageData(w, h)
  const lo = [138 + hue, 54, 26]
  const mid = [204 + hue, 102, 52]
  const hiC = [236, 152 + hue, 96]
  for (let y = 0; y < h; y++) {
    const v = y / h
    const lat = Math.abs(v - 0.5) * 2
    for (let x = 0; x < w; x++) {
      const u = x / w
      const fx = Math.floor(u * N) % N
      const fy = Math.floor(v * N) % N
      const n = field[fy * N + fx]
      const d = detail[fy * N + ((fx * 3) % N)]
      // Wind streaks: horizontal bands bent by the noise.
      const streak = 0.5 + 0.5 * Math.sin(v * 46 + n * 9 + d * 3)
      let t = n * 0.75 + streak * 0.2 + d * 0.15
      t = Math.max(0, Math.min(1, (t - 0.25) * 1.6))
      const a = t < 0.5 ? lo : mid
      const b = t < 0.5 ? mid : hiC
      const k = t < 0.5 ? t * 2 : (t - 0.5) * 2
      let r = a[0] + (b[0] - a[0]) * k
      let gg = a[1] + (b[1] - a[1]) * k
      let bb = a[2] + (b[2] - a[2]) * k
      const cap = Math.max(0, (lat - 0.86) / 0.14)
      r += (250 - r) * cap * 0.85
      gg += (236 - gg) * cap * 0.85
      bb += (226 - bb) * cap * 0.85
      const i = (y * w + x) * 4
      img.data[i] = r
      img.data[i + 1] = gg
      img.data[i + 2] = bb
      img.data[i + 3] = 255
    }
  }
  g.putImageData(img, 0, 0)
  // Craters: dark floor, light rim on the lit side.
  const rr = mulberry32(seed * 7)
  const count = Math.round((w * h) / 9000) + 12
  for (let i = 0; i < count; i++) {
    const x = rr() * w
    const y = h * (0.12 + rr() * 0.76)
    const r = (2 + Math.pow(rr(), 3) * 18) * (w / 1024) * 2
    const sx = w === h ? 1 : 0.5 // equirect pixels are twice as wide
    g.save()
    g.translate(x, y)
    g.scale(sx, 1)
    let grad = g.createRadialGradient(0, 0, 0, 0, 0, r)
    grad.addColorStop(0, 'rgba(90,30,12,0.45)')
    grad.addColorStop(0.75, 'rgba(110,40,16,0.25)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.beginPath()
    g.arc(0, 0, r, 0, Math.PI * 2)
    g.fill()
    g.strokeStyle = 'rgba(255,200,150,0.35)'
    g.lineWidth = Math.max(1, r * 0.18)
    g.beginPath()
    g.arc(0, 0, r * 0.9, Math.PI * 0.9, Math.PI * 1.7)
    g.stroke()
    grad = null
    g.restore()
  }
  return c
}

// --- Stars ---------------------------------------------------------------------------
function makeStarfield(count, scale) {
  const r = mulberry32(99)
  const pos = []
  const seed = []
  const colors = []
  const palette = [new Color('#ffffff'), new Color('#cfe0ff'), new Color('#ffe9c4'), new Color('#ffd0d0'), new Color('#bff7ff')]
  for (let i = 0; i < count; i++) {
    const u = r() * Math.PI * 2
    const v = Math.acos(2 * r() - 1)
    const d = 420
    pos.push(Math.sin(v) * Math.cos(u) * d, Math.cos(v) * d, Math.sin(v) * Math.sin(u) * d)
    seed.push(r(), Math.pow(r(), 6)) // twinkle phase, brightness (few big ones)
    const c = palette[Math.floor(r() * palette.length)]
    colors.push(c.r, c.g, c.b)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('seed', new Float32BufferAttribute(seed, 2))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  const mat = new ShaderMaterial({
    uniforms: { time: { value: 0 }, scale: { value: scale } },
    vertexShader: /* glsl */ `
      attribute vec2 seed;
      attribute vec3 color;
      uniform float time;
      uniform float scale;
      varying vec3 vC;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float tw = 0.65 + 0.35 * sin(time * (1.5 + seed.x * 3.0) + seed.x * 40.0);
        gl_PointSize = (1.2 + seed.y * 4.5) * scale;
        vA = tw * (0.55 + seed.y * 0.45);
        vC = color;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC;
      varying float vA;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d);
        float a = smoothstep(0.5, 0.0, r);
        float spike = max(smoothstep(0.08, 0.0, abs(d.x)), smoothstep(0.08, 0.0, abs(d.y))) * smoothstep(0.5, 0.0, r) * 0.5;
        gl_FragColor = vec4(vC * 1.6, (a * a + spike) * vA);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  const stars = new Points(geo, mat)
  stars.frustumCulled = false
  stars.renderOrder = -1
  return stars
}

// Shooting star: one camera-facing streak, rebuilt each frame while it flies.
function makeShootingStar() {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(new Float32Array(12), 3))
  geo.setAttribute('uv', new Float32BufferAttribute([0, 0, 0, 1, 1, 0, 1, 1], 2))
  geo.setIndex([0, 2, 1, 2, 3, 1])
  const mat = new ShaderMaterial({
    uniforms: { alpha: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */ `
      uniform float alpha;
      varying vec2 vUv;
      void main() {
        float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
        float a = pow(clamp(vUv.x, 0.0, 1.0), 2.0) * max(across, 0.0) * max(across, 0.0) * alpha;
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.85) * 2.0, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  const mesh = new Mesh(geo, mat)
  mesh.frustumCulled = false
  return mesh
}

export function createSpace(scene, preset) {
  const hi = preset.particles >= 0.9
  const cfg = SPACE.mars
  const toRad = Math.PI / 180

  // Mars, far out beside the station, lit by the sun with a terminator.
  const marsTex = new CanvasTexture(paintMars(hi ? 1024 : 512, hi ? 512 : 256, 11, 0))
  marsTex.colorSpace = SRGBColorSpace
  marsTex.anisotropy = 4
  const marsGroup = new Group()
  const dir = new Vector3(Math.sin(cfg.bearing * toRad), Math.sin(cfg.elevation * toRad), -Math.cos(cfg.bearing * toRad)).normalize()
  marsGroup.position.copy(dir).multiplyScalar(cfg.distance)
  const mars = new Mesh(new SphereGeometry(cfg.radius, 64, 32), new MeshStandardMaterial({ map: marsTex, roughness: 1, metalness: 0, fog: false, emissive: '#3a1408', emissiveIntensity: 0.35 }))
  mars.rotation.z = 0.35
  const atmosphere = new Mesh(
    new SphereGeometry(cfg.radius * 1.045, 48, 24),
    new ShaderMaterial({
      uniforms: { color: { value: new Color('#ff9a5a') } },
      vertexShader: /* glsl */ `
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          float f = clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
          float a = pow(f, 2.6) * 0.9;
          gl_FragColor = vec4(color, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: BackSide,
      fog: false,
    }),
  )
  // A lumpy little moon drifting round Mars.
  const moon = new Mesh(new IcosahedronGeometry(14, 2), new MeshStandardMaterial({ color: '#8f8578', roughness: 1, flatShading: true, fog: false }))
  const mp = moon.geometry.attributes.position
  const mr = mulberry32(4)
  for (let i = 0; i < mp.count; i++) {
    const k = 0.85 + mr() * 0.3
    mp.setXYZ(i, mp.getX(i) * k, mp.getY(i) * k * 0.8, mp.getZ(i) * k)
  }
  moon.geometry.computeVertexNormals()
  marsGroup.add(mars, atmosphere, moon)
  scene.add(marsGroup)

  // Twinkling stars + shooting stars, centred on the camera so they never get closer.
  const sky = new Group()
  const starCount = Math.round(SPACE.stars * Math.max(0.45, preset.particles))
  const stars = makeStarfield(starCount, Math.min(window.devicePixelRatio, preset.dpr))
  const streak = makeShootingStar()
  sky.add(stars, streak)
  scene.add(sky)

  const shoot = { t: -1, dur: 0, from: new Vector3(), to: new Vector3(), next: rand(...SPACE.shootingStarEvery) }
  const head = new Vector3()
  const tail = new Vector3()
  const side = new Vector3()
  const view = new Vector3()

  return {
    marsGroup,
    update(dt, t, camera) {
      mars.rotation.y += cfg.spin * dt
      const ma = t * 0.03
      moon.position.set(Math.cos(ma) * cfg.radius * 1.5, Math.sin(ma * 0.7) * 40, Math.sin(ma) * cfg.radius * 1.5)
      moon.rotation.y = t * 0.1
      sky.position.copy(camera.position)
      stars.material.uniforms.time.value = t

      // Shooting star.
      if (shoot.t < 0) {
        shoot.next -= dt
        streak.visible = false
        if (shoot.next <= 0) {
          const a = Math.random() * Math.PI * 2
          const el = 0.25 + Math.random() * 0.6
          shoot.from.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)).multiplyScalar(380)
          const b = a + (Math.random() < 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.3)
          shoot.to.set(Math.cos(b) * Math.cos(el - 0.2), Math.sin(el - 0.2), Math.sin(b) * Math.cos(el - 0.2)).multiplyScalar(380)
          shoot.t = 0
          shoot.dur = 0.9 + Math.random() * 0.6
        }
      } else {
        shoot.t += dt
        const k = shoot.t / shoot.dur
        if (k >= 1) {
          shoot.t = -1
          shoot.next = rand(...SPACE.shootingStarEvery)
        } else {
          streak.visible = true
          head.lerpVectors(shoot.from, shoot.to, k)
          tail.lerpVectors(shoot.from, shoot.to, Math.max(0, k - 0.22))
          view.copy(head)
          side.subVectors(head, tail).cross(view).normalize().multiplyScalar(1.4)
          const p = streak.geometry.attributes.position
          p.setXYZ(0, tail.x - side.x, tail.y - side.y, tail.z - side.z)
          p.setXYZ(1, tail.x + side.x, tail.y + side.y, tail.z + side.z)
          p.setXYZ(2, head.x - side.x, head.y - side.y, head.z - side.z)
          p.setXYZ(3, head.x + side.x, head.y + side.y, head.z + side.z)
          p.needsUpdate = true
          streak.material.uniforms.alpha.value = Math.sin(k * Math.PI)
        }
      }
    },
  }
}
