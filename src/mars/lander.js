import {
  BoxGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  RingGeometry,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { MARS } from '../config.js'
import { paintConcrete, paintSoil, ICONS } from './paint.js'
import { M, PAL, bakeStatic, glowMat, insideMat, live, put, signBoard, solidBox, solidCylinder } from './kit.js'
import { buildTool } from './models.js'

// The landing pad and the rocket ("the shuttle") in the middle of the base:
//  - a speckled concrete pad, one square, with an orange ring round the rocket
//  - white body with orange bands, portholes, fins, four sprung legs, nose + beacon
//  - the service ring at its foot: the SOIL hopper and WATER tank on top, the
//    two dispensers (spout + tray) facing west toward the Tool bay
//  - a door on the west face that opens (step 3) on a little shop: the Duckbill
//    on a lit shelf with its price sign.
// Local metres, pad centre at the origin. Interaction points come back in `spots`.
const BODY_R = 2.2
const BASE_R = 2.75

export function buildLander(root, { marsName = 'Mars-1' } = {}) {
  const S = MARS.square
  const g = new Group()
  root.add(g)

  // --- Pad ------------------------------------------------------------------------------
  const concrete = paintConcrete()
  concrete.repeat.set(3, 3)
  const pad = put(g, new BoxGeometry(S, 0.14, S), M('#cfc6bb', { map: concrete, roughness: 0.92 }), 0, -0.03, 0, { cast: false })
  pad.receiveShadow = true
  solidBox(S / 2, 0.07, S / 2, 0, -0.03, 0)
  const ring = put(g, new RingGeometry(5.0, 5.4, 64), M(PAL.orange, { roughness: 0.6, emissive: PAL.orange, emissiveIntensity: 0.15 }), 0, 0.045, 0, { cast: false })
  ring.rotation.x = -Math.PI / 2

  // --- Service ring (base module) --------------------------------------------------------------
  const white = M(PAL.white, { roughness: 0.48 })
  const orange = M(PAL.orange, { roughness: 0.45 })
  const dark = M(PAL.dark, { roughness: 0.6 })
  const grey = M(PAL.grey, { roughness: 0.45, metalness: 0.4 })
  put(g, new CylinderGeometry(BASE_R + 0.18, BASE_R + 0.25, 0.22, 48), grey, 0, 0.5, 0)
  put(g, new CylinderGeometry(BASE_R, BASE_R, 1.35, 48), white, 0, 1.28, 0)
  put(g, new CylinderGeometry(BASE_R + 0.03, BASE_R + 0.03, 0.12, 48), orange, 0, 1.98, 0)
  put(g, new CylinderGeometry(BASE_R + 0.06, BASE_R + 0.06, 0.06, 48), white, 0, 2.06, 0)
  // Under-skirt and engine bell between the legs.
  put(g, new CylinderGeometry(1.2, 2.0, 0.5, 32, 1, true), dark, 0, 0.2, 0)
  solidCylinder(BASE_R + 0.2, 2.1, 0, 0)

  // Dispensers on the west face (-X): soil at z = -0.95, water at z = +0.95.
  const spots = {}
  const face = (z) => -Math.sqrt(BASE_R * BASE_R - z * z)
  function dispenser(z, kind) {
    const x = face(z)
    const d = new Group()
    d.position.set(x - 0.02, 0, z)
    g.add(d)
    const sign = signBoard(kind === 'soil' ? 'SOIL' : 'WATER', 0.86, 0.34, { icon: kind === 'soil' ? ICONS.soil : ICONS.drop, color: kind === 'soil' ? '#ff7a2a' : '#4fb2ff' })
    sign.mesh.position.set(-0.085, 1.62, 0)
    sign.mesh.rotation.y = -Math.PI / 2
    d.add(sign.mesh)
    put(d, new BoxGeometry(0.1, 0.42, 0.95), dark, -0.02, 1.62, 0)
    // Spout: grey box with a down nozzle and a glowing lip.
    put(d, new BoxGeometry(0.34, 0.24, 0.34), grey, -0.17, 1.18, 0)
    put(d, new BoxGeometry(0.16, 0.18, 0.16), dark, -0.26, 1.0, 0)
    put(d, new BoxGeometry(0.2, 0.04, 0.2), glowMat(kind === 'soil' ? '#ff8a2e' : '#3fb6ff', 1.6), -0.26, 0.9, 0, { cast: false })
    // Drip tray.
    put(d, new BoxGeometry(0.5, 0.08, 0.6), dark, -0.25, 0.66, 0)
    spots[kind] = new Vector3(x - 0.35, 1.05, z)
    return d
  }
  const soilDisp = dispenser(-0.95, 'soil')
  const waterDisp = dispenser(0.95, 'water')
  // A vertical pipe between them.
  put(g, new CylinderGeometry(0.06, 0.06, 1.3, 10), grey, face(0) - 0.05, 1.3, 0)

  // --- Soil hopper + water tank on the deck (y 2.1) ---------------------------------------------
  const soilTex = paintSoil(256)
  soilTex.repeat.set(1.5, 1.5)
  const hopper = new Group()
  hopper.position.set(-2.0, 2.1, -1.05)
  hopper.scale.setScalar(1.35)
  g.add(hopper)
  const funnel = new CylinderGeometry(0.62, 0.36, 0.7, 4, 1, true)
  funnel.rotateY(Math.PI / 4)
  put(hopper, funnel, M('#6d665e', { roughness: 0.8, side: 2 }), 0, 0.3, 0)
  const soilTop = put(hopper, new PlaneGeometry(0.84, 0.84), M('#4a3a30', { map: soilTex, roughness: 1 }), 0, 0.56, 0)
  soilTop.rotation.x = -Math.PI / 2
  for (const [x, z, w, d] of [[0, -0.44, 0.98, 0.08], [0, 0.44, 0.98, 0.08], [-0.44, 0, 0.08, 0.98], [0.44, 0, 0.08, 0.98]]) put(hopper, new BoxGeometry(w, 0.08, d), orange, x, 0.66, z)
  const lever = live(new Group())
  lever.position.set(0.2, 0.7, 0)
  hopper.add(lever)
  put(lever, new BoxGeometry(0.1, 0.5, 0.1), dark, 0, 0.25, 0)
  put(lever, new BoxGeometry(0.4, 0.09, 0.1), dark, -0.15, 0.5, 0)

  const tank = new Group()
  tank.position.set(-1.9, 2.1, 1.12)
  tank.scale.setScalar(1.25)
  g.add(tank)
  put(tank, new CylinderGeometry(0.66, 0.6, 0.12, 32), M(PAL.blue, { roughness: 0.3 }), 0, 0.06, 0)
  const waterBody = live(put(tank, new CylinderGeometry(0.56, 0.56, 0.42, 32), M('#3ea5ee', { roughness: 0.1, transparent: true, opacity: 0.85 }), 0, 0.33, 0))
  const glass = put(tank, new CylinderGeometry(0.62, 0.62, 0.62, 32, 1, true), new MeshPhysicalMaterial({ color: '#dff2ff', roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false }), 0, 0.43, 0, { cast: false })
  glass.renderOrder = 2
  put(tank, new CylinderGeometry(0.67, 0.67, 0.08, 32), M(PAL.blue, { roughness: 0.3 }), 0, 0.72, 0)
  put(tank, new CylinderGeometry(0.62, 0.66, 0.08, 32), white, 0, 0.8, 0)
  const tLever = live(new Group())
  tLever.position.set(0.15, 0.84, 0)
  tank.add(tLever)
  put(tLever, new BoxGeometry(0.09, 0.28, 0.09), dark, 0, 0.14, 0)
  put(tLever, new BoxGeometry(0.36, 0.08, 0.09), dark, -0.13, 0.28, 0)
  // Hose from tank to the water dispenser.
  put(g, new TorusGeometry(0.5, 0.035, 6, 20, Math.PI), dark, -2.3, 1.9, 0).rotation.y = Math.PI / 2

  // --- Body (with a doorway cut into its west face between y 2.3 and 5.9) ---------------------------------
  const Y0 = 2.1
  const DOOR_Y0 = 2.35
  const DOOR_Y1 = 5.75
  const GAP = 0.52 // half-angle of the doorway, radians
  put(g, new CylinderGeometry(BODY_R, BODY_R, DOOR_Y0 - Y0, 48), white, 0, (Y0 + DOOR_Y0) / 2, 0)
  // thetaStart is measured from +Z toward +X; west (-X) is 3PI/2.
  put(g, new CylinderGeometry(BODY_R, BODY_R, DOOR_Y1 - DOOR_Y0, 48, 1, true, (3 * Math.PI) / 2 + GAP, Math.PI * 2 - GAP * 2), M(PAL.white, { roughness: 0.48, side: 2 }), 0, (DOOR_Y0 + DOOR_Y1) / 2, 0)
  put(g, new CylinderGeometry(BODY_R, BODY_R, 8.8 - DOOR_Y1, 48), white, 0, (DOOR_Y1 + 8.8) / 2, 0)
  // Panel seams and bands.
  for (const y of [3.4, 7.1]) put(g, new TorusGeometry(BODY_R + 0.005, 0.015, 4, 64), M('#cfc6ba'), 0, y, 0).rotation.x = Math.PI / 2
  put(g, new CylinderGeometry(BODY_R + 0.04, BODY_R + 0.04, 0.42, 48), orange, 0, 7.6, 0)
  put(g, new CylinderGeometry(BODY_R + 0.06, BODY_R + 0.06, 0.08, 48), M('#d9cfc3'), 0, 8.82, 0)
  // Nose: a lathed ogive with an orange tip, an antenna and a beacon.
  const ogive = []
  for (let i = 0; i <= 16; i++) {
    const t = i / 16
    ogive.push(new Vector2(BODY_R * Math.cos((t * Math.PI) / 2) ** 0.85, t * 3.6))
  }
  put(g, new LatheGeometry(ogive, 48), white, 0, 8.84, 0)
  const tip = []
  for (let i = 0; i <= 8; i++) {
    const t = i / 8
    tip.push(new Vector2(0.62 * Math.cos((t * Math.PI) / 2), t * 0.55))
  }
  put(g, new LatheGeometry(tip, 32), orange, 0, 11.92, 0)
  put(g, new CylinderGeometry(0.025, 0.035, 1.1, 8), grey, 0, 12.9, 0)
  const beacon = live(put(g, new SphereGeometry(0.11, 14, 10), glowMat('#ff8a1c', 3), 0, 13.5, 0, { cast: false }))
  // Portholes (dark glass in white rims) on north/south, round hatch light at the top.
  for (const a of [Math.PI * 0.5 + 0.35, Math.PI * 1.5 - 0.1, Math.PI * 0.95]) {
    const ph = new Group()
    ph.position.set(Math.sin(a) * (BODY_R + 0.01), 8.1, Math.cos(a) * (BODY_R + 0.01))
    ph.rotation.y = a
    g.add(ph)
    put(ph, new CylinderGeometry(0.2, 0.2, 0.08, 20), M('#d8d0c4'), 0, 0, 0).rotation.x = Math.PI / 2
    put(ph, new CylinderGeometry(0.15, 0.15, 0.1, 20), M('#3a3f4a', { roughness: 0.15, metalness: 0.4 }), 0, 0, 0.01).rotation.x = Math.PI / 2
  }
  // The planet's name on the body (orange on a light plate).
  const plate = signBoard(marsName, 1.4, 0.42, { bg: '#f6ede2', color: '#ef7a1e' })
  plate.mesh.position.set(Math.sin(2.4) * (BODY_R + 0.03), 7.6, Math.cos(2.4) * (BODY_R + 0.03))
  plate.mesh.rotation.y = 2.4
  g.add(plate.mesh)
  const plate2 = signBoard(marsName, 1.4, 0.42, { bg: '#f6ede2', color: '#ef7a1e' })
  plate2.mesh.position.set(Math.sin(-2.0) * (BODY_R + 0.03), 7.6, Math.cos(-2.0) * (BODY_R + 0.03))
  plate2.mesh.rotation.y = -2.0
  g.add(plate2.mesh)

  // --- Fins (four, on the diagonals) -----------------------------------------------------------
  const finShape = new Shape()
  finShape.moveTo(0, 0)
  finShape.lineTo(1.25, -0.2)
  finShape.lineTo(1.25, 0.5)
  finShape.lineTo(0, 3.1)
  finShape.lineTo(0, 0)
  const finGeo = new ExtrudeGeometry(finShape, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1 })
  finGeo.translate(0, 0, -0.06)
  for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    const fin = put(g, finGeo, orange, Math.sin(a) * (BODY_R - 0.05), 2.25, Math.cos(a) * (BODY_R - 0.05))
    fin.rotation.y = a - Math.PI / 2
  }

  // --- Legs ---------------------------------------------------------------------------------------
  const legTop = new Vector3()
  const legFoot = new Vector3()
  const up = new Vector3(0, 1, 0)
  for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    legTop.set(Math.sin(a) * 2.6, 2.6, Math.cos(a) * 2.6)
    legFoot.set(Math.sin(a) * 4.6, 0.3, Math.cos(a) * 4.6)
    const dir = legFoot.clone().sub(legTop)
    const len = dir.length()
    dir.normalize()
    const leg = new Group()
    leg.position.copy(legTop)
    leg.quaternion.setFromUnitVectors(up.clone().negate(), dir)
    g.add(leg)
    put(leg, new CylinderGeometry(0.17, 0.17, len * 0.42, 14), M(PAL.white), 0, -len * 0.21, 0)
    put(leg, new CylinderGeometry(0.19, 0.19, 0.12, 14), orange, 0, -len * 0.4, 0)
    put(leg, new CylinderGeometry(0.1, 0.1, len * 0.62, 10), grey, 0, -len * 0.7, 0)
    // Strut from the base ring.
    const strut = new Group()
    const s0 = new Vector3(Math.sin(a) * (BASE_R - 0.1), 0.7, Math.cos(a) * (BASE_R - 0.1))
    const s1 = legTop.clone().lerp(legFoot, 0.55)
    const sd = s1.clone().sub(s0)
    strut.position.copy(s0)
    strut.quaternion.setFromUnitVectors(up, sd.clone().normalize())
    g.add(strut)
    put(strut, new CylinderGeometry(0.06, 0.06, sd.length(), 8), grey, 0, sd.length() / 2, 0)
    put(g, new CylinderGeometry(0.62, 0.72, 0.2, 24), M(PAL.dark), legFoot.x, 0.14, legFoot.z)
    put(g, new SphereGeometry(0.16, 10, 8), grey, legFoot.x, 0.3, legFoot.z)
    solidCylinder(0.7, 0.5, legFoot.x, legFoot.z)
  }

  // --- The door shop (west face, step 3) --------------------------------------------------------
  const doorW = Math.sin(GAP) * BODY_R * 2 // chord width
  const chordX = -Math.cos(GAP) * BODY_R
  const shop = new Group()
  shop.position.set(chordX, 0, 0)
  g.add(shop)
  const h = DOOR_Y1 - DOOR_Y0
  // Recess: a dark box seen from inside, plus a lit back wall.
  put(shop, new BoxGeometry(1.25, h, doorW), insideMat(), 0.62, (DOOR_Y0 + DOOR_Y1) / 2, 0, { cast: false })
  put(shop, new PlaneGeometry(doorW * 0.9, 0.06), glowMat('#fff2d8', 2.4), 0.3, DOOR_Y1 - 0.22, 0, { cast: false }).rotation.y = Math.PI / 2
  put(shop, new BoxGeometry(0.8, 0.07, doorW - 0.1), white, 0.4, 3.9, 0)
  put(shop, new BoxGeometry(0.82, 0.04, doorW - 0.08), orange, 0.38, 3.86, 0)
  put(shop, new CylinderGeometry(0.25, 0.3, 0.12, 24), white, 0.5, 3.99, 0)
  // Frame around the doorway.
  for (const [y, hh] of [[DOOR_Y0 - 0.06, 0.14], [DOOR_Y1 + 0.06, 0.14]]) put(shop, new BoxGeometry(0.2, hh, doorW + 0.3), orange, -0.06, y, 0)
  for (const z of [-doorW / 2 - 0.08, doorW / 2 + 0.08]) put(shop, new BoxGeometry(0.2, h + 0.26, 0.16), orange, -0.06, (DOOR_Y0 + DOOR_Y1) / 2, z)
  // Price sign under the shelf (white card, black name, green price).
  const priceSign = signBoard('Duckbill', 1.3, 0.62, { bg: '#f7f3ec', color: '#151515', sub: '$10', subColor: '#25b14b' })
  priceSign.mesh.position.set(-0.02, 2.95, 0)
  priceSign.mesh.rotation.y = -Math.PI / 2
  shop.add(priceSign.mesh)
  // The displayed tool, turning slowly.
  const display = live(new Group())
  display.position.set(0.45, 4.05, 0)
  shop.add(display)
  const duck = buildTool('duckbill')
  duck.setFill(0.7)
  duck.root.scale.setScalar(2.2)
  display.add(duck.root)
  // The door: hinged on its south edge, opens outward and swings left.
  const hinge = live(new Group())
  hinge.position.set(-0.1, DOOR_Y0, -doorW / 2 - 0.02)
  shop.add(hinge)
  const doorPanel = put(hinge, new BoxGeometry(0.1, h, doorW), M(PAL.shell, { roughness: 0.5 }), -0.02, h / 2, doorW / 2)
  put(hinge, new BoxGeometry(0.12, h - 0.4, doorW - 0.3), M('#e8dfd2'), -0.04, h / 2, doorW / 2)
  spots.shop = new Vector3(chordX - 0.2, 3.6, 0)

  // Collider for the rocket body above the base ring (stops jumping into it).
  solidCylinder(BODY_R + 0.05, 7, 0, 0, 2.1)

  bakeStatic(g)

  let doorOpen = 0
  let doorTarget = 0
  let t = 0
  return {
    group: g,
    spots,
    hopperLever: lever,
    tankLever: tLever,
    waterBody,
    priceSign,
    display,
    beacon,
    setDoor(open, instant = false) {
      doorTarget = open ? 1 : 0
      if (instant) doorOpen = doorTarget
    },
    get doorOpen() {
      return doorOpen
    },
    setSoldOut(sold) {
      priceSign.redraw('Duckbill', sold ? 'EQUIPPED' : '$10', sold ? '#25b14b' : '#25b14b')
    },
    update(dt, time) {
      t += dt
      doorOpen += (doorTarget - doorOpen) * (1 - Math.exp(-3 * dt))
      const e = doorOpen
      hinge.rotation.y = -e * 1.85
      doorPanel.visible = true
      display.rotation.y = time * 0.6
      display.position.y = 4.05 + Math.sin(time * 1.6) * 0.04
      beacon.scale.setScalar(0.8 + 0.5 * (Math.sin(time * 3) * 0.5 + 0.5))
      lever.rotation.z *= Math.exp(-6 * dt)
      tLever.rotation.z *= Math.exp(-6 * dt)
    },
    // A little kick on the hopper / tank lever when refilling.
    pull(kind) {
      if (kind === 'soil') lever.rotation.z = -0.7
      else tLever.rotation.z = -0.7
    },
  }
}
