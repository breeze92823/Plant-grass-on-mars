import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  MeshPhysicalMaterial,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import { ICONS } from './paint.js'
import { M, PAL, bakeStatic, glowMat, insideMat, live, put, signBoard, solidBox, solidCylinder } from './kit.js'
import { buildTool } from './models.js'
import { buildScooter, buildSproutBot } from './machines.js'

// What grows out of a finished area. Each builder makes its structure in a
// group at Mars-local coordinates and returns
//   { group, spot (Vector3, the E point) | null, kind: 'shop' | 'terminal' | null,
//     setSold(bool), update(dt, t) }
// Shops show a tool on a lit shelf with a price card; terminals open a panel.

const glassMat = () => new MeshPhysicalMaterial({ color: '#cfeaff', roughness: 0.06, metalness: 0, transparent: true, opacity: 0.28, depthWrite: false })

// A lit shop window facing +Z of `parent`: dark recess, light strip, shelf, the
// tool turning on it, the price card below. Returns { spot (local), setSold, update }.
function shopWindow(parent, toolId, name, price, { w = 2.2, h = 2.3, y = 1.2, z = 0, accent = PAL.orange } = {}) {
  const g = new Group()
  g.position.set(0, y, z)
  parent.add(g)
  put(g, new BoxGeometry(w, h, 1.0), insideMat(), 0, h / 2, -0.5, { cast: false })
  put(g, new PlaneGeometry(w * 0.85, 0.07), glowMat('#fff3dc', 2.6), 0, h - 0.14, -0.04, { cast: false })
  put(g, new BoxGeometry(w * 0.8, 0.06, 0.6), M(PAL.white), 0, h * 0.32, -0.4)
  put(g, new BoxGeometry(w * 0.82, 0.04, 0.62), M(PAL.orange), 0, h * 0.32 - 0.04, -0.4)
  for (const [x, yy, ww, hh] of [[0, -0.06, w + 0.3, 0.12], [0, h + 0.06, w + 0.3, 0.12], [-w / 2 - 0.09, h / 2, 0.16, h + 0.2], [w / 2 + 0.09, h / 2, 0.16, h + 0.2]]) put(g, new BoxGeometry(ww, hh, 0.22), M(accent), x, yy, 0)
  const display = live(new Group())
  display.position.set(0, h * 0.32 + 0.05, -0.4)
  g.add(display)
  const tool = buildTool(toolId)
  tool.setFill(0.75)
  tool.root.scale.setScalar(2.0)
  display.add(tool.root)
  const card = signBoard(name, 1.5, 0.66, { bg: '#f7f3ec', color: '#151515', sub: `$${price}`, subColor: '#25b14b' })
  card.mesh.position.set(0, -0.48, 0.12)
  g.add(card.mesh)
  return {
    spot: new Vector3(0, y + h * 0.5, z + 0.6),
    setSold(sold) {
      card.redraw(name, sold ? 'EQUIPPED' : `$${price}`, '#25b14b')
    },
    update(dt, t) {
      display.rotation.y = t * 0.6
      display.position.y = h * 0.32 + 0.08 + Math.sin(t * 1.6) * 0.04
    },
  }
}

// An upgrade terminal: white cabinet, orange cap, black screen with an icon and a word.
function terminal(parent, word, icon, x, z, yaw) {
  const g = new Group()
  g.position.set(x, 0, z)
  g.rotation.y = yaw
  parent.add(g)
  put(g, new BoxGeometry(1.5, 0.3, 1.0), M('#bfc0c4'), 0, 0.15, 0)
  put(g, new BoxGeometry(1.4, 1.9, 0.9), M(PAL.white), 0, 1.25, 0)
  put(g, new BoxGeometry(1.55, 0.18, 1.05), M(PAL.orange), 0, 2.27, 0.03)
  const s = signBoard(word, 1.15, 1.0, { icon, color: '#ff9c3a' })
  s.mesh.position.set(0, 1.35, 0.46)
  g.add(s.mesh)
  const glow = live(put(g, new PlaneGeometry(1.2, 0.05), glowMat('#57f0b0', 2.5), 0, 1.92, 0.46, { cast: false }))
  return { group: g, glow, spot: new Vector3(x + Math.sin(yaw) * 0.9, 1.4, z + Math.cos(yaw) * 0.9) }
}

function tube(parent, len, r, x, y, z, yaw, { rings = [], cap = true } = {}) {
  const g = new Group()
  g.position.set(x, y, z)
  g.rotation.y = yaw
  parent.add(g)
  const body = put(g, new CylinderGeometry(r, r, len, 40), M(PAL.white, { roughness: 0.45 }), 0, 0, len / 2)
  body.rotation.x = Math.PI / 2
  for (const t of rings) {
    const ring = put(g, new CylinderGeometry(r + 0.08, r + 0.08, 0.45, 40), M(PAL.orange), 0, 0, t * len)
    ring.rotation.x = Math.PI / 2
  }
  if (cap) put(g, new SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), M(PAL.white, { roughness: 0.45 }), 0, 0, len).rotation.x = Math.PI / 2
  return g
}

// --- Upgrade station: a habitat tube off the rocket's east side + the TANKS terminal ---------------
export function buildUpgradeStation(root) {
  const g = new Group()
  root.add(g)
  const t = tube(g, 13, 2.2, 2.3, 2.6, 0, Math.PI / 2, { rings: [0.32, 0.75] })
  const conn = put(t, new CylinderGeometry(2.35, 2.35, 0.5, 40), M(PAL.grey, { metalness: 0.4 }), 0, 0, 0.5)
  conn.rotation.x = Math.PI / 2
  // A window strip along the south side.
  put(g, new BoxGeometry(8, 0.5, 0.1), M('#2f3a4a', { roughness: 0.2, metalness: 0.3 }), 9.5, 3.4, 2.05).rotation.x = -0.25
  // Skids and struts.
  for (const z of [-1.4, 1.4]) {
    put(g, new BoxGeometry(11, 0.18, 0.35), M(PAL.grey, { metalness: 0.4 }), 9, 0.18, z)
    for (const x of [5, 9, 13]) put(g, new BoxGeometry(0.18, 0.9, 0.18), M(PAL.grey, { metalness: 0.4 }), x, 0.6, z)
  }
  // Solar panel and a dish on top.
  put(g, new CylinderGeometry(0.06, 0.06, 1.0, 8), M(PAL.grey), 8.5, 5.1, 0)
  const panel = put(g, new BoxGeometry(5, 0.08, 1.8), M('#1f3f8f', { roughness: 0.25, metalness: 0.5 }), 8.5, 5.6, 0)
  panel.rotation.x = 0.2
  put(g, new CylinderGeometry(0.05, 0.05, 1.0, 8), M(PAL.grey), 12, 5.0, 0.6)
  const dish = live(put(g, new SphereGeometry(0.6, 20, 8, 0, Math.PI * 2, 0, 1.0), M(PAL.white, { side: 2 }), 12, 5.6, 0.6))
  dish.rotation.x = -2.2
  // TANKS sign on the south side.
  const s = signBoard('TANKS', 3.2, 0.9, { icon: ICONS.wrench })
  s.mesh.position.set(10.2, 2.3, 2.27)
  g.add(s.mesh)
  solidBox(6.8, 2.2, 2.2, 8.8, 2.6, 0)
  const term = terminal(g, 'TANKS', ICONS.wrench, 5.2, 3.2, 0)
  solidBox(0.75, 1.2, 0.5, 5.2, 1.2, 3.2)
  return {
    group: g,
    spot: term.spot,
    kind: 'terminal',
    terminal: 'tanks',
    setSold() {},
    update(dt, time) {
      term.glow.material.color.setScalar(1.5 + Math.sin(time * 3) * 0.8)
      dish.rotation.z = Math.sin(time * 0.4) * 0.4
    },
  }
}

// --- Water modules: a round blue-banded tank house linked to the rocket, the Mister in its window ---
export function buildWaterModules(root) {
  const g = new Group()
  g.position.set(-10, 0, -14)
  g.rotation.y = Math.atan2(10, 14) // face the pad
  root.add(g)
  const R = 4.6
  put(g, new CylinderGeometry(R + 0.2, R + 0.3, 0.3, 48), M('#b9b6b2'), 0, 0.15, 0)
  put(g, new CylinderGeometry(R, R, 2.4, 48), M(PAL.white), 0, 1.5, 0)
  put(g, new CylinderGeometry(R + 0.12, R + 0.12, 0.3, 48), M(PAL.blue, { roughness: 0.3 }), 0, 2.75, 0)
  const water = live(put(g, new CylinderGeometry(R - 0.3, R - 0.3, 1.5, 48), M('#2f8fe0', { roughness: 0.15 }), 0, 3.6, 0))
  const glass = put(g, new CylinderGeometry(R - 0.05, R - 0.05, 1.7, 48, 1, true), glassMat(), 0, 3.75, 0, { cast: false })
  glass.renderOrder = 2
  put(g, new CylinderGeometry(R + 0.25, R + 0.2, 0.3, 48), M(PAL.blue, { roughness: 0.3 }), 0, 4.65, 0)
  put(g, new CylinderGeometry(R - 0.2, R + 0.1, 0.4, 48), M(PAL.white), 0, 4.95, 0)
  const sign = signBoard('WATER', 3.6, 1.1, { icon: ICONS.drop })
  sign.mesh.position.set(0, 5.9, 1.2)
  g.add(sign.mesh)
  put(g, new BoxGeometry(3.7, 1.2, 0.12), M(PAL.blue), 0, 5.9, 1.12)
  const beacon = live(put(g, new SphereGeometry(0.14, 12, 8), glowMat('#3fd6ff', 3), 0, 7.0, 0, { cast: false }))
  put(g, new CylinderGeometry(0.03, 0.03, 1.0, 6), M(PAL.grey), 0, 6.5, 0)
  // Link tube to the rocket (local +Z points at the pad).
  tube(g, 10, 0.95, 0, 1.6, R - 0.3, 0, { rings: [0.08, 0.92], cap: false })
  // The Mister in a window on the front, a little to the side of the link.
  const front = new Group()
  front.rotation.y = -0.75
  g.add(front)
  const win = shopWindow(front, 'mister', 'Mr.', 25, { z: R - 0.25, y: 0.9, accent: PAL.blue })
  solidCylinder(R + 0.1, 5, -10, -14)
  const spot = win.spot.clone().applyAxisAngle(new Vector3(0, 1, 0), -0.75 + g.rotation.y).add(g.position)
  return {
    group: g,
    spot,
    kind: 'shop',
    tool: 'mister',
    setSold: win.setSold,
    update(dt, t) {
      win.update(dt, t)
      water.position.y = 3.6 + Math.sin(t * 0.8) * 0.06
      beacon.scale.setScalar(0.8 + 0.4 * Math.abs(Math.sin(t * 2)))
    },
  }
}

// --- Soil workshop: a machine plugged into the rocket's south side, the Bulb Dropper in its window ---
export function buildSoilWorkshop(root) {
  const g = new Group()
  g.position.set(0, 0, 13.5)
  root.add(g)
  // Link tube from the rocket.
  tube(g, 8.5, 0.9, 0, 1.7, -10.9, 0, { rings: [0.1, 0.9], cap: false })
  put(g, new BoxGeometry(7.2, 0.3, 5.6), M('#b9b6b2'), 0, 0.15, 0)
  put(g, new BoxGeometry(6.8, 3.2, 5.2), M(PAL.white), 0, 1.9, 0)
  put(g, new BoxGeometry(7.1, 0.35, 5.5), M(PAL.orange), 0, 3.6, 0)
  put(g, new BoxGeometry(6.9, 0.3, 0.1), M(PAL.orange), 0, 1.0, 2.62)
  // Hopper on the roof with soil in it, a chimney with a cap.
  put(g, new CylinderGeometry(1.5, 0.8, 1.4, 4, 1, true), M('#6d665e', { side: 2 }), 1.4, 4.5, 0).rotation.y = Math.PI / 4
  put(g, new BoxGeometry(2.0, 0.1, 2.0), M('#4a3a30', { roughness: 1 }), 1.4, 5.0, 0)
  for (const [x, z, w, d] of [[1.4, -1.05, 2.2, 0.12], [1.4, 1.05, 2.2, 0.12], [0.35, 0, 0.12, 2.2], [2.45, 0, 0.12, 2.2]]) put(g, new BoxGeometry(w, 0.14, d), M(PAL.orange), x, 5.2, z)
  put(g, new CylinderGeometry(0.35, 0.4, 2.2, 14), M(PAL.grey, { metalness: 0.4 }), -2.2, 4.6, -1.2)
  put(g, new CylinderGeometry(0.5, 0.35, 0.25, 14), M(PAL.dark), -2.2, 5.8, -1.2)
  // Gears on the side.
  const gear = live(put(g, new TorusGeometry(0.6, 0.16, 6, 10), M(PAL.dark), 3.45, 2.0, 0))
  gear.rotation.y = Math.PI / 2
  const sign = signBoard('SOIL WORKSHOP', 4.4, 0.8, { icon: ICONS.soil, color: '#ff8a3a' })
  sign.mesh.position.set(0, 2.9, 2.62)
  g.add(sign.mesh)
  // The Bulb Dropper shop window on the west face (toward the Tool bay side).
  const west = new Group()
  west.rotation.y = -Math.PI / 2
  g.add(west)
  const win = shopWindow(west, 'dropper', 'Bulb Dropper', 40, { z: 3.4, y: 0.7 })
  solidBox(3.6, 2.0, 2.8, 0, 2.0, 13.5)
  return {
    group: g,
    spot: new Vector3(-4.2, 1.9, 13.5),
    kind: 'shop',
    tool: 'dropper',
    setSold: win.setSold,
    update(dt, t) {
      win.update(dt, t)
      gear.rotation.x = t * 1.2
    },
  }
}

// A little booth with one shop window (the bigger areas' tools).
function booth(parent, toolId, name, price, x, z, yaw, accent = PAL.orange) {
  const g = new Group()
  g.position.set(x, 0, z)
  g.rotation.y = yaw
  parent.add(g)
  put(g, new BoxGeometry(3.4, 3.6, 2.2), M(PAL.white), 0, 1.8, -1.1)
  put(g, new BoxGeometry(3.7, 0.3, 2.5), M(accent), 0, 3.7, -1.1)
  const win = shopWindow(g, toolId, name, price, { z: 0.02, y: 0.6, w: 2.3, h: 2.3, accent })
  const ox = parent.position.x
  const oz = parent.position.z
  solidBox(1.7, 1.8, 1.1, ox + x - Math.sin(yaw) * 1.1, 1.8, oz + z - Math.cos(yaw) * 1.1, yaw)
  return { win, spot: new Vector3(x + Math.sin(yaw) * 0.6, 1.8, z + Math.cos(yaw) * 0.6) }
}

// --- Water tank: a tall tower on legs, the Rain Wand in a booth at its foot ------------------------
export function buildWaterTank(root) {
  const g = new Group()
  g.position.set(-40, 0, 8)
  root.add(g)
  for (const [x, z] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
    put(g, new CylinderGeometry(0.25, 0.3, 7, 10), M(PAL.grey, { metalness: 0.4 }), x, 3.5, z)
    solidCylinder(0.35, 7, -40 + x, 8 + z)
  }
  put(g, new CylinderGeometry(5.2, 5.2, 0.4, 40), M(PAL.white), 0, 7.2, 0)
  const water = live(put(g, new CylinderGeometry(4.6, 4.6, 4.2, 40), M('#2f8fe0', { roughness: 0.15 }), 0, 9.5, 0))
  const glass = put(g, new CylinderGeometry(5, 5, 4.8, 40, 1, true), glassMat(), 0, 9.8, 0, { cast: false })
  glass.renderOrder = 2
  for (const y of [8, 11.6]) put(g, new CylinderGeometry(5.1, 5.1, 0.25, 40), M(PAL.blue), 0, y, 0)
  put(g, new ConeGeometry(5.4, 1.4, 40), M(PAL.white), 0, 12.9, 0)
  const b = booth(g, 'rainwand', 'Rain Wand', 90, 6.5, 0, Math.PI / 2, PAL.blue)
  return {
    group: g,
    spot: b.spot.clone().add(g.position),
    kind: 'shop',
    tool: 'rainwand',
    setSold: b.win.setSold,
    update(dt, t) {
      b.win.update(dt, t)
      water.scale.y = 0.96 + Math.sin(t * 0.7) * 0.03
    },
  }
}

// --- Lab dome: a glass dome with white ribs and plants inside, the MONEY terminal at its door -------
export function buildLabDome(root) {
  const g = new Group()
  g.position.set(48, 0, 0)
  root.add(g)
  const R = 11
  put(g, new CylinderGeometry(R + 0.4, R + 0.6, 0.6, 64), M('#d6d1ca'), 0, 0.3, 0)
  const dome = put(g, new SphereGeometry(R, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2), glassMat(), 0, 0.6, 0, { cast: false })
  dome.renderOrder = 2
  for (let k = 0; k < 10; k++) {
    const rib = put(g, new TorusGeometry(R, 0.12, 6, 40, Math.PI), M(PAL.white), 0, 0.6, 0)
    rib.rotation.y = (k / 10) * Math.PI
  }
  put(g, new TorusGeometry(R * 0.72, 0.12, 6, 48), M(PAL.white), 0, 0.6 + R * 0.69, 0).rotation.x = Math.PI / 2
  // Plants and lab benches inside.
  for (let k = 0; k < 14; k++) {
    const a = k * 2.4
    const d = 2 + (k % 5) * 1.6
    put(g, new ConeGeometry(0.5 + (k % 3) * 0.3, 1.5 + (k % 4) * 0.6, 7), M(k % 2 ? '#4fae3a' : '#6cc744'), Math.cos(a) * d, 1.4, Math.sin(a) * d)
  }
  put(g, new BoxGeometry(4, 1.0, 1.2), M(PAL.white), 0, 1.1, 3)
  put(g, new SphereGeometry(0.25, 12, 8), glowMat('#57f0b0', 2), -1, 1.8, 3)
  const term = terminal(g, 'MONEY', ICONS.coin, -R - 1.6, 0, -Math.PI / 2)
  solidCylinder(R + 0.3, 6, 48, 0)
  solidBox(0.75, 1.2, 0.5, 48 - R - 1.6, 1.2, 0, -Math.PI / 2)
  return {
    group: g,
    spot: term.spot.clone().add(g.position),
    kind: 'terminal',
    terminal: 'money',
    setSold() {},
    update(dt, time) {
      term.glow.material.color.setScalar(1.5 + Math.sin(time * 3) * 0.8)
    },
  }
}

// --- Pump house: a block with big pipes and a turning wheel, the Hydro Sprayer in its window ---------
export function buildPumpHouse(root) {
  const g = new Group()
  g.position.set(-8, 0, -56)
  root.add(g)
  put(g, new BoxGeometry(12, 5, 8), M(PAL.white), 0, 2.5, 0)
  put(g, new BoxGeometry(12.4, 0.4, 8.4), M(PAL.blue), 0, 5.1, 0)
  for (const x of [-4, 0, 4]) {
    const p = put(g, new CylinderGeometry(0.7, 0.7, 14, 16), M(PAL.grey, { metalness: 0.5 }), x, 1.0, -8)
    p.rotation.x = Math.PI / 2
  }
  const wheel = live(put(g, new TorusGeometry(1.6, 0.25, 8, 20), M(PAL.orange), 6.2, 3, 0))
  wheel.rotation.y = Math.PI / 2
  const front = new Group()
  front.position.z = 4.02
  g.add(front)
  const win = shopWindow(front, 'hydro', 'Hydro Sprayer', 200, { y: 0.6 })
  const sign = signBoard('PUMP HOUSE', 5, 0.9, { icon: ICONS.drop })
  sign.mesh.position.set(0, 4.3, 4.03)
  g.add(sign.mesh)
  solidBox(6, 2.5, 4, -8, 2.5, -56)
  return {
    group: g,
    spot: new Vector3(-8, 1.8, -51.3),
    kind: 'shop',
    tool: 'hydro',
    setSold: win.setSold,
    update(dt, t) {
      win.update(dt, t)
      wheel.rotation.x = t
    },
  }
}

// --- Greenhouse: a long glass house full of green, the Soil Blaster at its door ------------------------
export function buildGreenhouse(root) {
  const g = new Group()
  g.position.set(24, 0, 72)
  root.add(g)
  put(g, new BoxGeometry(30, 0.4, 14), M('#d6d1ca'), 0, 0.2, 0)
  const walls = put(g, new BoxGeometry(28, 4, 12), glassMat(), 0, 2.4, 0, { cast: false })
  walls.renderOrder = 2
  const roof = put(g, new CylinderGeometry(6, 6, 28, 32, 1, true, -Math.PI / 2, Math.PI), glassMat(), 0, 4.4, 0, { cast: false })
  roof.rotation.z = Math.PI / 2
  roof.renderOrder = 2
  for (let x = -14; x <= 14; x += 3.5) put(g, new TorusGeometry(6, 0.1, 6, 24, Math.PI), M(PAL.white), x, 4.4, 0).rotation.y = Math.PI / 2
  for (let k = 0; k < 40; k++) {
    const x = -12 + (k % 10) * 2.6
    const z = -4 + Math.floor(k / 10) * 2.6
    put(g, new SphereGeometry(0.7 + (k % 3) * 0.2, 8, 6), M(k % 2 ? '#4fae3a' : '#7ad14b'), x, 1.1, z)
  }
  const b = booth(g, 'blaster', 'Soil Blaster', 450, 0, -8.6, Math.PI)
  solidBox(14, 3, 6, 24, 3, 72)
  return {
    group: g,
    spot: b.spot.clone().add(g.position),
    kind: 'shop',
    tool: 'blaster',
    setSold: b.win.setSold,
    update(dt, t) {
      b.win.update(dt, t)
    },
  }
}

// --- Solar farm: rows of panels (instanced) and an inverter box ---------------------------------------------
export function buildSolarFarm(root) {
  const g = new Group()
  g.position.set(112, 0, -8)
  root.add(g)
  const rows = 6
  const cols = 9
  const panels = new InstancedMesh(new BoxGeometry(6, 0.12, 3), M('#1f3f8f', { roughness: 0.2, metalness: 0.6 }), rows * cols)
  const legs = new InstancedMesh(new CylinderGeometry(0.08, 0.08, 1.4, 6), M(PAL.grey), rows * cols)
  const m = new Matrix4()
  const r = new Matrix4().makeRotationX(-0.45)
  let k = 0
  for (let a = 0; a < rows; a++)
    for (let b = 0; b < cols; b++) {
      const x = -32 + b * 8
      const z = -40 + a * 15
      m.makeTranslation(x, 1.6, z).multiply(r)
      panels.setMatrixAt(k, m)
      m.makeTranslation(x, 0.7, z)
      legs.setMatrixAt(k, m)
      k++
    }
  panels.castShadow = true
  g.add(panels, legs)
  // The Robot Bay the farm powers: a shed with a Sprout Bot on show and its terminal.
  put(g, new BoxGeometry(4, 3, 5), M(PAL.white), -40, 1.5, 0)
  put(g, new BoxGeometry(4.3, 0.3, 5.3), M(PAL.orange), -40, 3.1, 0)
  const lamp = live(put(g, new SphereGeometry(0.2, 10, 8), glowMat('#57f0b0', 3), -40, 3.5, 0, { cast: false }))
  solidBox(2, 1.5, 2.5, 112 - 40, 1.5, -8)
  const bot = buildSproutBot('#57f0b0')
  bot.root.position.set(-37, 0, -3.2)
  bot.root.rotation.y = -Math.PI / 2
  g.add(live(bot.root))
  const term = terminal(g, 'ROBOTS', ICONS.wrench, -37.4, 1.6, -Math.PI / 2)
  solidBox(0.6, 1.2, 0.75, 112 - 37.4, 1.2, -8 + 1.6)
  return {
    group: g,
    spot: term.spot.clone().add(g.position),
    kind: 'terminal',
    terminal: 'robots',
    setSold() {},
    update(dt, t) {
      lamp.scale.setScalar(0.8 + 0.4 * Math.abs(Math.sin(t * 2)))
      term.glow.material.color.setScalar(1.5 + Math.sin(t * 3) * 0.8)
      bot.update(dt, t)
    },
  }
}

// --- Ring 2 ---------------------------------------------------------------------------------------------
// The Garage (west of the base): a hangar facing the pad, a Dust Scooter on show, its terminal.
export function buildGarage(root) {
  const g = new Group()
  g.position.set(-104, 0, -8)
  root.add(g)
  put(g, new BoxGeometry(12, 5, 10), M(PAL.white), -1, 2.5, 0)
  put(g, new BoxGeometry(12.6, 0.5, 10.6), M(PAL.orange), -1, 5.2, 0)
  put(g, new BoxGeometry(0.2, 3.6, 6.4), insideMat(), 5.02, 1.8, 0, { cast: false })
  put(g, new BoxGeometry(0.4, 0.35, 7), M(PAL.orange), 5.2, 3.75, 0)
  const s = signBoard('GARAGE', 3.6, 0.9, { icon: ICONS.wrench })
  s.mesh.position.set(5.25, 4.55, 0)
  s.mesh.rotation.y = Math.PI / 2
  g.add(s.mesh)
  solidBox(6, 2.5, 5, -105, 2.5, -8)
  const scooter = buildScooter()
  scooter.root.position.set(7.5, 0, -1.5)
  scooter.root.rotation.y = 0.6
  g.add(live(scooter.root))
  const term = terminal(g, 'GARAGE', ICONS.wrench, 7.2, 3, Math.PI / 2)
  solidBox(0.6, 1.2, 0.75, -104 + 7.2, 1.2, -8 + 3)
  return {
    group: g,
    spot: term.spot.clone().add(g.position),
    kind: 'terminal',
    terminal: 'garage',
    setSold() {},
    update(dt, t) {
      term.glow.material.color.setScalar(1.5 + Math.sin(t * 3) * 0.8)
      scooter.root.rotation.y = 0.6 + Math.sin(t * 0.5) * 0.2
    },
  }
}

// A refill spout on a post (soil orange, water blue) at local (x, z), facing the pad.
function spoutPost(parent, kind, x, z, yaw) {
  const d = new Group()
  d.position.set(x, 0, z)
  d.rotation.y = yaw
  parent.add(d)
  const c = kind === 'soil' ? '#ff8a2e' : '#3fb6ff'
  put(d, new BoxGeometry(0.5, 2.2, 0.5), M(PAL.grey, { metalness: 0.4 }), 0, 1.1, -0.3)
  put(d, new BoxGeometry(0.4, 0.26, 0.6), M(PAL.white), 0, 1.6, 0.05)
  put(d, new BoxGeometry(0.16, 0.2, 0.16), M(PAL.dark), 0, 1.4, 0.25)
  put(d, new BoxGeometry(0.22, 0.04, 0.22), glowMat(c, 1.6), 0, 1.28, 0.25, { cast: false })
  put(d, new BoxGeometry(0.6, 0.08, 0.6), M(PAL.dark), 0, 0.66, 0.25)
  const s = signBoard(kind === 'soil' ? 'SOIL' : 'WATER', 0.9, 0.34, { icon: kind === 'soil' ? ICONS.soil : ICONS.drop, color: c })
  s.mesh.position.set(0, 2.4, -0.02)
  d.add(s.mesh)
}

// The Compost Works (north): dark heaps steaming in the sun, a hopper, the soil spout at (-8, -121).
export function buildCompostWorks(root) {
  const g = new Group()
  g.position.set(-8, 0, -128)
  root.add(g)
  const heap = M('#4a2e1d', { roughness: 1 })
  for (const [x, z, r, h] of [[-12, -6, 4, 3], [-4, -10, 3.2, 2.4], [6, -8, 4.5, 3.3], [13, -2, 3, 2.2], [-14, 5, 3, 2]]) {
    put(g, new ConeGeometry(r, h, 9), heap, x, h / 2, z)
    solidCylinder(r * 0.7, h, -8 + x, -128 + z)
  }
  put(g, new BoxGeometry(5, 3, 3), M(PAL.white), 0, 3.2, 1)
  put(g, new ConeGeometry(1.8, 1.6, 4), M(PAL.grey), 0, 1.1, 1).rotation.y = Math.PI / 4
  for (const [x, z] of [[-2.2, 0], [2.2, 0], [-2.2, 2], [2.2, 2]]) put(g, new CylinderGeometry(0.15, 0.15, 3.2, 8), M(PAL.grey), x, 1.6, z)
  spoutPost(g, 'soil', 0, 7, 0)
  solidBox(2.5, 1.5, 1.5, -8, 3.2, -127)
  return { group: g, spot: new Vector3(-8, 1.1, -121), kind: 'refill', refill: 'soil', setSold() {}, update() {} }
}

// The Ice Well (east): a drilling derrick over a well of ice, blocks stacked by it, the water tap at
// (177, 8).
export function buildIceWell(root) {
  const g = new Group()
  g.position.set(184, 0, 8)
  root.add(g)
  for (const [x, z] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) {
    const leg = put(g, new CylinderGeometry(0.18, 0.25, 11, 8), M(PAL.grey, { metalness: 0.5 }), x * 0.7, 5.5, z * 0.7)
    leg.rotation.set(z * 0.035, 0, -x * 0.035)
  }
  put(g, new BoxGeometry(2, 0.6, 2), M(PAL.orange), 0, 11, 0)
  const drill = live(put(g, new CylinderGeometry(0.25, 0.05, 6, 10), M(PAL.dark), 0, 5, 0))
  put(g, new CylinderGeometry(2.4, 2.4, 0.4, 24), M('#cfeaff', { roughness: 0.2 }), 0, 0.2, 0)
  const ice = M('#bfe6ff', { roughness: 0.15 })
  for (const [x, z, sz] of [[5, -4, 1.4], [6.4, -3, 1], [5.6, -2, 1.2], [4.6, 4, 1.5], [6, 5, 1.1]]) put(g, new BoxGeometry(sz, sz, sz), ice, x, sz / 2, z)
  solidCylinder(2.6, 2, 184, 8)
  spoutPost(g, 'water', -7, 0, -Math.PI / 2)
  return {
    group: g,
    spot: new Vector3(177, 1.1, 8),
    kind: 'refill',
    refill: 'water',
    setSold() {},
    update(dt, t) {
      drill.rotation.y = t * 4
    },
  }
}

// The Robot Yard (south): charging pads and the terminal that sells robot slots.
export function buildRobotYard(root) {
  const g = new Group()
  g.position.set(16, 0, 136)
  root.add(g)
  for (let k = 0; k < 6; k++) {
    const x = -20 + k * 8
    put(g, new CylinderGeometry(1.6, 1.8, 0.2, 24), M(PAL.grey), x, 0.1, 4)
    put(g, new TorusGeometry(1.4, 0.06, 6, 30), glowMat('#57f0b0', 2), x, 0.22, 4, { cast: false }).rotation.x = Math.PI / 2
  }
  put(g, new BoxGeometry(8, 3.4, 4), M(PAL.white), 0, 1.7, 10)
  put(g, new BoxGeometry(8.4, 0.3, 4.4), M(PAL.orange), 0, 3.5, 10)
  solidBox(4, 1.7, 2, 16, 1.7, 146)
  const term = terminal(g, 'SLOTS', ICONS.wrench, 0, -2, Math.PI)
  solidBox(0.75, 1.2, 0.5, 16, 1.2, 134)
  return {
    group: g,
    spot: term.spot.clone().add(g.position),
    kind: 'terminal',
    terminal: 'slots',
    setSold() {},
    update(dt, t) {
      term.glow.material.color.setScalar(1.5 + Math.sin(t * 3) * 0.8)
    },
  }
}

// --- Stage stations (economy.js STATIONS), on the pad's corners -------------------------------------
// The terminal the host builds a station at (shown once the ring before it has grown).
export function buildStationTerminal(root, word = 'STATION') {
  const term = terminal(root, word, ICONS.wrench, 5.6, 5.4, -Math.PI / 2 - 0.5)
  solidBox(0.75, 1.2, 0.6, 5.6, 1.2, 5.4)
  return {
    group: term.group,
    spot: term.spot,
    update(dt, t) {
      term.glow.material.color.setScalar(1.5 + Math.sin(t * 3) * 0.8)
    },
  }
}
// The Atmosphere Processor: a tall white stack breathing pink air into the sky.
export function buildAtmosphereTower(root) {
  const g = new Group()
  g.position.set(6, 0, -5.4)
  root.add(g)
  put(g, new CylinderGeometry(1.6, 2, 1, 24), M(PAL.grey, { metalness: 0.4 }), 0, 0.5, 0)
  put(g, new CylinderGeometry(0.9, 1.3, 13, 24), M(PAL.white, { roughness: 0.4 }), 0, 7.5, 0)
  const rings = []
  for (const y of [4, 8, 12]) rings.push(live(put(g, new TorusGeometry(1.25, 0.12, 8, 30), glowMat('#ff8fb0', 2.4), 0, y, 0, { cast: false })))
  for (const r of rings) r.rotation.x = Math.PI / 2
  put(g, new CylinderGeometry(1.2, 0.9, 1, 24), M(PAL.orange), 0, 14.5, 0)
  solidCylinder(1.5, 14, 6, -5.4)
  return {
    group: g,
    update(dt, t) {
      rings.forEach((r, k) => r.scale.setScalar(1 + 0.08 * Math.sin(t * 2.4 - k)))
    },
  }
}

// --- Rings 3-5 -------------------------------------------------------------------------------------------
// An outpost: a small hab with the area's name, and a refill spout at the area's centre (the game
// server's MARS_REFILLS put it there too), facing the pad.
export function outpostFor(def) {
  return baked((root) => {
    const [x0, x1, z0, z1] = def.sq
    const cx = ((x0 + x1) / 2) * 16
    const cz = ((z0 + z1) / 2) * 16
    const g = new Group()
    g.position.set(cx, 0, cz)
    root.add(g)
    const toPad = Math.atan2(-cx, -cz)
    const side = new Vector3(Math.cos(toPad), 0, -Math.sin(toPad)).multiplyScalar(5)
    const hab = new Group()
    hab.position.copy(side)
    hab.rotation.y = toPad
    g.add(hab)
    const accent = def.reward.refill === 'soil' ? '#ff8a2e' : '#3fb6ff'
    put(hab, new CylinderGeometry(2.6, 2.8, 2.6, 18), M(PAL.white), 0, 1.3, 0)
    put(hab, new SphereGeometry(2.6, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), M(PAL.white, { roughness: 0.5 }), 0, 2.6, 0)
    put(hab, new CylinderGeometry(2.85, 2.85, 0.3, 18), M(accent), 0, 2.4, 0)
    put(hab, new BoxGeometry(1.2, 1.8, 0.3), insideMat(), 0, 0.9, 2.6, { cast: false })
    const sign = signBoard(def.name.toUpperCase(), 3.4, 0.7, { icon: def.reward.refill === 'soil' ? ICONS.soil : ICONS.drop, color: accent })
    sign.mesh.position.set(0, 3.6, 2.2)
    hab.add(sign.mesh)
    solidCylinder(2.8, 3.5, cx + side.x, cz + side.z)
    spoutPost(g, def.reward.refill, 0, 0, toPad)
    const door = new Vector3(cx + side.x + Math.sin(toPad) * 3.3, 1.4, cz + side.z + Math.cos(toPad) * 3.3)
    // shopSpot: the hab's door, where its machines are sold (the area's reward.shop).
    return { group: g, spot: new Vector3(cx, 1.1, cz), shopSpot: def.reward.shop ? door : null, kind: 'refill', refill: def.reward.refill, setSold() {}, update() {} }
  })
}

// The Terraform Tower (Ring 5): the tallest thing on Mars; its terminal lights the Ignition.
export function buildTerraformTower(root) {
  const cx = ((6 + 17) / 2) * 16
  const cz = ((15 + 18) / 2) * 16
  const g = new Group()
  g.position.set(cx, 0, cz)
  root.add(g)
  put(g, new CylinderGeometry(6, 7, 2, 32), M(PAL.grey, { metalness: 0.4 }), 0, 1, 0)
  put(g, new CylinderGeometry(2.4, 4.2, 34, 32), M(PAL.white, { roughness: 0.35 }), 0, 19, 0)
  const rings = []
  for (const y of [8, 16, 24, 32]) rings.push(live(put(g, new TorusGeometry(3.4 - y * 0.03, 0.22, 8, 40), glowMat('#57c8ff', 2.4), 0, y, 0, { cast: false })))
  for (const r of rings) r.rotation.x = Math.PI / 2
  const crown = live(put(g, new SphereGeometry(2.6, 24, 16), glowMat('#9fe8ff', 2.2), 0, 37, 0, { cast: false }))
  solidCylinder(4.4, 34, cx, cz)
  const toPad = Math.atan2(-cx, -cz)
  const term = terminal(g, 'IGNITION', ICONS.wrench, Math.sin(toPad) * 9, Math.cos(toPad) * 9, toPad)
  solidBox(0.75, 1.2, 0.6, cx + Math.sin(toPad) * 9, 1.2, cz + Math.cos(toPad) * 9)
  return {
    group: g,
    spot: term.spot.clone().add(g.position),
    kind: 'terminal',
    terminal: 'ignition',
    setSold() {},
    update(dt, t) {
      term.glow.material.color.setScalar(1.5 + Math.sin(t * 3) * 0.8)
      rings.forEach((r, k) => r.scale.setScalar(1 + 0.06 * Math.sin(t * 2 - k)))
      crown.scale.setScalar(1 + 0.05 * Math.sin(t * 1.3))
    },
  }
}

// A stage station's tower on the pad: a white stack with glowing rings in its colour.
export function buildStationTower(root, { x, z, color }) {
  const g = new Group()
  g.position.set(x, 0, z)
  root.add(g)
  put(g, new CylinderGeometry(1.4, 1.8, 0.9, 24), M(PAL.grey, { metalness: 0.4 }), 0, 0.45, 0)
  put(g, new CylinderGeometry(0.8, 1.15, 11, 24), M(PAL.white, { roughness: 0.4 }), 0, 6.3, 0)
  const rings = []
  for (const y of [3.5, 7, 10.5]) rings.push(live(put(g, new TorusGeometry(1.1, 0.11, 8, 30), glowMat(color, 2.4), 0, y, 0, { cast: false })))
  for (const r of rings) r.rotation.x = Math.PI / 2
  put(g, new CylinderGeometry(1.05, 0.8, 0.9, 24), M(PAL.orange), 0, 12.2, 0)
  solidCylinder(1.3, 12, x, z)
  return {
    group: g,
    update(dt, t) {
      rings.forEach((r, k) => r.scale.setScalar(1 + 0.08 * Math.sin(t * 2.4 - k)))
    },
  }
}

const baked = (fn) => (root) => {
  const b = fn(root)
  bakeStatic(b.group)
  return b
}
export const BUILDINGS = {
  upgrade: baked(buildUpgradeStation),
  water: baked(buildWaterModules),
  workshop: baked(buildSoilWorkshop),
  tank: baked(buildWaterTank),
  lab: baked(buildLabDome),
  pump: baked(buildPumpHouse),
  greenhouse: baked(buildGreenhouse),
  solar: baked(buildSolarFarm),
  garage: baked(buildGarage),
  compost: baked(buildCompostWorks),
  iceWell: baked(buildIceWell),
  robotYard: baked(buildRobotYard),
  terraformTower: baked(buildTerraformTower),
}
