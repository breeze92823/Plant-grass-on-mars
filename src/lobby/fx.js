import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  Points,
  RingGeometry,
  ShaderMaterial,
} from 'three'
import { STATION } from '../config.js'
import { mulberry32 } from '../textures.js'

// Particles and one-shot effects for the lobby. Everything ambient runs in
// shaders (no per-frame CPU work); the burst pool only touches live particles.
//   motes       pollen / firefly glints drifting round the tree and dome
//   butterflies a few fluttering round the planter (one draw call)
//   burst()     confetti / sparkle pops (pads, joins, arrivals, launches)
//   shockwave() expanding ring on the floor
//   beam()      a column of light shooting up from a pad (launch)

const pointFrag = /* glsl */ `
  varying vec3 vC;
  varying float vA;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d);
    float core = smoothstep(0.5, 0.0, r);
    float cross = max(smoothstep(0.07, 0.0, abs(d.x)), smoothstep(0.07, 0.0, abs(d.y))) * smoothstep(0.5, 0.05, r);
    gl_FragColor = vec4(mix(vC, vec3(1.0), core * core * 0.6), (core * core + cross * 0.5) * vA);
  }`

function makeMotes(count) {
  const r = mulberry32(12)
  const pos = []
  const seed = []
  const colors = []
  const warm = new Color('#fff3a0')
  const cool = new Color('#a8fff2')
  for (let i = 0; i < count; i++) {
    const nearTree = i < count * 0.6
    const a = r() * Math.PI * 2
    const d = nearTree ? 1.5 + r() * 7 : 6 + r() * 19
    pos.push(Math.cos(a) * d, nearTree ? 1 + r() * 7 : 2 + r() * 12, Math.sin(a) * d)
    seed.push(r(), r(), r())
    const c = nearTree ? warm : cool
    colors.push(c.r, c.g, c.b)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('seed', new Float32BufferAttribute(seed, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  const mat = new ShaderMaterial({
    uniforms: { time: { value: 0 }, scale: { value: 150 } },
    vertexShader: /* glsl */ `
      attribute vec3 seed;
      attribute vec3 color;
      uniform float time;
      uniform float scale;
      varying vec3 vC;
      varying float vA;
      void main() {
        float t = time * (0.15 + seed.x * 0.2);
        vec3 p = position + vec3(sin(t + seed.y * 20.0) * 1.2, sin(t * 1.3 + seed.z * 10.0) * 0.8, cos(t * 0.9 + seed.x * 30.0) * 1.2);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = scale * (0.35 + seed.z * 0.5) / -mv.z;
        vA = (0.25 + 0.75 * pow(max(0.5 + 0.5 * sin(time * (1.0 + seed.y * 2.5) + seed.x * 50.0), 0.0), 3.0)) * 0.75;
        vC = color;
      }`,
    fragmentShader: pointFrag,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  const pts = new Points(geo, mat)
  pts.frustumCulled = false
  pts.renderOrder = 6
  return pts
}

// Butterflies: each is two wing quads hinged on its body; path + flap in the shader.
function makeButterflies(count) {
  const pos = []
  const attr = [] // id, side, wing u, wing v
  const colors = []
  const palette = ['#ffb347', '#7fd3ff', '#ff7ac8', '#fff36b', '#b48bff', '#ffffff']
  const c = new Color()
  for (let b = 0; b < count; b++) {
    c.set(palette[b % palette.length])
    for (const side of [-1, 1]) {
      // quad: (0,0)-(1,0)-(0,1)-(1,1) in wing space, two triangles
      const quad = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 0],
        [1, 1],
        [0, 1],
      ]
      for (const [u, v] of quad) {
        pos.push(0, 0, 0)
        attr.push(b, side, u, v)
        colors.push(c.r, c.g, c.b)
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('wing', new Float32BufferAttribute(attr, 4))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  const mat = new ShaderMaterial({
    uniforms: { time: { value: 0 }, base: { value: STATION.planterHeight } },
    vertexShader: /* glsl */ `
      attribute vec4 wing;
      attribute vec3 color;
      uniform float time;
      uniform float base;
      varying vec2 vUv;
      varying vec3 vC;
      vec3 path(float id, float t) {
        float r = 3.2 + mod(id * 1.7, 3.5);
        float sp = 0.22 + mod(id * 0.37, 0.18);
        float a = t * sp + id * 2.1;
        return vec3(cos(a) * r + sin(t * 0.7 + id) * 0.8, base + 1.4 + sin(t * 0.9 + id * 3.0) * 0.9 + mod(id, 2.0) * 1.2, sin(a) * r + cos(t * 0.6 + id) * 0.8);
      }
      void main() {
        float id = wing.x;
        float side = wing.y;
        vec3 p0 = path(id, time);
        vec3 p1 = path(id, time + 0.05);
        vec3 d = p1 - p0;
        vec3 fwd = length(d) > 1e-5 ? normalize(d) : vec3(0.0, 0.0, 1.0);
        vec3 sv = cross(fwd, vec3(0.0, 1.0, 0.0));
        vec3 right = length(sv) > 1e-4 ? normalize(sv) : vec3(1.0, 0.0, 0.0);
        vec3 up = cross(right, fwd);
        float flap = sin(time * 16.0 + id * 5.0) * 1.1 + 0.25;
        float size = 0.32;
        // wing space: u along the span, v along the body
        float span = wing.z * size;
        float along = (wing.w - 0.45) * size * 1.3;
        vec3 spanDir = right * side * cos(flap) + up * sin(flap);
        vec3 p = p0 + spanDir * span + fwd * along;
        vUv = vec2(wing.z, wing.w);
        vC = color;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vC;
      void main() {
        vec2 q = vUv - vec2(0.0, 0.5);
        float upper = length((q - vec2(0.42, 0.18)) / vec2(0.55, 0.36));
        float lower = length((q - vec2(0.32, -0.2)) / vec2(0.36, 0.28));
        float m = min(upper, lower);
        if (m > 1.0) discard;
        float edge = smoothstep(0.7, 1.0, m);
        vec3 col = mix(vC, vC * 0.35, edge);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: DoubleSide,
  })
  const mesh = new Mesh(geo, mat)
  mesh.frustumCulled = false
  return mesh
}

export function createFx(scene, preset) {
  const q = preset.particles

  const motes = makeMotes(Math.round(170 * q) + 20)
  const butterflies = makeButterflies(q >= 0.5 ? 6 : 3)
  scene.add(motes, butterflies)

  // --- Burst pool ---------------------------------------------------------------------
  const MAX = Math.round(700 * q) + 100
  const pos = new Float32Array(MAX * 3)
  const vel = new Float32Array(MAX * 3)
  const colors = new Float32Array(MAX * 3)
  const life = new Float32Array(MAX) // seconds left
  const span = new Float32Array(MAX)
  const alpha = new Float32Array(MAX)
  const size = new Float32Array(MAX)
  const drag = new Float32Array(MAX)
  const grav = new Float32Array(MAX)
  let cursor = 0
  let live = 0
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.setAttribute('alpha', new Float32BufferAttribute(alpha, 1))
  geo.setAttribute('size', new Float32BufferAttribute(size, 1))
  const burstMat = new ShaderMaterial({
    uniforms: { scale: { value: 420 } },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float alpha;
      attribute float size;
      uniform float scale;
      varying vec3 vC;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = alpha > 0.0 ? scale * size / -mv.z : 0.0;
        vC = color;
        vA = alpha;
      }`,
    fragmentShader: pointFrag,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  const burstPoints = new Points(geo, burstMat)
  burstPoints.frustumCulled = false
  burstPoints.renderOrder = 7
  scene.add(burstPoints)

  const tmpC = new Color()
  // opts: { count, color(s), speed, up, spread, life, size, gravity, drag, radius }
  function burst(x, y, z, opts = {}) {
    const n = Math.max(1, Math.round((opts.count ?? 30) * Math.max(0.4, q)))
    const cols = Array.isArray(opts.colors) ? opts.colors : [opts.color ?? '#ffffff']
    for (let k = 0; k < n; k++) {
      const i = cursor
      cursor = (cursor + 1) % MAX
      const a = Math.random() * Math.PI * 2
      const rr = (opts.radius ?? 0) * Math.sqrt(Math.random())
      pos[i * 3] = x + Math.cos(a) * rr
      pos[i * 3 + 1] = y
      pos[i * 3 + 2] = z + Math.sin(a) * rr
      const sp = (opts.speed ?? 5) * (0.4 + Math.random() * 0.6)
      const spread = opts.spread ?? 1
      vel[i * 3] = Math.cos(a) * sp * spread
      vel[i * 3 + 1] = (opts.up ?? 4) * (0.5 + Math.random() * 0.8)
      vel[i * 3 + 2] = Math.sin(a) * sp * spread
      tmpC.set(cols[k % cols.length])
      colors[i * 3] = tmpC.r
      colors[i * 3 + 1] = tmpC.g
      colors[i * 3 + 2] = tmpC.b
      span[i] = life[i] = (opts.life ?? 1.2) * (0.6 + Math.random() * 0.6)
      size[i] = (opts.size ?? 1) * (0.5 + Math.random() * 0.8)
      grav[i] = opts.gravity ?? -6
      drag[i] = opts.drag ?? 1.5
      alpha[i] = 1
    }
    live = MAX
  }

  // --- Shockwave rings + light beams (small pools) ----------------------------------------
  const ringMat = () =>
    new ShaderMaterial({
      uniforms: { color: { value: new Color() }, alpha: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        uniform float alpha;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = smoothstep(0.78, 0.95, d) * smoothstep(1.0, 0.95, d) * alpha;
          gl_FragColor = vec4(color * 1.6, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    })
  const rings = []
  for (let i = 0; i < 4; i++) {
    const m = new Mesh(new RingGeometry(0.01, 1, 64, 1), ringMat())
    // RingGeometry UVs map the disc onto 0..1, which the shader turns back into a radius.
    m.rotation.x = -Math.PI / 2
    m.visible = false
    m.renderOrder = 8
    scene.add(m)
    rings.push({ mesh: m, t: 0, dur: 1, from: 1, to: 6 })
  }
  let ringNext = 0
  function shockwave(x, y, z, color, from = 1, to = 7, dur = 0.8) {
    const r = rings[ringNext]
    ringNext = (ringNext + 1) % rings.length
    r.mesh.position.set(x, y + 0.06, z)
    r.mesh.material.uniforms.color.value.set(color)
    r.t = 0
    r.dur = dur
    r.from = from
    r.to = to
    r.mesh.visible = true
  }

  const beamGeo = new CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0)
  const beams = []
  for (let i = 0; i < 2; i++) {
    const m = new Mesh(
      beamGeo,
      new ShaderMaterial({
        uniforms: { color: { value: new Color() }, alpha: { value: 0 }, time: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: /* glsl */ `
          uniform vec3 color;
          uniform float alpha;
          uniform float time;
          varying vec2 vUv;
          void main() {
            float streak = 0.6 + 0.4 * sin(vUv.x * 40.0 + time * 9.0) * sin(vUv.y * 6.0 - time * 14.0);
            float a = (1.0 - vUv.y * 0.85) * streak * alpha;
            gl_FragColor = vec4(mix(color, vec3(1.0), 0.45) * 1.8, a);
          }`,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
      }),
    )
    m.visible = false
    m.renderOrder = 8
    scene.add(m)
    beams.push({ mesh: m, t: 0, dur: 1, radius: 2 })
  }
  let beamNext = 0
  function beam(x, z, color, radius = 2.4, dur = 2.6) {
    const b = beams[beamNext]
    beamNext = (beamNext + 1) % beams.length
    b.mesh.position.set(x, 0.2, z)
    b.mesh.material.uniforms.color.value.set(color)
    b.t = 0
    b.dur = dur
    b.radius = radius
    b.mesh.visible = true
  }

  return {
    burst,
    shockwave,
    beam,
    update(dt, t) {
      motes.material.uniforms.time.value = t
      butterflies.material.uniforms.time.value = t

      if (live > 0) {
        let any = false
        for (let i = 0; i < MAX; i++) {
          if (life[i] <= 0) continue
          life[i] -= dt
          if (life[i] <= 0) {
            alpha[i] = 0
            continue
          }
          any = true
          const k = Math.exp(-drag[i] * dt)
          vel[i * 3] *= k
          vel[i * 3 + 2] *= k
          vel[i * 3 + 1] = vel[i * 3 + 1] * k + grav[i] * dt
          pos[i * 3] += vel[i * 3] * dt
          pos[i * 3 + 1] += vel[i * 3 + 1] * dt
          pos[i * 3 + 2] += vel[i * 3 + 2] * dt
          const f = life[i] / span[i]
          alpha[i] = Math.min(1, f * 2.5)
        }
        geo.attributes.position.needsUpdate = true
        geo.attributes.color.needsUpdate = true
        geo.attributes.alpha.needsUpdate = true
        geo.attributes.size.needsUpdate = true
        if (!any) live = 0
      }

      for (const r of rings) {
        if (!r.mesh.visible) continue
        r.t += dt
        const k = r.t / r.dur
        if (k >= 1) {
          r.mesh.visible = false
          continue
        }
        const s = r.from + (r.to - r.from) * (1 - Math.pow(1 - k, 3))
        r.mesh.scale.set(s, s, s)
        r.mesh.material.uniforms.alpha.value = 1 - k
      }
      for (const b of beams) {
        if (!b.mesh.visible) continue
        b.t += dt
        const k = b.t / b.dur
        if (k >= 1) {
          b.mesh.visible = false
          continue
        }
        const grow = Math.min(1, b.t / 0.35)
        b.mesh.scale.set(b.radius * (1 - k * 0.5), 60 * grow, b.radius * (1 - k * 0.5))
        b.mesh.material.uniforms.alpha.value = Math.sin(Math.min(1, k * 1.3) * Math.PI) * 1.1
        b.mesh.material.uniforms.time.value = t
      }
    },
  }
}
