import {
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RGBAFormat,
  Vector3,
} from 'three'
import { MARS } from '../config.js'
import { mulberry32 } from '../textures.js'
import { coverage, edgeField, paintSquare } from './brush.js'

// One square of Mars ground: what has been poured and watered on it, drawn as
//  - a soil mesh: a plane displaced by the soil mask (lumps from a noise map),
//    cut out with a ragged edge where there is no soil, darkened where wet and
//    turning to turf where grass has grown
//  - grass: one InstancedMesh of blades; each blade reads the grass mask at its
//    root in the vertex shader, so growth costs one texture upload, not a matrix
//    per blade, and it all sways in the wind.
// The masks are N x N (MARS.mask) per square: R soil, G water, B grass growth.
// Texel (x, z) <-> local x = corner + (x + 0.5) / N * S (rows run +Z / south).

const N = MARS.mask
const S = MARS.square
const COVER = MARS.covered

// Shared resources (built once by createShared).
export function createShared({ noiseTex, soilTex, turfTex, grassCount }) {
  // Blade: a bent, tapered strip of three triangles; colour darkens to the root.
  const w = 0.1
  const h = 0.36
  const pos = [-w / 2, 0, 0, w / 2, 0, 0, -w * 0.32, h * 0.55, 0.035, w * 0.32, h * 0.55, 0.035, 0, h, 0.1]
  const col = [0.42, 0.42, 0.42, 0.42, 0.42, 0.42, 0.78, 0.78, 0.78, 0.78, 0.78, 0.78, 1.15, 1.15, 1.15]
  const nrm = [0, 1, 0.35, 0, 1, 0.35, 0, 1, 0.3, 0, 1, 0.3, 0, 1, 0.2]
  const blade = new BufferGeometry()
  blade.setAttribute('position', new Float32BufferAttribute(pos, 3))
  blade.setAttribute('color', new Float32BufferAttribute(col, 3))
  blade.setAttribute('normal', new Float32BufferAttribute(nrm, 3))
  blade.setIndex([0, 1, 3, 0, 3, 2, 2, 3, 4])
  // A noise field per texel for ragged edges and the order the auto-fill sweeps in (brush.js:
  // the server paints with the same one).
  const edge = edgeField()
  const time = { value: 0 }
  // Jittered-grid blade spots, the same for every square (each square rotates its own copy).
  const rand = mulberry32(303)
  const spots = []
  const side = Math.ceil(Math.sqrt(grassCount))
  const cell = S / side
  for (let i = 0; i < grassCount; i++) {
    const gx = i % side
    const gz = Math.floor(i / side)
    spots.push([-S / 2 + (gx + rand()) * cell, -S / 2 + (gz + rand()) * cell, rand() * Math.PI * 2, 0.7 + rand() * 0.6])
  }
  return { noiseTex, soilTex, turfTex, blade, edge, time, spots, grassCount }
}

const SOIL_VERT_HEAD = /* glsl */ `
  uniform sampler2D uMask;
  uniform sampler2D uNoise;
  uniform float uSize;
  uniform float uSeg;
  varying vec2 vMUv;
  varying vec2 vWXZ;
  float soilH(vec2 uv) {
    float s = texture2D(uMask, uv).r;
    float n = texture2D(uNoise, uv * uSize * 0.22).r;
    float b = smoothstep(0.05, 0.8, s);
    return b * (0.07 + 0.09 * n) + b * b * 0.02;
  }
`
const SOIL_FRAG_HEAD = /* glsl */ `
  uniform sampler2D uMask;
  uniform sampler2D uNoise;
  uniform sampler2D uSoil;
  uniform sampler2D uTurf;
  uniform float uSize;
  varying vec2 vMUv;
  varying vec2 vWXZ;
`

function soilMaterial(shared, maskTex) {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 })
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uMask = { value: maskTex }
    sh.uniforms.uNoise = { value: shared.noiseTex }
    sh.uniforms.uSoil = { value: shared.soilTex }
    sh.uniforms.uTurf = { value: shared.turfTex }
    sh.uniforms.uSize = { value: S }
    sh.uniforms.uSeg = { value: 72 }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + SOIL_VERT_HEAD)
      .replace(
        '#include <beginnormal_vertex>',
        `vec2 mUv = (position.xz + uSize * 0.5) / uSize;
        float e = 1.0 / uSeg;
        float wv = uSize / uSeg;
        float hL = soilH(mUv - vec2(e, 0.0));
        float hR = soilH(mUv + vec2(e, 0.0));
        float hD = soilH(mUv - vec2(0.0, e));
        float hU = soilH(mUv + vec2(0.0, e));
        vec3 objectNormal = normalize(vec3(hL - hR, 2.0 * wv, hD - hU));
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(1.0, 0.0, 0.0);
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(position);
        transformed.y += soilH(mUv) + 0.018;
        vMUv = mUv;
        vWXZ = (modelMatrix * vec4(position, 1.0)).xz;`,
      )
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + SOIL_FRAG_HEAD)
      .replace(
        '#include <map_fragment>',
        `vec4 mk = texture2D(uMask, vMUv);
        float nz = texture2D(uNoise, vMUv * uSize * 0.5).r;
        if (mk.r < 0.3 + (nz - 0.5) * 0.32) discard;
        vec3 soilC = texture2D(uSoil, vWXZ * 0.3).rgb;
        float wet = smoothstep(0.08, 0.85, mk.g);
        soilC *= mix(1.0, 0.58, wet);
        vec3 turf = texture2D(uTurf, vWXZ * 0.42).rgb;
        soilC = mix(soilC, turf, smoothstep(0.05, 1.0, mk.b) * 0.92);
        diffuseColor.rgb *= soilC;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * mix(1.0, 0.55, wet * (1.0 - mk.b));')
  }
  m.customProgramCacheKey = () => 'mars-soil'
  return m
}

const GRASS_HEAD = /* glsl */ `
  uniform sampler2D uMask;
  uniform float uSize;
  uniform float uTime;
  varying float vGrow;
  varying float vTint;
`

function grassMaterial(shared, maskTex) {
  const m = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uMask = { value: maskTex }
    sh.uniforms.uSize = { value: S }
    sh.uniforms.uTime = shared.time
    sh.uniforms.uYoung = { value: new Color('#c5d24a') }
    sh.uniforms.uMature = { value: new Color('#5fae2e') }
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + GRASS_HEAD).replace(
      '#include <begin_vertex>',
      `vec3 transformed = vec3(position);
      vec2 root = instanceMatrix[3].xz;
      float g = texture2D(uMask, (root + uSize * 0.5) / uSize).b;
      vGrow = g;
      vTint = fract(sin(dot(root, vec2(12.9898, 78.233))) * 43758.5453);
      float k = smoothstep(0.02, 1.0, g);
      transformed.y *= k;
      transformed.xz *= 0.55 + 0.45 * k;
      float sway = sin(uTime * 1.9 + root.x * 0.45 + root.y * 0.3) * 0.6 + sin(uTime * 3.1 + root.x * 1.3) * 0.25;
      transformed.z += position.y * position.y * (0.9 + sway) * 0.55 * k;
      transformed.x += position.y * position.y * sway * 0.35 * k;
      if (g < 0.02) transformed = vec3(0.0);`,
    )
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uYoung;\nuniform vec3 uMature;\nvarying float vGrow;\nvarying float vTint;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= mix(uYoung, uMature, smoothstep(0.3, 1.0, vGrow)) * (0.85 + vTint * 0.3);')
      // Both faces of a blade are lit like its front (thin leaves glow through).
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;')
  }
  m.customProgramCacheKey = () => 'mars-grass'
  return m
}

export function createSquare(parent, shared, i, j, opts = {}) {
  const cx = i * S
  const cz = j * S
  const x0 = cx - S / 2
  const z0 = cz - S / 2
  const soil = new Float32Array(N * N)
  const wet = new Float32Array(N * N)
  const grass = new Float32Array(N * N)
  const data = new Uint8Array(N * N * 4)
  const tex = new DataTexture(data, N, N, RGBAFormat)
  tex.magFilter = LinearFilter
  tex.minFilter = LinearFilter
  tex.needsUpdate = true

  let soilMesh = null
  let grassMesh = null
  let dirty = false
  let countDirty = true
  let counts = { soil: 0, wet: 0 }
  let growing = false
  let fill = { soil: false, water: false }

  function ensureSoilMesh() {
    if (soilMesh) return
    const geo = new PlaneGeometry(S, S, 72, 72)
    geo.rotateX(-Math.PI / 2)
    soilMesh = new Mesh(geo, soilMaterial(shared, tex))
    soilMesh.position.set(cx, 0, cz)
    soilMesh.receiveShadow = true
    soilMesh.frustumCulled = true
    geo.computeBoundingSphere()
    geo.boundingSphere.radius += 1
    parent.add(soilMesh)
  }
  function ensureGrass() {
    if (grassMesh) return
    const n = shared.grassCount
    grassMesh = new InstancedMesh(shared.blade, grassMaterial(shared, tex), n)
    grassMesh.position.set(cx, 0.1, cz)
    const m = new Matrix4()
    const q = new Quaternion()
    const p = new Vector3()
    const sc = new Vector3()
    const up = new Vector3(0, 1, 0)
    const rot = (i * 7 + j * 13) % 4
    for (let k = 0; k < n; k++) {
      const s = shared.spots[k]
      let x = s[0]
      let z = s[1]
      for (let r = 0; r < rot; r++) [x, z] = [-z, x]
      p.set(x, 0, z)
      q.setFromAxisAngle(up, s[2])
      sc.setScalar(s[3])
      m.compose(p, q, sc)
      grassMesh.setMatrixAt(k, m)
    }
    grassMesh.instanceMatrix.needsUpdate = true
    grassMesh.computeBoundingSphere()
    grassMesh.castShadow = false
    grassMesh.receiveShadow = false
    parent.add(grassMesh)
  }

  function upload() {
    for (let k = 0; k < N * N; k++) {
      data[k * 4] = soil[k] * 255
      data[k * 4 + 1] = wet[k] * 255
      data[k * 4 + 2] = grass[k] * 255
      data[k * 4 + 3] = 255
    }
    tex.needsUpdate = true
  }

  function recount() {
    counts = coverage(soil, wet)
    countDirty = false
  }

  // Pours at Mars-local (lx, lz). kind 'soil' | 'water'; amount = fill per second at the centre.
  // Returns true if any texel of this square was touched. (brush.js: the server runs the same.)
  // slow: how much harder this ground is to pour on (economy.js GROUND; opts.slow, or 1 for a brush
  // that ignores this ground; the server divides the same way).
  function paint(kind, lx, lz, radius, amount, dt, slow = opts.slow ?? 1) {
    const touched = paintSquare(soil, wet, i, j, kind, lx, lz, radius, amount / slow, dt) > 0
    if (touched) {
      dirty = countDirty = true
      if (kind === 'soil') ensureSoilMesh()
      else {
        ensureGrass()
        growing = true
      }
    }
    return touched
  }

  // Share of the brush disc at (lx, lz) that is done for `kind` (the ring's % label).
  function localCoverage(kind, lx, lz, radius) {
    const rpx = (radius / S) * N
    const px = ((lx - x0) / S) * N
    const pz = ((lz - z0) / S) * N
    let all = 0
    let done = 0
    const step = Math.max(1, Math.floor(rpx / 6))
    for (let z = Math.floor(pz - rpx); z <= pz + rpx; z += step) {
      for (let x = Math.floor(px - rpx); x <= px + rpx; x += step) {
        if (x < 0 || z < 0 || x >= N || z >= N) continue
        if (Math.hypot(x + 0.5 - px, z + 0.5 - pz) > rpx) continue
        const k = z * N + x
        all++
        if (kind === 'soil' ? soil[k] >= COVER : wet[k] >= COVER) done++
      }
    }
    return all ? done / all : 0
  }

  const contains = (lx, lz) => lx >= x0 && lx < x0 + S && lz >= z0 && lz < z0 + S

  function update(dt, camPos) {
    const edge = shared.edge
    if (fill.soil) {
      let left = false
      for (let k = 0; k < N * N; k++) {
        if (soil[k] < 1) {
          soil[k] = Math.min(1, soil[k] + dt * (0.9 + edge[k] * 1.6))
          left = true
        }
      }
      ensureSoilMesh()
      dirty = countDirty = true
      if (!left) fill.soil = false
    }
    if (fill.water) {
      let left = false
      for (let k = 0; k < N * N; k++) {
        if (wet[k] < 1) {
          wet[k] = Math.min(1, wet[k] + dt * (0.6 + edge[k] * 1.4))
          left = true
        }
      }
      ensureGrass()
      growing = true
      dirty = countDirty = true
      if (!left) fill.water = false
    }
    if (growing) {
      let any = false
      const rate = MARS.grass.growRate * dt
      for (let k = 0; k < N * N; k++) {
        if (wet[k] >= COVER && grass[k] < 1) {
          grass[k] = Math.min(1, grass[k] + rate * (0.45 + edge[k]))
          any = true
        }
      }
      growing = any
      dirty = true
    }
    if (dirty) {
      upload()
      dirty = false
    }
    if (countDirty) recount()
    if (grassMesh && camPos) {
      const d = Math.hypot(camPos.x - cx, camPos.z - cz)
      grassMesh.visible = d < 110
    }
  }

  // Save: soil and water as bytes (grass regrows from the water on load).
  function serialize() {
    const out = new Uint8Array(N * N * 2)
    for (let k = 0; k < N * N; k++) {
      out[k] = Math.round(soil[k] * 255)
      out[N * N + k] = Math.round(wet[k] * 255)
    }
    let bin = ''
    for (let k = 0; k < out.length; k += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(k, k + 0x8000))
    return btoa(bin)
  }
  function load(b64) {
    try {
      const bin = atob(b64)
      if (bin.length !== N * N * 2) return
      let anySoil = false
      let anyWet = false
      for (let k = 0; k < N * N; k++) {
        soil[k] = bin.charCodeAt(k) / 255
        wet[k] = bin.charCodeAt(N * N + k) / 255
        grass[k] = wet[k] >= COVER && soil[k] >= COVER ? 1 : 0
        anySoil ||= soil[k] > 0
        anyWet ||= wet[k] > 0
      }
      if (anySoil) ensureSoilMesh()
      if (anyWet) ensureGrass()
      dirty = countDirty = true
    } catch {
      // A broken save just starts this square fresh.
    }
  }
  const isEmpty = () => counts.soil === 0 && !soilMesh

  // Gone for good (its area was baked into turf, turf.js): meshes, materials and the mask texture
  // are freed (the blade geometry and textures are shared and stay).
  function dispose() {
    for (const mesh of [soilMesh, grassMesh]) {
      if (!mesh) continue
      parent.remove(mesh)
      mesh.material.dispose()
      if (mesh === soilMesh) mesh.geometry.dispose()
      else mesh.dispose()
    }
    soilMesh = grassMesh = null
    tex.dispose()
  }

  return {
    i,
    j,
    cx,
    cz,
    tex,
    paint,
    localCoverage,
    contains,
    update,
    serialize,
    load,
    isEmpty,
    dispose,
    get counts() {
      if (countDirty) recount()
      return counts
    },
    get filling() {
      return fill.soil || fill.water
    },
    // Pour the rest in (auto-finish at MARS.doneAt, or Fill this area).
    finish(kind) {
      if (kind === 'soil') fill.soil = true
      else fill.water = true
    },
    // Instant full grass (loading a grown square).
    complete() {
      soil.fill(1)
      wet.fill(1)
      grass.fill(1)
      ensureSoilMesh()
      ensureGrass()
      dirty = countDirty = true
    },
    opts,
  }
}
