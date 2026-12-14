import { BackSide, Color, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { MARS } from '../config.js'
import { RAPIER, addFixed } from '../physics.js'
import { paintSign } from './paint.js'

// Shared pieces for the Mars world: the palette, a mesh placer, colliders in
// Mars-local coordinates (shifted by MARS.origin) and sign boards.

export const PAL = {
  white: '#efe7dc',
  shell: '#f4eee6',
  orange: '#ef7a1e',
  orangeDark: '#c95a12',
  grey: '#8d9097',
  dark: '#2a2c33',
  navy: '#1c2030',
  blue: '#2f86d8',
  glass: '#a9d8f2',
  lamp: '#ffd23a',
}

const cache = new Map()
export function M(color, extra = {}) {
  const key = color + JSON.stringify(extra)
  if (!cache.has(key)) cache.set(key, new MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...extra }))
  return cache.get(key)
}
export function glowMat(color, k = 2.2) {
  const m = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(k), toneMapped: true })
  return m
}

export function put(parent, geo, mat, x = 0, y = 0, z = 0, { cast = true, receive = true } = {}) {
  const m = new Mesh(geo, mat)
  m.position.set(x, y, z)
  m.castShadow = cast
  m.receiveShadow = receive
  parent.add(m)
  return m
}

const O = MARS.origin
const yawQ = (yaw) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
// Colliders in Mars-local metres.
export function solidBox(hx, hy, hz, x, y, z, yaw = 0) {
  return addFixed(RAPIER.ColliderDesc.cuboid(hx, hy, hz), { x: x + O.x, y, z: z + O.z }, yawQ(yaw))
}
export function solidCylinder(radius, height, x, z, y0 = 0) {
  return addFixed(RAPIER.ColliderDesc.cylinder(height / 2, radius), { x: x + O.x, y: y0 + height / 2, z: z + O.z })
}

// A flat sign board facing +Z of its group: { mesh, redraw(text, sub, subColor) }.
export function signBoard(text, w, h, opts = {}) {
  const px = 512
  const s = paintSign(text, { w: px, h: Math.round((px * h) / w), ...opts })
  const mesh = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: s.tex, toneMapped: false }))
  mesh.material.color.setScalar(0.92)
  return { mesh, redraw: s.redraw }
}

export const insideMat = () => new MeshStandardMaterial({ color: '#23283a', roughness: 0.8, side: BackSide })

// Merges every static mesh under `group` into one mesh per material (draw calls
// matter on phones). Skipped: anything marked userData.live (it animates) and
// what is under it, instanced meshes, and transparent materials (sorting).
export const live = (o) => {
  o.userData.live = true
  return o
}
const rel = new Matrix4()
export function bakeStatic(group) {
  group.updateMatrixWorld(true)
  const inv = group.matrixWorld.clone().invert()
  const buckets = new Map()
  const victims = []
  const walk = (o) => {
    if (o.userData.live) return
    if (o.isMesh && !o.isInstancedMesh && !o.material.transparent && !Array.isArray(o.material)) {
      rel.multiplyMatrices(inv, o.matrixWorld)
      const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(rel)
      let b = buckets.get(o.material)
      if (!b) buckets.set(o.material, (b = { geos: [], cast: false }))
      b.geos.push(g)
      b.cast ||= o.castShadow
      victims.push(o)
    }
    for (const c of o.children) walk(c)
  }
  for (const c of group.children) walk(c)
  for (const v of victims) {
    v.parent.remove(v)
  }
  for (const [mat, b] of buckets) {
    const names = ['position', 'normal', 'uv'].filter((n) => b.geos.every((g) => g.attributes[n]))
    for (const g of b.geos) {
      for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n)
      g.morphAttributes = {}
      g.clearGroups()
    }
    const merged = mergeGeometries(b.geos)
    b.geos.forEach((g) => g.dispose())
    if (!merged) continue
    const m = new Mesh(merged, mat)
    m.castShadow = b.cast
    m.receiveShadow = true
    group.add(m)
  }
  return group
}
