import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  Quaternion,
  RingGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { PAD_COLORS, PARTY, STATION } from '../config.js'
import { RAPIER, addFixed } from '../physics.js'
import { neon, solidPole, std } from '../propkit.js'
import { mulberry32, toTexture } from '../textures.js'
import { faceCentre, glowRingMaterial, polar } from './geo.js'
import { paintPadSign } from './signs.js'

// The six launch pads: a grass disc in a white rim studded with light dashes,
// a sign behind each, and (while a party holds the pad) a hologram column,
// rising sparkles and a coloured floor glow. The rim dashes fill up with the
// party: n of 4 seats = n quarters of the ring in the state colour.
const S = STATION
const SEGMENTS = 28
const TAU = Math.PI * 2
const dummy = new Object3D()
const col = new Color()
const WHITE = new Color('#eef3f8')
const STATE_COLORS = Object.fromEntries(Object.entries(PAD_COLORS).map(([k, v]) => [k, new Color(v)]))

const holoVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`
const holoFragment = /* glsl */ `
  uniform vec3 color;
  uniform float alpha;
  uniform float time;
  varying vec2 vUv;
  void main() {
    float fade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.7);
    float band = smoothstep(0.75, 1.0, fract(vUv.y * 5.0 - time * 0.7));
    float a = fade * alpha * (0.35 + 0.65 * band) * 0.4;
    gl_FragColor = vec4(color, a);
  }`

const sparkVertex = /* glsl */ `
  attribute vec3 seed;
  uniform float time;
  uniform float alpha;
  uniform float scale;
  varying float vA;
  void main() {
    float t = fract(time * (0.18 + seed.x * 0.2) + seed.y);
    float a = seed.y * 6.2831 + time * (0.4 + seed.z);
    float r = seed.z * ${(S.padRadius * 0.9).toFixed(2)};
    vec3 p = vec3(cos(a) * r, 0.2 + t * 3.8, sin(a) * r);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = scale * (1.0 - t * 0.6) * (0.6 + seed.x) / -mv.z;
    vA = sin(t * 3.1416) * alpha;
  }`
const sparkFragment = /* glsl */ `
  uniform vec3 color;
  varying float vA;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d);
    float core = smoothstep(0.5, 0.0, r);
    float cross = max(smoothstep(0.06, 0.0, abs(d.x)), smoothstep(0.06, 0.0, abs(d.y))) * smoothstep(0.5, 0.1, r);
    float a = (core * core + cross * 0.6) * vA;
    gl_FragColor = vec4(mix(color, vec3(1.0), core * 0.5), a);
  }`

export function createPads(scene, preset, grassCanvas) {
  const N = S.padBearings.length
  const outer = S.padRadius + S.rimWidth
  const hi = preset.particles >= 0.9

  // --- Bodies: rim, grass, light dashes (instanced over all pads) ---
  const base = new InstancedMesh(new CylinderGeometry(outer, outer + 0.07, 0.24, 64), std('#f4f6f9', { roughness: 0.45 }), N)
  base.receiveShadow = true
  const lip = new InstancedMesh(new RingGeometry(S.padRadius - 0.04, S.padRadius + 0.1, 64).rotateX(-Math.PI / 2), std('#c7ccd6', { roughness: 0.5 }), N)
  const grassTex = toTexture(grassCanvas, { repeat: 1.6, srgb: true })
  const grass = new InstancedMesh(new CircleGeometry(S.padRadius, 56).rotateX(-Math.PI / 2), new MeshStandardMaterial({ map: grassTex, roughness: 0.95 }), N)
  grass.receiveShadow = true
  const segLen = ((TAU * (S.padRadius + S.rimWidth * 0.5)) / SEGMENTS) * 0.58
  const lights = new InstancedMesh(new BoxGeometry(segLen, 0.05, 0.2), neon('#ffffff', 2.2), N * SEGMENTS)

  const pads = []
  const sparkGeo = new BufferGeometry()
  {
    const rand = mulberry32(31)
    const count = Math.round(44 * preset.particles) + 8
    const seeds = []
    const pos = []
    for (let i = 0; i < count; i++) {
      seeds.push(rand(), rand(), rand())
      pos.push(0, 0, 0)
    }
    sparkGeo.setAttribute('position', new Float32BufferAttribute(pos, 3))
    sparkGeo.setAttribute('seed', new Float32BufferAttribute(seeds, 3))
  }
  const holoGeo = new CylinderGeometry(S.padRadius * 0.96, S.padRadius * 0.96, 3.6, 40, 1, true).translate(0, 1.8 + 0.24, 0)
  const haloGeo = new RingGeometry(outer - 0.2, outer + 1.7, 64, 1)

  // Sign frames + poles of every pad, merged into one mesh.
  const frameGeos = []
  const signW = 6.6
  const signH = 3.3
  const signY = 3.45
  const tilt = -0.27
  const poleGeo = new CylinderGeometry(0.1, 0.1, signY, 10)
  const frameGeo = new BoxGeometry(signW + 0.36, signH + 0.36, 0.22)
  const faceGeo = new PlaneGeometry(signW, signH)

  for (let i = 0; i < N; i++) {
    const b = S.padBearings[i]
    const p = polar(S.padRing, b)
    const yaw = faceCentre(b)
    dummy.position.set(p.x, 0.12, p.z)
    dummy.rotation.set(0, yaw, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    base.setMatrixAt(i, dummy.matrix)
    dummy.position.y = 0.245
    dummy.updateMatrix()
    grass.setMatrixAt(i, dummy.matrix)
    dummy.position.y = 0.243
    dummy.updateMatrix()
    lip.setMatrixAt(i, dummy.matrix)
    addFixed(RAPIER.ColliderDesc.cylinder(0.12, outer), { x: p.x, y: 0.12, z: p.z })

    // Dashes start on the side facing the sign and run clockwise.
    for (let j = 0; j < SEGMENTS; j++) {
      const a = b + 180 + (j / SEGMENTS) * 360
      const q = polar(S.padRadius + S.rimWidth * 0.5, a)
      dummy.position.set(p.x + q.x, 0.245, p.z + q.z)
      dummy.rotation.set(0, faceCentre(a), 0)
      dummy.updateMatrix()
      lights.setMatrixAt(i * SEGMENTS + j, dummy.matrix)
      lights.setColorAt(i * SEGMENTS + j, WHITE)
    }

    // Aura: hologram column, sparkles, floor glow. Hidden while the pad is free.
    const holoMat = new ShaderMaterial({
      uniforms: { color: { value: new Color() }, alpha: { value: 0 }, time: { value: 0 } },
      vertexShader: holoVertex,
      fragmentShader: holoFragment,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    })
    const holo = new Mesh(holoGeo, holoMat)
    holo.position.set(p.x, 0, p.z)
    holo.visible = false
    holo.renderOrder = 3
    const sparkMat = new ShaderMaterial({
      uniforms: { color: { value: new Color() }, alpha: { value: 0 }, time: { value: 0 }, scale: { value: 520 } },
      vertexShader: sparkVertex,
      fragmentShader: sparkFragment,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    const sparks = new Points(sparkGeo, sparkMat)
    sparks.position.set(p.x, 0, p.z)
    sparks.frustumCulled = false
    sparks.visible = false
    sparks.renderOrder = 4
    const haloMat = glowRingMaterial('#5ff4e6', outer, 0.5, 0.3)
    const halo = new Mesh(haloGeo, haloMat)
    halo.rotation.x = -Math.PI / 2
    halo.position.set(p.x, 0.03, p.z)
    halo.renderOrder = 2
    scene.add(holo, sparks, halo)

    // Sign behind the pad.
    const sp = polar(S.signRadius, b)
    const sign = new Object3D()
    sign.position.set(sp.x, 0, sp.z)
    sign.rotation.y = yaw
    sign.updateMatrix()
    for (const x of [-signW * 0.36, signW * 0.36]) {
      dummy.position.set(x, signY / 2, -0.35)
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      frameGeos.push(poleGeo.clone().applyMatrix4(dummy.matrix.premultiply(sign.matrix)))
      solidPole(0.15, signY, sp.x + Math.cos(yaw) * x, sp.z - Math.sin(yaw) * x)
    }
    dummy.position.set(0, signY + signH / 2 - 0.3, -0.2)
    dummy.rotation.set(tilt, 0, 0)
    dummy.updateMatrix()
    const boardMatrix = dummy.matrix.clone().premultiply(sign.matrix)
    frameGeos.push(frameGeo.clone().applyMatrix4(boardMatrix))
    // Out of jumping reach; keeps the chase camera from ending up behind the board.
    {
      const c = new Vector3().setFromMatrixPosition(boardMatrix)
      addFixed(RAPIER.ColliderDesc.cuboid(signW / 2 + 0.2, signH / 2 + 1.1, 0.35), c, new Quaternion().setFromRotationMatrix(boardMatrix))
    }

    const painter = paintPadSign(hi ? 1024 : 512)
    const tex = new CanvasTexture(painter.canvas)
    tex.colorSpace = SRGBColorSpace
    tex.anisotropy = 4
    painter.onRepaint = () => (tex.needsUpdate = true)
    const face = new Mesh(faceGeo, new MeshStandardMaterial({ map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.4, roughness: 0.7 }))
    face.matrixAutoUpdate = false
    dummy.position.set(0, 0, 0.115)
    dummy.rotation.set(0, 0, 0)
    dummy.updateMatrix()
    face.matrix.copy(dummy.matrix).premultiply(boardMatrix)
    scene.add(face)

    const pad = {
      index: i,
      bearing: b,
      x: p.x,
      z: p.z,
      yaw,
      view: { state: 'free', count: 0, leader: '', mars: '', countdown: 0 },
      aura: 0, // eased 0..1 visibility of the hologram + sparkles
      holo,
      sparks,
      halo,
      painter,
    }
    painter.repaint(pad.view)
    pads.push(pad)
  }

  const frames = new Mesh(mergeGeometries(frameGeos), std(S.colors.signFrame, { roughness: 0.6 }))
  frames.castShadow = true
  scene.add(base, lip, grass, lights, frames)

  const seatOffsets = [
    [0, 0.7],
    [-1.35, -0.35],
    [1.35, -0.35],
    [0, -1.35],
  ]

  return {
    pads,
    outerRadius: outer,
    // view: { state, count, leader, mars, countdown }
    setView(i, view) {
      Object.assign(pads[i].view, view)
      pads[i].painter.repaint(pads[i].view)
    },
    // Pad index under (x, z) when standing on or just above it, else -1.
    padAt(x, z, y = 0) {
      if (y > 1.4) return -1
      for (const pad of pads) {
        const dx = x - pad.x
        const dz = z - pad.z
        if (dx * dx + dz * dz < (S.padRadius + 0.2) * (S.padRadius + 0.2)) return pad.index
      }
      return -1
    },
    // World spot for seat k on pad i (seat 0 = the leader's, toward the sign).
    seat(i, k, out = { x: 0, z: 0 }) {
      const pad = pads[i]
      const [lx, lz] = seatOffsets[k % seatOffsets.length]
      // local +Z points at the station centre; the sign is behind (-Z).
      const c = Math.cos(pad.yaw)
      const s = Math.sin(pad.yaw)
      out.x = pad.x + c * lx + s * -lz
      out.z = pad.z - s * lx + c * -lz
      return out
    },
    update(dt, t) {
      for (const pad of pads) {
        const v = pad.view
        const active = v.state !== 'free'
        pad.aura += ((active ? 1 : 0) - pad.aura) * (1 - Math.exp(-4 * dt))
        const show = pad.aura > 0.01
        pad.holo.visible = show
        pad.sparks.visible = show && preset.particles > 0.3
        const sc = STATE_COLORS[v.state]
        if (show) {
          pad.holo.material.uniforms.color.value.copy(sc)
          pad.holo.material.uniforms.alpha.value = pad.aura * (v.state === 'launching' ? 1.6 + Math.sin(t * 10) * 0.4 : 1)
          pad.holo.material.uniforms.time.value = t
          pad.sparks.material.uniforms.color.value.copy(sc)
          pad.sparks.material.uniforms.alpha.value = pad.aura
          pad.sparks.material.uniforms.time.value = t + pad.index * 3.7
        }
        const hu = pad.halo.material.uniforms
        hu.color.value.copy(active ? sc : STATE_COLORS.free)
        hu.strength.value = active ? 0.55 + 0.15 * Math.sin(t * 3) : 0.22 + 0.08 * Math.sin(t * 1.6 + pad.index)

        // Rim dashes: n quarters lit in the state colour, a white chase otherwise.
        const fill = active ? Math.max(1, v.count) / PARTY.maxSize : 0
        const blink = v.state === 'launching' ? (Math.sin(t * 14) > -0.2 ? 1 : 0.35) : 1
        for (let j = 0; j < SEGMENTS; j++) {
          const u = j / SEGMENTS
          let k
          if (u < fill - 1e-4) {
            k = (0.8 + 0.2 * Math.sin(t * 6 - u * 14)) * blink
            col.copy(sc).multiplyScalar(k)
          } else {
            const wave = Math.pow(0.5 + 0.5 * Math.sin(u * TAU * 2 - t * 3 + pad.index), 6)
            k = 0.62 + 0.38 * wave
            col.copy(WHITE).multiplyScalar(k)
          }
          lights.setColorAt(pad.index * SEGMENTS + j, col)
        }
      }
      lights.instanceColor.needsUpdate = true
    },
  }
}
