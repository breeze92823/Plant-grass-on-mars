import { DirectionalLight, Group, HemisphereLight, PerspectiveCamera, Scene, Vector3 } from 'three'
import { buildTool } from './models.js'

// First-person tools, drawn in their own little scene after the world (depth
// cleared) so they never clip into walls. The held tool sits bottom-right,
// bobs with the walk, lags the look a touch, tips forward while pouring and
// dips out / in when swapped. Its jar shows the real fill level.

// Where each tool sits in view space (metres in front of the eye), and how it tips to pour.
const HOLD = {
  canister: { pos: [0.44, -0.44, -1.08], rot: [0.05, -0.5, 0.05], tilt: [0.55, 0, 0.25], scale: 1 },
  duckbill: { pos: [0.42, -0.44, -1.15], rot: [0.32, -1.25, 0.05], tilt: [0.45, 0, 0.1], scale: 0.95 },
  dropper: { pos: [0.42, -0.44, -1.1], rot: [0.25, -1.2, 0.04], tilt: [0.45, 0, 0.1], scale: 0.95 },
  blaster: { pos: [0.3, -0.3, -0.62], rot: [0.08, 0.0, 0], tilt: [0.35, 0, 0], scale: 0.95 },
  can: { pos: [0.5, -0.52, -1.2], rot: [0.0, -0.35, 0.0], tilt: [0.3, 0, 0.42], scale: 0.85 },
  mister: { pos: [0.38, -0.44, -0.95], rot: [0.05, 0.05, 0], tilt: [0.25, 0, 0], scale: 1 },
  rainwand: { pos: [0.26, -0.34, -0.55], rot: [0.12, 0.05, 0], tilt: [0.3, 0, 0], scale: 1 },
  hydro: { pos: [0.28, -0.36, -0.6], rot: [0.1, 0.0, 0], tilt: [0.3, 0, 0], scale: 1 },
  mortar: { pos: [0.36, -0.44, -0.95], rot: [0.1, 0.0, 0], tilt: [0.25, 0, 0], scale: 0.85 },
  sprinkler: { pos: [0.32, -0.4, -0.85], rot: [0.1, 0.0, 0], tilt: [0.25, 0, 0], scale: 0.85 },
  mudcannon: { pos: [0.34, -0.4, -0.85], rot: [0.1, 0.0, 0], tilt: [0.3, 0, 0], scale: 0.85 },
  storm: { pos: [0.34, -0.42, -0.9], rot: [0.1, 0.0, 0], tilt: [0.3, 0, 0], scale: 0.85 },
  lance: { pos: [0.32, -0.4, -0.9], rot: [0.08, 0.0, 0], tilt: [0.2, 0, 0], scale: 0.8 },
}
// A tool with no pose of its own is held like the Blaster (never a broken frame).
const holdFor = (id) => HOLD[id] ?? HOLD.blaster

export function createViewmodel() {
  const scene = new Scene()
  const camera = new PerspectiveCamera(52, 1, 0.02, 10)
  scene.add(new HemisphereLight('#fff1e2', '#b0623a', 1.25))
  const key = new DirectionalLight('#ffe7cf', 2.0)
  key.position.set(1.5, 2, 1)
  scene.add(key)
  const rim = new DirectionalLight('#ffb27a', 0.8)
  rim.position.set(-2, 0.5, -1)
  scene.add(rim)

  const holder = new Group()
  scene.add(holder)
  const tools = {}
  let current = null
  let pending = null
  let swap = 0 // 0 = up, 1 = fully dipped
  let pour = 0
  let bobT = 0
  const lag = { x: 0, y: 0 }
  let kick = 0

  function get(id) {
    if (!tools[id]) {
      const t = buildTool(id)
      t.root.visible = false
      holder.add(t.root)
      tools[id] = t
    }
    return tools[id]
  }

  const nozzleWorld = new Vector3()
  const tmp = new Vector3()

  return {
    scene,
    camera,
    get current() {
      return current
    },
    // Swap to tool id (dips the old one out first).
    equip(id, instant = false) {
      if (current === id && !pending) return
      get(id)
      if (instant || !current) {
        if (current) tools[current].root.visible = false
        current = id
        tools[id].root.visible = true
        swap = instant ? 0 : 1
        pending = null
        return
      }
      pending = id
    },
    setFill(id, k) {
      get(id).setFill(k)
    },
    bump() {
      kick = 1
    },
    // speed: m/s on the ground; look: this frame's look delta (pixels); pouring: 0..1.
    update(dt, { speed, grounded, lookDx, lookDy, pouring, aspect, fov }) {
      if (camera.aspect !== aspect) {
        camera.aspect = aspect
        camera.updateProjectionMatrix()
      }
      camera.fov = Math.min(60, fov * 0.8)
      camera.updateProjectionMatrix()
      // Swap animation.
      if (pending) {
        swap = Math.min(1, swap + dt * 6)
        if (swap >= 1) {
          if (current) tools[current].root.visible = false
          current = pending
          pending = null
          tools[current].root.visible = true
        }
      } else swap = Math.max(0, swap - dt * 5)
      if (!current) return
      const h = holdFor(current)
      pour += ((pouring ? 1 : 0) - pour) * (1 - Math.exp(-10 * dt))
      bobT += dt * (grounded ? Math.min(speed, 8) * 1.4 : 0)
      const bob = grounded ? Math.min(1, speed / 6) : 0
      lag.x += (-lookDx * 0.0006 - lag.x) * (1 - Math.exp(-8 * dt))
      lag.y += (lookDy * 0.0006 - lag.y) * (1 - Math.exp(-8 * dt))
      kick *= Math.exp(-7 * dt)
      const t = tools[current].root
      const e = swap * swap * (3 - 2 * swap)
      // Narrow (portrait) screens: tuck the tool in and shrink it so it stays in view.
      const ax = Math.min(1, aspect / 1.5)
      const sz = 0.7 + 0.3 * ax
      t.position.set(
        h.pos[0] * ax + Math.sin(bobT) * 0.018 * bob + lag.x - pour * 0.03,
        h.pos[1] - Math.abs(Math.cos(bobT)) * 0.016 * bob + lag.y - e * 0.5 + pour * 0.04 + kick * 0.04,
        h.pos[2] + pour * 0.05,
      )
      t.rotation.set(h.rot[0] + h.tilt[0] * pour + lag.y * 2 - kick * 0.2, h.rot[1] + h.tilt[1] * pour + lag.x * 2, h.rot[2] + h.tilt[2] * pour + Math.sin(bobT) * 0.02 * bob + (pour ? Math.sin(performance.now() * 0.03) * 0.012 * pour : 0))
      t.scale.setScalar(h.scale * sz)
    },
    // The nozzle's position on screen (NDC) and its distance from the eye, for
    // placing the world-space stream so it leaves the nozzle on screen.
    nozzle(outNdc) {
      if (!current) return 0
      tools[current].nozzle.getWorldPosition(nozzleWorld)
      const d = nozzleWorld.length()
      tmp.copy(nozzleWorld).project(camera)
      outNdc.set(tmp.x, tmp.y)
      return d
    },
  }
}
