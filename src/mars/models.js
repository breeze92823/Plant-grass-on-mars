import {
  BoxGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three'

// The hand tools, built from primitives: used in first person (viewmodel.js)
// and on the shop shelves (lander.js, buildings.js). Every builder returns
//   { root, nozzle, setFill(0..1), kind }
// with `nozzle` an Object3D at the spout and `root` at the grip, ~0.5 m tall.

export const C = {
  white: '#f2ebe1',
  orange: '#f07a1f',
  black: '#24262c',
  grey: '#7b8088',
  soil: '#3b2d26',
  water: '#58b4ea',
}

const mats = {}
function mat(key) {
  if (mats[key]) return mats[key]
  const m = {
    white: () => new MeshStandardMaterial({ color: C.white, roughness: 0.42 }),
    orange: () => new MeshStandardMaterial({ color: C.orange, roughness: 0.4 }),
    black: () => new MeshStandardMaterial({ color: C.black, roughness: 0.55 }),
    grey: () => new MeshStandardMaterial({ color: C.grey, roughness: 0.5, metalness: 0.3 }),
    glass: () => new MeshPhysicalMaterial({ color: '#e8f2f8', roughness: 0.05, transmission: 0, transparent: true, opacity: 0.22, depthWrite: false, side: DoubleSide }),
    soil: () => new MeshStandardMaterial({ color: C.soil, roughness: 0.95 }),
    pebble: () => new MeshStandardMaterial({ color: '#2a201b', roughness: 0.9, flatShading: true }),
    water: () => new MeshStandardMaterial({ color: C.water, roughness: 0.15, transparent: true, opacity: 0.75 }),
    blueGlass: () => new MeshPhysicalMaterial({ color: '#bfe2f6', roughness: 0.08, transparent: true, opacity: 0.35, depthWrite: false }),
  }[key]()
  mats[key] = m
  return m
}
export const toolMaterial = mat

function add(parent, geo, m, x = 0, y = 0, z = 0) {
  const mesh = new Mesh(geo, typeof m === 'string' ? mat(m) : m)
  mesh.position.set(x, y, z)
  parent.add(mesh)
  return mesh
}

// A rounded "boot" outline lathed or extruded is overkill: a capsule squashed into a foot.
function foot(parent, len, wid, hgt, color = 'white') {
  const g = new CapsuleGeometry(hgt / 2, len - hgt, 6, 14)
  g.rotateZ(Math.PI / 2)
  const m = add(parent, g, color)
  m.scale.set(1, 1, wid / hgt)
  return m
}

// Soil column inside a glass jar: a cylinder plus a few clods on top, scaled by fill.
function soilColumn(parent, r, h, y0) {
  const fill = new Group()
  fill.position.y = y0
  parent.add(fill)
  const bodyGeo = new CylinderGeometry(r, r, 1, 20)
  bodyGeo.translate(0, 0.5, 0)
  const body = add(fill, bodyGeo, 'soil', 0, 0, 0)
  const top = new Group()
  fill.add(top)
  const clod = new SphereGeometry(1, 5, 4)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + i
    const d = r * (0.2 + (i % 3) * 0.25)
    const c = add(top, clod, 'pebble', Math.cos(a) * d, 0, Math.sin(a) * d)
    c.scale.setScalar(r * (0.18 + (i % 2) * 0.08))
  }
  return (k) => {
    const v = Math.max(0.001, k)
    body.scale.y = h * v
    top.position.y = h * v
    fill.visible = k > 0.005
  }
}

function waterColumn(parent, r, h, y0) {
  const w = add(parent, new CylinderGeometry(r, r, 1, 24), 'water', 0, y0, 0)
  return (k) => {
    w.visible = k > 0.005
    w.scale.y = Math.max(0.001, h * k)
    w.position.y = y0 + (h * k) / 2
  }
}

function handleLoop(parent, points, radius = 0.022, m = 'black') {
  const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)))
  return add(parent, new TubeGeometry(curve, 24, radius, 8, false), m)
}

// --- Soil tools -------------------------------------------------------------------------------

// Soil Canister: a white boot with an orange stripe, a glass jar of soil, a cap
// with an orange button, a black nozzle under the toe and a hose for a handle.
export function buildCanister() {
  const root = new Group()
  const boot = foot(root, 0.3, 0.17, 0.12)
  boot.position.set(0.02, 0, 0)
  const stripe = add(root, new TorusGeometry(0.087, 0.012, 6, 28), 'orange', 0.02, 0, 0)
  stripe.rotation.x = Math.PI / 2
  stripe.scale.set(1.75, 1, 1)
  add(root, new CylinderGeometry(0.1, 0.11, 0.04, 24), 'white', -0.03, 0.075, 0)
  const jar = add(root, new CylinderGeometry(0.085, 0.085, 0.2, 24, 1, true), 'glass', -0.03, 0.195, 0)
  jar.renderOrder = 2
  const setFill = soilColumn(root, 0.078, 0.19, 0.098)
  root.children.at(-1).position.x = -0.03
  add(root, new CylinderGeometry(0.1, 0.098, 0.05, 24), 'white', -0.03, 0.315, 0)
  add(root, new CylinderGeometry(0.03, 0.034, 0.02, 14), 'orange', -0.03, 0.348, 0)
  add(root, new CylinderGeometry(0.02, 0.035, 0.08, 12), 'black', 0.12, -0.08, 0).rotation.z = 0.25
  handleLoop(root, [[-0.12, 0.02, 0], [-0.2, -0.04, 0.02], [-0.22, -0.18, 0.04], [-0.18, -0.34, 0.06]], 0.028)
  const nozzle = new Object3D()
  nozzle.position.set(0.14, -0.13, 0)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'soil' }
}

// Duckbill: tall soil jar on a long flat "duck bill" foot, D-handle on the side.
export function buildDuckbill() {
  const root = new Group()
  const bill = new Group()
  root.add(bill)
  const plate = foot(bill, 0.44, 0.2, 0.075)
  plate.position.set(0.1, -0.06, 0)
  const lip = add(bill, new BoxGeometry(0.38, 0.03, 0.21), 'orange', 0.12, -0.02, 0)
  lip.scale.set(1, 1, 1)
  add(root, new CylinderGeometry(0.11, 0.12, 0.06, 26), 'orange', 0, 0.0, 0)
  add(root, new CylinderGeometry(0.12, 0.12, 0.03, 26), 'white', 0, 0.04, 0)
  const jar = add(root, new CylinderGeometry(0.1, 0.1, 0.3, 26, 1, true), 'glass', 0, 0.2, 0)
  jar.renderOrder = 2
  const setFill = soilColumn(root, 0.092, 0.28, 0.06)
  add(root, new CylinderGeometry(0.115, 0.11, 0.04, 26), 'white', 0, 0.37, 0)
  add(root, new SphereGeometry(0.045, 14, 10), 'orange', 0, 0.405, 0)
  add(root, new CylinderGeometry(0.075, 0.06, 0.07, 18), 'black', 0, -0.035, 0)
  handleLoop(root, [[0.0, 0.33, -0.09], [0.0, 0.33, -0.2], [0.0, 0.22, -0.24], [0.0, 0.1, -0.24], [0.0, 0.06, -0.14]], 0.026)
  add(root, new CapsuleGeometry(0.035, 0.09, 4, 10), 'orange', 0, 0.17, -0.245)
  const nozzle = new Object3D()
  nozzle.position.set(0.22, -0.1, 0)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'soil' }
}

// Bulb Dropper: a squeeze bulb over a wide soil jar and a three-fingered spreader.
export function buildDropper() {
  const root = new Group()
  add(root, new SphereGeometry(0.1, 18, 14), 'orange', 0, 0.42, 0).scale.set(1, 1.15, 1)
  add(root, new CylinderGeometry(0.06, 0.12, 0.05, 22), 'white', 0, 0.33, 0)
  const jar = add(root, new CylinderGeometry(0.12, 0.12, 0.24, 24, 1, true), 'glass', 0, 0.19, 0)
  jar.renderOrder = 2
  const setFill = soilColumn(root, 0.11, 0.22, 0.07)
  add(root, new CylinderGeometry(0.13, 0.13, 0.04, 24), 'white', 0, 0.06, 0)
  add(root, new CylinderGeometry(0.13, 0.08, 0.06, 24), 'orange', 0, 0.02, 0)
  for (let i = -1; i <= 1; i++) {
    const leg = add(root, new CapsuleGeometry(0.035, 0.12, 4, 10), 'white', i * 0.08, -0.06, 0.02)
    leg.rotation.z = i * 0.35
    add(root, new SphereGeometry(0.04, 10, 8), 'orange', i * 0.12, -0.14, 0.02)
  }
  handleLoop(root, [[0, 0.3, -0.12], [0, 0.32, -0.24], [0, 0.18, -0.27], [0, 0.08, -0.14]], 0.026)
  const nozzle = new Object3D()
  nozzle.position.set(0, -0.16, 0.02)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'soil' }
}

// Soil Blaster: a chunky hopper gun with a big orange barrel.
export function buildBlaster() {
  const root = new Group()
  add(root, new BoxGeometry(0.16, 0.12, 0.36), 'white', 0, 0, 0)
  const barrel = add(root, new CylinderGeometry(0.07, 0.09, 0.28, 20), 'orange', 0, 0, -0.3)
  barrel.rotation.x = Math.PI / 2
  add(root, new TorusGeometry(0.08, 0.018, 8, 20), 'black', 0, 0, -0.44)
  const jar = add(root, new CylinderGeometry(0.1, 0.1, 0.22, 22, 1, true), 'glass', 0, 0.17, 0.02)
  jar.renderOrder = 2
  const setFill = soilColumn(root, 0.092, 0.2, 0.07)
  root.children.at(-1).position.z = 0.02
  add(root, new CylinderGeometry(0.11, 0.1, 0.04, 22), 'orange', 0, 0.3, 0.02)
  const grip = add(root, new BoxGeometry(0.07, 0.2, 0.08), 'black', 0, -0.14, 0.1)
  grip.rotation.x = 0.3
  const nozzle = new Object3D()
  nozzle.position.set(0, 0, -0.46)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'soil' }
}

// --- Water tools ------------------------------------------------------------------------------

// Water Can: white rim and base with orange bands, a glass middle showing the
// water, a long curved spout with a rose, a black handle with an orange grip.
export function buildWaterCan() {
  const root = new Group()
  const R = 0.17
  add(root, new CylinderGeometry(R + 0.01, R, 0.07, 30), 'white', 0, 0.035, 0)
  const b1 = add(root, new TorusGeometry(R + 0.008, 0.012, 6, 32), 'orange', 0, 0.075, 0)
  b1.rotation.x = Math.PI / 2
  const jar = add(root, new CylinderGeometry(R, R, 0.2, 30, 1, true), 'glass', 0, 0.18, 0)
  jar.renderOrder = 2
  const setFill = waterColumn(root, R - 0.01, 0.19, 0.075)
  const b2 = add(root, new TorusGeometry(R + 0.008, 0.012, 6, 32), 'orange', 0, 0.285, 0)
  b2.rotation.x = Math.PI / 2
  const lid = new LatheGeometry([new Vector2(0, 0.06), new Vector2(0.08, 0.055), new Vector2(R + 0.03, 0.02), new Vector2(R + 0.02, 0)], 30)
  add(root, lid, 'white', 0, 0.285, 0)
  add(root, new CylinderGeometry(0.035, 0.035, 0.025, 16), 'orange', 0, 0.355, 0)
  const spout = new CatmullRomCurve3([new Vector3(-R + 0.02, 0.06, 0), new Vector3(-R - 0.08, 0.12, 0), new Vector3(-R - 0.18, 0.26, 0), new Vector3(-R - 0.26, 0.4, 0)])
  add(root, new TubeGeometry(spout, 20, 0.022, 10, false), 'white')
  const rose = add(root, new CylinderGeometry(0.06, 0.025, 0.05, 18), 'white', -R - 0.28, 0.43, 0)
  rose.rotation.z = 0.6
  const roseRim = add(root, new TorusGeometry(0.058, 0.008, 6, 20), 'orange', -R - 0.295, 0.45, 0)
  roseRim.rotation.y = Math.PI / 2
  roseRim.rotation.x = 0.6
  handleLoop(root, [[R - 0.01, 0.27, 0], [R + 0.12, 0.3, 0], [R + 0.17, 0.16, 0], [R + 0.1, 0.05, 0], [R - 0.01, 0.06, 0]], 0.03)
  add(root, new CapsuleGeometry(0.038, 0.07, 4, 10), 'orange', R + 0.165, 0.17, 0)
  const nozzle = new Object3D()
  nozzle.position.set(-R - 0.3, 0.46, 0)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'water' }
}

// Mister: a spray bottle with an orange trigger head.
export function buildMister() {
  const root = new Group()
  const bottle = new LatheGeometry([new Vector2(0, 0), new Vector2(0.1, 0), new Vector2(0.11, 0.02), new Vector2(0.11, 0.2), new Vector2(0.08, 0.27), new Vector2(0.045, 0.3), new Vector2(0, 0.3)], 28)
  const shell = add(root, bottle, 'blueGlass')
  shell.renderOrder = 2
  const setFill = waterColumn(root, 0.1, 0.19, 0.012)
  for (const y of [0.02, 0.2]) {
    const band = add(root, new TorusGeometry(0.108, 0.012, 6, 28), 'orange', 0, y, 0)
    band.rotation.x = Math.PI / 2
  }
  add(root, new CylinderGeometry(0.05, 0.05, 0.05, 16), 'white', 0, 0.32, 0)
  add(root, new BoxGeometry(0.08, 0.06, 0.2), 'white', 0, 0.37, -0.03)
  add(root, new BoxGeometry(0.085, 0.015, 0.205), 'orange', 0, 0.395, -0.03)
  add(root, new CylinderGeometry(0.02, 0.025, 0.05, 12), 'orange', 0, 0.37, -0.15).rotation.x = Math.PI / 2
  add(root, new CylinderGeometry(0.016, 0.016, 0.03, 10), 'black', 0, 0.37, -0.18).rotation.x = Math.PI / 2
  handleLoop(root, [[0, 0.35, 0.06], [0, 0.32, 0.16], [0, 0.18, 0.19], [0, 0.06, 0.12]], 0.025)
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.37, -0.2)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'water' }
}

// Rain Wand: a long wand with a shower head, a water bottle at the grip.
export function buildRainWand() {
  const root = new Group()
  const jar = add(root, new CylinderGeometry(0.08, 0.08, 0.22, 22, 1, true), 'blueGlass', 0, 0.11, 0)
  jar.renderOrder = 2
  const setFill = waterColumn(root, 0.072, 0.2, 0.01)
  add(root, new CylinderGeometry(0.09, 0.09, 0.03, 22), 'orange', 0, 0.0, 0)
  add(root, new CylinderGeometry(0.09, 0.09, 0.03, 22), 'white', 0, 0.23, 0)
  const wand = new CatmullRomCurve3([new Vector3(0, 0.24, 0), new Vector3(0, 0.3, -0.12), new Vector3(0, 0.33, -0.4), new Vector3(0, 0.3, -0.6)])
  add(root, new TubeGeometry(wand, 20, 0.018, 8, false), 'grey')
  const head = add(root, new CylinderGeometry(0.08, 0.03, 0.05, 20), 'white', 0, 0.28, -0.62)
  head.rotation.x = 1.1
  const rim = add(root, new TorusGeometry(0.078, 0.01, 6, 20), 'orange', 0, 0.265, -0.64)
  rim.rotation.x = 1.1 - Math.PI / 2
  add(root, new CapsuleGeometry(0.03, 0.12, 4, 10), 'black', 0, 0.1, 0.1)
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.26, -0.65)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'water' }
}

// Hydro Sprayer: a backpack-style tank with a pressure gun.
export function buildHydro() {
  const root = new Group()
  const jar = add(root, new CylinderGeometry(0.12, 0.12, 0.26, 24, 1, true), 'blueGlass', 0, 0.13, 0.05)
  jar.renderOrder = 2
  const setFill = waterColumn(root, 0.11, 0.24, 0.01)
  root.children.at(-1).position.z = 0.05
  add(root, new SphereGeometry(0.12, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), 'orange', 0, 0.26, 0.05)
  add(root, new CylinderGeometry(0.125, 0.125, 0.03, 24), 'white', 0, 0, 0.05)
  add(root, new BoxGeometry(0.08, 0.08, 0.3), 'white', 0.0, 0.18, -0.2)
  const barrel = add(root, new CylinderGeometry(0.03, 0.045, 0.2, 14), 'orange', 0, 0.18, -0.42)
  barrel.rotation.x = Math.PI / 2
  add(root, new BoxGeometry(0.05, 0.14, 0.06), 'black', 0, 0.09, -0.12)
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.18, -0.53)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'water' }
}

// --- Rings 3-5 tools ------------------------------------------------------------------------------
// Seed Mortar: a stubby tube on a soil drum, lobbing shells far.
function buildMortar() {
  const root = new Group()
  add(root, new CylinderGeometry(0.13, 0.13, 0.22, 20), 'white', 0, 0.11, 0.02)
  const setFill = soilColumn(root, 0.11, 0.2, 0.01)
  root.children.at(-1).position.z = 0.02
  const tube = add(root, new CylinderGeometry(0.06, 0.07, 0.42, 16), 'orange', 0, 0.32, -0.12)
  tube.rotation.x = -1.0
  add(root, new BoxGeometry(0.05, 0.14, 0.06), 'black', 0, 0.06, 0.16)
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.5, -0.32)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'soil' }
}
// Arc Sprinkler: a long thin lance that throws a stream.
function buildSprinkler() {
  const root = new Group()
  add(root, new CylinderGeometry(0.1, 0.1, 0.24, 20), 'blueGlass', 0, 0.12, 0.05).renderOrder = 2
  const setFill = waterColumn(root, 0.09, 0.22, 0.01)
  root.children.at(-1).position.z = 0.05
  const lance = add(root, new CylinderGeometry(0.02, 0.03, 0.7, 10), 'grey', 0, 0.2, -0.35)
  lance.rotation.x = Math.PI / 2
  add(root, new TorusGeometry(0.05, 0.012, 6, 16), 'orange', 0, 0.2, -0.7)
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.2, -0.72)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'water' }
}
// Mud Cannon: soil drum and water bottle side by side feeding one fat barrel.
function buildMudCannon() {
  const root = new Group()
  add(root, new CylinderGeometry(0.09, 0.09, 0.24, 16), 'white', -0.1, 0.12, 0.05)
  add(root, new CylinderGeometry(0.09, 0.09, 0.24, 16), 'blueGlass', 0.1, 0.12, 0.05).renderOrder = 2
  const setFill = soilColumn(root, 0.08, 0.22, 0.01)
  root.children.at(-1).position.set(-0.1, 0.01, 0.05)
  const barrel = add(root, new CylinderGeometry(0.08, 0.1, 0.36, 16), 'orange', 0, 0.2, -0.25)
  barrel.rotation.x = Math.PI / 2
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.2, -0.45)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'both' }
}
// Storm Cannon: a wide blue bell over a big water tank.
function buildStormCannon() {
  const root = new Group()
  add(root, new CylinderGeometry(0.14, 0.14, 0.28, 20), 'blueGlass', 0, 0.14, 0.05).renderOrder = 2
  const setFill = waterColumn(root, 0.13, 0.26, 0.01)
  root.children.at(-1).position.z = 0.05
  const bell = add(root, new CylinderGeometry(0.06, 0.18, 0.3, 20, 1, true), 'orange', 0, 0.2, -0.3)
  bell.rotation.x = Math.PI / 2
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.2, -0.46)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'water' }
}
// Terra Lance: a long beam emitter, glowing tip.
function buildTerraLance() {
  const root = new Group()
  add(root, new CylinderGeometry(0.1, 0.1, 0.22, 16), 'white', 0, 0.11, 0.06)
  const setFill = soilColumn(root, 0.09, 0.2, 0.01)
  root.children.at(-1).position.z = 0.06
  const shaft = add(root, new CylinderGeometry(0.035, 0.05, 0.8, 12), 'black', 0, 0.2, -0.36)
  shaft.rotation.x = Math.PI / 2
  add(root, new SphereGeometry(0.06, 12, 8), new MeshStandardMaterial({ color: '#9fe8ff', emissive: '#57c8ff', emissiveIntensity: 2 }), 0, 0.2, -0.78)
  const nozzle = new Object3D()
  nozzle.position.set(0, 0.2, -0.8)
  root.add(nozzle)
  return { root, nozzle, setFill, kind: 'both' }
}

export const BUILDERS = {
  mortar: buildMortar,
  sprinkler: buildSprinkler,
  mudcannon: buildMudCannon,
  storm: buildStormCannon,
  lance: buildTerraLance,
  canister: buildCanister,
  duckbill: buildDuckbill,
  dropper: buildDropper,
  blaster: buildBlaster,
  can: buildWaterCan,
  mister: buildMister,
  rainwand: buildRainWand,
  hydro: buildHydro,
}

export function buildTool(id) {
  const t = BUILDERS[id]()
  t.root.traverse((o) => {
    if (o.isMesh) o.castShadow = false
  })
  return t
}
