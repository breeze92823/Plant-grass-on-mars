import * as analytics from '../analytics.js'
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Fog,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NormalBlending,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  RingGeometry,
  Scene,
  Shape,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { CUTSCENE } from '../config.js'
import { mulberry32, paintSoftDot } from '../textures.js'
import { paintMars } from '../lobby/space.js'
import { paintConcrete, paintSand } from '../mars/paint.js'
import { loadLocalPlayer } from '../mars/state.js'
import { duckMusic, sfx } from '../audio.js'
import './intro.css'

// The new-player intro: five ships fly to Mars, the way down goes wrong, yours
// lands alone, the title comes up. Its own scene and camera, drawn by main.js
// instead of the game while `active`; a letterbox, subtitles and SKIP in the DOM.
// Plays once (CUTSCENE.storageKey), only for a player with no Mars progress.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
const easeOut = (t) => 1 - Math.pow(1 - t, 3)
const rnd = (a, b) => a + Math.random() * (b - a)

// True when this browser has never seen the intro and has no Mars progress.
export function isNewPlayer() {
  try {
    if (localStorage.getItem(CUTSCENE.storageKey)) return false
  } catch {
    return false // blocked storage: never risk showing it every time
  }
  const p = loadLocalPlayer()
  return !(p && (p.seenIntro || p.money > 0 || p.xp > 0 || p.claimed))
}
function markSeen() {
  try {
    localStorage.setItem(CUTSCENE.storageKey, '1')
  } catch {
    // Ignore.
  }
}

// --- Textures ---------------------------------------------------------------------------
function tex(canvas) {
  const t = new CanvasTexture(canvas)
  t.colorSpace = SRGBColorSpace
  return t
}
// A lumpy smoke puff: overlapping soft circles.
function paintPuff(size = 128, seed = 7) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  const r = mulberry32(seed)
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2
    const d = r() * size * 0.2
    const x = size / 2 + Math.cos(a) * d
    const y = size / 2 + Math.sin(a) * d
    const rad = size * (0.14 + r() * 0.16)
    const grad = g.createRadialGradient(x, y, 0, x, y, rad)
    grad.addColorStop(0, 'rgba(255,255,255,0.5)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, size, size)
  }
  return c
}

// --- Particles: one pooled Points per blend mode ---------------------------------------
const P_VERT = /* glsl */ `
attribute float psize;
attribute float palpha;
attribute vec3 pcolor;
uniform float scale;
varying vec3 vC;
varying float vA;
void main() {
  vC = pcolor;
  vA = palpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = psize * scale / max(0.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`
const P_FRAG = /* glsl */ `
uniform sampler2D map;
varying vec3 vC;
varying float vA;
void main() {
  vec4 t = texture2D(map, gl_PointCoord);
  gl_FragColor = vec4(vC * t.rgb, t.a * vA);
  #include <colorspace_fragment>
}`

function createParticles(max, map, additive) {
  const pos = new Float32Array(max * 3)
  const col = new Float32Array(max * 3)
  const size = new Float32Array(max)
  const alpha = new Float32Array(max)
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(pos, 3))
  geo.setAttribute('pcolor', new BufferAttribute(col, 3))
  geo.setAttribute('psize', new BufferAttribute(size, 1))
  geo.setAttribute('palpha', new BufferAttribute(alpha, 1))
  const mat = new ShaderMaterial({
    uniforms: { map: { value: map }, scale: { value: 600 } },
    vertexShader: P_VERT,
    fragmentShader: P_FRAG,
    transparent: true,
    depthWrite: false,
    blending: additive ? AdditiveBlending : NormalBlending,
  })
  const points = new Points(geo, mat)
  points.frustumCulled = false
  points.renderOrder = additive ? 3 : 2
  const pool = []
  for (let i = 0; i < max; i++) pool.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, s0: 1, s1: 1, a0: 1, c0: new Color(), c1: new Color(), drag: 0, g: 0 })
  let next = 0
  const tmp = new Color()
  return {
    points,
    material: mat,
    emit(o) {
      const p = pool[next]
      next = (next + 1) % max
      p.on = true
      p.x = o.x
      p.y = o.y
      p.z = o.z
      p.vx = o.vx ?? 0
      p.vy = o.vy ?? 0
      p.vz = o.vz ?? 0
      p.age = 0
      p.life = o.life ?? 1
      p.s0 = o.s0 ?? 1
      p.s1 = o.s1 ?? p.s0
      p.a0 = o.a ?? 1
      p.c0.set(o.c0 ?? '#ffffff')
      p.c1.set(o.c1 ?? o.c0 ?? '#ffffff')
      p.drag = o.drag ?? 0
      p.g = o.g ?? 0
    },
    clear() {
      for (const p of pool) p.on = false
    },
    update(dt) {
      let n = 0
      for (const p of pool) {
        if (!p.on) continue
        p.age += dt
        if (p.age >= p.life) {
          p.on = false
          continue
        }
        const k = p.age / p.life
        const d = Math.exp(-p.drag * dt)
        p.vx *= d
        p.vy = p.vy * d + p.g * dt
        p.vz *= d
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.z += p.vz * dt
        pos[n * 3] = p.x
        pos[n * 3 + 1] = p.y
        pos[n * 3 + 2] = p.z
        tmp.copy(p.c0).lerp(p.c1, Math.min(1, k * 1.4))
        col[n * 3] = tmp.r
        col[n * 3 + 1] = tmp.g
        col[n * 3 + 2] = tmp.b
        size[n] = p.s0 + (p.s1 - p.s0) * k
        alpha[n] = p.a0 * Math.min(1, k * 8) * (1 - k) * (1 - k * 0.3)
        n++
      }
      geo.setDrawRange(0, n)
      for (const name of ['position', 'pcolor', 'psize', 'palpha']) geo.attributes[name].needsUpdate = true
    },
  }
}

// --- The ship: white body, orange bands, fins, sprung legs (nose +Y, engine at the origin) ---
const PAL = { white: '#efe7dc', orange: '#ef7a1e', grey: '#8d9097', dark: '#2a2c33', blue: '#2f86d8' }
function buildShip(mats, glowTex) {
  const g = new Group()
  const add = (geo, mat, x = 0, y = 0, z = 0) => {
    const m = new Mesh(geo, mat)
    m.position.set(x, y, z)
    g.add(m)
    return m
  }
  const R = 1.05
  // Service ring + its boxes at the foot.
  add(new CylinderGeometry(1.3, 1.36, 0.85, 32), mats.white, 0, 0.75, 0)
  add(new CylinderGeometry(1.33, 1.33, 0.1, 32), mats.orange, 0, 1.2, 0)
  add(new CylinderGeometry(1.32, 1.32, 0.06, 32), mats.blue, 0, 0.55, 0)
  for (const a of [0.4, 2.0, 3.6, 5.0]) {
    const b = add(new BoxGeometry(0.42, 0.32, 0.08), mats.dark, Math.sin(a) * 1.36, 0.8, Math.cos(a) * 1.36)
    b.rotation.y = a
  }
  add(new CylinderGeometry(0.55, 0.85, 0.35, 20, 1, true), mats.dark, 0, 0.2, 0)
  // Body.
  add(new CylinderGeometry(R, R, 3.3, 32), mats.white, 0, 2.95, 0)
  add(new CylinderGeometry(R + 0.03, R + 0.03, 0.26, 32), mats.orange, 0, 4.05, 0)
  add(new CylinderGeometry(R + 0.03, R + 0.03, 0.18, 32), mats.orange, 0, 1.55, 0)
  // Hatch outline + porthole.
  const hatch = add(new BoxGeometry(0.7, 1.2, 0.05), mats.orange, 0, 2.7, R + 0.01)
  hatch.scale.set(1, 1, 1)
  add(new BoxGeometry(0.56, 1.06, 0.06), mats.white, 0, 2.7, R + 0.02)
  const port = add(new TorusGeometry(0.24, 0.07, 8, 20), mats.orange, Math.sin(1.2) * (R + 0.02), 3.55, Math.cos(1.2) * (R + 0.02))
  port.rotation.y = 1.2
  const glass = add(new CircleGeometry(0.22, 18), mats.glass, Math.sin(1.2) * (R + 0.03), 3.55, Math.cos(1.2) * (R + 0.03))
  glass.rotation.y = 1.2
  add(new SphereGeometry(0.09, 10, 8), mats.dark, Math.sin(-0.4) * (R + 0.02), 3.5, Math.cos(-0.4) * (R + 0.02))
  // Nose: ogive, orange tip, antenna, beacon.
  const ogive = []
  for (let i = 0; i <= 14; i++) {
    const t = i / 14
    ogive.push(new Vector2(R * Math.cos((t * Math.PI) / 2) ** 0.85, t * 1.9))
  }
  add(new LatheGeometry(ogive, 32), mats.white, 0, 4.6, 0)
  const tip = []
  for (let i = 0; i <= 6; i++) {
    const t = i / 6
    tip.push(new Vector2(0.36 * Math.cos((t * Math.PI) / 2), t * 0.32))
  }
  add(new LatheGeometry(tip, 20), mats.orange, 0, 6.2, 0)
  add(new CylinderGeometry(0.02, 0.025, 0.6, 6), mats.grey, 0, 6.75, 0)
  add(new SphereGeometry(0.07, 8, 6), mats.beacon, 0, 7.07, 0)
  // Fins on the diagonals.
  const fin = new Shape()
  fin.moveTo(0, 0)
  fin.lineTo(0.75, -0.25)
  fin.lineTo(0.75, 0.3)
  fin.lineTo(0, 1.9)
  fin.lineTo(0, 0)
  const finGeo = new ExtrudeGeometry(fin, { depth: 0.08, bevelEnabled: false })
  finGeo.translate(0, 0, -0.04)
  for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    const f = add(finGeo, mats.orange, Math.sin(a) * (R - 0.05), 1.35, Math.cos(a) * (R - 0.05))
    f.rotation.y = a - Math.PI / 2
  }
  // Legs: strut, orange collar, piston, dark foot.
  const up = new Vector3(0, 1, 0)
  for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    const top = new Vector3(Math.sin(a) * 1.25, 1.1, Math.cos(a) * 1.25)
    const foot = new Vector3(Math.sin(a) * 2.5, -0.55, Math.cos(a) * 2.5)
    const dir = foot.clone().sub(top)
    const len = dir.length()
    const leg = new Group()
    leg.position.copy(top)
    leg.quaternion.setFromUnitVectors(up.clone().negate(), dir.normalize())
    g.add(leg)
    const l1 = new Mesh(new CylinderGeometry(0.1, 0.1, len * 0.45, 8), mats.white)
    l1.position.y = -len * 0.22
    leg.add(l1)
    const c = new Mesh(new CylinderGeometry(0.12, 0.12, 0.1, 8), mats.orange)
    c.position.y = -len * 0.45
    leg.add(c)
    const l2 = new Mesh(new CylinderGeometry(0.06, 0.06, len * 0.6, 6), mats.grey)
    l2.position.y = -len * 0.72
    leg.add(l2)
    add(new CylinderGeometry(0.38, 0.45, 0.14, 16), mats.dark, foot.x, foot.y - 0.02, foot.z)
  }
  // Engine: a glowing core and a flame cone (scaled by setThrust).
  const flame = new Mesh(new ConeGeometry(0.5, 2.6, 16, 1, true), mats.flame)
  flame.rotation.x = Math.PI
  flame.position.y = -1.3
  g.add(flame)
  const core = new Sprite(new SpriteMaterial({ map: glowTex, color: '#ffe9a8', blending: AdditiveBlending, depthWrite: false, transparent: true }))
  core.scale.setScalar(2.6)
  core.position.y = -0.15
  g.add(core)
  return {
    root: g,
    thrust: 1,
    setThrust(k, time = 0) {
      this.thrust = k
      flame.visible = core.visible = k > 0.02
      const f = 0.85 + Math.sin(time * 40) * 0.08 + Math.random() * 0.1
      flame.scale.set(k * f, k * f * (0.8 + Math.random() * 0.25), k * f)
      flame.position.y = -1.3 * flame.scale.y
      core.scale.setScalar(2.6 * k * f)
    },
  }
}

// --- The cutscene ------------------------------------------------------------------------------
export function createIntroCutscene({ renderer, preset }) {
  let built = false
  let active = false
  let onDone = null
  let scene, camera, fire, smoke, dust, ships, debris, layers, overlay
  let shot = -1
  let shotT = 0
  let total = 0
  let shake = 0
  let flash = 0
  const disposables = []
  const tmpV = new Vector3()
  const tmpW = new Vector3()
  const look = new Vector3()

  // --- DOM: letterbox, subtitle, title, YOU marker, SKIP ---
  function buildDom() {
    const el = document.createElement('div')
    el.className = 'cut'
    el.innerHTML = `
      <div class="cut-fade"></div>
      <div class="cut-you"><span>YOU</span><i></i></div>
      <div class="cut-title"><h1></h1><p></p></div>
      <div class="cut-bar cut-top"></div>
      <div class="cut-bar cut-bottom"><div class="cut-line"></div></div>
      <button class="cut-skip" type="button">SKIP <b>&gt;&gt;</b></button>`
    el.querySelector('.cut-title h1').textContent = CUTSCENE.title
    el.querySelector('.cut-title p').textContent = CUTSCENE.tagline
    const skip = el.querySelector('.cut-skip')
    skip.addEventListener('pointerup', (e) => {
      e.preventDefault()
      finish()
    })
    skip.addEventListener('click', (e) => e.preventDefault())
    return {
      el,
      fade: el.querySelector('.cut-fade'),
      you: el.querySelector('.cut-you'),
      title: el.querySelector('.cut-title'),
      line: el.querySelector('.cut-line'),
    }
  }
  function onKey(e) {
    if (!active) return
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault()
      finish()
    }
  }

  // --- Build ---
  function build() {
    built = true
    const q = preset.particles ?? 1
    scene = new Scene()
    camera = new PerspectiveCamera(CUTSCENE.fov, 16 / 9, 0.3, 3000)
    const softTex = new CanvasTexture(paintSoftDot(64))
    const puffTex = new CanvasTexture(paintPuff(128))
    disposables.push(softTex, puffTex)
    const max = Math.round(CUTSCENE.particles * Math.max(0.4, q))
    fire = createParticles(max, softTex, true)
    smoke = createParticles(Math.round(max * 0.8), puffTex, false)
    dust = createParticles(Math.round(max * 0.4), softTex, false)
    scene.add(smoke.points, dust.points, fire.points)

    const hemi = new HemisphereLight('#ffffff', '#40302a', 1)
    const sun = new DirectionalLight('#ffffff', 2.4)
    sun.position.set(-40, 50, 60)
    scene.add(hemi, sun, sun.target)
    layers = { hemi, sun }

    // Ships.
    const mats = {
      white: new MeshStandardMaterial({ color: PAL.white, roughness: 0.45 }),
      orange: new MeshStandardMaterial({ color: PAL.orange, roughness: 0.45 }),
      grey: new MeshStandardMaterial({ color: PAL.grey, roughness: 0.45, metalness: 0.4 }),
      dark: new MeshStandardMaterial({ color: PAL.dark, roughness: 0.6 }),
      blue: new MeshStandardMaterial({ color: PAL.blue, roughness: 0.4 }),
      glass: new MeshStandardMaterial({ color: '#2c3240', roughness: 0.15, metalness: 0.4 }),
      beacon: new MeshBasicMaterial({ color: new Color('#ff8a1c').multiplyScalar(2) }),
      flame: new MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false }),
    }
    ships = []
    for (let i = 0; i < CUTSCENE.ships; i++) {
      const s = buildShip(mats, softTex)
      s.alive = true
      scene.add(s.root)
      ships.push(s)
    }

    // Debris (shot 'entry').
    debris = []
    const dGeo = new BoxGeometry(1, 1, 1)
    for (let i = 0; i < 40; i++) {
      const m = new Mesh(dGeo, i % 3 ? mats.white : mats.orange)
      m.visible = false
      scene.add(m)
      debris.push({ m, v: new Vector3(), spin: new Vector3(), life: 0 })
    }

    // --- Space: stars, Mars, its rim glow ---
    const space = new Group()
    const starGeo = new BufferGeometry()
    const sr = mulberry32(5)
    const sp = new Float32Array(2400 * 3)
    for (let i = 0; i < 2400; i++) {
      const u = sr() * Math.PI * 2
      const v = Math.acos(2 * sr() - 1)
      sp[i * 3] = Math.sin(v) * Math.cos(u) * 1500
      sp[i * 3 + 1] = Math.cos(v) * 1500
      sp[i * 3 + 2] = Math.sin(v) * Math.sin(u) * 1500
    }
    starGeo.setAttribute('position', new BufferAttribute(sp, 3))
    const stars = new Points(starGeo, new PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, fog: false }))
    space.add(stars)
    const marsTex = tex(paintMars(1024, 512, 11, 0))
    disposables.push(marsTex)
    const planet = new Mesh(new SphereGeometry(1, 96, 64), new MeshStandardMaterial({ map: marsTex, roughness: 1 }))
    space.add(planet)
    const rim = new Mesh(
      new SphereGeometry(1.03, 64, 48),
      new ShaderMaterial({
        vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `varying vec3 vN; varying vec3 vV; void main(){ float f = pow(clamp(1.0 - dot(vN, vV), 0.0, 1.0), 2.5); gl_FragColor = vec4(vec3(1.0, 0.55, 0.3) * f * 1.4, f);\n#include <colorspace_fragment>\n}`,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    )
    planet.add(rim)
    scene.add(space)

    // --- Sky dome (entry, sky, landing): a vertical gradient ---
    const skyMat = new ShaderMaterial({
      uniforms: { top: { value: new Color() }, mid: { value: new Color() }, bottom: { value: new Color() } },
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP; void main(){ float h = vP.y; vec3 c = h > 0.0 ? mix(mid, top, pow(clamp(h, 0.0, 1.0), 0.6)) : mix(mid, bottom, pow(clamp(-h, 0.0, 1.0), 0.6)); gl_FragColor = vec4(c, 1.0);\n#include <colorspace_fragment>\n}`,
      side: BackSide,
      depthWrite: false,
      fog: false,
    })
    const sky = new Mesh(new SphereGeometry(1400, 32, 16), skyMat)
    sky.renderOrder = -1
    scene.add(sky)

    // --- Clouds (sky) ---
    const clouds = new Group()
    const cloudMat = new SpriteMaterial({ map: puffTex, color: '#9aa4b4', transparent: true, opacity: 0.55, depthWrite: false, fog: true })
    for (let i = 0; i < Math.round(36 * Math.max(0.5, q)); i++) {
      const s = new Sprite(cloudMat)
      s.userData.base = new Vector3(rnd(-90, 90), rnd(-60, 60), rnd(-90, 40))
      s.scale.setScalar(rnd(25, 55))
      clouds.add(s)
    }
    scene.add(clouds)
    const sunDisc = new Sprite(new SpriteMaterial({ map: softTex, color: new Color('#ffe7a0').multiplyScalar(1.6), transparent: true, depthWrite: false, fog: false }))
    sunDisc.scale.setScalar(14)
    scene.add(sunDisc)
    const fireball = new Sprite(new SpriteMaterial({ map: softTex, color: new Color('#ffd27a').multiplyScalar(1.8), blending: AdditiveBlending, transparent: true, depthWrite: false }))
    fireball.scale.setScalar(5)
    scene.add(fireball)

    // --- Ground (landing, title): dunes, the pad, a marked plot, a far wreck ---
    const ground = new Group()
    const sand = paintSand(512)
    sand.map.repeat.set(60, 60)
    sand.normalMap.repeat.set(60, 60)
    disposables.push(sand.map, sand.normalMap)
    const gGeo = new PlaneGeometry(1600, 1600, 160, 160)
    gGeo.rotateX(-Math.PI / 2)
    const gp = gGeo.attributes.position
    for (let i = 0; i < gp.count; i++) {
      const x = gp.getX(i)
      const z = gp.getZ(i)
      const far = clamp01((Math.hypot(x, z) - 40) / 200)
      gp.setY(i, (Math.sin(x * 0.02 + z * 0.013) * 3 + Math.sin(x * 0.051 - z * 0.037) * 1.6) * far - 0.05)
    }
    gGeo.computeVertexNormals()
    ground.add(new Mesh(gGeo, new MeshStandardMaterial({ color: '#e6c4ac', map: sand.map, normalMap: sand.normalMap, roughness: 0.95 })))
    const concrete = paintConcrete(256)
    concrete.repeat.set(3, 3)
    disposables.push(concrete)
    const pad = new Mesh(new BoxGeometry(18, 0.3, 18), new MeshStandardMaterial({ color: '#c9c1b6', map: concrete, roughness: 0.9 }))
    pad.position.y = 0.1
    ground.add(pad)
    const ring = new Mesh(new RingGeometry(4.2, 4.6, 48), new MeshStandardMaterial({ color: PAL.orange, emissive: PAL.orange, emissiveIntensity: 0.2 }))
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.27
    ground.add(ring)
    // The marked plot beside the pad: four posts with lamps, orange edge lines.
    const lampMat = new MeshBasicMaterial({ color: new Color('#ffd23a').multiplyScalar(1.6) })
    const lineMat = new MeshBasicMaterial({ color: new Color('#ff8a2e').multiplyScalar(1.1) })
    const postMat = new MeshStandardMaterial({ color: '#f1ece4', roughness: 0.5 })
    const corners = [[-25, 3], [-9, 3], [-9, 19], [-25, 19]]
    for (const [x, z] of corners) {
      const post = new Mesh(new BoxGeometry(0.5, 2.6, 0.5), postMat)
      post.position.set(x, 1.3, z)
      ground.add(post)
      const lamp = new Mesh(new SphereGeometry(0.36, 14, 10), lampMat)
      lamp.position.set(x, 2.75, z)
      ground.add(lamp)
    }
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k]
      const [bx, bz] = corners[(k + 1) % 4]
      const len = Math.hypot(bx - ax, bz - az)
      const line = new Mesh(new BoxGeometry(len, 0.08, 0.32), lineMat)
      line.position.set((ax + bx) / 2, 0.06, (az + bz) / 2)
      line.rotation.y = -Math.atan2(bz - az, bx - ax)
      ground.add(line)
    }
    scene.add(ground)

    layers = { ...layers, space, stars, planet, sky, skyMat, clouds, sunDisc, fireball, ground }
    for (const p of [fire, smoke, dust]) disposables.push(p.points.geometry, p.material)

    overlay = buildDom()
    resize()
  }

  // Wider fov on narrow screens so the 16:9 composition still fits.
  function resize() {
    if (!built) return
    const w = window.innerWidth
    const h = window.innerHeight
    const aspect = w / Math.max(1, h)
    camera.aspect = aspect
    const half = Math.tan((CUTSCENE.fov * Math.PI) / 360) * (16 / 9)
    const fov = aspect < 16 / 9 ? (Math.atan(half / aspect) * 360) / Math.PI : CUTSCENE.fov
    camera.fov = Math.min(CUTSCENE.maxFov, fov)
    camera.updateProjectionMatrix()
    const px = renderer.getDrawingBufferSize(new Vector2()).y
    const s = px / (2 * Math.tan((camera.fov * Math.PI) / 360))
    for (const p of [fire, smoke, dust]) p.material.uniforms.scale.value = s
  }

  // --- Helpers used by the shots ---
  function setSky(top, mid, bottom) {
    layers.skyMat.uniforms.top.value.set(top)
    layers.skyMat.uniforms.mid.value.set(mid)
    layers.skyMat.uniforms.bottom.value.set(bottom)
  }
  function show({ space = false, sky = false, clouds = false, ground = false, sun = false, fireball = false }) {
    layers.space.visible = space
    layers.sky.visible = sky
    layers.clouds.visible = clouds
    layers.ground.visible = ground
    layers.sunDisc.visible = sun
    layers.fireball.visible = fireball
  }
  function placeShip(s, x, y, z, rx = 0, ry = 0, rz = 0, scale = 1) {
    s.root.position.set(x, y, z)
    s.root.rotation.set(rx, ry, rz)
    s.root.scale.setScalar(scale)
  }
  // Exhaust from a ship's engine along -nose, `speed` m/s.
  function exhaust(s, time, { count = 2, speed = 10, size = 1.4, life = 0.6, smokeChance = 0.3, inherit = null } = {}) {
    if (!s.alive || !s.root.visible) return
    const k = (preset.particles ?? 1) < 0.5 ? 0.5 : 1
    s.root.updateMatrixWorld()
    tmpV.set(0, -0.3, 0).applyMatrix4(s.root.matrixWorld) // engine
    tmpW.set(0, 1, 0).applyQuaternion(s.root.quaternion) // nose
    const sc = s.root.scale.x
    for (let i = 0; i < Math.ceil(count * k); i++) {
      const sp = speed * rnd(0.7, 1.2)
      fire.emit({
        x: tmpV.x + rnd(-0.2, 0.2) * sc,
        y: tmpV.y + rnd(-0.2, 0.2) * sc,
        z: tmpV.z + rnd(-0.2, 0.2) * sc,
        vx: -tmpW.x * sp + rnd(-1, 1) + (inherit?.x ?? 0),
        vy: -tmpW.y * sp + rnd(-1, 1) + (inherit?.y ?? 0),
        vz: -tmpW.z * sp + rnd(-1, 1) + (inherit?.z ?? 0),
        life: life * rnd(0.7, 1.2),
        s0: size * sc,
        s1: size * 2.4 * sc,
        c0: '#fff2c0',
        c1: '#ff5a14',
        a: 0.9,
        drag: 1.5,
      })
      if (Math.random() < smokeChance)
        smoke.emit({
          x: tmpV.x - tmpW.x * 2 * sc,
          y: tmpV.y - tmpW.y * 2 * sc,
          z: tmpV.z - tmpW.z * 2 * sc,
          vx: -tmpW.x * sp * 0.5 + rnd(-1, 1),
          vy: -tmpW.y * sp * 0.5 + rnd(-1, 1),
          vz: -tmpW.z * sp * 0.5 + rnd(-1, 1),
          life: life * 3,
          s0: size * 2 * sc,
          s1: size * 5 * sc,
          c0: '#e08850',
          c1: '#5a3a2a',
          a: 0.55,
          drag: 2,
        })
    }
    s.setThrust(1, time)
  }
  function explode(s, scale = 1) {
    s.alive = false
    s.root.visible = false
    const p = s.root.position
    const q = preset.particles ?? 1
    for (let i = 0; i < 90 * Math.max(0.5, q); i++) {
      const a = Math.random() * Math.PI * 2
      const b = Math.acos(2 * Math.random() - 1)
      const sp = rnd(4, 18) * scale
      fire.emit({ x: p.x, y: p.y + 3 * scale, z: p.z, vx: Math.sin(b) * Math.cos(a) * sp, vy: Math.cos(b) * sp + 10, vz: Math.sin(b) * Math.sin(a) * sp, life: rnd(0.6, 1.4), s0: 3 * scale, s1: 8 * scale, c0: '#fff3c4', c1: '#ff4a10', a: 1, drag: 2.2 })
    }
    for (let i = 0; i < 40 * Math.max(0.5, q); i++) {
      smoke.emit({ x: p.x + rnd(-2, 2), y: p.y + 3 * scale, z: p.z + rnd(-2, 2), vx: rnd(-6, 6) * scale, vy: rnd(6, 16), vz: rnd(-6, 6) * scale, life: rnd(1.5, 2.6), s0: 4 * scale, s1: 12 * scale, c0: '#c86a34', c1: '#4a3428', a: 0.7, drag: 1.4 })
    }
    let n = 0
    for (const d of debris) {
      if (d.life > 0 || n > 14) continue
      n++
      d.life = rnd(1.6, 2.6)
      d.m.visible = true
      d.m.position.set(p.x + rnd(-1, 1), p.y + rnd(1, 5) * scale, p.z + rnd(-1, 1))
      d.m.scale.set(rnd(0.3, 1.2), rnd(0.1, 0.4), rnd(0.3, 0.9)).multiplyScalar(scale)
      d.v.set(rnd(-14, 14), rnd(4, 24), rnd(-14, 14)).multiplyScalar(scale)
      d.spin.set(rnd(-6, 6), rnd(-6, 6), rnd(-6, 6))
    }
    shake = Math.max(shake, 0.9 * scale)
    flash = Math.max(flash, 0.5 * scale)
    sfx.cutBoom?.(scale < 0.8 ? 0.6 : 0)
  }
  function updateDebris(dt) {
    for (const d of debris) {
      if (d.life <= 0) continue
      d.life -= dt
      d.v.multiplyScalar(Math.exp(-0.8 * dt))
      d.m.position.addScaledVector(d.v, dt)
      d.m.rotation.x += d.spin.x * dt
      d.m.rotation.y += d.spin.y * dt
      d.m.rotation.z += d.spin.z * dt
      if (d.life <= 0) d.m.visible = false
    }
  }
  function you(s) {
    if (!s || !s.root.visible) {
      overlay.you.classList.remove('on')
      return
    }
    s.root.updateMatrixWorld()
    // The hull's middle, lifted along the camera's up (the nose may point anywhere).
    tmpV.set(0, 3.3, 0).applyMatrix4(s.root.matrixWorld)
    tmpW.set(0, 1, 0).applyQuaternion(camera.quaternion).multiplyScalar(3.4 * s.root.scale.x)
    tmpV.add(tmpW).project(camera)
    if (tmpV.z > 1) return overlay.you.classList.remove('on')
    overlay.you.style.transform = `translate(${((tmpV.x + 1) / 2) * 100}vw, ${((1 - tmpV.y) / 2) * 100}vh)`
    overlay.you.classList.add('on')
  }

  // --- Shots: enter() sets the stage, update(t, dt) plays it ---------------------------------
  const SHOTS = {
    space: {
      enter() {
        show({ space: true })
        scene.background = new Color('#000000')
        scene.fog = null
        layers.planet.position.set(10, -16, -100)
        layers.planet.scale.setScalar(50)
        layers.planet.rotation.set(0.45, 0.5, 0.1)
        layers.sun.position.set(-60, 40, 50)
        layers.sun.intensity = 2.6
        layers.hemi.intensity = 0.5
        const spots = [
          [-9, 9, -38, 1],
          [-24, 14, -56, 1],
          [-27, 3, -62, 1],
          [-15, 1.5, -52, 1],
          [3, 16, -74, 1],
        ]
        ships.forEach((s, i) => {
          const [x, y, z, k] = spots[i] ?? [0, 0, -60, 1]
          placeShip(s, x, y, z, 0, 0.15, -Math.PI / 2 - 0.12, k)
        })
        camera.position.set(-6, 4, 0)
        sfx.cutRumble?.(9.5, 0.16)
      },
      update(t, dt) {
        layers.planet.rotation.y += dt * 0.02
        for (const [i, s] of ships.entries()) {
          s.root.position.x += dt * (4.2 + i * 0.2)
          s.root.position.y -= dt * 0.5
          s.root.rotation.x = Math.sin(t * 1.3 + i) * 0.04
          exhaust(s, t, { count: 2, speed: 9, size: 1.1, life: 0.5, smokeChance: 0, inherit: { x: 3, y: 0, z: 0 } })
        }
        camera.position.set(-6 + t * 2.4, 4 - t * 0.2, 0)
        look.set(-2 + t * 3, 2, -60)
        camera.lookAt(look)
        you(ships[0])
      },
    },
    approach: {
      enter() {
        show({ space: true })
        scene.background = new Color('#000000')
        layers.planet.position.set(10, -70, -330)
        layers.planet.scale.setScalar(160)
        layers.sun.position.set(30, 60, 40)
        const spots = [
          [2, -3, -24],
          [-15, 4, -44],
          [-17, -2, -36],
          [15, 2, -50],
          [19, -6, -40],
        ]
        ships.forEach((s, i) => {
          const [x, y, z] = spots[i] ?? [0, 0, -40]
          placeShip(s, x, y, z, -Math.PI / 2 - 0.2, i * 0.8, 0)
        })
        camera.position.set(0, 3, 0)
        fire.clear()
        smoke.clear()
      },
      update(t, dt) {
        layers.planet.rotation.y += dt * 0.02
        for (const [i, s] of ships.entries()) {
          s.root.position.z -= dt * (9 + i * 0.4)
          s.root.position.y -= dt * 1.2
          s.root.rotation.y += dt * 0.25
          exhaust(s, t, { count: 2, speed: 8, size: 1.5, life: 0.45, smokeChance: 0, inherit: { x: 0, y: -1.2, z: -9 } })
        }
        camera.position.set(Math.sin(t * 0.3) * 1.5, 3 - t * 0.6, -t * 4)
        look.set(0, -10, -140)
        camera.lookAt(look)
        you(ships[0])
      },
    },
    entry: {
      enter() {
        show({ sky: true })
        setSky('#5c4630', '#7a5434', '#6a4a30')
        scene.background = null
        scene.fog = new Fog('#8a5a36', 25, 150)
        layers.sun.position.set(30, 80, 20)
        layers.sun.intensity = 2.2
        layers.hemi.intensity = 1.2
        layers.hemi.color.set('#ffd2a8')
        const spots = [
          [0, 0, 0, 1],
          [-15, -16, -10, 0.85],
          [-9, -30, -4, 0.7],
          [14, -40, -18, 0.7],
          [-30, -55, -30, 0.6],
        ]
        ships.forEach((s, i) => {
          const [x, y, z, k] = spots[i] ?? [0, -40, 0, 0.6]
          placeShip(s, x, y, z, 0.15, i * 0.7, -0.1, k)
        })
        camera.position.set(4, 26, 16)
        fire.clear()
        smoke.clear()
        flash = 0.9
        overlay.fade.style.background = '#e8a060'
        sfx.cutRumble?.(5.5, 0.3)
      },
      update(t, dt) {
        const q = preset.particles ?? 1
        for (const [i, s] of ships.entries()) {
          if (!s.alive) continue
          s.root.position.x += Math.sin(t * 2 + i) * dt * 0.6
          s.root.rotation.x = 0.15 + Math.sin(t * 3.1 + i) * 0.06
          s.root.rotation.z = -0.1 + Math.sin(t * 2.4 + i * 2) * 0.06
          s.root.rotation.y += dt * 0.4
          s.setThrust(0.6, t)
          // Re-entry plasma streaming up past the hull.
          const sc = s.root.scale.x
          const n = Math.ceil((i === 0 ? 7 : 3) * Math.max(0.4, q))
          for (let k = 0; k < n; k++) {
            const a = Math.random() * Math.PI * 2
            const r = rnd(1, 2.2) * sc
            fire.emit({
              x: s.root.position.x + Math.cos(a) * r,
              y: s.root.position.y + rnd(-1, 2) * sc,
              z: s.root.position.z + Math.sin(a) * r,
              vx: Math.cos(a) * 2,
              vy: rnd(22, 38),
              vz: Math.sin(a) * 2,
              life: rnd(0.5, 0.9),
              s0: 2 * sc,
              s1: 5.5 * sc,
              c0: '#ffe2a0',
              c1: '#ff5a1a',
              a: 0.55,
              drag: 0.6,
            })
          }
          if (Math.random() < 0.5) smoke.emit({ x: s.root.position.x + rnd(-2, 2), y: s.root.position.y + 4 * sc, z: s.root.position.z + rnd(-2, 2), vx: rnd(-2, 2), vy: rnd(18, 26), vz: rnd(-2, 2), life: 1.6, s0: 4 * sc, s1: 10 * sc, c0: '#c47a48', c1: '#6a4a34', a: 0.35, drag: 0.4 })
        }
        // Speed streaks: dust rushing up.
        for (let k = 0; k < 3; k++) dust.emit({ x: rnd(-40, 40), y: -60, z: rnd(-40, 20), vy: rnd(90, 130), life: 1.2, s0: 0.25, s1: 0.25, c0: '#f0c090', a: 0.6 })
        if (t > 2.3 && ships[1].alive) explode(ships[1], 0.9)
        if (t > 3.9 && ships[3].alive) explode(ships[3], 0.6)
        updateDebris(dt)
        camera.position.set(4 + Math.sin(t * 0.7) * 2, 26 - t * 0.6, 16 - t * 0.5)
        look.set(-1, -6, -2)
        camera.lookAt(look)
        you(null)
      },
    },
    sky: {
      enter() {
        show({ sky: true, clouds: true })
        setSky('#55657c', '#66717e', '#7d6a52')
        scene.fog = new Fog('#6d7480', 40, 260)
        layers.hemi.color.set('#dfe8ff')
        layers.hemi.intensity = 1
        layers.sun.position.set(40, 50, 30)
        ships.forEach((s, i) => (s.root.visible = i === 0))
        placeShip(ships[0], 0, 30, 0, 0, 0, 0, 1)
        fire.clear()
        smoke.clear()
        camera.up.set(0, 0, -1)
        overlay.fade.style.background = '#000'
        flash = 0.7
      },
      update(t, dt) {
        const s = ships[0]
        const side = t > 2.2
        if (side && !this.cut) {
          this.cut = true
          camera.up.set(0, 1, 0)
          setSky('#565a48', '#7a6a50', '#b4743e')
          scene.fog.color.set('#8a7454')
          layers.sunDisc.visible = true
          layers.fireball.visible = true
          layers.sunDisc.position.set(34, -14, -120)
          s.root.position.set(0, 4, 0)
          flash = 0.6
        }
        // Clouds rush up past the falling ship.
        for (const c of layers.clouds.children) {
          const b = c.userData.base
          c.position.set(b.x, ((b.y + 60 + t * (side ? 16 : 30)) % 120) - 60, b.z)
        }
        if (!side) {
          s.root.position.y = 30 - t * 9
          s.root.rotation.y += dt * 0.5
          exhaust(s, t, { count: 2, speed: 10, size: 1.2, life: 0.5 })
          camera.position.set(0, -38, 4)
          look.set(0, 20, 0)
          camera.lookAt(look)
        } else {
          const k = t - 2.2
          s.root.position.y = 4 - k * 0.8
          s.root.rotation.y += dt * 0.3
          s.root.rotation.z = Math.sin(k * 1.5) * 0.05
          exhaust(s, t, { count: 3, speed: 12, size: 1.3, life: 0.6, smokeChance: 0.5 })
          camera.position.set(-2 + k * 0.5, 3 - k * 0.6, 24 - k)
          look.copy(s.root.position).y += 2.5
          camera.lookAt(look)
          // A burning ship falls through the haze.
          const f = clamp01(k / 2.4)
          layers.fireball.position.set(16 + f * 22, 40 - f * 58, -110)
          smoke.emit({ x: layers.fireball.position.x + rnd(-1, 1), y: layers.fireball.position.y + rnd(-1, 1), z: -110, vx: rnd(-0.5, 0.5), vy: rnd(-0.5, 1), life: 3.2, s0: 5, s1: 13, c0: '#f0a060', c1: '#8a6040', a: 0.5, drag: 0.3 })
        }
        you(null)
      },
    },
    landing: {
      enter() {
        show({ sky: true, ground: true })
        setSky('#5a5a44', '#c47a44', '#c47a44')
        scene.fog = new Fog('#c8763e', 30, 320)
        layers.hemi.color.set('#ffd9b0')
        layers.hemi.groundColor.set('#8a4020')
        layers.hemi.intensity = 1.1
        layers.sun.position.set(-30, 40, 60)
        layers.sun.intensity = 2.4
        layers.sunDisc.visible = false
        layers.fireball.visible = false
        layers.clouds.visible = false
        ships.forEach((s, i) => (s.root.visible = i === 0))
        placeShip(ships[0], 0, 26, 0, 0, 2.6, 0, 1.35)
        camera.up.set(0, 1, 0)
        fire.clear()
        smoke.clear()
        dust.clear()
        this.landed = false
        flash = 0.5
      },
      update(t, dt) {
        const s = ships[0]
        const q = preset.particles ?? 1
        const k = clamp01(t / 2.6)
        s.root.position.y = 0.95 + (1 - easeOut(k)) * 26
        if (k < 1) {
          exhaust(s, t, { count: 3, speed: 14, size: 1.5, life: 0.5, smokeChance: 0.2 })
          // The plume kicks up the sand as it nears the pad.
          if (s.root.position.y < 14) {
            for (let i = 0; i < 4 * Math.max(0.5, q); i++) {
              const a = Math.random() * Math.PI * 2
              smoke.emit({ x: Math.cos(a) * 3, y: 0.8, z: Math.sin(a) * 3, vx: Math.cos(a) * rnd(10, 22), vy: rnd(0.5, 3), vz: Math.sin(a) * rnd(10, 22), life: rnd(2.5, 4), s0: 4, s1: 14, c0: '#f0a066', c1: '#c27a48', a: 0.55, drag: 0.9 })
            }
          }
        } else {
          s.setThrust(Math.max(0, s.thrust - dt * 2), t)
          if (!this.landed) {
            this.landed = true
            shake = 0.5
            sfx.cutThud?.()
            for (let i = 0; i < 70 * Math.max(0.5, q); i++) {
              const a = Math.random() * Math.PI * 2
              smoke.emit({ x: Math.cos(a) * 4, y: 0.6, z: Math.sin(a) * 4, vx: Math.cos(a) * rnd(8, 18), vy: rnd(0.5, 4), vz: Math.sin(a) * rnd(8, 18), life: rnd(3, 5), s0: 6, s1: 18, c0: '#f2aa70', c1: '#c27a48', a: 0.6, drag: 0.8 })
            }
          }
        }
        ambient(t)
        camera.position.set(-6 + t * 0.2, 3.4, 36 - t * 0.7)
        look.set(-2, 5.5, 0)
        camera.lookAt(look)
        you(null)
      },
    },
    title: {
      keep: true,
      enter() {
        overlay.title.classList.add('on')
        sfx.cutSting?.()
      },
      update(t, dt) {
        const s = ships[0]
        s.setThrust(0, t)
        ambient(t + 5)
        camera.position.set(-5 + t * 0.15, 3.4 + t * 0.12, 32.4 - t * 0.5)
        look.set(-2, 5.5 + t * 0.05, 0)
        camera.lookAt(look)
        // Fade to black at the end.
        const end = CUTSCENE.shots.find((x) => x.id === 'title')?.seconds ?? 5
        overlay.fade.style.background = '#000'
        overlay.fade.style.opacity = String(clamp01((t - (end - 0.9)) / 0.9))
        void dt
      },
    },
  }
  // Wind-blown dust and the far wreck's smoke column (landing, title).
  function ambient(t) {
    const q = preset.particles ?? 1
    if (Math.random() < 0.5 * q) smoke.emit({ x: rnd(-80, 10), y: rnd(0.5, 5), z: rnd(-40, 30), vx: rnd(6, 12), vy: rnd(-0.2, 0.6), vz: rnd(-1, 1), life: 5, s0: 8, s1: 20, c0: '#e09a62', c1: '#c27a48', a: 0.3, drag: 0 })
    if (Math.random() < 0.7) smoke.emit({ x: 105 + rnd(-3, 3), y: 3, z: -230 + rnd(-3, 3), vx: rnd(2, 4), vy: rnd(9, 13), vz: 0, life: 8, s0: 14, s1: 46, c0: '#3a2a22', c1: '#5a4232', a: 0.7, drag: 0.1 })
    if (Math.random() < 0.6) fire.emit({ x: 105 + rnd(-4, 4), y: 2, z: -230, vx: rnd(-1, 1), vy: rnd(3, 6), life: 1, s0: 10, s1: 14, c0: '#ffd27a', c1: '#ff5a1a', a: 0.7, drag: 0.5 })
    void t
  }

  function startShot(i) {
    shot = i
    shotT = 0
    const def = CUTSCENE.shots[i]
    const s = SHOTS[def.id]
    if (!s.keep) {
      ships.forEach((sh) => {
        sh.root.visible = sh.alive
      })
      shake = 0
    }
    s.cut = false
    s.enter.call(s)
    overlay.line.classList.remove('on')
    if (def.line) {
      overlay.line.textContent = def.line
      // Next frame, so the fade-in restarts (unless the shot has moved on already).
      requestAnimationFrame(() => shot === i && active && overlay.line.classList.add('on'))
    }
  }

  function update(dt) {
    if (!active) return
    total += dt
    shotT += dt
    const def = CUTSCENE.shots[shot]
    if (shotT >= def.seconds) {
      if (shot + 1 >= CUTSCENE.shots.length) return finish()
      startShot(shot + 1)
    }
    const cur = CUTSCENE.shots[shot]
    if (cur.line && shotT > cur.seconds - 0.4) overlay.line.classList.remove('on')
    SHOTS[cur.id].update.call(SHOTS[cur.id], shotT, dt)
    fire.update(dt)
    smoke.update(dt)
    dust.update(dt)
    if (shake > 0) {
      camera.position.x += (Math.random() - 0.5) * shake
      camera.position.y += (Math.random() - 0.5) * shake
      shake = Math.max(0, shake - dt * 1.4)
    }
    if (cur.id !== 'title') {
      // Cuts flash in (black or the shot's colour), then clear.
      overlay.fade.style.opacity = String(Math.max(flash, shotT < 0.3 && !SHOTS[cur.id].keep ? 1 - shotT / 0.3 : 0))
      flash = Math.max(0, flash - dt * 1.3)
      if (flash <= 0 && shotT > 0.3) overlay.fade.style.background = '#000'
    }
  }

  function render() {
    if (active) renderer.render(scene, camera)
  }

  function finish() {
    if (!active) return
    active = false
    const length = CUTSCENE.shots.reduce((a, s) => a + s.seconds, 0)
    analytics.design(`cutscene:intro:${total < length - 0.5 ? 'skip' : 'finish'}`, Math.round(total))
    markSeen()
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('resize', resize)
    overlay.el.classList.remove('on')
    overlay.el.remove()
    document.body.classList.remove('cutscene-on')
    dispose()
    const done = onDone
    onDone = null
    done?.()
  }

  function dispose() {
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose()
      if (o.material) {
        const ms = Array.isArray(o.material) ? o.material : [o.material]
        for (const m of ms) {
          m.map?.dispose?.()
          m.normalMap?.dispose?.()
          m.dispose()
        }
      }
    })
    for (const d of disposables) d.dispose?.()
    disposables.length = 0
    built = false
    scene = null
  }

  return {
    get active() {
      return active
    },
    // Plays from the start; onDone runs once it ends or is skipped.
    play(done) {
      if (active) return
      if (!built) build()
      onDone = done
      active = true
      total = 0
      shake = 0
      flash = 0
      ships.forEach((s) => (s.alive = true))
      document.exitPointerLock?.()
      document.body.appendChild(overlay.el)
      document.body.classList.add('cutscene-on') // hides the touch controls
      overlay.title.classList.remove('on')
      overlay.fade.style.background = '#000'
      requestAnimationFrame(() => overlay.el.classList.add('on'))
      window.addEventListener('keydown', onKey, true)
      window.addEventListener('resize', resize)
      resize()
      duckMusic(CUTSCENE.shots.reduce((a, s) => a + s.seconds, 0))
      startShot(0)
    },
    skip: () => finish(),
    update,
    render,
  }
}
