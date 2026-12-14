import { AdditiveBlending, Color, DoubleSide, ShaderMaterial } from 'three'

// Shared helpers for the lobby: compass bearings, a soft radial glow ring and
// tiny maths used every frame (no allocations).

const DEG = Math.PI / 180

// Point at `r` metres on bearing `deg` (0 = north = -Z, clockwise seen from above).
export function polar(r, deg, out = { x: 0, z: 0 }) {
  out.x = Math.sin(deg * DEG) * r
  out.z = -Math.cos(deg * DEG) * r
  return out
}

// Yaw that turns an object's +Z (and a character's face) toward the centre from bearing `deg`.
export const faceCentre = (deg) => -deg * DEG

export const rand = (a, b) => a + Math.random() * (b - a)
export const pick = (list) => list[Math.floor(Math.random() * list.length)]
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeOut = (t) => 1 - Math.pow(1 - t, 3)

// A soft glow band on a RingGeometry (lying flat after rotateX(-PI/2)): brightest at
// `radius`, fading over `width` metres either side. Additive, so it reads as light.
export function glowRingMaterial(color, radius, width, strength = 1) {
  return new ShaderMaterial({
    uniforms: {
      color: { value: new Color(color) },
      radius: { value: radius },
      width: { value: width },
      strength: { value: strength },
    },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float radius;
      uniform float width;
      uniform float strength;
      varying vec2 vP;
      void main() {
        float d = abs(length(vP) - radius);
        float a = exp(-d / width) * strength;
        gl_FragColor = vec4(color, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  })
}
