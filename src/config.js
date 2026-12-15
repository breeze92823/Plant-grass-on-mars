// Every tunable constant lives here; the rest of src/ holds no theme values.

// --- Identity -------------------------------------------------------------
// Mars prices, tank sizes, money levels, solar income and the XP / Level rules live in
// mars/economy.js (the game server uses the same file); MARS below takes them from there.
import { MONEY, SOLAR, TANKS, TOOLS as TOOL_RULES } from './mars/economy.js'

export const GAME_SLUG = 'plant-grass-on-mars' // slug registered on bloxity.io
export const GAME_TITLE = 'Planting Grass on Mars'

// Forces the Bloxity SDK and avatar CDN to be treated as unavailable (see .env.example).
export const DEV_MODE = import.meta.env.VITE_DEV_MODE === 'true'

// --- Game server (net.js; ../Plant-grass-on-mars-backend, room "world") -------------
// Dev builds talk to a local backend (`npm start` there, or VITE_SERVER_URL_DEV); deployed builds
// ask the Bloxity matchmaker for a pod (bloxity.resolveServerEndpoint). Without either the lobby
// runs offline.
export const SERVER_URL = import.meta.env.DEV ? import.meta.env.VITE_SERVER_URL_DEV || 'ws://localhost:2567' : ''
export const NET = {
  retry: 2, // s before the first reconnect; doubles after each failed resolve/join...
  retryMax: 30, // ...up to this
  rejoin: 1, // s before resolving again after the room closed
  // A dropped socket: the SDK retries the same session this many times (backoff 0.2 s doubling,
  // max 5 s: ~21 s, the backend's RECONNECT_SECONDS) before the lobby falls back to offline.
  reconnectRetries: 8,
  // Other players (lobby/remotes.js): the pose is sent at most poseHz times a second (repeats
  // skipped); the others ease toward theirs at remoteLerp /s. Only the maxRemotes nearest within
  // remoteRange m are drawn. avatarMax = the backend's AVATAR_MAX_LEN.
  poseHz: 10,
  remoteLerp: 12,
  maxRemotes: 11, // everyone else in a full room (the backend's ROOM_MAX_CLIENTS - 1)
  remoteRange: 120,
  avatarMax: 3000,
  // Lobby parties (lobby/netParty.js): a request not yet confirmed by the server counts as done
  // for this long (so stepping on a pad is not sent twice while the answer travels).
  pendingSeconds: 1.5,
}

// --- World (metres: +X east, +Z south, +Y up) -------------------------------
export const GROUND_Y = 0
// Spawn on the station's dark ring, facing the big title sign (north, -Z).
export const SPAWN = { x: 0, y: 0.05, z: -12.5 }
export const SPAWN_FACING = Math.PI // yaw the character faces on spawn (PI = toward -Z)

// --- Player modes (modes.js) -------------------------------------------------
// 'character' = third-person chase cam with the avatar on screen.
// 'player' = first-person, the camera is the player's eyes and the avatar is hidden.
export const MODES = ['character', 'player']
export const START_MODE = 'character'

// --- Physics (physics.js, player.js) ------------------------------------------
export const PHYSICS = {
  gravity: -22, // m/s^2 for dynamic bodies and the player
  fixedStep: 1 / 60, // s per physics tick; rendering interpolates between ticks
  maxSubSteps: 5, // a long frame never runs more ticks than this
  walkSpeed: 8, // m/s
  sprintSpeed: 14, // m/s with Shift held
  accel: 70, // m/s^2 toward the target velocity on the ground
  airAccel: 22, // m/s^2 steering while airborne
  decel: 60, // m/s^2 when no key is held
  turnSpeed: 12, // rad/s the body turns toward its heading
  jumpSpeed: 8.5, // m/s
  coyoteTime: 0.1, // s after leaving a ledge a jump still counts
  jumpBuffer: 0.12, // s a jump pressed before landing is remembered
  stepHeight: 0.45, // m autostep
  maxSlope: 50, // degrees the player can walk up
  snapToGround: 0.4, // m the controller stays glued to downward steps and slopes
  pushMass: 80, // kg the character weighs when shoving crates
  killY: -6, // sank this far: respawn
}
export const PLAYER_DIMS = { radius: 0.75, height: 1.8 } // capsule the character controller moves

// --- Look ------------------------------------------------------------------
export const RENDER = { exposure: 1.0 }
export const FOG = { near: 400, far: 1100 } // space: barely any haze
// The two lighting moods lighting.js blends between (key N toggles).
export const TIME_OF_DAY = {
  transition: 2.5, // s to blend day <-> night
  day: {
    zenith: '#1576f0',
    horizon: '#a9e2ff',
    sunColor: '#fff4de',
    // Sun + hemi + env together keep the pale sand (#eed39c) near its own tan;
    // much more and ACES washes it (and the props) out to grey-white.
    sunIntensity: 2.4,
    sunElevation: 55, // degrees above the horizon
    sunAzimuth: 35, // degrees, 0 = from +Z
    hemiSky: '#e4f2ff',
    hemiGround: '#d8c39a',
    hemiIntensity: 0.8,
    envIntensity: 0.45,
    lampIntensity: 0,
    stars: 0,
    exposure: 0.95,
  },
  night: {
    zenith: '#050b22',
    horizon: '#24345e',
    sunColor: '#9fb4ff', // the moon
    sunIntensity: 0.55,
    sunElevation: 38,
    sunAzimuth: -60,
    hemiSky: '#3a4c80',
    hemiGround: '#1a1a22',
    hemiIntensity: 0.35,
    envIntensity: 0.25,
    lampIntensity: 30,
    stars: 1,
    exposure: 1.15,
  },
}
export const LIGHT = {
  shadowRange: 40, // half-width of the sun's shadow box around the player
  lampColor: '#ffb35c',
  lampDistance: 22,
}

// Default (fallback) character look, used only when player.glb cannot load.
export const CHARACTER_COLORS = { skin: '#f2c79a', suit: '#2f6fd0', hair: '#4a2f1c' }

export const MATERIAL_PBR = {
  PLAYER: { roughness: 0.7, metalness: 0 },
  GROUND: { roughness: 0.95, metalness: 0 },
}

// --- Graphics presets, picked by the Bloxity graphics_quality setting ----------
export const GRAPHICS_PRESETS = {
  Low: { shadows: false, shadowMap: 512, antialias: false, dpr: 1, bloom: false, particles: 0.35 },
  Medium: { shadows: true, shadowMap: 1024, antialias: false, dpr: 1.25, bloom: false, particles: 0.6 },
  High: { shadows: true, shadowMap: 2048, antialias: true, dpr: 2, bloom: true, particles: 1 },
  Ultra: { shadows: true, shadowMap: 4096, antialias: true, dpr: 2, bloom: true, particles: 1 },
}

// Bloom (postfx.js): only HDR-bright pixels (above threshold, linear, before
// tone mapping) glow: neon rails, waterfall, VIP gate, particles. Sunlit sand
// stays under the threshold.
export const BLOOM = { strength: 0.6, radius: 0.35, threshold: 2.0 }
// Neon materials (propkit.js): k = HDR colour multiplier with bloom on; with
// bloom off they are capped at plainMax so they stay coloured, not white.
export const NEON = { k: 3.5, plainMax: 1.2 }

// Phones and tablets default to a lighter preset when the portal sends no value,
// and any preset is capped there (a phone at DPR 3 renders 9x the pixels; bloom
// is a full-screen multi-pass blur, so it stays off on phones).
export const COARSE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
export const DEFAULT_GRAPHICS = COARSE_POINTER ? 'Medium' : 'High'
export const MOBILE_GRAPHICS_CAP = { dpr: 1.5, shadowMap: 1024, particles: 0.6 }

// The preset to render with on this device.
export function graphicsPreset(name) {
  const p = GRAPHICS_PRESETS[name] ?? GRAPHICS_PRESETS[DEFAULT_GRAPHICS]
  if (!COARSE_POINTER) return p
  const cap = MOBILE_GRAPHICS_CAP
  return { ...p, dpr: Math.min(p.dpr, cap.dpr), shadowMap: Math.min(p.shadowMap, cap.shadowMap), bloom: false, particles: Math.min(p.particles, cap.particles) }
}

// --- Touch controls (touch.js) --------------------------------------------------
export const TOUCH = {
  deadZone: 0.12, // fraction of the joystick radius that does nothing
  lookScale: 1.5, // touch drag pixels -> look, relative to a mouse pixel
  pinchPixelsPerNotch: 30, // finger spread change that equals one wheel notch
}

// --- Camera (camera.js) -------------------------------------------------------
export const CAMERA = {
  fov: 70,
  near: 0.1,
  far: 1200,
  startPitch: 0.14, // radians above the horizon (low chase cam)
  minPitch: -0.35,
  maxPitch: 1.25,
  firstPersonPitch: 1.45, // |pitch| limit looking up/down in player mode
  eyeHeight: 0.92, // eye height as a fraction of player height (player mode)
  distance: 10, // resting boom length, m
  minDistance: 2.5, // wheel in past this enters player mode
  maxDistance: 26,
  followLerp: 14, // 1/s: the one smoothing stage, on the point the camera follows
  targetHeight: 1.2, // look-at point as a fraction of player height
  lookSensitivity: 0.0026, // rad per pixel of mouse movement
  zoomStep: 0.9, // m per wheel notch
  zoomEase: 12, // 1/s the zoom glides to its target
  speedFov: 6, // degrees the FOV widens at sprint speed
  speedEase: 3, // 1/s the speed framing eases in and out
  clearEase: 6, // 1/s the boom eases back out once a wall stops blocking it
}

// --- Bloxity (bloxity.js, avatar/) -------------------------------------------------
// SDK setting keys this game listens for; registering a listener makes the control
// appear in the portal's settings menu.
export const SETTINGS = {
  graphics_quality: { def: DEFAULT_GRAPHICS, type: 'enum', values: ['Low', 'Medium', 'High', 'Ultra'] },
  camera_sensitivity: { def: '1', type: 'number', min: 0.1, max: 5 },
  show_fps: { def: 'false', type: 'bool' },
  master_volume: { def: '80', type: 'number', min: 0, max: 100 },
  music_volume: { def: '80', type: 'number', min: 0, max: 100 },
}

// --- GameAnalytics (analytics.js; docs.gameanalytics.com) ---------------------------------
// Keys come from VITE_GA_GAME_KEY / VITE_GA_SECRET_KEY (one GA game for prod, one for the dev
// channel: see .env.example and deploy.yml). Without them a development-mode build (the dev
// server, `npm run build:dev`) uses GA's public sandbox game; a production build sends nothing.
const GA_SANDBOX = { gameKey: '5c6bcb5402204249437fb5a7a80a4959', secretKey: '16813a12f718bc5c620f56944e1abc3ea13ccbac' }
const GA_KEYS = import.meta.env.VITE_GA_GAME_KEY && import.meta.env.VITE_GA_SECRET_KEY
  ? { gameKey: import.meta.env.VITE_GA_GAME_KEY, secretKey: import.meta.env.VITE_GA_SECRET_KEY, sandbox: false }
  : import.meta.env.MODE === 'development'
    ? { ...GA_SANDBOX, sandbox: true }
    : null
export const ANALYTICS = {
  keys: GA_KEYS, // null = analytics off
  build: typeof __GAME_BUILD__ === 'string' ? __GAME_BUILD__ : '0.0.0', // vite.config.js: version-sha (<= 32 chars)
  log: import.meta.env.MODE === 'development' || import.meta.env.VITE_GA_LOG === 'true', // SDK info log in the console
  verbose: import.meta.env.VITE_GA_LOG === 'verbose', // every event's JSON too
  optOutKey: 'pgom-analytics-off', // localStorage: '1' = the player turned "Share play stats" off
  // Whitelists, sent before initialize (GA allows at most 20 values each; [A-Za-z] for currencies).
  currencies: ['Money'],
  // Money in: planting (soil | grass), solar, gift (Station Rewards). Money out: economy.js `what`.
  itemTypes: ['planting', 'solar', 'gift', 'tool', 'tank', 'money', 'fill', 'station', 'robot', 'robotUp', 'slot', 'vehicle', 'vehicleUp'],
  dimensions: {
    account: ['signed_in', 'guest', 'offline'], // custom 01
    crew: ['lobby', 'solo', 'team'], // custom 02
    progress: ['ring1', 'ring2', 'ring3', 'ring4', 'ring5', 'blue'], // custom 03
  },
  // GA counts at most 500 events per player per day: money earned is summed and sent every
  // flushSeconds (and on leaving Mars / closing the page), never per square.
  flushSeconds: 60,
  // Levels that get a first-time `milestone:level:NN` event (funnel steps; level:up carries the
  // level only as its value, which a funnel step can't use).
  levelMilestones: [2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50],
  onceMax: 300, // first-time events remembered per browser (localStorage pgom-analytics-once)
  maxErrors: 10, // error events per page load (GA's own advice), repeats dropped
  errorChars: 400, // a reported error message is cut to this
}

// The base rig, measured from player.glb: origin at the feet, 6.4 units tall at bind pose.
export const RIG_HEIGHT = 6.4
// Bind-pose values of the rig nodes the SDK proportions drive.
export const RIG = { armOffsetX: 2, legOffsetX: 0.6, neckOffsetY: 0.6 }
// getProportions() ranges, straight from the SDK spec; clamped before they reach the scene graph.
export const PROPORTIONS = {
  height: { def: 1, min: 0.5, max: 1.6 },
  shoulderWidth: { def: 1, min: 0.5, max: 1.5 },
  armLength: { def: 1, min: 0.05, max: 3 },
  legOffsetX: { def: 1, min: -0.7, max: 5 },
  torsoScaleX: { def: 1, min: 0.3, max: 2 },
  neckHeight: { def: 1, min: 0.94, max: 1.2 },
  headScale: { def: 1, min: 0.3, max: 2.6 },
}

// Procedural animation (avatar/animator.js), ported from Clean Leaves for Loot.
// Rotations are radians in CHARACTER space: +X swings a limb backward, +Y yaws, +Z rolls.
const deg = (d) => (d * Math.PI) / 180
export const ANIM = {
  airborneDelay: 0.07, // s off the ground before the air pose (ignores a step down a ledge)
  // Walk -> run is one cycle at two depths; phase advances with distance travelled.
  locomotion: {
    minFrequency: 0.7,
    maxFrequency: 3.6,
    strideDistance: 3.8, // m per cycle
    idleSpeed: 0.6,
    walkSpeed: 2.5,
    runSpeed: 8,
    sprintSpeed: 13,
    hipSwing: { walk: deg(22), run: deg(42), sprint: deg(56) },
    kneeBend: { walk: deg(30), run: deg(58), sprint: deg(72) },
    armSwing: { walk: deg(18), run: deg(36), sprint: deg(52) },
    elbowBend: { walk: deg(14), run: deg(44), sprint: deg(70) },
    torsoTwist: { walk: deg(4), run: deg(7), sprint: deg(9) },
    torsoLean: { walk: deg(3), run: deg(10), sprint: deg(18) },
    headCounterTwist: { walk: deg(2), run: deg(4), sprint: deg(5) },
    torsoRoll: { walk: deg(2), run: deg(3), sprint: deg(3) },
    bob: { walk: 0.03, run: 0.07, sprint: 0.09 }, // m, on the avatar root
    bankAngle: deg(9),
    bankRate: 8,
  },
  idle: {
    breathFrequency: 0.35,
    breathAmount: deg(1.8),
    breathBob: 0.007,
    basePose: {
      ArmL1: { x: deg(-4), z: deg(8) },
      ArmL2: { x: deg(12) },
      ArmR1: { x: deg(-4), z: deg(-8) },
      ArmR2: { x: deg(12) },
      LegL1: { x: deg(-4) },
      LegR1: { x: deg(4) },
    },
  },
  airborne: {
    rise: {
      LegL1: { x: deg(-38) }, LegR1: { x: deg(8) }, LegL2: { x: deg(62) }, LegR2: { x: deg(40) },
      ArmL1: { x: deg(-40), z: deg(34) }, ArmR1: { x: deg(-30), z: deg(-34) },
      ArmL2: { x: deg(30) }, ArmR2: { x: deg(30) }, Spine1: { x: deg(6) },
    },
    fall: {
      LegL1: { x: deg(-14) }, LegR1: { x: deg(10) }, LegL2: { x: deg(22) }, LegR2: { x: deg(18) },
      ArmL1: { x: deg(-70), z: deg(40) }, ArmR1: { x: deg(-60), z: deg(-40) },
      ArmL2: { x: deg(20) }, ArmR2: { x: deg(20) }, Spine1: { x: deg(-4) },
    },
    velocityReference: 8, // m/s vertical speed that reads as fully rising / falling
  },
  landing: {
    duration: 0.16,
    pose: {
      LegL1: { x: deg(-34) }, LegR1: { x: deg(-34) }, LegL2: { x: deg(58) }, LegR2: { x: deg(58) },
      ArmL1: { x: deg(-18), z: deg(20) }, ArmR1: { x: deg(-18), z: deg(-20) }, Spine1: { x: deg(14) },
    },
    bobY: -0.2,
  },
  transitions: { toLocomotion: 0.14, toAirborne: 0.12, toLanding: 0.06 }, // s to blend a pose change
}

export const FONT_FAMILY = 'Fredoka'

export function clamp(n, min, max) {
  return n < min ? min : n > max ? max : n
}

// Coerce one raw SDK string against its SETTINGS entry.
export function coerceSetting(key, raw) {
  const spec = SETTINGS[key]
  if (!spec) return raw
  const value = raw === '' || raw == null ? spec.def : raw
  if (spec.type === 'bool') return value === 'true' || value === true
  if (spec.type === 'enum') return spec.values.includes(value) ? value : spec.def
  const n = Number(value)
  return clamp(Number.isFinite(n) ? n : Number(spec.def), spec.min, spec.max)
}

// --- Lobby: the Greenhouse Station (src/lobby/) ---------------------------------
// A round glass-domed platform floating in space beside Mars. Angles are compass
// bearings: 0 = north (-Z), clockwise seen from above; polar(r, a) in lobby/geo.js.
export const STATION = {
  floorRadius: 28.2, // outer edge of the white walkway
  railRadius: 27.5, // the railing (an invisible fence keeps players inside it)
  plazaRadius: 8.4, // the white central plaza with the tree planter
  ringOuter: 20.6, // the dark ring the launch pads sit on
  planterRadius: 4.7,
  planterHeight: 0.85,
  treeHeight: 9.5,
  padRing: 14.8, // launch pad centres
  padRadius: 2.6, // grass disc; the white rim with its lights sits outside it
  rimWidth: 0.62,
  padBearings: [30, 90, 150, 210, 270, 330], // degrees
  signRadius: 23.8, // the pad signs stand on the walkway behind their pads
  bigSignBearing: 0,
  benchBearings: [45, 135, 225, 315],
  benchRadius: 6.55,
  planterBoxBearings: [60, 120, 180, 240, 300],
  planterBoxRadius: 26.3,
  dome: { radius: 28.9, height: 17, ribs: 20, rings: [0.3, 0.58, 0.82], capRadius: 6.2 },
  hullDepth: 8.5, // the saucer underside below the floor
  colors: {
    floor: '#e9ebf0',
    ring: '#363d5e',
    plaza: '#f3f4f7',
    trim: '#f0862e', // the orange stripes
    glow: '#5ff4e6', // the cyan floor lines
    rib: '#f4f6fa',
    signFrame: '#1b2030',
    wood: '#f4a63a',
    leaf: '#5fcf48',
    leafDark: '#3fae36',
    bark: '#8a5a3b',
  },
}

// Pad / party states and the colour each one paints its sign band, rim lights and aura.
export const PAD_COLORS = {
  free: '#5cc86a', // PLAY
  reserved: '#f5cf2f', // RESERVED: the leader is picking
  open: '#33a3e4', // n / 4: step on to join
  launching: '#f18d2a', // n / 4: launching in...
}

export const PARTY = {
  maxSize: 4,
  pickSeconds: 30, // the Pick a Mars panel closes itself after this
  waitSeconds: 45, // an open party launches on its own after waiting this long
  launchSeconds: 7, // countdown once full (or the wait ran out)
  quickSeconds: 3, // countdown when the leader launches now (LAUNCH NOW, or a new player's first trip)
  kickCooldown: 40, // s a kicked crew member stays away from that party
  marsGrid: 37, // a new Mars is grid x grid squares (the landing pad takes one)
}
// The planets on offer in Pick a Mars. `hue` shifts the card art a little.
export const MARS_LIST = [
  { id: 'mars-1', name: 'Mars 1', sub: 'New Mars', seed: 11, hue: 0 },
  { id: 'mars-2', name: 'Mars 2', sub: 'New Mars', seed: 23, hue: -8 },
  { id: 'mars-3', name: 'Mars 3', sub: 'New Mars', seed: 37, hue: 6 },
]

// The black sky with Mars beside the station (lighting.setMoods, lobby/space.js).
const SPACE_MOOD = {
  zenith: '#010208',
  horizon: '#060916',
  sunColor: '#fff6ea',
  sunIntensity: 2.7,
  sunElevation: 42,
  sunAzimuth: 145,
  hemiSky: '#e8eeff',
  hemiGround: '#7d7890',
  hemiIntensity: 1.35,
  envIntensity: 0.5,
  lampIntensity: 1,
  stars: 1,
  exposure: 1.0,
}
export const SPACE = {
  mood: SPACE_MOOD,
  mars: { radius: 330, distance: 760, bearing: 25, elevation: 6, spin: 0.004 },
  stars: 2600,
  shootingStarEvery: [3, 9], // s
}

// --- Audio (audio.js): all synthesised, no files --------------------------------
export const AUDIO = {
  master: 0.8,
  music: 0.42,
  sfx: 0.75,
  ambience: 0.35,
  bpm: 78,
  storageKey: 'pgom-audio', // remembers the music / sound toggles
}

// --- Intro: the camera swoops in from outside the dome once loading ends ----------
export const INTRO = { seconds: 4.2, startDistance: 78, startHeight: 30, startBearing: 200 }

// --- New-player cutscene (src/cutscene/): plays once, between lift-off and landing on Mars ------
// Shown only to a player with no Mars progress yet (no save, nothing earned) who has not seen it.
// Shot ids are built in cutscene/intro.js; `line` is the subtitle.
export const CUTSCENE = {
  storageKey: 'pgom-intro-cutscene-seen',
  ships: 5,
  shots: [
    { id: 'space', seconds: 5, line: 'Mars. Red, dusty, empty.' },
    { id: 'approach', seconds: 5, line: 'Five ships set out to make it green.' },
    { id: 'entry', seconds: 5.5, line: 'Then the way down went wrong.' },
    { id: 'sky', seconds: 4.6, line: '' },
    { id: 'landing', seconds: 5.2, line: "Yours is the only one left. It's all on you." },
    { id: 'title', seconds: 5.8, line: '' },
  ],
  title: 'PLANTING GRASS ON MARS',
  tagline: 'Your colony starts here. Make the red planet green.',
  fov: 40, // vertical fov at 16:9; narrower screens widen it so the shot still fits
  maxFov: 88,
  particles: 1400, // pool size at particles 1 (scaled by the graphics preset)
}

// --- Mars (src/mars/): the planet you launch to -----------------------------------------
// Local metres around the landing pad; the Mars world sits far from the station at `origin`.
// The planet is a grid of SQUARE x SQUARE squares, (i, j) centred at (i*S, j*S), +j = south.
// The pad is (0, 0). An area is a set of squares; growing all of them builds its reward.
const MARS_MOOD = {
  zenith: '#5e5b4a',
  horizon: '#b86f45',
  sunColor: '#ffe0bd',
  sunIntensity: 2.5,
  sunElevation: 50,
  sunAzimuth: 210,
  hemiSky: '#f0d9c0',
  hemiGround: '#a2512b',
  hemiIntensity: 1.0,
  envIntensity: 0.55,
  lampIntensity: 0,
  stars: 0,
  exposure: 1.0,
}
// The Pink Sky stage (economy.js TERRAFORM): the thicker, pinker air Mars has once Ring 1 has
// grown. The sky blends toward it from MARS_MOOD as Ring 1's work units grow.
const PINK_SKY_MOOD = {
  ...MARS_MOOD,
  zenith: '#6f5778',
  horizon: '#e48f86',
  sunColor: '#ffe3dc',
  hemiSky: '#f6d3d6',
  hemiGround: '#a85137',
  envIntensity: 0.6,
}

// The Clouds stage (end of Ring 2): paler, hazier, softer light.
const CLOUD_SKY_MOOD = {
  ...PINK_SKY_MOOD,
  zenith: '#8a8fae',
  horizon: '#f0c7b8',
  sunColor: '#fff0e6',
  sunIntensity: 2.2,
  hemiSky: '#f4e6e8',
  hemiIntensity: 1.1,
  envIntensity: 0.65,
}

// Rain (end of Ring 3), Green Mars (end of Ring 4), Blue Mars (the Ignition).
const RAIN_SKY_MOOD = {
  ...CLOUD_SKY_MOOD,
  zenith: '#6a7488',
  horizon: '#c9b8b4',
  sunColor: '#f2ece6',
  sunIntensity: 1.8,
  hemiSky: '#d9dde6',
  hemiGround: '#8f5a44',
  envIntensity: 0.6,
}
const GREEN_MARS_MOOD = {
  ...RAIN_SKY_MOOD,
  zenith: '#6f8fae',
  horizon: '#cfe0c4',
  sunColor: '#fff4e0',
  sunIntensity: 2.3,
  hemiSky: '#e4f0dc',
  hemiGround: '#6f7a3e',
  envIntensity: 0.7,
}
const BLUE_MARS_MOOD = {
  ...GREEN_MARS_MOOD,
  zenith: '#3f7fd6',
  horizon: '#bfe0f4',
  sunColor: '#fffaf0',
  sunIntensity: 2.6,
  hemiSky: '#dcefff',
  hemiGround: '#5f7a4a',
  envIntensity: 0.75,
}

// Mars trips online (mars/net.js; backend MarsRoom): s to wait for the planet and this player's
// save after joining before playing offline instead, the largest planet message sent (the backend
// drops anything over 128 KB), s between saves (planet changes and the player's progress), and
// how far away teammates are still drawn (m: further than the walls are apart).
export const MARS_NET = { joinWait: 15, partBytes: 96 * 1024, saveEvery: 5, remoteRange: 1000 } // the whole planet

export const MARS = {
  origin: { x: 0, z: 4000 },
  square: 16,
  grid: 37,
  mood: MARS_MOOD,
  // Terraform stages' skies (economy.js TERRAFORM.stages ids); skyStep: the blend moves in steps
  // this big (each one re-bakes the environment light).
  skies: { pink: PINK_SKY_MOOD, clouds: CLOUD_SKY_MOOD, rain: RAIN_SKY_MOOD, green: GREEN_MARS_MOOD, blue: BLUE_MARS_MOOD },
  // Before the Ignition the sky goes at most this far from Green Mars toward Blue Mars.
  blueBeforeIgnition: 0.35,
  // Stage stations' towers on the pad (economy.js STATIONS; the Ignition is the Terraform Tower's).
  stationTowers: {
    atmosphere: { x: 6, z: -5.4, color: '#ff8fb0' },
    cloudSeeder: { x: -6, z: -6.2, color: '#e9f4ff' },
    rainMaker: { x: -6, z: 6.8, color: '#6fb7ff' },
    oceanPump: { x: 0.5, z: -7, color: '#3fe0d0' },
  },
  // The Ignition's finale: a basin round the walkable square (`basin`: from / to m past the walls,
  // `depth` m) floods from `low` to `level` m over `seconds`; the water is a square frame from
  // `inner` to `outer` m from the pad (hidden under the dunes where they rise above it).
  ocean: { inner: 304, outer: 560, low: -6, level: -0.6, seconds: 9, color: '#3a92e6', basin: { from: 4, to: 70, depth: 5 } },
  skyStep: 0.05,
  fog: { near: 30, far: 330 },
  spawn: { x: -6.5, z: 2.6 }, // on the pad, by the dispensers
  spawnFacing: -Math.PI / 2, // facing west, the Tool bay
  bounds: 300, // m the player may walk from the pad (a square, not a circle); Ring 5 reaches 296
  gravityScale: 0.6, // floaty Mars hops
  speedScale: 0.72,
  pourSpeedScale: 0.62, // walking while pouring
  // square, mask, covered and doneAt are also mars/brush.js's SQUARE / MASK / COVER / DONE_AT,
  // which the game server uses too: change them there as well.
  mask: 128, // texels per square side
  covered: 0.5, // soil / water level that counts a texel as done
  doneAt: 0.9, // a square this full finishes itself (the rest pours in)
  reach: { min: 1.7, max: 5.5 }, // m from the feet the pour lands
  refillSeconds: 1.1,
  saveKey: 'pgom-mars-v1',
  grass: { perSquare: 6500, coarse: 2200, low: 1400, growRate: 0.75 },
  // Finished areas baked to turf (mars/turf.js): one grass field of `blades` (by graphics tier) on
  // a `field` m square around the player, blades scaled by bladeScale; the turf at height y; an
  // area grown in play bakes bakeDelay s after it completes (its grass has grown in by then).
  turf: { field: 64, blades: { low: 14000, coarse: 32000, high: 56000 }, bladeScale: 1.2, y: 0.14, bakeDelay: 3.5 },
  // Tools: radius m, use = kg|L per second, paint = fill per second at the brush centre (the game
  // server mirrors kind / radius / use / paint in its MARS_TOOLS). price ($) and level (the Level
  // that may buy it) come from economy.js.
  tools: {
    canister: { name: 'Soil Canister', kind: 'soil', radius: 1.0, use: 0.075, paint: 3.0, ...TOOL_RULES.canister },
    duckbill: { name: 'Duckbill', kind: 'soil', radius: 1.45, use: 0.09, paint: 3.3, ...TOOL_RULES.duckbill },
    dropper: { name: 'Bulb Dropper', kind: 'soil', radius: 1.9, use: 0.11, paint: 3.6, ...TOOL_RULES.dropper },
    blaster: { name: 'Soil Blaster', kind: 'soil', radius: 2.6, use: 0.15, paint: 4.0, ...TOOL_RULES.blaster },
    can: { name: 'Water Can', kind: 'water', radius: 1.5, use: 0.065, paint: 2.6, ...TOOL_RULES.can },
    mister: { name: 'Mister', kind: 'water', radius: 2.0, use: 0.08, paint: 3.0, ...TOOL_RULES.mister },
    rainwand: { name: 'Rain Wand', kind: 'water', radius: 2.6, use: 0.1, paint: 3.4, ...TOOL_RULES.rainwand },
    hydro: { name: 'Hydro Sprayer', kind: 'water', radius: 3.3, use: 0.13, paint: 3.8, ...TOOL_RULES.hydro },
    // Rings 3-5: reach m (how far the pour lands), line m (it lands as a line along the aim),
    // ignore (grounds poured at full speed); kind 'both' pours soil and water at once, in either hand.
    mortar: { name: 'Seed Mortar', kind: 'soil', radius: 3, use: 0.35, paint: 3.2, reach: 15, ...TOOL_RULES.mortar },
    sprinkler: { name: 'Arc Sprinkler', kind: 'water', radius: 1.6, use: 0.3, paint: 3.6, reach: 10, line: 6, ...TOOL_RULES.sprinkler },
    mudcannon: { name: 'Mud Cannon', kind: 'both', radius: 3, use: 0.4, paint: 4.2, ...TOOL_RULES.mudcannon },
    storm: { name: 'Storm Cannon', kind: 'water', radius: 5, use: 0.6, paint: 4.4, ignore: ['ice'], ...TOOL_RULES.storm },
    lance: { name: 'Terra Lance', kind: 'both', radius: 2.5, use: 0.7, paint: 5, reach: 10, line: 5, ignore: ['ash'], ...TOOL_RULES.lance },
  },
  // Tank upgrades (Upgrade station terminal), money upgrades (Lab dome terminal) and the Solar
  // farm's income: economy.js TANKS / MONEY / SOLAR.
  tanks: TANKS,
  money: MONEY,
  solarIncome: SOLAR,
  // Areas in unlock order. pay = $ per square for its soil and again for its grass.
  // sq: [x0, x1, z0, z1] inclusive square ranges. after: area ids that must be grown first
  // (any of them), or 'duckbill' / 'claim' for the tutorial steps, or 'station:<id>' (economy.js
  // STATIONS: Ring 2 waits for the host to build the Atmosphere Processor). ring: the ring of the
  // planet it belongs to; ground: economy.js GROUND (rocky is worth 1.5 work units and pours slower).
  // The game server mirrors id, sq, pay, ring and ground (backend constants MARS_AREAS).
  areas: [
    { id: 'toolBay', ring: 1, ground: 'sand', name: 'Tool bay', icon: 'duckbill', sq: [-1, -1, 0, 0], pay: 10, after: [], reward: { tool: 'duckbill' }, teaser: 'Get the duckbill', blurb: 'Your first soil tool: the Duckbill' },
    { id: 'upgrade', ring: 1, ground: 'sand', name: 'Upgrade station', icon: 'tank', sq: [1, 1, 0, 0], pay: 10, after: ['toolBay'], reward: { terminal: 'tanks' }, teaser: 'Tank Upgrades', teaserSub: 'carry more soil and water', blurb: 'Tank upgrades: carry more soil and water' },
    { id: 'water', ring: 1, ground: 'sand', name: 'Water modules', icon: 'mister', sq: [-1, 1, -1, -1], pay: 10, after: ['claim'], reward: { tool: 'mister' }, teaser: 'Get the Mister', blurb: 'A better water tool: the Mister' },
    { id: 'workshop', ring: 1, ground: 'sand', name: 'Soil workshop', icon: 'dropper', sq: [-1, 1, 1, 1], pay: 10, after: ['claim'], reward: { tool: 'dropper' }, teaser: 'Get the bulb dropper', blurb: 'A better soil tool: the Bulb Dropper' },
    { id: 'tank', ring: 1, ground: 'sand', name: 'Water tank', icon: 'rainwand', sq: [-3, -2, -1, 2], pay: 15, after: ['water', 'workshop'], reward: { tool: 'rainwand' }, teaser: 'Get the rain wand', blurb: 'The Rain Wand' },
    { id: 'lab', ring: 1, ground: 'sand', name: 'Lab dome', icon: 'money', sq: [2, 4, -2, 2], pay: 15, after: ['water', 'workshop'], reward: { terminal: 'money' }, teaser: 'Money Upgrades', teaserSub: 'more money per square', blurb: 'Money upgrades: more money per square' },
    { id: 'pump', ring: 1, ground: 'sand', name: 'Pump house', icon: 'hydro', sq: [-2, 1, -5, -2], pay: 20, after: ['tank', 'lab'], reward: { tool: 'hydro' }, teaser: 'Get the hydro sprayer', blurb: 'The Hydro Sprayer' },
    { id: 'greenhouse', ring: 1, ground: 'sand', name: 'Greenhouse', icon: 'blaster', sq: [-1, 4, 3, 6], pay: 25, after: ['pump'], reward: { tool: 'blaster' }, teaser: 'Get the soil blaster', blurb: 'The Soil Blaster' },
    { id: 'solar', ring: 1, ground: 'sand', name: 'Solar farm', icon: 'solar', sq: [5, 9, -3, 2], pay: 30, after: ['greenhouse'], reward: { solar: true, terminal: 'robots' }, teaser: 'Solar income', teaserSub: 'and the Robot Bay', blurb: 'Solar income and the Robot Bay: Sprout Bots water for you' },
    // Ring 2: opens once the host builds the Atmosphere Processor (STATIONS.atmosphere).
    { id: 'garage', ring: 2, ground: 'sand', name: 'Garage', icon: 'scooter', sq: [-9, -4, -3, 2], pay: 60, after: ['station:atmosphere'], reward: { terminal: 'garage', shop: [{ vehicle: 'scooter' }, { vehicle: 'hauler' }] }, teaser: 'Garage', teaserSub: 'ride the Dust Scooter', blurb: 'The Garage: the Dust Scooter and the Soil Hauler' },
    { id: 'compost', ring: 2, ground: 'rocky', name: 'Compost Works', icon: 'canister', sq: [-4, 3, -10, -6], pay: 70, after: ['station:atmosphere'], reward: { refill: 'soil' }, teaser: 'Compost Works', teaserSub: 'soil refills out here', blurb: 'Compost Works: refill soil out in the field' },
    { id: 'iceWell', ring: 2, ground: 'rocky', name: 'Ice Well', icon: 'can', sq: [10, 13, -4, 5], pay: 80, after: ['station:atmosphere'], reward: { refill: 'water' }, teaser: 'Ice Well', teaserSub: 'water refills out here', blurb: 'The Ice Well: refill water out in the field' },
    { id: 'robotYard', ring: 2, ground: 'sand', name: 'Robot Yard', icon: 'robot', sq: [-3, 5, 7, 10], pay: 100, after: ['station:atmosphere'], reward: { terminal: 'slots', shop: [{ robot: 'digger' }] }, teaser: 'Robot Yard', teaserSub: 'robot slots, Digger Bots', blurb: 'The Robot Yard: more robot slots, and Digger Bots' },
    // Rings 3-5: each opens with its station (Cloud Seeder, Rain Maker, Ocean Pump). Their outposts
    // have a refill spout at the area's centre; the Terraform Tower holds the Ignition.
    { id: 'droneHangar', ring: 3, ground: 'rocky', name: 'Drone Hangar', icon: 'can', sq: [-11, -7, -12, -4], pay: 120, after: ['station:cloudSeeder'], reward: { refill: 'water', shop: [{ robot: 'drones' }] }, teaser: 'Drone Hangar', teaserSub: 'Drone Swarm', blurb: 'The Drone Hangar: the Drone Swarm, and a water spout' },
    { id: 'seedVault', ring: 3, ground: 'rocky', name: 'Seed Vault', icon: 'canister', sq: [5, 9, -12, -4], pay: 140, after: ['station:cloudSeeder'], reward: { refill: 'soil', shop: [{ tool: 'mortar' }] }, teaser: 'Seed Vault', teaserSub: 'Seed Mortar', blurb: 'The Seed Vault: the Seed Mortar, and a soil spout' },
    { id: 'weatherLab', ring: 3, ground: 'rocky', name: 'Weather Lab', icon: 'can', sq: [-11, -7, 4, 12], pay: 160, after: ['station:cloudSeeder'], reward: { refill: 'water', shop: [{ tool: 'sprinkler' }] }, teaser: 'Weather Lab', teaserSub: 'Arc Sprinkler', blurb: 'The Weather Lab: the Arc Sprinkler, and a water spout' },
    { id: 'tractorBarn', ring: 3, ground: 'rocky', name: 'Tractor Barn', icon: 'canister', sq: [6, 9, 4, 14], pay: 180, after: ['station:cloudSeeder'], reward: { refill: 'soil', shop: [{ vehicle: 'tractor' }] }, teaser: 'Tractor Barn', teaserSub: 'Spreader Tractor', blurb: 'The Tractor Barn: the Spreader Tractor, and a soil spout' },
    { id: 'projectSite', ring: 3, ground: 'clay', name: 'Project Site', icon: 'can', sq: [-3, 5, 11, 15], pay: 200, after: ['station:cloudSeeder'], reward: { refill: 'water', shop: [{ tool: 'mudcannon' }] }, teaser: 'Project Site', teaserSub: 'Mud Cannon', blurb: 'The Project Site: the Mud Cannon, and a water spout' },
    { id: 'northFields', ring: 4, ground: 'clay', name: 'North Fields', icon: 'canister', sq: [-4, 3, -16, -11], pay: 300, after: ['station:rainMaker'], reward: { refill: 'soil' }, teaser: 'North Fields', teaserSub: 'a soil spout out here', blurb: 'The North Fields: a soil spout out here' },
    { id: 'eastFlats', ring: 4, ground: 'ice', name: 'East Flats', icon: 'can', sq: [14, 17, -6, 5], pay: 350, after: ['station:rainMaker'], reward: { refill: 'water', shop: [{ tool: 'storm' }] }, teaser: 'East Flats', teaserSub: 'Storm Cannon', blurb: 'The East Flats: the Storm Cannon, and a water spout' },
    { id: 'roverDepot', ring: 4, ground: 'clay', name: 'Rover Depot', icon: 'canister', sq: [-17, -12, -4, 3], pay: 400, after: ['station:rainMaker'], reward: { refill: 'soil', shop: [{ vehicle: 'rover' }] }, teaser: 'Rover Depot', teaserSub: 'Irrigation Rover', blurb: 'The Rover Depot: the Irrigation Rover, and a soil spout' },
    { id: 'hoverPad', ring: 4, ground: 'ice', name: 'Hover Pad', icon: 'can', sq: [10, 15, -14, -7], pay: 450, after: ['station:rainMaker'], reward: { refill: 'water', shop: [{ vehicle: 'hover' }] }, teaser: 'Hover Pad', teaserSub: 'Hover Planter', blurb: 'The Hover Pad: the Hover Planter, and a water spout' },
    { id: 'westTerraces', ring: 4, ground: 'clay', name: 'West Terraces', icon: 'canister', sq: [-17, -12, 6, 13], pay: 500, after: ['station:rainMaker'], reward: { refill: 'soil' }, teaser: 'West Terraces', teaserSub: 'a soil spout out here', blurb: 'The West Terraces: a soil spout out here' },
    { id: 'frostCorner', ring: 5, ground: 'ice', name: 'Frost Corner', icon: 'can', sq: [-17, -13, -16, -7], pay: 800, after: ['station:oceanPump'], reward: { refill: 'water' }, teaser: 'Frost Corner', teaserSub: 'a water spout out here', blurb: 'Frost Corner: a water spout out here' },
    { id: 'mechWorks', ring: 5, ground: 'ash', name: 'Mech Works', icon: 'canister', sq: [-12, -5, -18, -13], pay: 880, after: ['station:oceanPump'], reward: { refill: 'soil', shop: [{ robot: 'mech' }] }, teaser: 'Mech Works', teaserSub: 'Gardener Mech', blurb: 'The Mech Works: the Gardener Mech, and a soil spout' },
    { id: 'polarRim', ring: 5, ground: 'ice', name: 'Polar Rim', icon: 'can', sq: [4, 15, -18, -15], pay: 960, after: ['station:oceanPump'], reward: { refill: 'water' }, teaser: 'Polar Rim', teaserSub: 'a water spout out here', blurb: 'The Polar Rim: a water spout out here' },
    { id: 'crawlerDock', ring: 5, ground: 'ash', name: 'Crawler Dock', icon: 'canister', sq: [11, 17, 7, 13], pay: 1040, after: ['station:oceanPump'], reward: { refill: 'soil', shop: [{ vehicle: 'crawler' }] }, teaser: 'Crawler Dock', teaserSub: 'Terraformer Crawler', blurb: 'The Crawler Dock: the Terraformer Crawler, and a soil spout' },
    { id: 'cinderBelt', ring: 5, ground: 'ash', name: 'Cinder Belt', icon: 'can', sq: [-11, 5, 16, 18], pay: 1120, after: ['station:oceanPump'], reward: { refill: 'water', shop: [{ tool: 'lance' }] }, teaser: 'Cinder Belt', teaserSub: 'Terra Lance', blurb: 'The Cinder Belt: the Terra Lance, and a water spout' },
    { id: 'terraformTower', ring: 5, ground: 'ice', name: 'Terraform Tower', icon: 'solar', sq: [6, 17, 15, 18], pay: 1200, after: ['station:oceanPump'], reward: { terminal: 'ignition' }, teaser: 'Terraform Tower', teaserSub: 'the Ignition: Blue Mars', blurb: 'The Terraform Tower: light the Ignition for Blue Mars' },
  ],
}
