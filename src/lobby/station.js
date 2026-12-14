import {
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  RingGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { STATION } from '../config.js'
import { RAPIER, addFixed } from '../physics.js'
import { neon, solidBox, solidPole, std } from '../propkit.js'
import { mulberry32, paintGrass, toTexture } from '../textures.js'
import { faceCentre, glowRingMaterial, polar } from './geo.js'
import { paintBigSign } from './signs.js'

// The Greenhouse Station: a round floating platform under a glass dome.
//   centre    raised grass planter with a low-poly tree, bushes and flowers
//   plaza     white disc ringed by a glowing cyan line, four orange benches
//   ring      dark navy band where the six launch pads sit (pads.js)
//   walkway   white outer band with the pad signs, the title sign, planter boxes
//   rail      white picket railing (invisible fence above it)
//   dome      white ribs + rings, fresnel glass, a white cap with an orange rim
//   hull      white saucer underside with panel seams and an orange stripe
// Repeated parts are InstancedMeshes or merged geometry so the whole station is
// a few dozen draw calls (mobile).
const S = STATION
const C = S.colors
const tmpM = new Matrix4()
const tmpQ = new Quaternion()
const tmpS = new Vector3()
const tmpP = new Vector3()
const UP = new Vector3(0, 1, 0)
const dummy = new Object3D()

function shadowed(m, cast = true, receive = true) {
  m.castShadow = cast
  m.receiveShadow = receive
  return m
}

// Vertical panel seams for the hull (u runs around it).
function paintPanels() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 64
  const g = c.getContext('2d')
  const grad = g.createLinearGradient(0, 0, 0, 64)
  grad.addColorStop(0, '#ffffff')
  grad.addColorStop(1, '#dfe3ea')
  g.fillStyle = grad
  g.fillRect(0, 0, 256, 64)
  g.fillStyle = 'rgba(120,130,150,0.55)'
  g.fillRect(0, 0, 3, 64)
  g.fillStyle = 'rgba(255,255,255,0.9)'
  g.fillRect(3, 0, 2, 64)
  const t = new CanvasTexture(c)
  t.wrapS = t.wrapT = RepeatWrapping
  t.colorSpace = SRGBColorSpace
  return t
}

// Planter side: white with an orange band near its foot.
function paintPlanterSide() {
  const c = document.createElement('canvas')
  c.width = 8
  c.height = 128
  const g = c.getContext('2d')
  g.fillStyle = '#f6f7fa'
  g.fillRect(0, 0, 8, 128)
  g.fillStyle = C.trim
  g.fillRect(0, 92, 8, 14)
  g.fillStyle = '#e4e7ee'
  g.fillRect(0, 106, 8, 22)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

// A five-petal flower with a yellow eye (white petals, tinted per instance).
function paintFlower() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')
  g.fillStyle = '#ffffff'
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    g.beginPath()
    g.ellipse(32 + Math.cos(a) * 14, 32 + Math.sin(a) * 14, 12, 9, a, 0, Math.PI * 2)
    g.fill()
  }
  g.fillStyle = '#ffd23a'
  g.beginPath()
  g.arc(32, 32, 8, 0, Math.PI * 2)
  g.fill()
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

// A low-poly blob: an icosahedron with its vertices nudged (welded so faces stay closed).
function blob(seed, detail = 1, amount = 0.16) {
  const rand = mulberry32(seed)
  const geo = new IcosahedronGeometry(1, detail)
  const pos = geo.attributes.position
  const offsets = new Map()
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`
    let k = offsets.get(key)
    if (k === undefined) offsets.set(key, (k = 1 + (rand() - 0.5) * 2 * amount))
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, pos.getZ(i) * k)
  }
  geo.computeVertexNormals()
  return geo
}

// Places a geometry copy with a transform (for merging).
function placed(geo, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const g = geo.clone()
  dummy.position.set(x, y, z)
  dummy.rotation.set(rx, ry, rz)
  dummy.scale.set(sx, sy, sz)
  dummy.updateMatrix()
  g.applyMatrix4(dummy.matrix)
  return g
}

// --- Floor, glow lines, hull -------------------------------------------------------
function buildFloor(root) {
  const floor = new Mesh(new CircleGeometry(S.floorRadius, 120), std(C.floor, { roughness: 0.55 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  root.add(floor)

  const ring = new Mesh(
    new RingGeometry(S.plazaRadius, S.ringOuter, 160, 1),
    std(C.ring, { roughness: 0.38, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.006
  ring.receiveShadow = true
  root.add(ring)

  // Crisp cyan lines on both edges of the ring + a soft glow spilling off them.
  const lineMat = neon(C.glow, 2.4)
  for (const r of [S.plazaRadius, S.ringOuter]) {
    const line = new Mesh(new RingGeometry(r - 0.09, r + 0.09, 160, 1), lineMat)
    line.rotation.x = -Math.PI / 2
    line.position.y = 0.02
    root.add(line)
    const halo = new Mesh(new RingGeometry(r - 1.8, r + 1.8, 160, 1), glowRingMaterial(C.glow, r, 0.32, 0.34))
    halo.rotation.x = -Math.PI / 2
    halo.position.y = 0.025
    halo.renderOrder = 2
    root.add(halo)
  }

  // Hull: rim + wall, the orange stripe, then the saucer underside, all lathed.
  const panels = paintPanels()
  const R = S.floorRadius
  const lathe = (pts, mat, segs = 120) => {
    const m = new Mesh(new LatheGeometry(pts.map(([r, y]) => new Vector2(r, y)), segs), mat)
    root.add(m)
    return m
  }
  const wallTex = panels.clone()
  wallTex.repeat.set(72, 1)
  wallTex.needsUpdate = true
  lathe(
    [
      [R + 0.75, -1.35],
      [R + 0.72, 0.1],
      [R + 0.4, 0.34],
      [S.railRadius + 0.3, 0.34],
      [S.railRadius + 0.3, 0.0],
    ],
    std('#ffffff', { map: wallTex, roughness: 0.5, side: DoubleSide }),
  )
  lathe(
    [
      [R + 0.82, -1.85],
      [R + 0.82, -1.3],
    ],
    neon(C.trim, 1.3, { side: DoubleSide }),
  )
  const underTex = panels.clone()
  underTex.repeat.set(48, 3)
  underTex.needsUpdate = true
  const under = lathe(
    [
      [0.01, -S.hullDepth],
      [9, -S.hullDepth + 0.5],
      [19, -6.4],
      [25.5, -4.0],
      [R + 0.6, -2.3],
      [R + 0.76, -1.8],
    ],
    std('#eef1f6', { map: underTex, roughness: 0.6, side: DoubleSide }),
    72,
  )
  // A glowing thruster ring under the hull, seen during the intro swoop.
  const thruster = new Mesh(new TorusGeometry(6, 0.35, 8, 64), neon(C.glow, 2.2))
  thruster.rotation.x = Math.PI / 2
  thruster.position.y = -S.hullDepth + 0.35
  root.add(thruster)
  under.receiveShadow = false
}

// --- Railing ------------------------------------------------------------------------
function buildRail(root) {
  const R = S.railRadius
  const mat = std('#f7f8fb', { roughness: 0.45 })
  const count = Math.round((Math.PI * 2 * R) / 0.52)
  const pickets = new InstancedMesh(new BoxGeometry(0.07, 1.15, 0.07), mat, count)
  for (let i = 0; i < count; i++) {
    const a = (i / count) * 360
    const p = polar(R, a)
    dummy.position.set(p.x, 0.575 + 0.34, p.z)
    dummy.rotation.set(0, faceCentre(a), 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    pickets.setMatrixAt(i, dummy.matrix)
  }
  root.add(pickets)
  const rails = mergeGeometries([placed(new TorusGeometry(R, 0.09, 6, 180), 0, 1.52, 0, 1, 1, 1, Math.PI / 2), placed(new TorusGeometry(R, 0.05, 5, 180), 0, 0.72, 0, 1, 1, 1, Math.PI / 2)])
  root.add(new Mesh(rails, mat))

  // Invisible fence: tall enough that a jump never clears it.
  const n = 48
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 360
    const p = polar(R + 0.35, a)
    const half = (Math.PI * (R + 0.35)) / n + 0.25
    solidBox(half, 2.5, 0.3, p.x, 2.5, p.z, faceCentre(a))
  }
}

// --- Dome ---------------------------------------------------------------------------
function domeProfile(t) {
  const { radius: R, height: H } = S.dome
  return [R * Math.cos(t), 0.3 + H * Math.sin(t)]
}

function buildDome(root, preset) {
  const { radius: R, ribs, rings, capRadius } = S.dome
  const tTop = Math.acos(capRadius / R)
  const ribMat = std(C.rib, { roughness: 0.4 })

  const pts = []
  for (let i = 0; i <= 28; i++) {
    const [r, y] = domeProfile((i / 28) * tTop)
    pts.push(new Vector3(r, y, 0))
  }
  const ribGeo = new TubeGeometry(new CatmullRomCurve3(pts), 40, 0.15, 6, false)
  const ribMesh = new InstancedMesh(ribGeo, ribMat, ribs)
  for (let i = 0; i < ribs; i++) {
    tmpQ.setFromAxisAngle(UP, (i / ribs) * Math.PI * 2)
    tmpM.compose(tmpP.set(0, 0, 0), tmpQ, tmpS.set(1, 1, 1))
    ribMesh.setMatrixAt(i, tmpM)
  }
  root.add(ribMesh)

  const ringGeos = rings.map((f) => {
    const [r, y] = domeProfile(f * tTop)
    return placed(new TorusGeometry(r, 0.12, 6, 140), 0, y, 0, 1, 1, 1, Math.PI / 2)
  })
  const [baseR, baseY] = domeProfile(0.02)
  ringGeos.push(placed(new TorusGeometry(baseR, 0.2, 6, 160), 0, baseY + 0.25, 0, 1, 1, 1, Math.PI / 2))
  root.add(new Mesh(mergeGeometries(ringGeos), ribMat))

  // Cap: a white disc with an orange rim, sitting on the top ring.
  const [, capY] = domeProfile(tTop)
  const cap = new Mesh(new CylinderGeometry(capRadius + 0.7, capRadius + 0.25, 0.9, 64), std('#f8f9fb', { roughness: 0.5 }))
  cap.position.y = capY + 0.35
  const rim = new Mesh(new TorusGeometry(capRadius + 0.6, 0.16, 6, 96), neon(C.trim, 1.25))
  rim.rotation.x = Math.PI / 2
  rim.position.y = capY + 0.02
  root.add(cap, rim)

  // Glass: almost clear head-on, a cool sheen at grazing angles (fresnel).
  if (preset.particles >= 0.5) {
    const glassPts = []
    for (let i = 0; i <= 24; i++) {
      const [r, y] = domeProfile((i / 24) * tTop)
      glassPts.push(new Vector2(r - 0.05, y))
    }
    const glass = new Mesh(
      new LatheGeometry(glassPts, 72),
      new ShaderMaterial({
        uniforms: { tint: { value: new Color('#bfe2ff') } },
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
          uniform vec3 tint;
          varying vec3 vN;
          varying vec3 vV;
          void main() {
            float f = clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
            float a = 0.025 + pow(f, 3.0) * 0.32;
            gl_FragColor = vec4(tint, a);
          }`,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    )
    glass.renderOrder = 5
    root.add(glass)
  }
}

// --- Planter, tree, bushes, flowers ---------------------------------------------------
function buildPlanter(root, grassTex, grassBump) {
  const h = S.planterHeight
  const r = S.planterRadius
  const grassTop = new MeshStandardMaterial({ map: grassTex, bumpMap: grassBump, bumpScale: 0.6, roughness: 0.95 })
  const side = std('#ffffff', { map: paintPlanterSide(), roughness: 0.5 })
  const planter = shadowed(new Mesh(new CylinderGeometry(r, r + 0.08, h, 72, 1), [side, grassTop, side]), false, true)
  planter.position.y = h / 2
  const lip = new Mesh(new TorusGeometry(r, 0.13, 6, 96), std('#ffffff', { roughness: 0.4 }))
  lip.rotation.x = Math.PI / 2
  lip.position.y = h
  root.add(planter, lip)
  addFixed(RAPIER.ColliderDesc.cylinder(h / 2, r + 0.1), { x: 0, y: h / 2, z: 0 })

  // Tree: tapered trunk with four boughs, all flat-shaded.
  const bark = std(C.bark, { roughness: 0.9, flatShading: true })
  const trunkParts = [placed(new CylinderGeometry(0.36, 0.62, 4.6, 7), 0, h + 2.3, 0), placed(new CylinderGeometry(0.62, 1.05, 0.6, 7), 0, h + 0.3, 0)]
  const boughs = [
    [1.1, 0.55, 0.15, 0],
    [-1.0, 0.6, -0.3, 2.2],
    [0.2, 0.7, 1.1, 4.0],
    [-0.4, 0.5, -1.1, 5.2],
  ]
  for (const [bx, , bz, ry] of boughs) {
    const len = 2.4
    const tilt = 0.85
    const g = new CylinderGeometry(0.14, 0.26, len, 6)
    g.translate(0, len / 2, 0)
    g.rotateZ(-tilt)
    g.rotateY(ry)
    g.translate(bx * 0.15, h + 3.6, bz * 0.15)
    trunkParts.push(g)
  }
  const trunk = shadowed(new Mesh(mergeGeometries(trunkParts.map((g) => g.toNonIndexed())), bark))
  root.add(trunk)
  solidPole(0.7, h + 4.5, 0, 0)

  // Canopy: clustered low-poly blobs in two greens; sways a touch (see update).
  const canopy = new Group()
  canopy.position.y = h
  const leaf = std(C.leaf, { roughness: 0.8, flatShading: true })
  const leafDark = std(C.leafDark, { roughness: 0.85, flatShading: true })
  const top = S.treeHeight - h
  const light = []
  const dark = []
  const puffs = [
    [0, top - 2.8, 0, 2.9, 0],
    [2.4, top - 3.4, 0.6, 2.0, 1],
    [-2.2, top - 3.2, 0.9, 2.1, 0],
    [0.6, top - 3.3, -2.4, 2.0, 1],
    [-1.0, top - 3.6, 2.3, 1.9, 0],
    [1.7, top - 2.2, -1.2, 1.7, 0],
    [-1.6, top - 2.0, -1.6, 1.8, 1],
    [0.3, top - 1.0, 0.4, 1.9, 0],
    [2.0, top - 4.2, 2.0, 1.5, 1],
    [-2.5, top - 4.3, -1.3, 1.5, 1],
  ]
  puffs.forEach(([x, y, z, s, d], i) => {
    const g = placed(blob(100 + i), x, y, z, s, s * 0.82, s, 0, i, 0)
    ;(d ? dark : light).push(g)
  })
  canopy.add(shadowed(new Mesh(mergeGeometries(light), leaf)), shadowed(new Mesh(mergeGeometries(dark), leafDark)))
  // The canopy is out of jumping reach; its collider just keeps the chase camera out of the leaves.
  addFixed(RAPIER.ColliderDesc.ball(3.6), { x: 0, y: S.treeHeight - 2.6, z: 0 })
  root.add(canopy)

  // Bushes around the planter edge + flowers in the grass.
  const rand = mulberry32(77)
  const bushes = []
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * 360 + rand() * 18
    const p = polar(r - 0.9 - rand() * 1.1, a)
    const s = 0.5 + rand() * 0.35
    bushes.push([p.x, h + s * 0.45, p.z, s])
  }
  const flowerTex = paintFlower()
  const flowerGeo = mergeGeometries([new PlaneGeometry(0.42, 0.42), placed(new PlaneGeometry(0.42, 0.42), 0, 0, 0, 1, 1, 1, -Math.PI / 2)].map((g) => g.toNonIndexed()))
  flowerGeo.translate(0, 0.2, 0)
  const flowerColors = ['#ff8ad0', '#ffffff', '#ffe066', '#c59bff', '#ff9f7a']
  const flowerCount = 46
  const flowers = new InstancedMesh(flowerGeo, std('#ffffff', { map: flowerTex, alphaTest: 0.5, side: DoubleSide, roughness: 0.7 }), flowerCount)
  const col = new Color()
  for (let i = 0; i < flowerCount; i++) {
    const p = polar(1.2 + rand() * (r - 1.6), rand() * 360)
    dummy.position.set(p.x, h, p.z)
    dummy.rotation.set(0, rand() * Math.PI, 0)
    const s = 0.7 + rand() * 0.6
    dummy.scale.set(s, s, s)
    dummy.updateMatrix()
    flowers.setMatrixAt(i, dummy.matrix)
    flowers.setColorAt(i, col.set(flowerColors[i % flowerColors.length]))
  }
  root.add(flowers)
  return { canopy, bushes }
}

// --- Benches ----------------------------------------------------------------------------
function buildBenches(root) {
  const wood = []
  for (let i = 0; i < 4; i++) wood.push(placed(new BoxGeometry(2.7, 0.09, 0.2), 0, 0.52, -0.33 + i * 0.22))
  const frame = []
  for (const x of [-1.05, 1.05]) {
    frame.push(placed(new BoxGeometry(0.1, 0.07, 0.9), x, 0.44, 0))
    frame.push(placed(new BoxGeometry(0.08, 0.5, 0.08), x, 0.2, -0.32, 1, 1, 1, 0.45))
    frame.push(placed(new BoxGeometry(0.08, 0.5, 0.08), x, 0.2, 0.32, 1, 1, 1, -0.45))
    frame.push(placed(new BoxGeometry(0.1, 0.05, 0.9), x, 0.025, 0))
  }
  const woodGeo = mergeGeometries(wood)
  const frameGeo = mergeGeometries(frame)
  const n = S.benchBearings.length
  const woodMesh = shadowed(new InstancedMesh(woodGeo, std(C.wood, { roughness: 0.55 }), n))
  const frameMesh = shadowed(new InstancedMesh(frameGeo, std('#2c3146', { roughness: 0.5 }), n))
  S.benchBearings.forEach((b, i) => {
    const p = polar(S.benchRadius, b)
    const yaw = faceCentre(b)
    dummy.position.set(p.x, 0, p.z)
    dummy.rotation.set(0, yaw, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    woodMesh.setMatrixAt(i, dummy.matrix)
    frameMesh.setMatrixAt(i, dummy.matrix)
    solidBox(1.35, 0.29, 0.45, p.x, 0.29, p.z, yaw)
  })
  root.add(woodMesh, frameMesh)
}

// --- Planter boxes along the rail ---------------------------------------------------------
function buildPlanterBoxes(root, bushes) {
  const n = S.planterBoxBearings.length
  const box = shadowed(new InstancedMesh(new BoxGeometry(3.4, 0.7, 1.15), std('#f6f7fa', { roughness: 0.5 }), n), true, true)
  const soil = new InstancedMesh(new BoxGeometry(3.1, 0.05, 0.9), std('#5b8f3a', { roughness: 1 }), n)
  S.planterBoxBearings.forEach((b, i) => {
    const p = polar(S.planterBoxRadius, b)
    const yaw = faceCentre(b)
    dummy.position.set(p.x, 0.35, p.z)
    dummy.rotation.set(0, yaw, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    box.setMatrixAt(i, dummy.matrix)
    dummy.position.y = 0.71
    dummy.updateMatrix()
    soil.setMatrixAt(i, dummy.matrix)
    solidBox(1.7, 0.35, 0.58, p.x, 0.35, p.z, yaw)
    for (const off of [-1.05, 0, 1.05]) {
      // Tangent offset: local +X of a yaw-rotated box.
      const s = off === 0 ? 0.6 : 0.48
      bushes.push([p.x + Math.cos(yaw) * off, 0.72 + s * 0.4, p.z - Math.sin(yaw) * off, s])
    }
  })
  root.add(box, soil)
}

function buildBushes(root, bushes) {
  const geo = blob(9)
  const mesh = shadowed(new InstancedMesh(geo, std('#ffffff', { roughness: 0.8, flatShading: true }), bushes.length), true, false)
  const col = new Color()
  const rand = mulberry32(5)
  bushes.forEach(([x, y, z, s], i) => {
    dummy.position.set(x, y, z)
    dummy.rotation.set(0, rand() * 6, 0)
    dummy.scale.set(s, s * 0.8, s)
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    mesh.setColorAt(i, col.set(rand() < 0.5 ? C.leaf : C.leafDark))
  })
  root.add(mesh)
}

// --- The big title sign ---------------------------------------------------------------------
function buildBigSign(root, hi) {
  const b = S.bigSignBearing
  const p = polar(S.signRadius + 0.4, b)
  const g = new Group()
  g.position.set(p.x, 0, p.z)
  g.rotation.y = faceCentre(b)
  const W = 12
  const H = 3.4
  const y = 3.25
  const frameMat = std(S.colors.signFrame, { roughness: 0.6 })
  const poleGeo = new CylinderGeometry(0.11, 0.11, y, 10)
  for (const x of [-W * 0.36, W * 0.36]) {
    const pole = shadowed(new Mesh(poleGeo, frameMat))
    pole.position.set(x, y / 2, -0.15)
    g.add(pole)
    const w = polar(S.signRadius + 0.4, b)
    solidPole(0.15, y, w.x + Math.cos(faceCentre(b)) * x, w.z - Math.sin(faceCentre(b)) * x)
    const foot = new Mesh(new CylinderGeometry(0.32, 0.36, 0.08, 16), frameMat)
    foot.position.set(x, 0.04, -0.15)
    g.add(foot)
  }
  const board = shadowed(new Mesh(new BoxGeometry(W + 0.3, H + 0.3, 0.25), frameMat))
  board.position.set(0, y + H / 2 - 0.2, -0.15)
  g.add(board)
  solidBox(W / 2 + 0.2, H / 2 + 1.1, 0.3, p.x, y + H / 2 - 0.2, p.z, faceCentre(b)) // reaches down past the board so the camera stays in front
  const face = paintBigSign(hi ? 2048 : 1024)
  const tex = new CanvasTexture(face.canvas)
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  face.onRepaint = () => (tex.needsUpdate = true)
  const plate = new Mesh(new PlaneGeometry(W, H), new MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.35 }))
  plate.position.set(0, y + H / 2 - 0.2, 0)
  g.add(plate)
  root.add(g)
}

// --- Build -------------------------------------------------------------------------------------
export function buildStation(scene, preset) {
  const root = new Group()
  root.name = 'station'
  scene.add(root)

  // Walkable floor + its collider.
  addFixed(RAPIER.ColliderDesc.cylinder(1, S.floorRadius + 0.5), { x: 0, y: -1, z: 0 }, null, { friction: 0.9 })

  const hi = preset.particles >= 0.9
  const grass = paintGrass(hi ? 512 : 256)
  const grassTex = toTexture(grass.color, { repeat: 2.4, srgb: true })
  const bumpField = grass.height // a canvas; three uses it as a greyscale bump map
  const grassBump = toTexture(bumpField, { repeat: 2.4 })

  buildFloor(root)
  buildRail(root)
  buildDome(root, preset)
  const { canopy, bushes } = buildPlanter(root, grassTex, grassBump)
  buildBenches(root)
  buildPlanterBoxes(root, bushes)
  buildBushes(root, bushes)
  buildBigSign(root, hi)

  return {
    root,
    grass: { color: grass.color, bump: bumpField },
    update(dt, t) {
      canopy.rotation.z = Math.sin(t * 0.55) * 0.012
      canopy.rotation.x = Math.sin(t * 0.43 + 1) * 0.01
    },
  }
}

