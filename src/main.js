import { ACESFilmicToneMapping, Clock, Group, PCFSoftShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer } from 'three'
import { CAMERA, COARSE_POINTER, graphicsPreset, MARS_LIST, RENDER } from './config.js'
import * as bloxity from './bloxity.js'
import { install as installInput, isLocked, onKey, requestLock } from './input.js'
import { installTouch } from './touch.js'
import { createPlayerBody, interpolate as interpolatePlayer, player, resetPlayer, respawn, setFrozen } from './player.js'
import { setCameraSensitivity, syncYawToPlayer, update as updateCamera } from './camera.js'
import { onModeChanged, setMode, toggleMode } from './modes.js'
import { bodyCount, initPhysics, stepPhysics } from './physics.js'
import { createLighting } from './lighting.js'
import { createLobby } from './lobby/index.js'
import { createMars } from './mars/index.js'
import { createIntroCutscene, isNewPlayer } from './cutscene/intro.js'
import { initNet, net } from './net.js'
import { createPostFx } from './postfx.js'
import { setNeonBloom } from './propkit.js'
import { buildDefaultCharacter } from './avatar/character.js'
import { applyProportions } from './avatar/loader.js'
import { setVolume } from './audio.js'
import { makeActor } from './avatar/actor.js'
import { buildLook, disposeLook } from './avatar/look.js'
import { installPlatform } from './platform.js'
import * as analytics from './analytics.js'

// Boot order: Bloxity SDK -> renderer -> Rapier (async wasm) -> sky + lighting, player body
// -> lobby (station, pads, HUD, audio) -> avatar (async, swaps in when ready) -> loop.
// The SDK is optional at every step.
let lighting = null
let renderer = null
let postfx = null
let graphicsName = null // the graphics preset in use (Mars settings can change it)

let fps = null // the Boxity show FPS counter
function showFps(on) {
  if (!on) return void (fps?.el.remove(), (fps = null))
  if (fps) return
  const el = document.createElement('div')
  el.style.cssText = 'position:fixed;left:50%;bottom:4px;transform:translateX(-50%);z-index:40;color:#fff;font:600 13px Fredoka,system-ui,sans-serif;text-shadow:0 1px 2px #000;pointer-events:none'
  document.body.appendChild(el)
  fps = { el, frames: 0, since: performance.now() }
}
function countFrame() {
  if (!fps) return
  fps.frames++
  const now = performance.now()
  if (now - fps.since < 500) return
  fps.el.textContent = `${Math.round((fps.frames * 1000) / (now - fps.since))} FPS`
  fps.frames = 0
  fps.since = now
}

// Settings come from the portal's settings menu (or their defaults offline).
function applySetting(key, value) {
  if (key === 'camera_sensitivity') setCameraSensitivity(value)
  else if (key === 'master_volume') setVolume('master', value)
  else if (key === 'music_volume') setVolume('music', value)
  else if (key === 'show_fps') showFps(value === true || value === 'true')
  else if (key === 'graphics_quality' && renderer) {
    graphicsName = value
    const next = graphicsPreset(value)
    renderer.shadowMap.enabled = next.shadows
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, next.dpr))
    lighting?.setShadows(next)
    postfx?.configure(next)
    setNeonBloom(next.bloom)
    postfx?.setSize(window.innerWidth, window.innerHeight)
  }
}
bloxity.onSetting(applySetting)
// Funnel step 1: the page opened (queued until GameAnalytics starts). The first ever opening starts
// the "minutes since first play" clock the first-time events carry.
analytics.design('boot:start')
analytics.designOnce('funnel:first_open', 0)
// Every session: touch or mouse (GA's own platform filter splits by OS, not by input).
analytics.design(`boot:device:${COARSE_POINTER ? 'touch' : 'mouse'}`)
bloxity.init()

// --- Renderer ---------------------------------------------------------------
const preset = graphicsPreset(bloxity.settings.graphics_quality)
renderer = new WebGLRenderer({ antialias: preset.antialias, powerPreference: 'high-performance' })
renderer.outputColorSpace = SRGBColorSpace
renderer.toneMapping = ACESFilmicToneMapping
renderer.toneMappingExposure = RENDER.exposure
renderer.shadowMap.enabled = preset.shadows
renderer.shadowMap.type = PCFSoftShadowMap
renderer.setPixelRatio(Math.min(window.devicePixelRatio, preset.dpr))
document.body.appendChild(renderer.domElement)
renderer.domElement.addEventListener('webglcontextlost', () => analytics.error('WebGL context lost', 'critical'))
installInput(() => bloxity.showMenu(), renderer.domElement) // Esc opens the portal menu

const scene = new Scene()
const camera = new PerspectiveCamera(CAMERA.fov, 1, CAMERA.near, CAMERA.far)
postfx = createPostFx(renderer, scene, camera)
postfx.configure(preset)

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight)
  postfx.setSize(window.innerWidth, window.innerHeight)
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
}
window.addEventListener('resize', resize)
resize()

for (const key of Object.keys(bloxity.settings)) applySetting(key, bloxity.settings[key])

// --- Physics + ground + sky --------------------------------------------------
bloxity.loadingStep('Starting physics')
await initPhysics()

lighting = createLighting(scene, renderer, preset)
createPlayerBody()
syncYawToPlayer()

// --- Player avatar ----------------------------------------------------------
// The Bloxity base rig (player.glb; procedural fallback if it fails), dressed
// with the signed-in player's equipped cosmetics and body proportions. It
// rebuilds on customizer edits and sign-in/out.
const playerGroup = new Group()
scene.add(playerGroup)
let avatar = null
let animator = null
let generation = 0
let walk = null // a bought Boxity walk, null = the game's own
let avatarReady = false

function setAvatar(next) {
  if (avatar) playerGroup.remove(avatar)
  animator?.dispose()
  disposeLook(avatar)
  avatar = next
  playerGroup.add(avatar)
  animator = makeActor(avatar)
  animator.setWalk(walk)
}

setAvatar(buildDefaultCharacter()) // visible immediately; replaced once the rig loads

async function loadAvatar() {
  // The SDK fires twice per change (optimistic + confirmed); only the newest load may land.
  const mine = ++generation
  try {
    const equipped = bloxity.getEquippedAvatar()
    const bought = equipped ? await bloxity.getWalk() : null
    const group = await buildLook(equipped ? { equipped, proportions: bloxity.getProportions(), skin: bloxity.getSkinTextureUrl(), outfitKey: bloxity.getOutfitKey(), local: true } : null)
    if (mine !== generation) return disposeLook(group)
    walk = bought
    setAvatar(group)
  } finally {
    if (mine === generation) avatarReady = true
  }
}

let wearing = null // whose look is on
bloxity.subscribeAuth((s) => {
  // GameAnalytics starts once auth has settled, so its first session knows the account kind.
  if (s.ready) {
    analytics.setAccount(s.user ? 'signed_in' : bloxity.sdk() ? 'guest' : 'offline')
    analytics.start()
  }
  const now = `${s.ready}:${s.user?._id ?? s.guest?.username ?? ''}`
  if (now !== wearing) {
    wearing = now
    loadAvatar() // also runs once at start to swap in the real rig
  }
})
bloxity.onAvatarChanged(loadAvatar)
bloxity.onProportionsChanged(() => {
  applyProportions(avatar, bloxity.getProportions())
  playerGroup.userData.top = undefined
})
bloxity.onRespawnRequest(respawn)

// --- The lobby: the Greenhouse Station, its launch pads, parties, HUD and sound ---
bloxity.loadingStep('Building the Greenhouse Station')
// The lobby lives in its own group so Mars can hide it.
const lobbyRoot = new Group()
scene.add(lobbyRoot)
const mars = createMars({
  scene,
  lighting,
  renderer,
  camera,
  preset,
  graphics: {
    get: () => graphicsName ?? bloxity.settings.graphics_quality ?? 'Medium',
    set: (name) => applySetting('graphics_quality', name),
  },
  onLeave() {
    lobbyRoot.visible = true
    setMode('character')
    lobby.resume()
  },
})
// A new player's first trip plays the intro cutscene between lift-off and landing (the trip's
// room is joined meanwhile, mars.prepare). Dev: ?cutscene plays it every launch.
const cutscene = createIntroCutscene({ renderer, preset })
function goToMars(info) {
  lobbyRoot.visible = false
  lobby.hud.setVisible(false)
  const forced = import.meta.env.DEV && new URLSearchParams(location.search).has('cutscene')
  if (forced || (!info.reloaded && info.intro !== false && isNewPlayer())) {
    setFrozen(true)
    cutscene.play(() => {
      setFrozen(false)
      mars.enter(info)
    })
    return
  }
  mars.enter(info)
}
// Lift-off: the Mars trip's room is joined while the rocket flies (mars/net.js).
const lobby = createLobby({
  scene: lobbyRoot,
  lighting,
  preset,
  playerGroup,
  onLaunch: (info) => {
    analytics.design(`lobby:launch:${info.crew > 1 ? 'party' : 'solo'}`, info.crew)
    analytics.design(`lobby:pick:${info.mars?.id ?? 'mars-1'}`)
    analytics.designOnce('funnel:first_launch')
    mars.prepare(info)
  },
  onArrive: goToMars,
})
mars.onLobbyToast = (text) => lobby.hud.toast(text, '#ffb04a')
bloxity.onReservedAreas((areas) => mars.setReserved(areas))
// Other players and the shared parties (net.js). Our pose: feet, facing, ground speed.
initNet({
  pose: () => ({ x: player.position.x, y: player.position.y, z: player.position.z, yaw: player.facing, speed: Math.hypot(player.velocity.x, player.velocity.z) }),
})

// --- Modes + keys --------------------------------------------------------------
onModeChanged((mode) => {
  playerGroup.visible = mode !== 'player' // first person: you are the camera
})
// V: camera mode on the station; on Mars (first person only) it frees / grabs the mouse.
onKey('KeyV', () => {
  if (!mars.active) return toggleMode()
  if (isLocked()) document.exitPointerLock?.()
  else requestLock()
})
onKey('KeyR', respawn)
installTouch({ mode: toggleMode, respawn })

// --- Loop -------------------------------------------------------------------
// Boxity: emotes, chat bubbles, join toasts, parties, ad breaks, screens and events.
const platform = installPlatform({ lobby, mars, playerGroup, cutscene, animator: () => animator })

const clock = new Clock()
let shownLoading = true
let readySince = 0

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1) // clamp huge frames (tab switch, breakpoint)
  const elapsed = clock.elapsedTime
  if (platform.paused) return // an ad break covers the game
  countFrame()
  platform.update(dt)

  stepPhysics(dt) // runs the player controller + world at the fixed rate, interpolates bodies
  interpolatePlayer()

  const p = player.renderPosition
  playerGroup.position.set(p.x, p.y, p.z)
  playerGroup.rotation.y = player.facing
  animator?.update(dt, {
    grounded: player.grounded,
    speed: Math.hypot(player.velocity.x, player.velocity.z),
    verticalVelocity: player.velocity.y,
    turn: 0,
  })

  if (cutscene.active) {
    // The intro cutscene draws instead of the game (the player waits frozen on the station).
    cutscene.update(dt)
    cutscene.render()
  } else {
    if (!mars.active) lobby.update(dt, elapsed, camera)
    mars.sampleLook()
    updateCamera(camera, dt)
    if (mars.active) mars.update(dt, elapsed)
    else lobby.afterCamera(camera, dt)
    lighting.update(dt, player.renderPosition)
    postfx.render()
    mars.renderOverlay(dt) // the first-person tool, over the world
  }

  // Loading ends once the scene has drawn and the avatar has had its chance (max ~5 s).
  if (shownLoading) {
    readySince += dt
    if (avatarReady || readySince > 5) {
      shownLoading = false
      bloxity.notifyFirstFrame()
      analytics.design('boot:ready', Math.round(performance.now() / 100) / 10) // s from page start
      // Switching planets reloads straight onto the new one (with its trip, if any); dev: ?mars
      // lands at once.
      let goto = null
      try {
        goto = JSON.parse(sessionStorage.getItem('pgom-goto-mars') || 'null')
        sessionStorage.removeItem('pgom-goto-mars')
      } catch {
        goto = null
      }
      const devMars = import.meta.env.DEV && new URLSearchParams(location.search).has('mars')
      if (goto || devMars) goToMars({ mars: MARS_LIST.find((m) => m.id === goto?.id) ?? MARS_LIST[0], crew: 1, trip: goto?.trip ?? '', lead: goto?.lead !== false, reloaded: !!goto, intro: false })
      else lobby.start()
    }
  }
})

window.addEventListener('beforeunload', bloxity.teardown)

// Dev-only console hook, e.g. __game.teleport(-24, 0, 6, Math.PI / 2)
if (import.meta.env.DEV) {
  const teleport = (x, y, z, facing = player.facing) => {
    resetPlayer({ x, y, z }, facing)
    syncYawToPlayer()
  }
  window.__game = { player, scene, renderer, camera, postfx, bodies: bodyCount, toggleMode, teleport, lobby, net, mars, cutscene }
}
