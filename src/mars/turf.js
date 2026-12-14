import {
  Color,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  NearestFilter,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
  Vector2,
} from 'three'
import { MARS } from '../config.js'
import { mulberry32 } from '../textures.js'

// Finished areas, baked (step 6 of the design doc: phone performance). A grown area keeps no
// per-square plots (soil mesh, grass mesh, 128 x 128 masks): it is
//  - one flat turf mesh over its squares, and
//  - its squares lit in `grown`, a texture with one texel per square of the MARS.grid map;
// and one grass field draws the blades for all of them: a fixed set of instances on a square of
// MARS.turf.field m around the player, wrapping in world space as they move (blades never swim),
// hidden where `grown` is dark and faded out at the field's edge. One draw call, the same cost
// however much of the planet has grown. Squares still in progress keep their live plots.

const S = MARS.square
const G = MARS.grid
const HALF = (G - 1) / 2

const FIELD_HEAD = /* glsl */ `
  uniform sampler2D uGrown;
  uniform vec2 uCenter;
  uniform float uField;
  uniform float uSquare;
  uniform float uGrid;
  uniform float uTime;
  varying float vGrow;
  varying float vTint;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`

function fieldMaterial(grownTex) {
  const m = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
  const time = { value: 0 }
  const center = { value: new Vector2() }
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGrown = { value: grownTex }
    sh.uniforms.uCenter = center
    sh.uniforms.uField = { value: MARS.turf.field }
    sh.uniforms.uSquare = { value: S }
    sh.uniforms.uGrid = { value: G }
    sh.uniforms.uTime = time
    sh.uniforms.uYoung = { value: new Color('#c5d24a') }
    sh.uniforms.uMature = { value: new Color('#5fae2e') }
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + FIELD_HEAD).replace(
      '#include <begin_vertex>',
      `vec3 transformed = vec3(position);
      // Where this blade is now: its slot in the field, wrapped round the player.
      vec2 slot = instanceMatrix[3].xz;
      vec2 base = uCenter - uField * 0.5;
      vec2 world = base + mod(slot - base, uField);
      float rnd = hash(floor(world * 7.0) + slot);
      vec2 cell = floor(world / uSquare + 0.5);
      float grown = texture2D(uGrown, (cell + (uGrid - 1.0) * 0.5 + 0.5) / uGrid).r;
      vec2 off = abs(world - uCenter);
      float edge = 1.0 - smoothstep(uField * 0.5 - 9.0, uField * 0.5 - 1.0, max(off.x, off.y));
      float k = grown * edge;
      vGrow = 1.0;
      vTint = rnd;
      // Turn and size it from its place, then lean it in the wind.
      float a = rnd * 6.2831;
      float sc = (0.75 + rnd * 0.6) * ${MARS.turf.bladeScale.toFixed(2)};
      transformed.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * transformed.xz * sc;
      transformed.y *= sc * k;
      float sway = sin(uTime * 1.9 + world.x * 0.45 + world.y * 0.3) * 0.6 + sin(uTime * 3.1 + world.x * 1.3) * 0.25;
      transformed.z += position.y * position.y * (0.9 + sway) * 0.55 * k;
      transformed.x += position.y * position.y * sway * 0.35 * k;
      transformed.xz += world - slot;
      if (k < 0.02) transformed = vec3(0.0);`,
    )
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uYoung;\nuniform vec3 uMature;\nvarying float vGrow;\nvarying float vTint;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= mix(uYoung, uMature, smoothstep(0.3, 1.0, vGrow)) * (0.85 + vTint * 0.3);')
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;')
  }
  m.customProgramCacheKey = () => 'mars-turf-field'
  return { material: m, time, center }
}

// shared: plot.js createShared (the blade, the turf texture); preset: the graphics preset.
export function createTurf(parent, shared, preset) {
  const data = new Uint8Array(G * G)
  const grown = new DataTexture(data, G, G, RedFormat, UnsignedByteType)
  grown.magFilter = grown.minFilter = NearestFilter
  grown.needsUpdate = true

  // The turf all baked areas share: the grown-plot turf (plot.js mixes 92% turf over wet soil).
  const turfMap = shared.turfTex.clone()
  turfMap.wrapS = turfMap.wrapT = RepeatWrapping
  turfMap.needsUpdate = true
  const turfMat = new MeshStandardMaterial({ map: turfMap, color: '#e8e8e8', roughness: 0.95, metalness: 0 })

  // The grass field: blades on a jittered grid over [0, field)^2; the shader moves them.
  const tier = preset.particles < 0.5 ? 'low' : preset.particles < 0.8 ? 'coarse' : 'high'
  const count = MARS.turf.blades[tier]
  const F = MARS.turf.field
  const field = fieldMaterial(grown)
  const blades = new InstancedMesh(shared.blade, field.material, count)
  const rand = mulberry32(919)
  const side = Math.ceil(Math.sqrt(count))
  const cell = F / side
  const m = new Matrix4()
  for (let k = 0; k < count; k++) {
    m.makeTranslation(((k % side) + rand()) * cell, 0, (Math.floor(k / side) + rand()) * cell)
    blades.setMatrixAt(k, m)
  }
  blades.instanceMatrix.needsUpdate = true
  blades.frustumCulled = false
  blades.castShadow = blades.receiveShadow = false
  blades.position.y = MARS.turf.y - 0.02
  blades.visible = false // until something has grown
  parent.add(blades)

  const meshes = new Map() // area id -> its turf mesh
  return {
    // An area is done: its squares become turf (the caller frees their plots).
    bake(id, [x0, x1, z0, z1]) {
      if (meshes.has(id)) return
      const w = (x1 - x0 + 1) * S
      const h = (z1 - z0 + 1) * S
      const geo = new PlaneGeometry(w, h, x1 - x0 + 1, z1 - z0 + 1)
      geo.rotateX(-Math.PI / 2)
      const cx = ((x0 + x1) / 2) * S
      const cz = ((z0 + z1) / 2) * S
      geo.translate(cx, MARS.turf.y, cz)
      // World-space texture coordinates, at the scale plot.js paints its turf (0.42 per m).
      const pos = geo.attributes.position
      const uv = []
      for (let k = 0; k < pos.count; k++) uv.push(pos.getX(k) * 0.42, pos.getZ(k) * 0.42)
      geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
      const mesh = new Mesh(geo, turfMat)
      mesh.receiveShadow = true
      parent.add(mesh)
      meshes.set(id, mesh)
      for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
        const gi = i + HALF
        const gj = j + HALF
        if (gi >= 0 && gj >= 0 && gi < G && gj < G) data[gj * G + gi] = 255
      }
      grown.needsUpdate = true
      blades.visible = true
    },
    // Every frame: the field follows `at` (Mars-local m).
    update(dt, t, at) {
      field.time.value = t
      field.center.value.x = at.x
      field.center.value.y = at.z
    },
    get count() {
      return meshes.size
    },
  }
}
