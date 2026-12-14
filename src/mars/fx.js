import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DodecahedronGeometry,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  Quaternion,
  RingGeometry,
  ShaderMaterial,
  Vector3,
} from 'three'

// Particles and markers for Mars, all pooled (no allocation per frame):
//  - clods: little soil rocks (instanced, lit) that arc from the nozzle and bounce
//  - sparks: one Points cloud for soil grains, water drops, dust puffs, mist,
//    confetti and sparkles (per-particle colour, size, fade, gravity, drag)
//  - rings: splash / shockwave rings on the ground
//  - the target ring under the pour, and the glowing guide line on the ground.
const UP = new Vector3(0, 1, 0)

export function createMarsFx(root, preset) {
  const q = preset.particles

  // --- Clods ---------------------------------------------------------------------------------
  const CLODS = Math.round(240 * q + 40)
  const clodMesh = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ color: '#5a3b2a', roughness: 0.95, flatShading: true }), CLODS)
  clodMesh.instanceMatrix.setUsage(DynamicDrawUsage)
  clodMesh.frustumCulled = false
  clodMesh.castShadow = false
  root.add(clodMesh)
  const clods = []
  for (let i = 0; i < CLODS; i++) clods.push({ life: 0, p: new Vector3(), v: new Vector3(), s: 0.05, rot: new Vector3(), bounced: false })
  let clodNext = 0
  const tmpM = new Matrix4()
  const tmpQ = new Quaternion()
  const tmpS = new Vector3()
  const zero = new Matrix4().makeScale(0, 0, 0)
  for (let i = 0; i < CLODS; i++) clodMesh.setMatrixAt(i, zero)
  function clod(p, v, size) {
    const c = clods[clodNext]
    clodNext = (clodNext + 1) % CLODS
    c.life = 1.6
    c.p.copy(p)
    c.v.copy(v)
    c.s = size
    c.bounced = false
    c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)
  }

  // --- Sparks (one Points cloud) ------------------------------------------------------------------
  const SPARKS = Math.round(1800 * q + 300)
  const pos = new Float32Array(SPARKS * 3)
  const col = new Float32Array(SPARKS * 3)
  const alpha = new Float32Array(SPARKS)
  const size = new Float32Array(SPARKS)
  const shape = new Float32Array(SPARKS) // 0 = soft round, 1 = square fleck, 2 = streak (drop)
  const sp = []
  for (let i = 0; i < SPARKS; i++) sp.push({ life: 0, max: 1, v: new Vector3(), g: 0, drag: 0, s0: 0, s1: 0, a0: 1, ground: 0 })
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage))
  geo.setAttribute('color', new BufferAttribute(col, 3).setUsage(DynamicDrawUsage))
  geo.setAttribute('alpha', new BufferAttribute(alpha, 1).setUsage(DynamicDrawUsage))
  geo.setAttribute('size', new BufferAttribute(size, 1).setUsage(DynamicDrawUsage))
  geo.setAttribute('shape', new BufferAttribute(shape, 1).setUsage(DynamicDrawUsage))
  const sparkMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uScale: { value: 400 } },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float alpha;
      attribute float size;
      attribute float shape;
      uniform float uScale;
      varying vec3 vC;
      varying float vA;
      varying float vS;
      void main() {
        vC = color;
        vA = alpha;
        vS = shape;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * uScale / max(0.1, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC;
      varying float vA;
      varying float vS;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float a;
        if (vS > 1.5) a = smoothstep(0.5, 0.15, length(c * vec2(2.2, 0.8)));
        else if (vS > 0.5) a = step(max(abs(c.x), abs(c.y)), 0.32);
        else a = smoothstep(0.5, 0.0, length(c));
        a *= vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vC, a);
      }`,
  })
  const sparks = new Points(geo, sparkMat)
  sparks.frustumCulled = false
  sparks.renderOrder = 3
  root.add(sparks)
  let sparkNext = 0
  const tmpC = new Color()
  function spark(p, v, { color = '#ffffff', life = 1, size: s0 = 0.08, end = null, gravity = -9, drag = 0, alpha: a0 = 1, shape: sh = 0, ground = 0 } = {}) {
    const i = sparkNext
    sparkNext = (sparkNext + 1) % SPARKS
    const s = sp[i]
    s.life = s.max = life
    s.v.copy(v)
    s.g = gravity
    s.drag = drag
    s.s0 = s0
    s.s1 = end ?? s0
    s.a0 = a0
    s.ground = ground
    pos[i * 3] = p.x
    pos[i * 3 + 1] = p.y
    pos[i * 3 + 2] = p.z
    tmpC.set(color)
    col[i * 3] = tmpC.r
    col[i * 3 + 1] = tmpC.g
    col[i * 3 + 2] = tmpC.b
    shape[i] = sh
  }

  // --- Ground rings ---------------------------------------------------------------------------------
  const RINGS = 14
  const ringGeo = new RingGeometry(0.85, 1, 40)
  ringGeo.rotateX(-Math.PI / 2)
  const rings = []
  for (let i = 0; i < RINGS; i++) {
    const m = new Mesh(ringGeo, new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending }))
    m.visible = false
    root.add(m)
    rings.push({ m, life: 0, max: 1, r0: 0, r1: 1, a: 1 })
  }
  let ringNext = 0
  function ring(x, y, z, color, r0, r1, life = 0.6, a = 0.8) {
    const r = rings[ringNext]
    ringNext = (ringNext + 1) % RINGS
    r.m.position.set(x, y, z)
    r.m.material.color.set(color)
    r.m.visible = true
    r.life = r.max = life
    r.r0 = r0
    r.r1 = r1
    r.a = a
  }

  // --- Target ring (where the pour lands) ----------------------------------------------------------------
  const cursorGeo = new RingGeometry(0.9, 1.0, 64)
  cursorGeo.rotateX(-Math.PI / 2)
  const cursor = new Mesh(cursorGeo, new MeshBasicMaterial({ color: '#ff8a2a', transparent: true, opacity: 0.95, depthWrite: false }))
  cursor.renderOrder = 4
  const cursorFill = new Mesh(new RingGeometry(0, 0.9, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: '#ff8a2a', transparent: true, opacity: 0.08, depthWrite: false }))
  cursor.add(cursorFill)
  root.add(cursor)

  // --- Guide line: glowing tiles on the ground, flowing toward the goal ----------------------------------------
  const TILES = 48
  const tileGeo = new PlaneGeometry(0.5, 0.9)
  tileGeo.rotateX(-Math.PI / 2)
  const tileIndex = new Float32Array(TILES)
  for (let i = 0; i < TILES; i++) tileIndex[i] = i
  tileGeo.setAttribute('aIndex', new InstancedBufferAttribute(tileIndex, 1))
  const guideMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uCount: { value: 0 }, uFade: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aIndex;
      uniform float uTime;
      uniform float uCount;
      varying float vA;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        float wave = fract(aIndex * 0.12 - uTime * 0.9);
        vA = (aIndex < uCount ? 1.0 : 0.0) * (0.35 + 0.65 * smoothstep(0.6, 1.0, wave)) * smoothstep(0.0, 2.0, aIndex);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFade;
      varying float vA;
      varying vec2 vUv;
      void main() {
        vec2 d = abs(vUv - 0.5) * 2.0;
        float edge = 1.0 - smoothstep(0.7, 1.0, max(d.x, d.y));
        float a = vA * uFade * (0.5 + 0.5 * edge);
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(0.62, 1.0, 0.86) * (1.1 + edge * 0.6), a);
      }`,
  })
  const guide = new InstancedMesh(tileGeo, guideMat, TILES)
  guide.frustumCulled = false
  guide.renderOrder = 3
  root.add(guide)
  const dummy = new Object3D()
  const gA = new Vector3()
  const gB = new Vector3()
  let guideFade = 0
  let guideOn = false
  // Lays tiles from `from` along a polyline of points (x, z), 1.6 m apart, starting 1.5 m out.
  function setGuide(from, points) {
    guideOn = !!points
    if (!points) return
    let n = 0
    let carry = 1.5
    let ax = from.x
    let az = from.z
    for (const [bx, bz] of points) {
      const len = Math.hypot(bx - ax, bz - az)
      const yaw = Math.atan2(bx - ax, bz - az)
      let d = carry
      while (d < len - 0.8 && n < TILES) {
        const t = d / len
        dummy.position.set(ax + (bx - ax) * t, 0.2, az + (bz - az) * t)
        dummy.rotation.set(0, yaw, 0)
        dummy.updateMatrix()
        guide.setMatrixAt(n++, dummy.matrix)
        d += 1.6
      }
      carry = d - len
      ax = bx
      az = bz
    }
    guideMat.uniforms.uCount.value = n
    guide.instanceMatrix.needsUpdate = true
  }

  // --- Update ---------------------------------------------------------------------------------------
  let time = 0
  function update(dt) {
    time += dt
    // Clods: fly, bounce once, then sink into the ground.
    for (let i = 0; i < CLODS; i++) {
      const c = clods[i]
      if (c.life <= 0) continue
      c.life -= dt
      c.v.y -= 14 * dt
      c.p.addScaledVector(c.v, dt)
      if (c.p.y < 0.14) {
        if (!c.bounced) {
          c.bounced = true
          c.v.set(c.v.x * 0.25, Math.abs(c.v.y) * 0.18, c.v.z * 0.25)
          c.p.y = 0.14
        } else {
          c.p.y = 0.14
          c.v.set(0, 0, 0)
          c.life = Math.min(c.life, 0.35)
        }
      }
      c.rot.x += dt * 6
      c.rot.z += dt * 4
      const k = c.life < 0.35 ? c.life / 0.35 : 1
      tmpQ.setFromAxisAngle(UP, c.rot.x)
      tmpS.setScalar(c.s * k)
      tmpM.compose(c.p, tmpQ, tmpS)
      clodMesh.setMatrixAt(i, c.life > 0 ? tmpM : zero)
    }
    clodMesh.instanceMatrix.needsUpdate = true

    for (let i = 0; i < SPARKS; i++) {
      const s = sp[i]
      if (s.life <= 0) {
        if (alpha[i] !== 0) alpha[i] = 0
        continue
      }
      s.life -= dt
      const k = 1 - s.life / s.max
      s.v.y += s.g * dt
      if (s.drag) s.v.multiplyScalar(Math.exp(-s.drag * dt))
      pos[i * 3] += s.v.x * dt
      pos[i * 3 + 1] += s.v.y * dt
      pos[i * 3 + 2] += s.v.z * dt
      if (s.ground && pos[i * 3 + 1] < s.ground) {
        pos[i * 3 + 1] = s.ground
        s.life = Math.min(s.life, 0.08)
      }
      size[i] = s.s0 + (s.s1 - s.s0) * k
      alpha[i] = s.a0 * (k < 0.1 ? k / 0.1 : 1 - Math.max(0, (k - 0.6) / 0.4))
    }
    geo.attributes.position.needsUpdate = true
    geo.attributes.alpha.needsUpdate = true
    geo.attributes.size.needsUpdate = true
    geo.attributes.color.needsUpdate = true
    geo.attributes.shape.needsUpdate = true

    for (const r of rings) {
      if (r.life <= 0) continue
      r.life -= dt
      const k = 1 - r.life / r.max
      r.m.scale.setScalar(r.r0 + (r.r1 - r.r0) * (1 - (1 - k) * (1 - k)))
      r.m.material.opacity = r.a * (1 - k)
      if (r.life <= 0) r.m.visible = false
    }

    guideFade += ((guideOn ? 1 : 0) - guideFade) * (1 - Math.exp(-6 * dt))
    guideMat.uniforms.uFade.value = guideFade
    guideMat.uniforms.uTime.value = time
    guide.visible = guideFade > 0.01
  }

  // --- Presets -------------------------------------------------------------------------------------
  const v = new Vector3()
  const p2 = new Vector3()
  const rnd = (a) => (Math.random() * 2 - 1) * a
  return {
    update,
    setScale(px) {
      sparkMat.uniforms.uScale.value = px
    },
    cursor,
    setCursor(on, x, y, z, radius, color, fill = 0.08) {
      cursor.visible = on
      if (!on) return
      cursor.position.set(x, y, z)
      cursor.scale.setScalar(radius)
      cursor.material.color.set(color)
      cursorFill.material.color.set(color)
      cursorFill.material.opacity = fill
    },
    setGuide,
    ring,
    spark,
    clod,
    // A soil pour: clods + grains along a ballistic arc from the nozzle to the target.
    soilStream(from, to, rate, dt, radius) {
      const n = rate * dt * q
      let count = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0)
      while (count-- > 0) {
        p2.set(to.x + rnd(radius * 0.6), to.y, to.z + rnd(radius * 0.6))
        const T = 0.38 + Math.random() * 0.1
        v.set((p2.x - from.x) / T, (p2.y - from.y + 7 * T * T) / T, (p2.z - from.z) / T)
        if (Math.random() < 0.55) clod(from, v, 0.025 + Math.random() * 0.05)
        else spark(from, v, { color: Math.random() < 0.5 ? '#6b4430' : '#8a5b3c', life: T + 0.1, size: 0.05, gravity: -14, shape: 1, ground: 0.12 })
      }
    },
    // Dust kicked up where soil lands.
    soilPuff(at, radius) {
      if (Math.random() > 0.55 * q + 0.2) return
      p2.set(at.x + rnd(radius * 0.7), 0.2, at.z + rnd(radius * 0.7))
      spark(p2, v.set(rnd(0.8), 0.6 + Math.random() * 0.8, rnd(0.8)), { color: '#a8714f', life: 0.9 + Math.random() * 0.5, size: 0.25, end: 0.75, gravity: 0.2, drag: 1.5, alpha: 0.38 })
    },
    // A water pour: streaky drops + mist.
    waterStream(from, to, rate, dt, radius, spray = false) {
      const n = rate * dt * q
      let count = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0)
      while (count-- > 0) {
        p2.set(to.x + rnd(radius * 0.75), to.y, to.z + rnd(radius * 0.75))
        const T = spray ? 0.28 + Math.random() * 0.12 : 0.42 + Math.random() * 0.12
        v.set((p2.x - from.x) / T, (p2.y - from.y + 4.5 * T * T) / T, (p2.z - from.z) / T)
        spark(from, v, { color: Math.random() < 0.6 ? '#8fd3ff' : '#d8f2ff', life: T + 0.05, size: spray ? 0.05 : 0.065, gravity: -9, shape: 2, ground: 0.12, alpha: 0.9 })
      }
    },
    waterSplash(at, radius) {
      if (Math.random() < 0.5) {
        p2.set(at.x + rnd(radius * 0.7), 0.17, at.z + rnd(radius * 0.7))
        for (let k = 0; k < 3; k++) spark(p2, v.set(rnd(1.2), 1 + Math.random() * 1.6, rnd(1.2)), { color: '#c6ebff', life: 0.35, size: 0.04, gravity: -9, shape: 0, ground: 0.12 })
      }
      if (Math.random() < 0.12) ring(at.x + rnd(radius * 0.5), 0.19, at.z + rnd(radius * 0.5), '#9fe0ff', 0.1, 0.6, 0.5, 0.5)
      if (Math.random() < 0.25) {
        p2.set(at.x + rnd(radius * 0.6), 0.3, at.z + rnd(radius * 0.6))
        spark(p2, v.set(rnd(0.3), 0.4, rnd(0.3)), { color: '#e6f6ff', life: 0.8, size: 0.3, end: 0.8, gravity: 0, drag: 2, alpha: 0.18 })
      }
    },
    // Rising sparkles where grass sprouts.
    sprout(x, z) {
      p2.set(x + rnd(0.6), 0.25, z + rnd(0.6))
      spark(p2, v.set(rnd(0.2), 0.8 + Math.random() * 0.6, rnd(0.2)), { color: Math.random() < 0.5 ? '#c9ff6a' : '#fff6a8', life: 0.9, size: 0.07, gravity: 0, drag: 1, shape: 0 })
    },
    // A burst: confetti + sparkles + a ring (square finished, area grown, purchase).
    celebrate(x, y, z, colors = ['#ffcf3a', '#ff7a2a', '#5ee07a', '#4fb2ff', '#ffffff'], count = 90, spread = 1) {
      const n = Math.round(count * (0.5 + q * 0.5))
      for (let k = 0; k < n; k++) {
        p2.set(x + rnd(0.5 * spread), y, z + rnd(0.5 * spread))
        spark(p2, v.set(rnd(4 * spread), 4 + Math.random() * 6, rnd(4 * spread)), { color: colors[k % colors.length], life: 1.4 + Math.random() * 0.8, size: 0.1 + Math.random() * 0.08, gravity: -7, drag: 0.8, shape: 1, ground: 0.15 })
      }
      ring(x, 0.2, z, colors[0], 0.5, 6 * spread, 0.8, 0.9)
    },
    // Dust rolling out where a building rises.
    rise(x, z, r) {
      for (let k = 0; k < 40 * q + 10; k++) {
        const a = Math.random() * Math.PI * 2
        p2.set(x + Math.cos(a) * r, 0.4, z + Math.sin(a) * r)
        spark(p2, v.set(Math.cos(a) * 3, 0.8 + Math.random(), Math.sin(a) * 3), { color: '#c98a62', life: 1.4, size: 0.6, end: 1.8, gravity: 0.3, drag: 1.4, alpha: 0.4 })
      }
      ring(x, 0.25, z, '#ffd38a', r * 0.6, r * 1.8, 1.0, 0.7)
    },
  }
}
