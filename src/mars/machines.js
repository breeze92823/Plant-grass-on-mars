import { BoxGeometry, CylinderGeometry, Group, SphereGeometry, TorusGeometry } from 'three'
import { M, PAL, glowMat, put } from './kit.js'

// The machines players own (economy.js VEHICLES, ROBOTS), as small procedural models. Each builder
// returns { root, update(dt, t, state) }; root sits at its feet, facing +Z.

// The Dust Scooter: a low deck on two fat wheels, a handlebar, a spare tank on the back.
export function buildScooter(color = PAL.orange) {
  const root = new Group()
  const body = new Group()
  root.add(body)
  put(body, new BoxGeometry(0.62, 0.12, 1.5), M(color), 0, 0.34, 0)
  put(body, new BoxGeometry(0.66, 0.05, 1.56), M(PAL.dark), 0, 0.27, 0)
  const wheels = []
  for (const z of [-0.62, 0.62]) {
    const w = put(body, new TorusGeometry(0.2, 0.09, 8, 18), M(PAL.dark, { roughness: 0.9 }), 0, 0.29, z)
    w.rotation.y = Math.PI / 2
    put(body, new CylinderGeometry(0.11, 0.11, 0.14, 12), M(PAL.grey), 0, 0.29, z).rotation.z = Math.PI / 2
    wheels.push(w)
  }
  // Stem and handlebar at the front.
  const stem = put(body, new CylinderGeometry(0.045, 0.045, 0.95, 8), M(PAL.grey, { metalness: 0.4 }), 0, 0.82, 0.62)
  stem.rotation.x = -0.18
  put(body, new CylinderGeometry(0.035, 0.035, 0.7, 8), M(PAL.dark), 0, 1.27, 0.7).rotation.z = Math.PI / 2
  put(body, new SphereGeometry(0.06, 8, 6), glowMat('#fff2c8', 3), 0, 1.12, 0.8, { cast: false })
  // The spare tank.
  put(body, new CylinderGeometry(0.17, 0.17, 0.46, 14), M(PAL.white), 0, 0.6, -0.55).rotation.z = Math.PI / 2
  put(body, new CylinderGeometry(0.18, 0.18, 0.06, 14), M(color), 0, 0.6, -0.55).rotation.z = Math.PI / 2
  return {
    root,
    update(dt, t, speed = 0) {
      for (const w of wheels) w.rotation.x += (speed / 0.29) * dt
      body.position.y = Math.sin(t * 9) * 0.008 * Math.min(1, speed)
    },
  }
}

// The Sprout Bot: a hovering dome with a water nozzle; a band in its owner's colour.
export function buildSproutBot(color = '#57f0b0') {
  const root = new Group()
  const body = new Group()
  root.add(body)
  put(body, new SphereGeometry(0.42, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), M(PAL.white, { roughness: 0.4 }), 0, 0.55, 0)
  put(body, new CylinderGeometry(0.43, 0.36, 0.2, 20), M(PAL.grey), 0, 0.46, 0)
  put(body, new CylinderGeometry(0.44, 0.44, 0.07, 20), M(color), 0, 0.58, 0)
  // Eyes on the front, a nozzle under the chin, the hover glow under it all.
  for (const x of [-0.13, 0.13]) put(body, new SphereGeometry(0.06, 8, 6), glowMat('#9fe8ff', 2.6), x, 0.72, 0.34, { cast: false })
  const nozzle = put(body, new CylinderGeometry(0.05, 0.08, 0.22, 10), M(PAL.blue), 0, 0.36, 0.3)
  nozzle.rotation.x = 0.9
  put(body, new CylinderGeometry(0.3, 0.3, 0.02, 20), glowMat('#57f0b0', 2), 0, 0.3, 0, { cast: false })
  return {
    root,
    nozzle: { x: 0, y: 0.3, z: 0.42 },
    update(dt, t, pouring = false) {
      body.position.y = 0.15 + Math.sin(t * 2.6 + root.id) * 0.06
      body.rotation.z = Math.sin(t * 1.7 + root.id) * 0.05
    },
  }
}

// Wheels: a dark tyre with a grey hub, its axle along X, at (x, y, z) of `parent`.
function wheel(parent, r, w, x, y, z) {
  const tyre = put(parent, new CylinderGeometry(r, r, w, 18), M(PAL.dark, { roughness: 0.9 }), x, y, z)
  tyre.rotation.z = Math.PI / 2
  put(parent, new CylinderGeometry(r * 0.5, r * 0.5, w + 0.02, 12), M(PAL.grey), x, y, z).rotation.z = Math.PI / 2
  return tyre
}

// Every vehicle (economy.js VEHICLES) by id: { root, update(dt, t, speed) }, root at the rider's
// feet, facing +Z.
export function buildVehicle(id) {
  if (id === 'scooter' || !id) return buildScooter()
  const root = new Group()
  const body = new Group()
  root.add(body)
  const wheels = []
  let hover = 0
  if (id === 'hauler') {
    // A boxy truck: cab in front, a tipper of soil behind.
    put(body, new BoxGeometry(1.6, 0.3, 3.2), M(PAL.grey, { metalness: 0.3 }), 0, 0.55, 0)
    put(body, new BoxGeometry(1.5, 0.9, 1), M(PAL.orange), 0, 1.15, 1.05)
    put(body, new BoxGeometry(1.3, 0.4, 0.05), M('#2f3a4a', { roughness: 0.2 }), 0, 1.35, 1.56)
    put(body, new BoxGeometry(1.6, 0.8, 1.9), M(PAL.white), 0, 1.1, -0.6)
    put(body, new BoxGeometry(1.4, 0.2, 1.7), M('#4a2e1d', { roughness: 1 }), 0, 1.5, -0.6)
    for (const x of [-0.85, 0.85]) for (const z of [-1.1, 1.1]) wheels.push(wheel(body, 0.38, 0.28, x, 0.38, z))
  } else if (id === 'tractor') {
    // Big back wheels, a cab, the spreader bar behind.
    put(body, new BoxGeometry(1.1, 0.6, 2.4), M('#e2b43a'), 0, 0.9, 0.2)
    put(body, new BoxGeometry(1, 0.9, 0.9), M(PAL.white), 0, 1.6, -0.2)
    wheels.push(wheel(body, 0.75, 0.45, -0.85, 0.75, -0.5), wheel(body, 0.75, 0.45, 0.85, 0.75, -0.5))
    wheels.push(wheel(body, 0.42, 0.3, -0.7, 0.42, 1.1), wheel(body, 0.42, 0.3, 0.7, 0.42, 1.1))
    put(body, new BoxGeometry(6, 0.18, 0.3), M(PAL.orange), 0, 0.5, -1.55)
    for (let k = -2; k <= 2; k++) put(body, new CylinderGeometry(0.08, 0.12, 0.4, 8), M(PAL.dark), k * 1.2, 0.25, -1.55)
  } else if (id === 'rover') {
    // Six wheels, a long white body, a sprinkler mast.
    put(body, new BoxGeometry(1.7, 0.5, 3.4), M(PAL.white), 0, 0.95, 0)
    put(body, new BoxGeometry(1.2, 0.5, 1.2), M(PAL.blue), 0, 1.45, 0.8)
    for (const x of [-0.95, 0.95]) for (const z of [-1.2, 0, 1.2]) wheels.push(wheel(body, 0.42, 0.3, x, 0.42, z))
    put(body, new CylinderGeometry(0.08, 0.08, 1.4, 8), M(PAL.grey), 0, 1.9, -1.1)
    put(body, new BoxGeometry(8, 0.1, 0.12), M(PAL.blue), 0, 2.55, -1.1)
  } else if (id === 'hover') {
    // A disc that hovers, glowing underneath.
    hover = 0.6
    put(body, new CylinderGeometry(1.5, 1.8, 0.4, 28), M(PAL.white, { roughness: 0.4 }), 0, 0.5, 0)
    put(body, new CylinderGeometry(1.82, 1.82, 0.1, 28), M('#57f0b0'), 0, 0.3, 0)
    put(body, new SphereGeometry(0.9, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), M('#cfeaff', { roughness: 0.1, transparent: true, opacity: 0.5 }), 0, 0.7, 0.2)
    put(body, new CylinderGeometry(1.2, 1.2, 0.04, 28), glowMat('#57f0b0', 2.4), 0, 0.26, 0, { cast: false })
  } else if (id === 'crawler') {
    // A huge tracked platform with a 14 m spray boom.
    put(body, new BoxGeometry(3.6, 0.9, 5), M(PAL.white), 0, 1.3, 0)
    for (const x of [-2, 2]) put(body, new BoxGeometry(0.8, 1, 5.4), M(PAL.dark, { roughness: 0.9 }), x, 0.5, 0)
    put(body, new BoxGeometry(2, 1.2, 1.6), M(PAL.orange), 0, 2.35, 1.2)
    put(body, new BoxGeometry(14, 0.2, 0.3), M(PAL.grey, { metalness: 0.4 }), 0, 1.1, -2.8)
    for (let k = -3; k <= 3; k++) put(body, new CylinderGeometry(0.1, 0.16, 0.5, 8), M(PAL.blue), k * 2, 0.8, -2.8)
  }
  return {
    root,
    update(dt, t, speed = 0) {
      for (const w of wheels) w.rotation.x += (speed / 0.5) * dt
      body.position.y = hover + (hover ? Math.sin(t * 2.2) * 0.08 : Math.sin(t * 9) * 0.006 * Math.min(1, speed))
    },
  }
}

// Every robot (economy.js ROBOTS) by kind, in its owner's colour: { root, update(dt, t, pouring) }.
export function buildRobot(kind, color) {
  if (kind === 'drones') {
    // A small quad that flies about 3 m up.
    const root = new Group()
    const body = new Group()
    root.add(body)
    put(body, new BoxGeometry(0.5, 0.14, 0.5), M(PAL.white), 0, 0, 0)
    put(body, new BoxGeometry(0.52, 0.05, 0.52), M(color), 0, 0.08, 0)
    const rotors = []
    for (const [x, z] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) rotors.push(put(body, new CylinderGeometry(0.2, 0.2, 0.02, 12), M(PAL.dark), x, 0.1, z))
    put(body, new CylinderGeometry(0.05, 0.08, 0.18, 8), M(PAL.blue), 0, -0.14, 0.1)
    return {
      root,
      update(dt, t) {
        body.position.y = 3 + Math.sin(t * 3 + root.id) * 0.25
        for (const r of rotors) r.rotation.y += dt * 40
      },
    }
  }
  if (kind === 'mech') {
    // A tall walker with two arms: a soil hopper and a water tank.
    const root = new Group()
    const body = new Group()
    root.add(body)
    for (const x of [-0.45, 0.45]) put(body, new BoxGeometry(0.3, 1.2, 0.4), M(PAL.grey, { metalness: 0.4 }), x, 0.6, 0)
    put(body, new BoxGeometry(1.4, 1, 1), M(PAL.white), 0, 1.7, 0)
    put(body, new BoxGeometry(1.42, 0.14, 1.02), M(color), 0, 1.95, 0)
    put(body, new BoxGeometry(0.6, 0.3, 0.1), glowMat('#9fe8ff', 2.4), 0, 1.75, 0.52, { cast: false })
    put(body, new CylinderGeometry(0.28, 0.2, 0.6, 12), M('#4a2e1d'), -0.95, 1.6, 0.2)
    put(body, new CylinderGeometry(0.28, 0.28, 0.6, 12), M(PAL.blue), 0.95, 1.6, 0.2)
    return {
      root,
      update(dt, t, pouring) {
        body.position.y = Math.abs(Math.sin(t * 4)) * (pouring ? 0 : 0.06)
      },
    }
  }
  const bot = buildSproutBot(color)
  if (kind === 'digger') {
    // The Sprout Bot's shell with a scoop in front instead of the nozzle.
    put(bot.root, new BoxGeometry(0.5, 0.08, 0.36), M('#8a5b3c'), 0, 0.35, 0.5)
  }
  return bot
}

// A steady colour per player, for their robots.
export function ownerColor(name) {
  let h = 0
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return `hsl(${h % 360}, 75%, 58%)`
}
