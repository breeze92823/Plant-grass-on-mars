import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  ConeGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector2,
} from 'three'
import { MARS } from '../config.js'
import { mulberry32 } from '../textures.js'
import { RAPIER, addFixed } from '../physics.js'
import { paintGlint, paintSand } from './paint.js'

// The open desert: a big rippled-sand ground that rolls into dunes past the
// walkable zone, flat-topped mesas fading into the dust haze, glints that
// twinkle on the sand around the player and slow-drifting dust motes.

// A basin rings the walkable square just past its walls (the Blue Mars ocean fills it: MARS.ocean),
// then the dunes rise.
function duneHeight(x, z) {
  const r = Math.hypot(x, z)
  const d = Math.max(Math.abs(x), Math.abs(z)) - MARS.bounds
  const b = MARS.ocean.basin
  const basin = d > b.from && d < b.to ? -b.depth * Math.sin(((d - b.from) / (b.to - b.from)) * Math.PI) : 0
  const k = Math.max(0, (r - MARS.bounds - 25) / 120)
  if (k <= 0) return basin
  const w = Math.sin(x * 0.021 + Math.sin(z * 0.013) * 2) * 0.5 + Math.sin(z * 0.017 + x * 0.006) * 0.5
  return basin + Math.min(1, k) * (6 + w * 7) + k * k * 6
}

export function buildDesert(root, preset) {
  const g = new Group()
  root.add(g)

  // --- Ground ---------------------------------------------------------------------
  const SIZE = 1100
  const seg = preset.particles < 0.5 ? 90 : 140
  const geo = new PlaneGeometry(SIZE, SIZE, seg, seg)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  const colors = []
  const c = new Color()
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    pos.setY(i, duneHeight(x, z) - 0.002)
    const n = Math.sin(x * 0.011) * Math.cos(z * 0.009) * 0.5 + Math.sin((x + z) * 0.03) * 0.25
    c.setRGB(1, 0.97 + n * 0.05, 0.95 + n * 0.06).multiplyScalar(0.94 + n * 0.08)
    colors.push(c.r, c.g, c.b)
  }
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  const sand = paintSand(preset.particles < 0.5 ? 256 : 512)
  const rep = SIZE / 13
  sand.map.repeat.set(rep, rep)
  sand.normalMap.repeat.set(rep, rep)
  const groundMat = new MeshStandardMaterial({ map: sand.map, normalMap: sand.normalMap, normalScale: new Vector2(1.1, 1.1), vertexColors: true, roughness: 0.88, metalness: 0 })
  const ground = new Mesh(geo, groundMat)
  ground.receiveShadow = true
  g.add(ground)

  const O = MARS.origin
  addFixed(RAPIER.ColliderDesc.cuboid(400, 0.5, 400), { x: O.x, y: -0.5, z: O.z })
  // Invisible walls at the edge of the walkable zone.
  const B = MARS.bounds
  for (const [x, z, hx, hz] of [[B, 0, 0.5, B], [-B, 0, 0.5, B], [0, B, B, 0.5], [0, -B, B, 0.5]]) addFixed(RAPIER.ColliderDesc.cuboid(hx, 20, hz), { x: O.x + x, y: 10, z: O.z + z })

  // --- Mesas on the horizon ---------------------------------------------------------------
  const rand = mulberry32(808)
  const mesaMat = new MeshStandardMaterial({ color: '#b5603a', roughness: 1, flatShading: true })
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2 + rand() * 0.3
    const d = 330 + rand() * 120
    const r = 25 + rand() * 45
    const h = 14 + rand() * 30
    const m = new Mesh(new ConeGeometry(r, h, 7 + Math.floor(rand() * 4), 1, false), mesaMat)
    m.geometry.translate(0, h / 2, 0)
    m.scale.set(1, 1, 0.6 + rand() * 0.8)
    m.position.set(Math.cos(a) * d, duneHeight(Math.cos(a) * d, Math.sin(a) * d) - 2, Math.sin(a) * d)
    m.rotation.y = rand() * 6
    // Flat tops: clip with a scale trick (cones with a cut look like buttes).
    m.geometry.attributes.position.array.forEach((v, idx, arr) => {
      if (idx % 3 === 1 && v > h * 0.72) arr[idx] = h * 0.72
    })
    m.geometry.computeVertexNormals()
    g.add(m)
  }

  // --- Sand glints: twinkling stars on the ground near the player -----------------------------
  const glintCount = Math.round(700 * preset.particles + 150)
  const gp = []
  const gs = []
  for (let k = 0; k < glintCount; k++) {
    gp.push((rand() - 0.5) * 120, 0.06, (rand() - 0.5) * 120)
    gs.push(rand() * 100, 0.6 + rand() * 1.6)
  }
  const glintGeo = new BufferGeometry()
  glintGeo.setAttribute('position', new Float32BufferAttribute(gp, 3))
  glintGeo.setAttribute('seed', new Float32BufferAttribute(gs, 2))
  const glintMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uCenter: { value: new Vector2() }, uMap: { value: paintGlint() }, uScale: { value: 300 } },
    vertexShader: /* glsl */ `
      attribute vec2 seed;
      uniform float uTime;
      uniform vec2 uCenter;
      uniform float uScale;
      varying float vA;
      void main() {
        vec3 p = position;
        p.xz = mod(p.xz - uCenter + 60.0, 120.0) - 60.0 + uCenter;
        float tw = sin(uTime * seed.y * 1.7 + seed.x);
        vA = pow(max(tw, 0.0), 10.0);
        vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
        float d = -mv.z;
        vA *= smoothstep(60.0, 20.0, d) * smoothstep(1.5, 4.0, d);
        gl_PointSize = uScale * (0.2 + vA * 0.25) / d;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying float vA;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).r * vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(1.0, 0.97, 0.9) * 1.6, a);
      }`,
  })
  const glints = new Points(glintGeo, glintMat)
  glints.frustumCulled = false
  g.add(glints)

  // --- Dust motes: small orange flecks drifting on the wind ------------------------------------
  const dustCount = Math.round(420 * preset.particles + 80)
  const dp = []
  const ds = []
  for (let k = 0; k < dustCount; k++) {
    dp.push((rand() - 0.5) * 70, rand() * 14, (rand() - 0.5) * 70)
    ds.push(rand() * 100, 0.5 + rand())
  }
  const dustGeo = new BufferGeometry()
  dustGeo.setAttribute('position', new Float32BufferAttribute(dp, 3))
  dustGeo.setAttribute('seed', new Float32BufferAttribute(ds, 2))
  const dustMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uCenter: { value: new Vector2() }, uScale: { value: 300 } },
    vertexShader: /* glsl */ `
      attribute vec2 seed;
      uniform float uTime;
      uniform vec2 uCenter;
      uniform float uScale;
      varying float vA;
      void main() {
        vec3 p = position;
        p.x += uTime * (1.6 + seed.y) + sin(uTime * 0.7 + seed.x) * 1.5;
        p.z += uTime * 0.5 * seed.y + cos(uTime * 0.5 + seed.x) * 1.2;
        p.y = mod(p.y + sin(uTime * 0.4 + seed.x) * 0.8 + uTime * 0.15, 14.0) + 0.2;
        p.xz = mod(p.xz - uCenter + 35.0, 70.0) - 35.0 + uCenter;
        vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
        float d = -mv.z;
        vA = smoothstep(35.0, 15.0, d) * smoothstep(0.5, 2.0, d) * 0.75;
        gl_PointSize = uScale * 0.06 * seed.y / d;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        gl_FragColor = vec4(0.93, 0.55, 0.32, vA);
      }`,
  })
  const dust = new Points(dustGeo, dustMat)
  dust.frustumCulled = false
  g.add(dust)

  return {
    group: g,
    // Point sizes are in pixels: follow the drawing-buffer height.
    setScale(px) {
      glintMat.uniforms.uScale.value = px
      dustMat.uniforms.uScale.value = px
    },
    update(dt, t, localCam) {
      glintMat.uniforms.uTime.value = t
      dustMat.uniforms.uTime.value = t
      glintMat.uniforms.uCenter.value.set(localCam.x, localCam.z)
      dustMat.uniforms.uCenter.value.set(localCam.x, localCam.z)
    },
  }
}
