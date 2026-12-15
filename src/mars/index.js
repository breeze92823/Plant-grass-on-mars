import {
  Color,
  BoxGeometry,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  Path,
  Shape,
  ShapeGeometry,
  CylinderGeometry,
  Group,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  HemisphereLight,
  DirectionalLight,
} from 'three'
import { ANALYTICS, FOG, MARS, MARS_LIST, MARS_NET } from '../config.js'
import { inputState, isLocked, requestLock } from '../input.js'
import { player, resetPlayer, setGravityScale, setSpawn, setSpeedScale, setEventKnobs } from '../player.js'
import { isEmbedded } from '../bloxity.js'
import * as analytics from '../analytics.js'
import { getPitch, getYaw, syncYawToPlayer } from '../camera.js'
import { lockMode } from '../modes.js'
import { audioPrefs, onAudioPrefs, setAudioScene, setMusicOn, setPourSound, setSfxOn, sfx } from '../audio.js'
import { paintSoil, paintTurf, noiseTexture } from './paint.js'
import { buildDesert } from './world.js'
import { buildLander } from './lander.js'
import { BUILDINGS, buildAtmosphereTower, buildStationTerminal, buildStationTower, outpostFor } from './buildings.js'
import { buildRobot, buildVehicle, ownerColor } from './machines.js'
import { strokeTargets } from './brush.js'
import { createShared, createSquare } from './plot.js'
import { createTurf } from './turf.js'
import { createMarsFx } from './fx.js'
import { createViewmodel } from './viewmodel.js'
import { createMarsHud, HUD_SVG } from './hud.js'
import { buildTool } from './models.js'
import { M, PAL, bakeStatic, glowMat, put } from './kit.js'
import {
  clearLocalPlanet, composeState, freshState, loadLocalPlanet, loadLocalPlayer, loadLocalStations, localPlanetOffline, moneyMult, playerPart, saveLocalPlanet, saveLocalPlayer, tankCap, unpackAreas,
} from './state.js'
import { joinTrip } from './net.js'
import {
  ROBOTS, ROBOT_SLOTS, ROBOT_UPS, STATIONS, TERRAFORM, UPGRADE_MAX, brushFor, marsOpen, worldBonus, VEHICLES, VEHICLE_UPS, fillPrice as priceToFill, groundOf, levelFor, levelProgress, payout, stageFor, stageProgress, tankCapacity,
  terraformPct, upgradePrice, vehicleStats,
} from './economy.js'
import { createRemotes } from '../lobby/remotes.js'

// The Mars world: a planet of 16 m squares around the landing pad. You pour
// soil on a marked square, water it until grass grows, and every grown area
// builds something new (shops with better tools, tank and money upgrades).
//
// createMars(...) builds nothing until the first enter(); index.js of main
// calls update() while it is active and renderOverlay() after the world draw
// (the first-person tool).
//
// A trip (mars/net.js) is the server's room for this landing: the planet is the host's (the
// party leader's, or our own going alone) and comes from it, teammates walk about on it, and our
// own progress (money, tools, upgrades: state.js playerPart) is ours wherever we land. Squares
// are shared: our strokes are painted here at once and sent up, teammates' come down and are
// painted the same way (brush.js), and while online only the room decides a square is done
// (`squareDone`: each of us is paid our share). Offline, or when the room does not answer, it
// all runs on the browser save as before (and squares finish here). The browser keeps a copy of
// our progress and of the planets we host either way.
// Money, XP and Level (economy.js): online the room keeps our wallet. It pays us (`paid`), sells
// (`buy` -> `buyResult`), refills, and tells us where we stand (`me`); here we only ask and show.
// Offline the same rules run here (no teammates, so no team bonus or combo).

const S = MARS.square
const O = MARS.origin
const TOOLS = MARS.tools
// The Tool bay pays $20 and the Duckbill costs $20: the first purchase comes right after the first
// square, and the next square is grown with the new tool.
const STEPS = [
  'Pour soil on the marked square',
  'Water the soil until grass grows',
  'Buy the Duckbill in the rocket',
  'Grow the square behind the rocket for tank upgrades',
  'Claim your free tank upgrade',
  'Grow the water module or soil workshop beside the rocket',
]
const UP = new Vector3(0, 1, 0)

export function createMars({ scene, lighting, renderer, camera, preset, graphics, onLeave }) {
  let built = false
  let active = false
  let reservedAreas = []
  let marsId = 'mars-1'
  let marsName = 'Mars-1'
  let state = freshState()
  let dirtySave = false
  let saveTimer = 0

  // The trip (mars/net.js), null offline. isHost: this planet is ours (offline it always is).
  let trip = null
  let joining = null // Promise of what loadTrip found, while landing
  let isHost = true
  let hostName = ''
  let seedPending = false // the room asked for our browser save: the next sync sends all of it
  let pushAll = false // our planet goes up once (a seed, or offline play newer than the room's)
  const teamOpen = new Set() // areas open because the planet has them (someone works there)
  const planetSent = new Map() // "area|i,j" -> what the room has of that square
  const doneSent = new Set() // areas the room has as grown
  let lastSync = Promise.resolve()
  let wiping = false // starting this Mars over: never write the old planet again
  let remotes = null
  const crew = new Map() // sessionId -> name, for the joined / left toasts
  const landing = document.createElement('div')
  landing.className = 'mars-landing'
  document.body.appendChild(landing)

  const root = new Group()
  root.position.set(O.x, 0, O.z)
  root.visible = false
  scene.add(root)

  // Built on first entry.
  let desert, lander, fx, shared, vm, hud, turf
  const areas = [] // runtime areas (see buildAreas)
  const squareMap = new Map() // "i,j" -> runtime square
  const icons = {}

  // --- Input ---------------------------------------------------------------------------------
  const input = { pourMouse: false, pourTouch: false }
  const canvas = renderer.domElement
  canvas.addEventListener('pointerdown', (e) => {
    if (!active || e.pointerType !== 'mouse' || e.button !== 0) return
    input.pourMouse = true
  })
  window.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0) input.pourMouse = false
  })
  window.addEventListener('blur', () => {
    input.pourMouse = input.pourTouch = false
  })
  window.addEventListener('keydown', (e) => {
    if (!active || e.repeat || e.target instanceof HTMLInputElement) return
    switch (e.code) {
      case 'KeyE':
        interact()
        break
      case 'KeyQ':
        setHand(state.hand === 'soil' ? 'water' : 'soil')
        break
      case 'Digit1':
        setHand('soil')
        break
      case 'Digit2':
        setHand('water')
        break
      case 'KeyF':
        buyFill()
        break
      case 'KeyB':
        togglePanel('shop')
        break
      case 'KeyM':
        togglePanel('map')
        break
      case 'KeyG':
        toggleRide()
        break
      case 'KeyC':
        if (hud.panel) closePanel()
        break
    }
  })

  // --- Build --------------------------------------------------------------------------------------
  function build() {
    built = true
    desert = buildDesert(root, preset)
    lander = buildLander(root, { marsName })
    fx = createMarsFx(root, preset)
    const soilTex = paintSoil(preset.particles < 0.5 ? 256 : 512)
    const turfTex = paintTurf(256)
    const count = preset.particles < 0.5 ? MARS.grass.low : preset.particles < 0.8 ? MARS.grass.coarse : MARS.grass.perSquare
    shared = createShared({ noiseTex: noiseTexture(), soilTex, turfTex, grassCount: count })
    turf = createTurf(root, shared, preset)
    vm = createViewmodel()
    makeIcons()
    hud = createMarsHud({
      shop: () => togglePanel('shop'),
      map: () => togglePanel('map'),
      settings: () => togglePanel('settings'),
      fill: buyFill,
      slot: (i) => setHand(i === 0 ? 'soil' : 'water'),
      pour: (on) => {
        input.pourTouch = on
      },
      interact,
      ride: () => toggleRide(),
      freeMouse: () => (isLocked() ? document.exitPointerLock?.() : requestLock()),
      closePanel,
    })
    hud.setReserved(reservedAreas)
    onAudioPrefs(() => hud.panel === 'settings' && openSettings())
    buildAreas()
    // Teammates: the trip's roster, Mars-local, a HOST tag over the planet's owner.
    remotes = createRemotes(root, {
      leads: (id) => !!trip?.roster()?.get?.(id)?.host,
      roster: () => trip?.roster() ?? null,
      mine: () => trip?.sessionId ?? '',
      tag: 'HOST',
      range: MARS_NET.remoteRange,
      label: (p) => `${p.username || 'Player'} · Lv ${p.level || 1}`,
      // The vehicle they ride, under their feet.
      decorate(r, p, dt) {
        if (p.ride !== r.rideId) {
          if (r.vehicle) r.group.remove(r.vehicle.root)
          r.vehicle = p.ride ? buildVehicle(p.ride) : null
          if (r.vehicle) r.group.add(r.vehicle.root)
          r.rideId = p.ride
        }
        r.vehicle?.update(dt, performance.now() / 1000, p.speed)
      },
    })
  }

  // Tool and area icons: each tool rendered once to a small transparent image.
  function makeIcons() {
    const size = 160
    const rt = new WebGLRenderTarget(size, size)
    rt.texture.colorSpace = SRGBColorSpace
    const sc = new Scene()
    sc.add(new HemisphereLight('#fff6ea', '#8a6a5a', 2.2))
    const d = new DirectionalLight('#ffffff', 2.4)
    d.position.set(2, 3, 4)
    sc.add(d)
    const cam = new PerspectiveCamera(30, 1, 0.1, 20)
    const px = new Uint8Array(size * size * 4)
    const c2 = document.createElement('canvas')
    c2.width = c2.height = size
    const ctx = c2.getContext('2d')
    const views = {
      canister: [0.05, 0.1, 1.6, 0.6],
      duckbill: [0.05, 0.15, 1.7, 0.7],
      dropper: [0, 0.15, 1.6, 0.6],
      blaster: [0, 0.05, 1.8, 1.6],
      can: [0, 0.2, 2.0, 0.4],
      mister: [0, 0.2, 1.5, 1.3],
      rainwand: [0, 0.2, 1.9, 1.9],
      hydro: [0, 0.2, 1.7, 1.6],
      mortar: [0, 0.25, 1.8, 1.3],
      sprinkler: [0, 0.2, 2.1, 1.6],
      mudcannon: [0, 0.2, 1.8, 1.4],
      storm: [0, 0.2, 1.8, 1.4],
      lance: [0, 0.2, 2.1, 1.6],
    }
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.getClearAlpha()
    renderer.setClearAlpha(0)
    for (const id of Object.keys(TOOLS)) {
      const t = buildTool(id)
      t.setFill(0.75)
      sc.add(t.root)
      const [x, y, dist, yaw] = views[id]
      cam.position.set(x + Math.sin(yaw) * dist, y + 0.3, Math.cos(yaw) * dist)
      cam.lookAt(x, y, 0)
      renderer.setRenderTarget(rt)
      renderer.clear()
      renderer.render(sc, cam)
      renderer.readRenderTargetPixels(rt, 0, 0, size, size, px)
      const img = ctx.createImageData(size, size)
      for (let row = 0; row < size; row++) img.data.set(px.subarray((size - 1 - row) * size * 4, (size - row) * size * 4), row * size * 4)
      ctx.putImageData(img, 0, 0)
      icons[id] = c2.toDataURL('image/png')
      sc.remove(t.root)
    }
    renderer.setRenderTarget(prevTarget)
    renderer.setClearAlpha(prevClear)
    rt.dispose()
    // Painted icons for the non-tool rewards.
    const paint = (fn) => {
      const c = document.createElement('canvas')
      c.width = c.height = 128
      fn(c.getContext('2d'))
      return c.toDataURL('image/png')
    }
    icons.tank = paint((x) => {
      x.fillStyle = '#f2ebe1'
      x.beginPath()
      x.roundRect(22, 30, 70, 80, 18)
      x.fill()
      x.fillStyle = '#ef7a1e'
      x.fillRect(22, 44, 70, 10)
      x.fillStyle = '#5a3320'
      x.beginPath()
      x.roundRect(32, 70, 50, 32, 8)
      x.fill()
      x.fillStyle = '#3ea5ee'
      x.fillRect(32, 58, 50, 12)
      x.fillStyle = '#3ccf5b'
      x.beginPath()
      x.moveTo(96, 40)
      x.lineTo(122, 72)
      x.lineTo(108, 72)
      x.lineTo(108, 112)
      x.lineTo(84, 112)
      x.lineTo(84, 72)
      x.lineTo(70, 72)
      x.fill()
    })
    icons.money = paint((x) => {
      x.fillStyle = '#e8a53a'
      x.beginPath()
      x.ellipse(52, 82, 38, 34, 0, 0, Math.PI * 2)
      x.fill()
      x.fillStyle = '#c5862a'
      x.fillRect(40, 30, 24, 18)
      for (const [cx, cy] of [[86, 100], [100, 88], [92, 74]]) {
        x.fillStyle = '#ffd23a'
        x.beginPath()
        x.ellipse(cx, cy, 18, 10, 0, 0, Math.PI * 2)
        x.fill()
      }
      x.fillStyle = '#3ccf5b'
      x.beginPath()
      x.moveTo(100, 8)
      x.lineTo(124, 38)
      x.lineTo(110, 38)
      x.lineTo(110, 62)
      x.lineTo(90, 62)
      x.lineTo(90, 38)
      x.lineTo(76, 38)
      x.fill()
    })
    // A Sprout Bot: white dome, green band, glowing eyes.
    icons.robot = paint((x) => {
      x.fillStyle = '#f2ebe1'
      x.beginPath()
      x.arc(64, 74, 40, Math.PI, 0)
      x.fill()
      x.fillStyle = '#8d9097'
      x.fillRect(22, 74, 84, 16)
      x.fillStyle = '#57f0b0'
      x.fillRect(22, 66, 84, 8)
      x.fillStyle = '#7fdcff'
      for (const cx of [50, 78]) {
        x.beginPath()
        x.arc(cx, 54, 7, 0, Math.PI * 2)
        x.fill()
      }
      x.fillStyle = 'rgba(87,240,176,0.5)'
      x.fillRect(34, 98, 60, 6)
    })
    // The Dust Scooter: deck, two wheels, a stem and a handlebar.
    icons.scooter = paint((x) => {
      x.lineCap = 'round'
      x.strokeStyle = '#2a2c33'
      x.lineWidth = 10
      for (const cx of [34, 96]) {
        x.beginPath()
        x.arc(cx, 96, 14, 0, Math.PI * 2)
        x.stroke()
      }
      x.fillStyle = '#ef7a1e'
      x.fillRect(28, 80, 72, 10)
      x.strokeStyle = '#8d9097'
      x.lineWidth = 7
      x.beginPath()
      x.moveTo(94, 82)
      x.lineTo(84, 28)
      x.moveTo(70, 28)
      x.lineTo(100, 28)
      x.stroke()
      x.fillStyle = '#efe7dc'
      x.fillRect(32, 62, 24, 16)
    })
    icons.solar = paint((x) => {
      x.fillStyle = '#ffd23a'
      x.beginPath()
      x.arc(96, 30, 18, 0, Math.PI * 2)
      x.fill()
      x.save()
      x.translate(60, 82)
      x.rotate(-0.3)
      x.fillStyle = '#1f3f8f'
      x.fillRect(-50, -24, 100, 48)
      x.strokeStyle = '#8fb0ff'
      x.lineWidth = 3
      for (let i = -25; i <= 25; i += 25) {
        x.beginPath()
        x.moveTo(i, -24)
        x.lineTo(i, 24)
        x.stroke()
      }
      x.restore()
    })
  }
  const areaIcon = (def) => icons[def.icon] || icons.canister

  // --- Areas -------------------------------------------------------------------------------------------
  function buildAreas() {
    for (const def of MARS.areas) {
      const sq = []
      for (let i = def.sq[0]; i <= def.sq[1]; i++)
        for (let j = def.sq[2]; j <= def.sq[3]; j++) sq.push({ i, j, plot: null, soilPaid: false, grassPaid: false })
      const a = { def, squares: sq, status: 'locked', building: null, boundary: null, rise: 1, center: new Vector3() }
      const xs = sq.map((s) => s.i * S)
      const zs = sq.map((s) => s.j * S)
      a.center.set((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2)
      for (const s of sq) {
        s.area = a
        squareMap.set(`${s.i},${s.j}`, s)
      }
      areas.push(a)
    }
  }

  function boundaryFor(a) {
    const g = new Group()
    const keyset = new Set(a.squares.map((s) => `${s.i},${s.j}`))
    const strip = M(PAL.orange, { emissive: PAL.orange, emissiveIntensity: 0.35, roughness: 0.5 })
    const postMat = M('#f2ece4')
    const lampMat = glowMat(PAL.lamp, 2.6)
    const corners = new Map()
    const addCorner = (x, z) => corners.set(`${x},${z}`, [x, z])
    for (const s of a.squares) {
      const x0 = s.i * S - S / 2
      const z0 = s.j * S - S / 2
      const edges = [
        [s.i, s.j - 1, x0, z0, x0 + S, z0],
        [s.i, s.j + 1, x0, z0 + S, x0 + S, z0 + S],
        [s.i - 1, s.j, x0, z0, x0, z0 + S],
        [s.i + 1, s.j, x0 + S, z0, x0 + S, z0 + S],
      ]
      for (const [ni, nj, ax, az, bx, bz] of edges) {
        if (keyset.has(`${ni},${nj}`)) continue
        const len = Math.hypot(bx - ax, bz - az)
        const m = put(g, new BoxGeometry(ax === bx ? 0.3 : len, 0.07, ax === bx ? len : 0.3), strip, (ax + bx) / 2, 0.04, (az + bz) / 2, { cast: false })
        m.receiveShadow = false
        addCorner(ax, az)
        addCorner(bx, bz)
      }
    }
    const postGeo = new CylinderGeometry(0.09, 0.11, 1.0, 10)
    const lampGeo = new SphereGeometry(0.15, 12, 8)
    for (const [x, z] of corners.values()) {
      put(g, postGeo, postMat, x, 0.5, z)
      put(g, lampGeo, lampMat, x, 1.06, z, { cast: false })
    }
    root.add(g)
    bakeStatic(g)
    g.visible = settings.marks
    return g
  }

  function ensurePlots(a) {
    for (const s of a.squares) if (!s.plot) s.plot = createSquare(root, shared, s.i, s.j, { slow: groundOf(a.def.ground).slow })
  }

  function unlocked(def) {
    if (!def.after.length || teamOpen.has(def.id)) return true
    if (def.after.some((k) => k.startsWith('station:') && state.stations.includes(k.slice(8)))) return true
    return def.after.some((k) => (k === 'duckbill' ? state.owned.includes('duckbill') : k === 'claim' ? state.claimed : areas.find((x) => x.def.id === k)?.status === 'done'))
  }

  // Locked -> active (marked, with plots) -> done (built). `instant` when loading.
  function refreshAreas(instant = false) {
    for (const a of areas) {
      const saved = state.areas[a.def.id]
      if (a.status === 'locked' && unlocked(a.def)) {
        a.status = 'active'
        // Grown already: straight to turf, no plots at all.
        if (saved?.done) {
          completeArea(a, true)
          continue
        }
        // Open and not grown: its first try starts (once per browser and area, landings included,
        // so the first area counts from the first landing).
        analytics.progressionStartOnce(marsId, `ring${a.def.ring}`, a.def.id)
        ensurePlots(a)
        if (saved) {
          for (const s of a.squares) {
            if (saved.done) {
              s.plot.complete()
              continue
            }
            const sv = saved.squares?.[`${s.i},${s.j}`]
            if (!sv) continue
            if (saved.done || (sv.s && sv.g)) s.plot.complete()
            else if (sv.m) s.plot.load(sv.m)
            s.soilPaid = !!sv.s
            s.grassPaid = !!sv.g
          }
        }
        if (saved?.done) completeArea(a, true)
        else {
          a.boundary = boundaryFor(a)
          if (!instant) {
            for (const s of a.squares) fx.ring(s.i * S, 0.2, s.j * S, '#ffb04a', 1, S * 0.7, 1.0, 0.7)
          }
        }
      }
    }
  }

  // A grown area becomes turf (turf.js): its plots are freed.
  function bakeArea(a) {
    a.bakeAt = 0
    turf.bake(a.def.id, a.def.sq)
    for (const s of a.squares) {
      s.plot?.dispose()
      s.plot = null
    }
  }
  function completeArea(a, instant = false) {
    a.status = 'done'
    if (instant) bakeArea(a)
    else a.bakeAt = performance.now() + MARS.turf.bakeDelay * 1000 // its grass grows in first
    for (const s of a.squares) {
      s.soilPaid = s.grassPaid = true
    }
    if (a.boundary) {
      root.remove(a.boundary)
      a.boundary = null
    }
    const st = (state.areas[a.def.id] ||= { squares: {} })
    st.done = true
    const make = BUILDINGS[a.def.id] ?? (a.def.reward.refill && a.def.ring >= 3 ? outpostFor(a.def) : null)
    if (make && !a.building) {
      a.building = make(root)
      a.rise = instant ? 1 : 0
      if (!instant) {
        a.building.group.scale.set(1, 0.001, 1)
        fx.rise(a.building.group.position.x || a.center.x, a.building.group.position.z || a.center.z, 6)
        sfx.rise()
      }
      if (a.building.tool) a.building.setSold(state.owned.includes(a.building.tool))
    }
    if (!instant) {
      const d = a.def
      const r = d.reward
      analytics.progression('complete', marsId, `ring${d.ring}`, d.id)
      sfx.areaGrown()
      fx.celebrate(a.center.x, 0.5, a.center.z, undefined, 140, 1.6)
      areaCardAt = performance.now()
      hud.card({ kicker: 'The base grew', title: d.name, body: `New: ${d.blurb.charAt(0).toLowerCase()}${d.blurb.slice(1)}`, link: r.tool ? 'Follow the line to get it' : r.terminal ? 'Buy them at the terminal' : 'It pays out while you play', icon: areaIcon(d) }, 6)
      dirtySave = true
      refreshAreas()
    }
  }

  // --- Money, XP, tools, tanks ---------------------------------------------------------------------------
  // Online the room decides all of it (see the wallet handlers above); these are the offline rules
  // and the checks that save a round trip.
  // The vehicle ridden (economy.js vehicleStats) or null; tank capacity counts its spare tanks.
  const rideStats = () => (state.riding ? vehicleStats(state.riding, state.vehicles[state.riding]) : null)
  const soilCap = () => tankCapacity(state.tank.soil, rideStats())
  const waterCap = () => tankCapacity(state.tank.water, rideStats())
  const level = () => levelFor(state.xp)
  // Offline: a square's soil or grass, all ours.
  function earn(areaPay, label, units = 1, kind = 'soil') {
    const { money, xp } = payout({ pay: areaPay, share: 1, mult: payMult(), mates: 0, units })
    analytics.earn('planting', kind, money)
    state.money += money
    setXp(state.xp + xp)
    dirtySave = true
    hud.toast(`${label} +$${money}  +${Math.round(xp)} XP`)
  }
  // Our pay multiplier: money upgrades x the New World bonus (economy.js worldBonus).
  const payMult = () => moneyMult(state.moneyLevel) * worldBonus(state.blue)
  function pay(amount, label) {
    const n = Math.round(amount * payMult())
    state.money += n
    dirtySave = true
    if (label) hud.toast(`${label} +$${n}`)
    return n
  }
  // XP moves; a new Level gets a card naming what it opened.
  function setXp(xp) {
    const before = levelFor(state.xp)
    state.xp = xp
    const now = levelFor(xp)
    if (!built || now <= before) return
    const opened = Object.keys(TOOLS).filter((id) => TOOLS[id].level > before && TOOLS[id].level <= now && TOOLS[id].price)
    analytics.design('level:up', now)
    for (const lv of ANALYTICS.levelMilestones) if (lv > before && lv <= now) analytics.designOnce(`milestone:level:${String(lv).padStart(2, '0')}`)
    sfx.rise()
    hud.card({ kicker: 'Level up!', title: `Level ${now}`, body: opened.length ? `Now you can buy: ${opened.map(shortName).join(', ')}` : 'Keep growing to open new tools', icon: opened.length ? icons[opened[0]] : icons[state.equip.soil] }, 4)
  }
  // Can we pay `n`? (Online the room charges; offline this spends.)
  function afford(n) {
    if (state.money >= n) return true
    sfx.deny()
    hud.toast(`Need $${Math.ceil(n - state.money)} more`, 'warn', 1.6)
    return false
  }
  function spend(n) {
    if (!afford(n)) return false
    state.money -= n
    dirtySave = true
    return true
  }
  // The area whose building sells a tool / vehicle / robot (its reward, or its shop list).
  const shopArea = (type, id) => areas.find((x) => x.def.reward[type] === id || x.def.reward.shop?.some((it) => it[type] === id))
  const toolUnlocked = (id) => !TOOLS[id].price || shopArea('tool', id)?.status === 'done'
  function buyTool(id) {
    if (state.owned.includes(id)) {
      equipTool(id)
      return
    }
    if (!toolUnlocked(id)) {
      sfx.deny()
      const a = shopArea('tool', id)
      hud.toast(`Grow the ${a?.def.name ?? 'area'} first`, 'warn')
      return
    }
    if (level() < TOOLS[id].level) {
      sfx.deny()
      hud.toast(`Reach Level ${TOOLS[id].level} first`, 'warn')
      return
    }
    if (trip) {
      if (afford(TOOLS[id].price)) trip.buy({ what: 'tool', id })
      return
    }
    if (!spend(TOOLS[id].price)) return
    analytics.spend('tool', id, TOOLS[id].price)
    state.owned.push(id)
    toolBought(id)
  }
  // A tool is ours now (the room said so, or offline): the shop and the rocket door show it sold.
  function soldOut(id) {
    areas.find((x) => x.def.reward.tool === id)?.building?.setSold(true)
    if (id === 'duckbill') lander.setSoldOut(true)
  }
  function toolBought(id) {
    sfx.buy()
    hud.toast(`${shortName(id)} bought`)
    equipTool(id)
    soldOut(id)
    const b = areas.find((x) => x.def.reward.tool === id)?.building
    const at = b?.spot ?? (id === 'duckbill' ? lander.spots.shop : null)
    if (at) fx.celebrate(at.x, at.y, at.z, ['#ffcf3a', '#5ee07a', '#ffffff'], 50, 0.6)
    refreshAreas()
    if (hud.panel === 'shop') openShop()
  }
  const shortName = (id) => (id === 'mister' ? 'Mr.' : TOOLS[id].name)
  function equipTool(id) {
    const kind = TOOLS[id].kind === 'both' ? state.hand : TOOLS[id].kind // a both-kinds tool fits either hand
    state.equip[kind] = id
    dirtySave = true
    setHand(kind, true)
  }
  function setHand(kind, force = false) {
    if (state.hand === kind && !force) return
    state.hand = kind
    vm.equip(state.equip[kind])
    sfx.equip()
    dirtySave = true
  }
  function buyTank(kind) {
    const lv = state.tank[kind]
    if (lv >= MARS.tanks.sizes.length - 1) return
    const free = !state.claimed
    if (trip) {
      if (free || afford(MARS.tanks.prices[lv])) trip.buy({ what: 'tank', kind })
      return
    }
    if (!free && !spend(MARS.tanks.prices[lv])) return
    if (!free) analytics.spend('tank', kind, MARS.tanks.prices[lv])
    state.claimed = true
    state.tank[kind] = lv + 1
    if (kind === 'soil') state.soil = soilCap()
    else state.water = waterCap()
    tankBought(kind, free, lv + 1)
  }
  function tankBought(kind, free, lv) {
    sfx.buy()
    hud.toast(free ? `Free ${kind} tank claimed!` : `${kind === 'soil' ? 'Soil' : 'Water'} tank: ${tankCap(lv)} ${kind === 'soil' ? 'kg' : 'L'}`)
    dirtySave = true
    refreshAreas()
    openTanks()
  }
  function buyMoney() {
    const lv = state.moneyLevel
    if (lv >= MARS.money.mult.length - 1) return
    if (trip) {
      if (afford(MARS.money.prices[lv])) trip.buy({ what: 'money' })
      return
    }
    if (!spend(MARS.money.prices[lv])) return
    analytics.spend('money', 'multiplier', MARS.money.prices[lv])
    state.moneyLevel = lv + 1
    moneyBought(lv + 1)
  }
  function moneyBought(lv) {
    sfx.buy()
    hud.toast(`Money x${moneyMult(lv)}`)
    openMoney()
  }

  // The area the HUD panel talks about: the one under the player, or the first open one.
  function focusArea() {
    const here = squareAt(lp.x, lp.z)
    if (here && here.area.status === 'active') return { a: here.area, here: true }
    if (selectedArea) {
      const a = areas.find((x) => x.def.id === selectedArea && x.status === 'active')
      if (a) return { a, here: false }
    }
    const a = areas.find((x) => x.status === 'active')
    return a ? { a, here: false } : null
  }
  const squaresLeft = (a) => a.squares.filter((s) => !s.grassPaid).length
  // FILL_FACTOR x what its unfinished soil and grass would pay us (economy.js; the room charges it).
  const fillPrice = (a) => priceToFill(a.def.pay, a.squares.reduce((n, s) => n + (s.soilPaid ? 0 : 1) + (s.grassPaid ? 0 : 1), 0), payMult())
  function buyFill() {
    const f = focusArea()
    if (!f) return
    const price = fillPrice(f.a)
    if (price <= 0) return
    // Online the room charges and finishes it (squareDone, unpaid) for everyone.
    if (trip) {
      if (afford(price)) trip.fillArea(f.a.def.id)
      return
    }
    if (!spend(price)) return
    analytics.spend('fill', f.a.def.id, price)
    for (const s of f.a.squares) {
      s.plot.finish('soil')
      s.plot.finish('water')
    }
    filling(f.a, true)
  }
  // Offline the fill's squares are paid as they finish like any other: `free` marks them paid first.
  function filling(a, free = false) {
    if (!a) return
    if (free) for (const s of a.squares) s.soilPaid = s.grassPaid = true
    sfx.buy()
    hud.toast(`${a.def.name}: filling!`, 'info')
    dirtySave = true
  }

  // --- Interaction ------------------------------------------------------------------------------------
  let refill = null // { kind, t }
  let target = null // the interactable in reach
  function interactables() {
    const list = [
      { id: 'soil', pos: lander.spots.soil, title: 'Soil dispenser', action: () => 'Refill soil', go: () => startRefill('soil'), range: 3.6 },
      { id: 'water', pos: lander.spots.water, title: 'Water dispenser', action: () => 'Refill water', go: () => startRefill('water'), range: 3.6 },
    ]
    if (lander.doorOpen > 0.5)
      list.push({ id: 'duck', pos: lander.spots.shop, title: 'Duckbill', action: () => (state.owned.includes('duckbill') ? 'In your hand' : `Buy $${TOOLS.duckbill.price}`), poor: () => !state.owned.includes('duckbill') && state.money < TOOLS.duckbill.price, go: () => buyTool('duckbill'), range: 5.6 })
    for (const a of areas) {
      const b = a.building
      if (!b?.spot || a.rise < 1) continue
      if (b.kind === 'shop') {
        const id = b.tool
        list.push({ id: a.def.id, pos: b.spot, title: shortName(id), action: () => (state.owned.includes(id) ? (state.equip[TOOLS[id].kind] === id ? 'In your hand' : 'Equip') : `Buy $${TOOLS[id].price}`), poor: () => !state.owned.includes(id) && state.money < TOOLS[id].price, go: () => buyTool(id), range: 4 })
      } else if (b.kind === 'terminal') {
        const open = { tanks: openTanks, money: openMoney, robots: openRobots, slots: openSlots, garage: openGarage, ignition: () => openStation('ignition') }[b.terminal]
        const title = { tanks: 'Tank upgrades', money: 'Money upgrades', robots: 'Robot Bay', slots: 'Robot slots', garage: 'Garage', ignition: 'Ignition' }[b.terminal]
        list.push({ id: a.def.id, pos: b.spot, title, action: () => 'Open', go: () => open(), range: 4 })
      } else if (b.kind === 'refill') {
        const k = b.refill
        list.push({ id: a.def.id, pos: b.spot, title: k === 'soil' ? 'Soil spout' : 'Water spout', action: () => `Refill ${k}`, go: () => startRefill(k, true), range: 3.6 })
        if (b.shopSpot) list.push({ id: `${a.def.id}:shop`, pos: b.shopSpot, title: a.def.name, action: () => 'Open', go: () => openOutpost(a.def), range: 4 })
      }
    }
    if (stationTerm) {
      const id = padStation()
      list.push({ id: 'station', pos: stationTerm.spot, title: STATIONS[id].name, action: () => (state.stations.includes(id) ? 'Built' : 'Open'), go: () => openStation(id), range: 4 })
    }
    return list
  }
  function interact() {
    if (hud.panel) {
      closePanel()
      return
    }
    target?.go()
  }
  function startRefill(kind, field = false) {
    const cap = kind === 'soil' ? soilCap() : waterCap()
    if ((kind === 'soil' ? state.soil : state.water) >= cap - 1e-3) {
      hud.toast(`${kind === 'soil' ? 'Soil' : 'Water'} tank is full`, 'info', 1.4)
      setHand(kind)
      return
    }
    refill = { kind, t: 0 }
    setHand(kind)
    if (!field) lander.pull(kind)
    sfx.refill(kind)
  }

  // --- Panels -----------------------------------------------------------------------------------------
  let selectedArea = null
  function togglePanel(name) {
    if (hud.panel === name) return closePanel()
    if (document.pointerLockElement) document.exitPointerLock?.()
    if (name === 'shop') openShop()
    else if (name === 'map') openMap()
    else if (name === 'settings') openSettings()
    sfx.click()
  }
  function closePanel() {
    hud.closePanel()
  }
  function openShop() {
    const rows = []
    rows.push({ section: 'Soil tools' })
    for (const id of ['canister', 'duckbill', 'dropper', 'blaster', 'mortar']) rows.push(toolRow(id))
    rows.push({ section: 'Water tools' })
    for (const id of ['can', 'mister', 'rainwand', 'hydro', 'sprinkler', 'storm']) rows.push(toolRow(id))
    rows.push({ section: 'Soil and water' })
    for (const id of ['mudcannon', 'lance']) rows.push(toolRow(id))
    hud.openList('shop', { title: 'Shop', icon: HUD_SVG.shop, rows })
  }
  function toolRow(id) {
    const t = TOOLS[id]
    const own = state.owned.includes(id)
    const inHand = t.kind === 'both' ? state.equip[state.hand] === id : state.equip[t.kind] === id
    const open = toolUnlocked(id)
    const levelOk = level() >= t.level
    const area = shopArea('tool', id)
    return {
      icon: icons[id],
      name: t.name,
      desc: `Spreads ${t.radius.toFixed(1)} m wide`,
      note: own ? (inHand ? 'In your hand' : 'Owned') : !open ? `Grow the ${area?.def.name} to unlock` : !levelOk ? `Reach Level ${t.level} to buy` : state.money >= t.price ? 'Ready to buy' : `need $${t.price - Math.floor(state.money)} more`,
      button: own ? (inHand ? 'EQUIPPED' : 'EQUIP') : !levelOk && open ? `LEVEL ${t.level}` : `Buy $${t.price}`,
      state: own ? 'own' : !open || !levelOk || state.money < t.price ? 'poor' : '',
      locked: !own && (!open || !levelOk),
      tint: t.kind === 'water' ? 'blue' : t.kind === 'both' ? 'gold' : '',
      onBuy: () => buyTool(id),
    }
  }
  function openTanks() {
    const row = (kind) => {
      const lv = state.tank[kind]
      const max = lv >= MARS.tanks.sizes.length - 1
      const price = MARS.tanks.prices[lv]
      const free = !state.claimed
      const unit = kind === 'soil' ? 'kg' : 'L'
      return {
        icon: kind === 'soil' ? icons.tank : icons.can,
        name: kind === 'soil' ? 'Soil Tank' : 'Water Tank',
        desc: max ? `${tankCap(lv)} ${unit} (max)` : `${tankCap(lv)} ${unit} ▶ ${tankCap(lv + 1)} ${unit}`,
        levels: MARS.tanks.sizes.length,
        level: lv + 1,
        note: `Level ${lv + 1} of ${MARS.tanks.sizes.length}` + (!max && !free && state.money < price ? ` - need $${price - Math.floor(state.money)} more` : ''),
        button: max ? 'MAX' : free ? 'CLAIM' : `Buy $${price}`,
        state: max ? 'max' : !free && state.money < price ? 'poor' : '',
        tint: kind === 'water' ? 'blue' : '',
        onBuy: () => buyTank(kind),
      }
    }
    hud.openList('tanks', { title: 'Tank upgrades', icon: HUD_SVG.wrench, rows: [row('soil'), row('water')] })
  }
  function openMoney() {
    const lv = state.moneyLevel
    const max = lv >= MARS.money.mult.length - 1
    const price = MARS.money.prices[lv]
    hud.openList('money', {
      title: 'Money upgrades',
      icon: `<img src="${icons.money}" alt="">`,
      rows: [
        {
          icon: icons.money,
          name: 'Square pay',
          desc: max ? `x${moneyMult(lv)} (max)` : `x${moneyMult(lv)} ▶ x${moneyMult(lv + 1)}`,
          levels: MARS.money.mult.length,
          level: lv + 1,
          note: `Level ${lv + 1} of ${MARS.money.mult.length}` + (!max && state.money < price ? ` - need $${price - Math.floor(state.money)} more` : ''),
          button: max ? 'MAX' : `Buy $${price}`,
          state: max ? 'max' : state.money < price ? 'poor' : '',
          tint: 'gold',
          onBuy: buyMoney,
        },
      ],
    })
  }
  const LEGEND = [
    ['#c9653f', 'Mars'],
    ['#b48a68', 'some soil'],
    ['#5a3a26', 'full soil'],
    ['#4a5068', 'watered'],
    ['#a9d77a', 'some grass'],
    ['#46b33c', 'full grass'],
    ['#eceae6', 'base'],
  ]
  function openMap() {
    const G = MARS.grid
    const px = 12
    const c = document.createElement('canvas')
    c.width = c.height = G * px
    const x = c.getContext('2d')
    x.fillStyle = LEGEND[0][0]
    x.fillRect(0, 0, c.width, c.height)
    const half = (G - 1) / 2
    let soilN = 0
    let grassN = 0
    const cell = (i, j, color) => {
      x.fillStyle = color
      x.fillRect((i + half) * px, (j + half) * px, px, px)
    }
    cell(0, 0, LEGEND[6][0])
    for (const a of areas) {
      for (const s of a.squares) {
        let color = null
        if (a.status === 'done' || s.grassPaid) {
          color = LEGEND[5][0]
          soilN++
          grassN++
        } else if (s.plot) {
          const k = s.plot.counts
          if (k.wet > 0.02) color = k.wet > 0.5 ? LEGEND[4][0] : LEGEND[3][0]
          else if (k.soil > 0.02) color = k.soil > 0.85 ? LEGEND[2][0] : LEGEND[1][0]
          if (s.soilPaid) soilN++
        }
        if (color) cell(s.i, s.j, color)
        if (a.status === 'active' || a.def.id === selectedArea) {
          x.strokeStyle = a.def.id === selectedArea ? '#ffffff' : '#ff8a2a'
          x.lineWidth = 2
          x.strokeRect((s.i + half) * px + 1, (s.j + half) * px + 1, px - 2, px - 2)
        }
      }
    }
    // The player.
    x.fillStyle = '#ff8a2a'
    x.strokeStyle = '#fff'
    x.lineWidth = 3
    x.beginPath()
    x.arc((lp.x / S + half + 0.5) * px, (lp.z / S + half + 0.5) * px, 6, 0, Math.PI * 2)
    x.fill()
    x.stroke()
    const total = G * G - 1
    const sel = areas.find((a) => a.def.id === selectedArea)
    hud.openMap({
      canvas: c,
      selText: sel ? `${sel.def.name}: ${sel.status === 'done' ? 'grown' : sel.status === 'active' ? 'marked, follow the line' : 'not open yet'}` : 'Select an area to locate it',
      stats: `${terraformPct(grownUnits()).toFixed(1)}% terraformed (${TERRAFORM.stages[stageFor(grownUnits())].name}) - soil ${soilN} / ${total}  grass ${grassN} / ${total}`,
      legend: LEGEND,
      areas: areas.map((a) => ({ id: a.def.id, name: a.def.name, squares: a.squares.length, blurb: a.def.blurb, done: a.status === 'done', selected: a.def.id === selectedArea })),
      onSelect: (id) => {
        selectedArea = selectedArea === id ? null : id
        sfx.select()
        openMap()
      },
    })
  }
  const settings = { marks: true }
  function openSettings() {
    const p = audioPrefs()
    const g = graphics.get()
    hud.openSettings({
      rows: [
        // Inside Boxity its own menu has volume and graphics.
        ...(isEmbedded()
          ? []
          : [
              { label: 'Music', value: p.music ? 'ON' : 'OFF', cls: p.music ? '' : 'off', onClick: () => setMusicOn(!audioPrefs().music) },
              { label: 'Sound effects', value: p.sfx ? 'ON' : 'OFF', cls: p.sfx ? '' : 'off', onClick: () => setSfxOn(!audioPrefs().sfx) },
            ]),
        {
          label: 'Square marks',
          value: settings.marks ? 'ON' : 'OFF',
          cls: settings.marks ? '' : 'off',
          onClick: () => {
            settings.marks = !settings.marks
            for (const a of areas) if (a.boundary) a.boundary.visible = settings.marks
            openSettings()
          },
        },
        ...(isEmbedded() ? [] : [{
          label: `Graphics (now ${g})`,
          value: 'CHANGE',
          cls: 'blue',
          onClick: () => {
            const order = ['Low', 'Medium', 'High', 'Ultra']
            graphics.set(order[(order.indexOf(g) + 1) % order.length])
            openSettings()
          },
        }]),
        ...(analytics.available()
          ? [{
              label: 'Share play stats',
              value: analytics.isEnabled() ? 'ON' : 'OFF',
              cls: analytics.isEnabled() ? '' : 'off',
              onClick: () => {
                analytics.setEnabled(!analytics.isEnabled())
                openSettings()
              },
            }]
          : []),
        { wide: true, label: 'Back to the space station', onClick: () => leave() },
        // Only the owner may start a planet over (your money and tools stay yours).
        ...(isHost
          ? [
              {
                wide: true,
                cls: 'red',
                label: resetArmed ? 'Tap again: erase this Mars' : 'Start this Mars over',
                onClick: () => {
                  if (!resetArmed) {
                    resetArmed = true
                    openSettings()
                    setTimeout(() => (resetArmed = false), 4000)
                    return
                  }
                  startOver()
                },
              },
            ]
          : []),
      ],
    })
  }
  let resetArmed = false

  let shownStep = -1 // the tutorial step last reported to analytics
  // Analytics' progress dimension: the furthest ring open on this planet, or Blue Mars.
  function reportProgress() {
    if (state.stations.includes('ignition')) return analytics.setProgress('blue')
    const open = state.stations.map((id) => STATIONS[id]?.opens ?? 1)
    analytics.setProgress(`ring${Math.max(1, ...open)}`)
  }

  // --- Objectives, steps and hints --------------------------------------------------------------------------
  function tutorialStep() {
    const a = (id) => areas.find((x) => x.def.id === id)
    const bay = a('toolBay')
    if (bay.status !== 'done') return bay.squares.every((s) => s.soilPaid) ? 2 : 1
    if (!state.owned.includes('duckbill')) return 3
    if (a('upgrade').status !== 'done') return 4
    if (!state.claimed) return 5
    if (a('water').status !== 'done' && a('workshop').status !== 'done') return 6
    return 0
  }
  // Where the player should head: { pos (local), icon, why }.
  function objective(step) {
    const kind = state.hand
    const amt = kind === 'soil' ? state.soil : state.water
    if (amt <= 0.001 && !refill) {
      let pos = kind === 'soil' ? lander.spots.soil : lander.spots.water
      for (const a of areas) if (a.building?.refill === kind && a.rise >= 1 && Math.hypot(a.building.spot.x - lp.x, a.building.spot.z - lp.z) < Math.hypot(pos.x - lp.x, pos.z - lp.z)) pos = a.building.spot
      return { pos, icon: icons[kind === 'soil' ? 'canister' : 'can'], why: 'refill' }
    }
    if (step === 3) return { pos: lander.spots.shop, icon: icons.duckbill, why: 'shop' }
    const next = nextStation()
    if (!step && next) {
      const pos = STATIONS[next].final ? areas.find((x) => x.def.id === 'terraformTower')?.building?.spot : stationTerm?.spot
      if (pos) return { pos, icon: null, wrench: true, why: 'station', station: next }
    }
    if (step === 5) {
      const b = areas.find((x) => x.def.id === 'upgrade').building
      return { pos: b.spot, icon: null, wrench: true, why: 'terminal' }
    }
    // A grown shop whose tool is not bought yet.
    for (const a of areas) {
      const b = a.building
      if (b?.kind === 'shop' && !state.owned.includes(b.tool) && a.rise >= 1) return { pos: b.spot, icon: icons[b.tool], why: 'shop' }
    }
    const f = focusArea()
    if (!f || f.here) return null
    // Nearest unfinished square of the focus area.
    let best = null
    let bd = Infinity
    for (const s of f.a.squares) {
      if (s.grassPaid) continue
      const d = Math.hypot(s.i * S - lp.x, s.j * S - lp.z)
      if (d < bd) {
        bd = d
        best = s
      }
    }
    return best ? { pos: new Vector3(best.i * S, 0, best.j * S), icon: null, why: 'area', area: f.a } : null
  }

  // --- Enter / leave ------------------------------------------------------------------------------------
  const spawn = { x: MARS.spawn.x + O.x, y: 0.1, z: MARS.spawn.z + O.z }
  // The world already built is the planet `info` lands on only when it is ours, the same Mars, and
  // we lead this trip (or go alone). Anything else gets a fresh page (main.js lands it again).
  const samePlanet = (info) => built && (info.mars?.id ?? 'mars-1') === marsId && isHost && info.lead !== false
  function reloadOnto(info) {
    sessionStorage.setItem('pgom-goto-mars', JSON.stringify({ id: info.mars?.id ?? info.id ?? marsId, trip: info.trip ?? '', lead: info.lead !== false }))
    location.reload()
  }

  // As the launch starts: join the trip's room while the rocket flies.
  function prepare(info = {}) {
    if (!built || samePlanet(info)) joining ??= loadTrip(info)
  }

  // Joins the room and gets what this landing plays on: { trip, host, hostName, player, areas,
  // seed, wantedTeam }. areas / player null = keep what is built.
  async function loadTrip(info) {
    const id = info.mars?.id ?? 'mars-1'
    const t = await joinTrip({ trip: info.trip ?? '', mars: Math.max(0, MARS_LIST.findIndex((m) => m.id === id)), wait: !!info.reloaded })
    const wantedTeam = !!info.trip
    const local = loadLocalPlayer()
    if (!t) return { trip: null, host: true, hostName: '', player: built ? null : local, areas: built ? null : loadLocalPlanet(id), stations: built ? null : loadLocalStations(id), seed: false, wantedTeam }
    const d = t.data
    // The room's copy of our progress wins (it alone changes money); with none stored, ours goes
    // up once (`seedPlayer`: this browser's save, or what we play on already).
    const ours = built ? playerPart(state) : local
    if (!d.player && ours) t.seedPlayer(ours)
    const player = d.player ?? ours
    const mine = t.isHost && localPlanetOffline(id)
    const areas = mine ? (built ? null : loadLocalPlanet(id)) : d.planet ? await unpackAreas(d.planet) : built ? null : loadLocalPlanet(id)
    // The room has no planet yet: ours goes up now, at lift-off, so the team is not kept waiting.
    let seed = d.needSeed
    if (seed) {
      if (built) saveNow()
      const src = built ? state.areas : areas
      const stations = built ? state.stations : loadLocalStations(id)
      if (await t.pushPlanet(planetChanges(src, new Map(), new Set()), true, stations)) {
        seed = false
        return { trip: t, host: true, hostName: t.hostName, player, areas: src, stations, fresh: false, seed, wantedTeam, team: t.team }
      }
    }
    const stations = d.planet ? d.stations : built ? null : loadLocalStations(id)
    // fresh: the room's copy is not ours to build on (all of ours goes up).
    return { trip: t, host: t.isHost, hostName: t.hostName, player, areas, stations, fresh: mine, seed, wantedTeam, team: t.team }
  }

  function enter(info = {}) {
    const id = info.mars?.id ?? 'mars-1'
    // Our own Mars 2 and 3 are the New World: shut until our Mars 1 is Blue Mars (the room says so
    // too, online). Someone else's we may always visit.
    if (info.lead !== false && !marsOpen(id, (built ? state.blue : loadLocalPlayer()?.blue) ?? [])) {
      onLeave?.()
      setTimeout(() => toastLobby(`${info.mars?.name ?? 'This Mars'} opens once your Mars 1 is Blue Mars`), 50)
      return
    }
    if (built && !samePlanet(info)) {
      saveNow()
      dropTrip()
      reloadOnto(info)
      return
    }
    marsName = (info.mars?.name ?? 'Mars 1').replace(' ', '-')
    landing.textContent = `Landing on ${info.mars?.name ?? 'Mars'}...`
    landing.classList.add('on')
    joining ??= loadTrip(info)
    joining.then((res) => {
      joining = null
      landing.classList.remove('on')
      arrive(info, id, res)
    })
  }

  function arrive(info, id, res) {
    trip = res.trip
    isHost = res.host
    hostName = res.hostName
    seedPending = !!res.seed
    pushAll = seedPending || !!res.fresh
    marsId = id
    if (!built) {
      state = composeState(res.player, res.areas, res.stations)
      build()
    } else if (res.player) {
      state = composeState(res.player, state.areas, res.stations ?? state.stations) // the room's wallet on the world we have
    }
    for (const id of state.stations) raiseTower(id)
    finale.t = state.stations.includes('ignition') ? 1 : 0
    finale.on = false
    setOcean(finale.t)
    // Areas the planet has are open, whoever opened them.
    teamOpen.clear()
    if (trip) for (const id of Object.keys(res.areas ?? state.areas)) teamOpen.add(id)
    // What the room already has of the planet: only changes go up from here.
    planetSent.clear()
    doneSent.clear()
    if (trip && !seedPending && !res.fresh && res.areas) rememberSent(res.areas)
    crew.clear()
    if (trip) {
      const t = trip
      trip.roster()?.forEach?.((p, sid) => sid !== t.sessionId && crew.set(sid, p.username || 'Player'))
      t.on('closed', (reason) => tripEnded(t, reason))
      t.on('lost', () => tripLost(t))
    }

    active = true
    root.visible = true
    document.body.classList.add('on-mars')
    skyT = -1
    shownStage = -1
    stageCard = -1
    scene.fog.near = MARS.fog.near
    scene.fog.far = MARS.fog.far
    lockMode('player')
    setGravityScale(MARS.gravityScale)
    setSpeedScale(MARS.speedScale)
    setSpawn(spawn, MARS.spawnFacing)
    resetPlayer(spawn, MARS.spawnFacing)
    syncYawToPlayer()
    setAudioScene('mars')
    refreshAreas(true)
    updateTerraform()
    lander.setDoor(state.owned.includes('duckbill') || areas[0].status === 'done', true)
    lander.setSoldOut(state.owned.includes('duckbill'))
    state.soil = Math.min(state.soil, soilCap())
    state.water = Math.min(state.water, waterCap())
    vm.equip(state.equip[state.hand], true)
    hud.setVisible(true)
    hud.flash(0.9)
    if (!isHost) {
      hud.card({ kicker: 'Team Mars', title: `${hostName}'s ${info.mars?.name ?? 'Mars'}`, body: `You landed on ${hostName}'s planet. Your money and tools are yours to keep.`, icon: icons[state.equip.soil] }, 5)
    } else if (!state.seenIntro) {
      state.seenIntro = true
      setTimeout(() => hud.card({ kind: 'goal', title: 'Get the duckbill', body: 'Tool bay · 1 square left', icon: icons.duckbill }, 5), 900)
    } else {
      hud.card({ kicker: 'Welcome back', title: marsName, body: `${Math.floor(state.money)} dollars in the bank`, icon: icons[state.equip.soil] }, 3)
    }
    shownStep = -1
    if (!isHost) analytics.designOnce('team:first_land') // on someone else's planet
    // The first landing, split: tutorial steps only come from our own planet, so a funnel of new
    // players who land as guests ends here (they go on in the team funnel).
    analytics.designFirst('funnel:first_land', `funnel:first_land:${isHost ? 'own' : 'guest'}`)
    analytics.setCrew(!isHost || (info.crew ?? 1) > 1 ? 'team' : 'solo')
    reportProgress()
    analytics.design(`mars:land:${trip ? 'online' : 'offline'}`)
    if (res.wantedTeam && !res.team) analytics.design('mars:land:team_missed')
    if (res.wantedTeam && !res.team) setTimeout(() => hud.toast("Couldn't reach your team: this is your own Mars", 'warn', 4), 600)
    dirtySave = true
    if (trip) {
      const t = trip
      const on = { pours: teamPours, squareDone, me: applyMe, paid, buyResult, station: (m) => stationBuilt(String(m?.id ?? '')), gift, knobs: setEventKnobs }
      t.listen((type, m) => t === trip && on[type]?.(m))
      t.collectGift()
    }
  }

  // --- Shared squares ---------------------------------------------------------------------------
  // An area someone works in opens for everyone (its unlock may be the host's, not ours).
  function openArea(a) {
    if (a.status !== 'locked') return
    teamOpen.add(a.def.id)
    refreshAreas()
  }
  const strokeAt = new Vector3()
  const strokeFrom = new Vector3()
  // A teammate's strokes { p: sessionId, t: tool, s: [x, z, dt, ...] }: painted like ours.
  // One stroke on the planet here, as the room paints it (brush.js strokeTargets): every square of
  // the aimed area the brush reaches, soil then water for a both-kinds brush, hard ground at full
  // speed if the brush ignores it. True if anything changed.
  function paintStroke(b, x, z, dt, angle = 0) {
    const aimSq = squareAt(x, z)
    if (!aimSq) return false
    const area = aimSq.area
    const slow = b.ignore?.includes(area.def.ground) ? 1 : undefined
    const kinds = b.kind === 'both' ? ['soil', 'water'] : [b.kind]
    let touched = false
    for (const t of strokeTargets(x, z, b.radius, b.line ?? 0, angle, (i, j) => squareMap.get(`${i},${j}`)?.area === area)) {
      const target = squareMap.get(`${t.i},${t.j}`)
      if (!target?.plot) continue
      for (const k of kinds) touched = target.plot.paint(k, t.x, t.z, b.radius, b.paint, dt, slow) || touched
    }
    return touched
  }
  // A teammate's or robot's strokes { p, t, k, r, a, l, g, s: [x, z, dt, (angle,) ...] }: the brush
  // comes with them (kind, radius, paint, line, ignored grounds), painted like ours.
  function teamPours(m) {
    const rp = trip?.roster()?.get?.(m?.p)
    const robot = robotViews.get(m?.p)
    const base = TOOLS[m?.t]
    const b = typeof m?.r === 'number' ? { kind: m.k === 'both' ? 'both' : m.k === 'soil' ? 'soil' : 'water', radius: m.r, paint: m.a, line: m.l || 0, ignore: Array.isArray(m.g) ? m.g : [] } : base && brushFor(base, base.kind === 'water' ? 'water' : 'soil')
    const s = Array.isArray(m?.s) ? m.s : []
    if (!b) return
    const stride = b.line > 0 ? 4 : 3
    const who = rp ?? (robot && { x: robot.root.position.x, y: robot.fly ? 2.2 : -0.8, z: robot.root.position.z })
    for (let n = 0; n + stride - 1 < s.length; n += stride) {
      const [x, z, dt] = [s[n], s[n + 1], s[n + 2]]
      const sq = squareAt(x, z)
      if (!sq) continue
      openArea(sq.area)
      if (sq.area.status !== 'active') continue
      paintStroke(b, x, z, dt, stride === 4 ? s[n + 3] : 0)
      // Their stream, from about their hand.
      strokeAt.set(x, 0.15, z)
      if (who) strokeFrom.set(who.x, who.y + 1.3, who.z)
      if (b.kind !== 'water') {
        if (who) fx.soilStream(strokeFrom, strokeAt, 60, dt, b.radius * 0.7)
        fx.soilPuff(strokeAt, b.radius)
      }
      if (b.kind !== 'soil') {
        if (who) fx.waterStream(strokeFrom, strokeAt, 70, dt, b.radius, m.t !== 'can')
        fx.waterSplash(strokeAt, b.radius)
      }
    }
  }
  // The room decided a square's soil or grass is done: { k: "i,j", kind, shares: { sessionId: f } }.
  // It finishes here the same way; we are paid our share of the square's pay.
  function squareDone(m) {
    const s = squareMap.get(String(m?.k))
    if (!s) return
    openArea(s.area)
    if (!s.plot) return
    // A guest's first team squares (the host's own planet has the tutorial funnel instead).
    if (!isHost && m.shares?.[trip?.sessionId] > 0) analytics.designOnce(`team:first_${m.kind === 'grass' ? 'grass' : 'soil'}`)
    if (m.kind === 'soil' && !s.soilPaid) {
      s.soilPaid = true
      s.plot.finish('soil')
      sfx.squareFilled()
      fx.celebrate(s.i * S, 0.4, s.j * S, ['#8a5b3c', '#ffcf3a', '#ffffff', '#ff8a2a'], 70, 1.2)
    } else if (m.kind === 'grass' && !s.grassPaid) {
      s.soilPaid = s.grassPaid = true
      s.plot.finish('soil')
      s.plot.finish('water')
      sfx.grow()
      fx.celebrate(s.i * S, 0.4, s.j * S, ['#7ad14b', '#c9ff6a', '#ffffff', '#ffcf3a'], 70, 1.2)
    }
    dirtySave = true
  }

  // --- The room's word on our wallet --------------------------------------------------------------
  // `me`: where we stand. Tank contents only come when the room set them (join, refill, upgrade).
  function applyMe(m) {
    if (!m) return
    const had = new Set(state.owned)
    state.money = Number(m.money) || 0
    setXp(Number(m.xp) || 0)
    if (Array.isArray(m.owned)) state.owned = [...m.owned]
    if (m.tank) state.tank = { soil: m.tank.soil | 0, water: m.tank.water | 0 }
    state.moneyLevel = m.moneyLevel | 0
    state.claimed = !!m.claimed
    if (Array.isArray(m.robots)) state.robots = m.robots.map((r) => ({ ...r }))
    if (m.slots) state.slots = m.slots | 0
    if (m.vehicles && typeof m.vehicles === 'object') state.vehicles = m.vehicles
    if (typeof m.riding === 'string') state.riding = m.riding
    if (Array.isArray(m.blue)) state.blue = [...m.blue]
    if (typeof m.soil === 'number') state.soil = m.soil
    if (typeof m.water === 'number') state.water = m.water
    for (const id of state.owned) if (!had.has(id)) soldOut(id)
    dirtySave = true
    refreshAreas()
    if (hud.panel === 'shop') openShop()
    else if (hud.panel === 'tanks') openTanks()
    else if (hud.panel === 'money') openMoney()
    else if (hud.panel === 'robots') openRobots()
    else if (hud.panel === 'slots') openSlots()
    else if (hud.panel === 'garage') openGarage()
    else if (hud.panel === 'outpost') reopenPanel()
    else if (hud.panel === 'station') openStation()
  }
  // `gift` { money }: the Station Rewards claimed in the lobby, now in the wallet (`me` follows).
  function gift(m) {
    const money = Number(m?.money) || 0
    if (!money) return
    analytics.earn('gift', 'station', money)
    hud.toast(`Station rewards: +$${money.toLocaleString('en-US')}`, 'ok', 4)
    sfx.coin(1)
  }
  // `paid` { kind: soil | grass | solar, money, xp, team, combo }.
  function paid(m) {
    const money = Number(m?.money) || 0
    const xp = Number(m?.xp) || 0
    analytics.earn(m?.kind === 'solar' ? 'solar' : 'planting', m?.kind === 'solar' ? 'solar' : m?.kind === 'grass' ? 'grass' : 'soil', money)
    if (m?.kind === 'solar') {
      if (money) {
        hud.toast(`Solar +$${money}`)
        sfx.coin(1)
      }
      return
    }
    const label = m.combo ? 'Combo!' : m.kind === 'soil' ? (m.team > 0 ? 'Team square!' : 'Square filled!') : m.team > 0 ? 'Team grass!' : 'Grass grown!'
    hud.toast(`${label} +$${money}${xp >= 0.5 ? `  +${Math.round(xp)} XP` : ''}`)
  }
  // `buyResult` { ok, what: tool | tank | money | fill, id?, kind?, free?, price?, reason? }.
  function buyResult(r) {
    if (!r) return
    if (!r.ok) {
      analytics.design(`buy:refused:${r.reason ?? 'unknown'}:${r.what ?? 'unknown'}`)
      sfx.deny()
      const why = {
        money: `Need $${Math.ceil((r.price ?? 0) - state.money)} more`,
        level: `Reach Level ${r.level ?? TOOLS[r.id]?.level ?? '?'} first`,
        locked: 'Grow its area first',
        full: 'No free robot slot: get more at the Robot Yard',
        host: `Only ${hostName} can build it on this planet`,
        ring: `Grow all of Ring ${r.ring ?? STATIONS[r.id]?.after ?? 1} first`,
      }[r.reason]
      if (why) hud.toast(why, 'warn', 1.6)
      return
    }
    // What it cost (the room's answer; offline buys report theirs where they spend).
    if (r.price > 0) analytics.spend(r.what, { tank: r.kind, money: 'multiplier', slot: 'slot', robotUp: r.line }[r.what] ?? r.id, r.price)
    if (r.what === 'tool') toolBought(r.id)
    else if (r.what === 'tank') tankBought(r.kind, !!r.free, state.tank[r.kind] + 1)
    else if (r.what === 'money') moneyBought(state.moneyLevel + 1)
    else if (r.what === 'fill') filling(areas.find((a) => a.def.id === r.id))
    else if (r.what === 'station') stationBuilt(r.id)
    else {
      sfx.buy()
      const msg = { robot: `${ROBOTS[r.id]?.name ?? 'Robot'} bought: it waters for you`, robotUp: 'Robot upgraded', slot: 'New robot slot', vehicle: `${VEHICLES[r.id]?.name ?? 'Vehicle'} bought: press G to ride`, vehicleUp: 'Vehicle upgraded' }[r.what]
      if (msg) hud.toast(msg)
    }
  }

  // --- Stations (economy.js STATIONS): each opens a ring; the Ignition makes Blue Mars ----------------
  let stationTerm = null // the pad's station terminal, once Ring 1 has grown
  const towers = new Map() // station id -> its tower
  const PAD_STATIONS = Object.keys(STATIONS).filter((id) => !STATIONS[id].final)
  const ringDone = (n) => areas.filter((a) => a.def.ring === n).every((a) => a.status === 'done')
  const ring1Done = () => ringDone(1)
  // The next station this planet can build (its ring before has grown), or null.
  const nextStation = () => Object.keys(STATIONS).find((id) => !state.stations.includes(id) && ringDone(STATIONS[id].after)) ?? null
  // What the pad terminal offers: the next pad station, else the last one built.
  const padStation = () => PAD_STATIONS.find((id) => !state.stations.includes(id)) ?? PAD_STATIONS[PAD_STATIONS.length - 1]
  function raiseTower(id, fresh = false) {
    if (towers.has(id) || STATIONS[id]?.final) return
    const at = MARS.stationTowers[id]
    if (!at) return
    towers.set(id, id === 'atmosphere' ? buildAtmosphereTower(root) : buildStationTower(root, at))
    if (fresh) {
      fx.celebrate(at.x, 4, at.z, [at.color, '#ffffff', '#ffd23a'], 160, 2)
      fx.rise(at.x, at.z, 4)
    }
  }
  // Built (by us, or the host while we are here).
  function stationBuilt(id) {
    const st = STATIONS[id]
    if (!st) return
    const fresh = !state.stations.includes(id)
    if (fresh) state.stations.push(id)
    raiseTower(id, fresh)
    if (!fresh) return
    dirtySave = true
    analytics.design(`station:built:${id}`)
    if (st.final) analytics.progression('complete', marsId)
    reportProgress()
    if (st.final) {
      startFinale()
    } else {
      sfx.areaGrown()
      const opened = areas.filter((a) => a.def.ring === st.opens)
      hud.card({ kicker: `${st.name} built`, title: `Ring ${st.opens} is open`, body: `New: ${opened.map((a) => a.def.name).join(', ')}`, link: 'Follow the line to the nearest one', icon: icons.solar }, 6)
      refreshAreas()
    }
    if (hud.panel === 'station') openStation(padStation())
  }
  function openStation(id = padStation()) {
    const st = STATIONS[id]
    const built = state.stations.includes(id)
    const ready = ringDone(st.after)
    const lvOk = level() >= st.level
    const what = st.final ? 'Blue Mars: oceans fill, the sky turns blue' : `Opens Ring ${st.opens}: ${areas.filter((a) => a.def.ring === st.opens).length} new areas`
    hud.openList('station', {
      title: st.name,
      icon: HUD_SVG.wrench,
      rows: [
        {
          icon: icons.solar,
          name: st.name,
          desc: what,
          note: built ? 'Built' : !ready ? `Grow all of Ring ${st.after} first` : !isHost ? `Only ${hostName} can build it here` : !lvOk ? `Reach Level ${st.level} to build` : state.money >= st.price ? 'Ready to build' : `need $${(st.price - Math.floor(state.money)).toLocaleString('en-US')} more`,
          button: built ? 'BUILT' : !lvOk ? `LEVEL ${st.level}` : `${st.final ? 'Ignite' : 'Build'} $${st.price.toLocaleString('en-US')}`,
          state: built ? 'max' : !ready || !isHost || !lvOk || state.money < st.price ? 'poor' : '',
          tint: 'gold',
          onBuy: () => buyStation(id),
        },
      ],
    })
  }
  function buyStation(id) {
    const st = STATIONS[id]
    if (state.stations.includes(id)) return
    if (!ringDone(st.after)) return buyResult({ ok: false, what: 'station', id, reason: 'ring', ring: st.after })
    if (!isHost) return buyResult({ ok: false, what: 'station', id, reason: 'host' })
    if (level() < st.level) return buyResult({ ok: false, what: 'station', id, level: st.level, reason: 'level' })
    if (!afford(st.price)) return
    if (trip) return void trip.buy({ what: 'station', id })
    state.money -= st.price
    analytics.spend('station', id, st.price)
    if (st.final && !state.blue.includes(marsId)) state.blue.push(marsId)
    stationBuilt(id)
  }

  // --- Blue Mars: the Ignition's finale ---------------------------------------------------------------
  // The dune basin round the walkable square floods (a square frame of water, under the ground until
  // then), and the sky turns blue over MARS.ocean.seconds.
  const finale = { t: 0, on: false }
  let ocean = null
  function setOcean(t) {
    const o = MARS.ocean
    if (!ocean && t > 0) {
      const shape = new Shape()
      shape.moveTo(-o.outer, -o.outer)
      shape.lineTo(o.outer, -o.outer)
      shape.lineTo(o.outer, o.outer)
      shape.lineTo(-o.outer, o.outer)
      const hole = new Path()
      hole.moveTo(-o.inner, -o.inner)
      hole.lineTo(-o.inner, o.inner)
      hole.lineTo(o.inner, o.inner)
      hole.lineTo(o.inner, -o.inner)
      shape.holes.push(hole)
      const geo = new ShapeGeometry(shape)
      geo.rotateX(-Math.PI / 2)
      ocean = new Mesh(geo, new MeshStandardMaterial({ color: o.color, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.9, side: DoubleSide }))
      root.add(ocean)
    }
    if (ocean) ocean.position.y = o.low + (o.level - o.low) * Math.min(1, t * t * (3 - 2 * t))
  }
  function startFinale() {
    finale.on = true
    finale.t = 0
    sfx.areaGrown()
    sfx.rise()
    hud.flash(1.6)
    fx.celebrate(lp.x, 3, lp.z, ['#3f7fd6', '#bfe0f4', '#ffffff', '#57f0b0'], 240, 3)
    // (The room's word on our wallet may still be on its way: count this Blue Mars ourselves.)
    const blue = isHost ? [...new Set([...state.blue, marsId])] : state.blue
    const next = MARS_LIST[MARS_LIST.findIndex((m) => m.id === marsId) + 1]
    const bonus = isHost ? `Your pay is +${Math.round(100 * (worldBonus(blue) - 1))}% for good` : `${hostName}'s pay is up for good`
    hud.card({ kicker: 'The Ignition is lit', title: 'Blue Mars!', body: `Oceans fill the basins and the sky turns blue. ${bonus}${next && isHost ? `, and ${next.name} is open` : ''}.`, icon: icons.solar }, 9)
  }
  function updateFinale(dt) {
    if (!finale.on) return
    finale.t = Math.min(1, finale.t + dt / MARS.ocean.seconds)
    setOcean(finale.t)
    updateTerraform()
    if (finale.t >= 1) finale.on = false
  }

  // Robot Bay (the Solar farm): Sprout Bots and their upgrades. Robots work on the game server,
  // so only online.
  // A robot for sale (economy.js ROBOTS): bought where its building stands, into a free slot.
  function robotRow(id) {
    const r = ROBOTS[id]
    const lvOk = level() >= r.level
    const full = state.robots.length >= state.slots
    const what = { sprout: 'Waters soil near you while you play', digger: 'Digs soil on the squares you pour on', drones: 'Three drones water from the air, any ground', mech: 'Finishes whole squares, soil and water' }[id]
    return {
      icon: icons.robot,
      name: r.name,
      desc: `${what} (${state.robots.length} / ${state.slots} slots)`,
      note: !trip ? 'Robots work online only' : !lvOk ? `Reach Level ${r.level} to buy` : full ? 'No free slot (Robot Yard)' : state.money >= r.price ? 'Ready to buy' : `need $${(r.price - Math.floor(state.money)).toLocaleString('en-US')} more`,
      button: !lvOk ? `LEVEL ${r.level}` : `Buy $${r.price.toLocaleString('en-US')}`,
      state: !trip || !lvOk || full || state.money < r.price ? 'poor' : '',
      tint: 'blue',
      onBuy: () => {
        if (!trip) return hud.toast('Robots work online only', 'warn')
        if (!lvOk) return buyResult({ ok: false, what: 'robot', id, level: r.level, reason: 'level' })
        if (full) return buyResult({ ok: false, what: 'robot', reason: 'full' })
        if (afford(r.price)) trip.buy({ what: 'robot', id })
      },
    }
  }
  // Robot Bay (the Solar farm): Sprout Bots, and every robot's upgrades. Robots work on the game
  // server, so only online.
  function openRobots() {
    const rows = [robotRow('sprout')]
    state.robots.forEach((bot, index) => {
      rows.push({ section: `${ROBOTS[bot.kind]?.name ?? 'Robot'} #${index + 1}${index >= state.slots ? ' (no slot: resting)' : ''}` })
      for (const line of Object.keys(ROBOT_UPS)) rows.push(upgradeRow(line, bot[line] ?? 0, ROBOTS[bot.kind].price, 'blue', () => trip?.buy({ what: 'robotUp', index, line })))
    })
    hud.openList('robots', { title: 'Robot Bay', icon: HUD_SVG.wrench, rows })
  }
  const LINE_NAME = { speed: 'Speed', tank: 'Tank', radius: 'Spray width', width: 'Pour width' }
  function upgradeRow(line, lv, basePrice, tint, buy) {
    const max = lv >= UPGRADE_MAX
    const price = upgradePrice(basePrice, lv)
    return {
      icon: icons.tank,
      name: LINE_NAME[line] ?? line,
      desc: max ? 'Maxed' : `Level ${lv} ▶ ${lv + 1}`,
      levels: UPGRADE_MAX,
      level: lv,
      note: max ? '' : state.money >= price ? 'Ready to buy' : `need $${price - Math.floor(state.money)} more`,
      button: max ? 'MAX' : `Buy $${price.toLocaleString('en-US')}`,
      state: max ? 'max' : state.money < price ? 'poor' : '',
      tint,
      onBuy: () => !max && afford(price) && buy(),
    }
  }
  // Robot Yard (Ring 2): more slots.
  function openSlots() {
    const next = ROBOT_SLOTS[state.slots]
    const lvOk = next && level() >= next.level
    hud.openList('slots', {
      title: 'Robot slots',
      icon: HUD_SVG.wrench,
      rows: [
        {
          icon: icons.robot,
          name: 'Robot slot',
          desc: next ? `${state.slots} ▶ ${state.slots + 1} robots at work` : `${state.slots} (max)`,
          levels: ROBOT_SLOTS.length,
          level: state.slots,
          note: !next ? '' : !lvOk ? `Reach Level ${next.level} to buy` : state.money >= next.price ? 'Ready to buy' : `need $${next.price - Math.floor(state.money)} more`,
          button: !next ? 'MAX' : !lvOk ? `LEVEL ${next.level}` : `Buy $${next.price.toLocaleString('en-US')}`,
          state: !next ? 'max' : !lvOk || state.money < next.price ? 'poor' : '',
          tint: 'blue',
          onBuy: () => {
            if (!next) return
            if (!trip) return hud.toast('Robots work online only', 'warn')
            if (!lvOk) return buyResult({ ok: false, what: 'slot', level: next.level, reason: 'level' })
            if (afford(next.price)) trip.buy({ what: 'slot' })
          },
        },
        robotRow('digger'),
      ],
    })
  }
  // A vehicle for sale (economy.js VEHICLES) and, once ours, its upgrades: rows for a panel.
  function vehicleRows(id) {
    const v = VEHICLES[id]
    const own = !!state.vehicles[id]
    const lvOk = level() >= v.level
    const what = { scooter: `${v.speed}x speed, a spare tank`, hauler: 'Three spare tanks: haul soil and water far out', tractor: 'Spreads a 6 m strip of soil', rover: 'Waters an 8 m strip, crosses ice', hover: 'Flies; soil and water 5 m wide', crawler: 'A 14 m strip of soil and water' }[id]
    const rows = [
      {
        icon: icons.scooter,
        name: v.name,
        desc: `${what} (${matchMedia('(pointer: coarse)').matches ? 'Ride button' : 'G'} to ride)`,
        note: own ? (state.riding === id ? 'Riding' : 'Owned') : !lvOk ? `Reach Level ${v.level} to buy` : state.money >= v.price ? 'Ready to buy' : `need $${(v.price - Math.floor(state.money)).toLocaleString('en-US')} more`,
        button: own ? (state.riding === id ? 'GET OFF' : 'RIDE') : !lvOk ? `LEVEL ${v.level}` : `Buy $${v.price.toLocaleString('en-US')}`,
        state: own ? '' : !lvOk || state.money < v.price ? 'poor' : '',
        tint: 'gold',
        onBuy: () => {
          if (own) return rideVehicle(state.riding === id ? '' : id)
          if (!lvOk) return buyResult({ ok: false, what: 'vehicle', id, level: v.level, reason: 'level' })
          if (!afford(v.price)) return
          if (trip) return void trip.buy({ what: 'vehicle', id })
          state.money -= v.price
          state.vehicles[id] = { speed: 0, tank: 0, width: 0 }
          buyResult({ ok: true, what: 'vehicle', id, price: v.price })
          reopenPanel()
        },
      },
    ]
    if (own)
      for (const line of Object.keys(VEHICLE_UPS))
        rows.push(
          upgradeRow(line, state.vehicles[id][line] ?? 0, v.price, 'gold', () => {
            if (trip) return void trip.buy({ what: 'vehicleUp', id, line })
            const price = upgradePrice(v.price, state.vehicles[id][line] ?? 0)
            state.money -= price
            state.vehicles[id][line] = (state.vehicles[id][line] ?? 0) + 1
            buyResult({ ok: true, what: 'vehicleUp', id, price })
            reopenPanel()
          }),
        )
    return rows
  }
  // Garage (Ring 2): the Dust Scooter and the Soil Hauler.
  function openGarage() {
    hud.openList('garage', { title: 'Garage', icon: HUD_SVG.wrench, rows: ['scooter', 'hauler'].flatMap(vehicleRows) })
  }
  // A Ring 3-5 outpost's shop (its area's reward.shop): tools, vehicles, robots.
  let outpost = null
  function openOutpost(def) {
    outpost = def
    const rows = def.reward.shop.flatMap((it) => (it.tool ? [toolRow(it.tool)] : it.vehicle ? vehicleRows(it.vehicle) : it.robot ? [robotRow(it.robot)] : []))
    hud.openList('outpost', { title: def.name, icon: HUD_SVG.shop, rows })
  }
  function reopenPanel() {
    const again = { garage: openGarage, robots: openRobots, slots: openSlots, outpost: () => outpost && openOutpost(outpost), shop: openShop }[hud.panel]
    again?.()
  }
  // On / off a vehicle (G, or the HUD button: the last one ridden). Getting off leaves what its
  // spare tanks held.
  let lastRide = ''
  function toggleRide() {
    if (!active) return
    const owned = Object.keys(state.vehicles)
    if (!owned.length) return
    rideVehicle(state.riding ? '' : state.vehicles[lastRide] ? lastRide : owned[owned.length - 1])
  }
  function rideVehicle(next) {
    if (!active || (next && !state.vehicles[next])) return
    if (next) lastRide = next
    state.riding = next
    state.soil = Math.min(state.soil, soilCap())
    state.water = Math.min(state.water, waterCap())
    trip?.ride(next)
    sfx.equip()
    hud.toast(next ? `${VEHICLES[next].name}: ride on!` : 'On foot', 'info', 1.2)
    dirtySave = true
    reopenPanel()
  }

  // Robots at work (the room's state.robots): a Sprout Bot each, in its owner's colour.
  const robotViews = new Map()
  function updateRobots(dt, t) {
    const list = trip?.robots()
    const seen = new Set()
    list?.forEach?.((r, key) => {
      seen.add(key)
      let v = robotViews.get(key)
      if (!v) {
        const owner = trip.roster()?.get?.(r.owner)
        v = buildRobot(r.kind, ownerColor(owner?.username ?? r.owner))
        v.fly = !!ROBOTS[r.kind]?.fly
        v.root.position.set(r.x, 0, r.z)
        root.add(v.root)
        robotViews.set(key, v)
      }
      const k = 1 - Math.exp(-8 * dt)
      v.root.position.x += (r.x - v.root.position.x) * k
      v.root.position.z += (r.z - v.root.position.z) * k
      v.root.rotation.y += Math.atan2(Math.sin(r.yaw - v.root.rotation.y), Math.cos(r.yaw - v.root.rotation.y)) * k
      v.update(dt, t, r.pouring)
    })
    for (const [key, v] of robotViews) {
      if (seen.has(key)) continue
      root.remove(v.root)
      robotViews.delete(key)
    }
  }
  // Our scooter under our feet; the station terminal once Ring 1 has grown; the ride button.
  let myScooter = null // the vehicle under our feet
  let myRideId = ''
  function updateMachines(dt, t) {
    if (state.riding !== myRideId) {
      if (myScooter) root.remove(myScooter.root)
      myScooter = state.riding ? buildVehicle(state.riding) : null
      if (myScooter) root.add(myScooter.root)
      myRideId = state.riding
    }
    if (myScooter) {
      myScooter.root.position.set(lp.x, Math.max(0, lp.y), lp.z)
      myScooter.root.rotation.y = player.facing
      myScooter.update(dt, t, Math.hypot(player.velocity.x, player.velocity.z))
    }
    if (!stationTerm && ring1Done()) stationTerm = buildStationTerminal(root, 'STATION')
    stationTerm?.update(dt, t)
    for (const tw of towers.values()) tw.update(dt, t)
    updateFinale(dt)
    hud.setRide(Object.keys(state.vehicles).length > 0, !!state.riding)
  }

  function leave() {
    if (!active) return
    analytics.flush()
    analytics.setCrew('lobby')
    saveNow()
    dropTrip()
    active = false
    root.visible = false
    hud.setVisible(false)
    hud.setTeam(null)
    hud.closePanel()
    document.body.classList.remove('on-mars')
    scene.fog.near = FOG.near
    scene.fog.far = FOG.far
    lockMode(null)
    setGravityScale(1)
    setSpeedScale(1)
    setEventKnobs(null)
    setSpawn(null)
    setPourSound(null)
    setAudioScene('station')
    input.pourMouse = input.pourTouch = false
    onLeave?.()
  }

  // Leaves the room once the last save has gone up.
  function dropTrip() {
    const t = trip
    trip = null
    remotes?.clear()
    crew.clear()
    if (t) lastSync.finally(() => t.leave())
  }
  // The room ended: the host went home (everyone does), or the planet was started over.
  function tripEnded(t, reason) {
    if (t !== trip) return
    if (reason === 'reset' && wiping) return reloadOnto({ id: marsId, lead: true })
    trip = null
    if (!active) return
    leave()
    const why = { reset: `${hostName} started their Mars over`, locked: `${hostName}'s ${MARS_LIST.find((m) => m.id === marsId)?.name ?? 'Mars'} opens once their Mars 1 is Blue Mars` }[reason]
    setTimeout(() => toastLobby(why ?? `${hostName} went back, so did the team`), 50)
  }
  // The link fell for good: play on offline (a guest's squares are then theirs alone).
  function tripLost(t) {
    if (t !== trip) return
    trip = null
    remotes?.clear()
    crew.clear()
    hud?.setTeam(null)
    if (active) hud.toast(isHost ? 'Lost the server: playing offline' : 'Lost the link to your team', 'warn', 4)
  }
  let toastLobby = () => {}

  // "Start this Mars over" (host): the planet empties, here and on the server; money and tools stay.
  function startOver() {
    wiping = true
    clearLocalPlanet(marsId)
    saveLocalPlayer(playerPart(state))
    if (trip?.reset()) setTimeout(() => reloadOnto({ id: marsId, lead: true }), 3000) // `closing` comes first
    else reloadOnto({ id: marsId, lead: true })
  }

  // Squares as the room has them (signature per square, grown areas).
  const sig = (sq) => `${sq.m ?? ''}|${sq.s ? 1 : 0}|${sq.g ? 1 : 0}`
  function rememberSent(planet) {
    for (const [id, a] of Object.entries(planet)) {
      if (a?.done) doneSent.add(id)
      for (const [k, sq] of Object.entries(a?.squares ?? {})) planetSent.set(`${id}|${k}`, sig(sq))
    }
  }
  // What of `planet` the room has not heard (sent / done: what it has).
  function planetChanges(planet, sent, done) {
    const changes = []
    for (const [id, a] of Object.entries(planet)) {
      if (a.done) {
        if (!done.has(id)) changes.push({ area: id, done: true })
        continue
      }
      for (const [k, sq] of Object.entries(a.squares ?? {})) {
        const now = sig(sq)
        if (sent.get(`${id}|${k}`) !== now) changes.push({ area: id, key: k, sq: { ...sq }, sig: now })
      }
    }
    return changes
  }
  // Host: the squares that changed since the room last heard (all of it, if it still has none).
  function syncPlanet() {
    const t = trip
    if (!t || !isHost) return lastSync
    lastSync = lastSync.then(async () => {
      const changes = planetChanges(state.areas, planetSent, doneSent)
      const final = seedPending
      if (!changes.length && !final) return
      if (await t.pushPlanet(changes, final, state.stations)) {
        for (const c of changes) c.done ? doneSent.add(c.area) : planetSent.set(`${c.area}|${c.key}`, c.sig)
        if (final) seedPending = false
        pushAll = false
      }
    }).catch((err) => console.warn('[mars] planet sync failed', err))
    return lastSync
  }

  function saveNow() {
    if (!built) return
    const player = playerPart(state)
    saveLocalPlayer(player, !trip)
    trip?.savePlayer(player)
    if (wiping) return
    for (const a of areas) {
      if (a.status === 'locked') continue
      const st = (state.areas[a.def.id] ||= { squares: {} })
      st.squares ||= {}
      if (st.done) {
        st.squares = {}
        continue
      }
      for (const s of a.squares) {
        if (!s.plot) continue
        const k = `${s.i},${s.j}`
        const done = s.soilPaid && s.grassPaid
        st.squares[k] = done ? { s: 1, g: 1 } : { m: s.plot.isEmpty() ? '' : s.plot.serialize(), s: s.soilPaid ? 1 : 0, g: s.grassPaid ? 1 : 0 }
      }
    }
    // Our own planet keeps a browser copy; someone else's is theirs to save.
    if (isHost) {
      saveLocalPlanet(marsId, state.areas, !trip, state.stations)
      if (pushAll) syncPlanet() // after that the room keeps the planet itself
    }
    dirtySave = false
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active) saveNow()
  })
  window.addEventListener('beforeunload', () => active && saveNow())

  // --- Per frame ---------------------------------------------------------------------------------------
  const lp = new Vector3() // player feet, Mars-local
  const camL = new Vector3() // camera, Mars-local
  const fwd = new Vector3()
  const aim = new Vector3()
  const nozzleL = new Vector3()
  const ndc = new Vector2()
  const tmp = new Vector3()
  const scr = new Vector3()
  let hudTimer = 0
  let stepTimer = 0
  let sproutTimer = 0
  let solarTimer = 0
  let lastStep = -1
  let pouringNow = false
  let pourTime = 0
  let emptyWarned = false

  function squareAt(x, z) {
    const i = Math.round(x / S)
    const j = Math.round(z / S)
    return squareMap.get(`${i},${j}`) ?? null
  }
  function toScreen(v, out) {
    scr.set(v.x + O.x, v.y, v.z + O.z).project(camera)
    out.x = (scr.x * 0.5 + 0.5) * window.innerWidth
    out.y = (-scr.y * 0.5 + 0.5) * window.innerHeight
    out.on = scr.z < 1 && scr.z > -1 && Math.abs(scr.x) < 1.1 && Math.abs(scr.y) < 1.1
    return out
  }
  const sp = { x: 0, y: 0, on: false }

  function update(dt, t) {
    if (!active) return
    lp.set(player.renderPosition.x - O.x, player.renderPosition.y, player.renderPosition.z - O.z)
    camL.set(camera.position.x - O.x, camera.position.y, camera.position.z - O.z)
    camera.getWorldDirection(fwd)

    // --- The brush: the tool in hand, or the vehicle ridden's own pour (economy.js brushFor; the room
    // works it out the same way) ---
    const kind = state.hand
    const toolId = state.equip[kind]
    const tool = TOOLS[toolId]
    const ride = rideStats()
    const brush = brushFor(tool, kind, state.riding, state.vehicles[state.riding] ?? {})
    const brushRadius = brush.radius
    const kinds = brush.kind === 'both' ? ['soil', 'water'] : [brush.kind]
    const amount = Math.min(...kinds.map((k) => state[k]))

    // --- Aim: where the pour lands (ground under the view, clamped to the brush's reach) ---
    const flat = Math.hypot(fwd.x, fwd.z) || 1
    let reach = brush.reach
    if (fwd.y < -0.02) reach = Math.min(brush.reach, Math.max(MARS.reach.min, (camL.y - 0.15) / -fwd.y * flat))
    aim.set(lp.x + (fwd.x / flat) * reach, 0.15, lp.z + (fwd.z / flat) * reach)
    const sq = squareAt(aim.x, aim.z)
    const sqLive = sq && sq.area.status === 'active' ? sq : null

    // --- Refill ---
    if (refill) {
      refill.t += dt
      const cap = refill.kind === 'soil' ? soilCap() : waterCap()
      const k = Math.min(1, refill.t / MARS.refillSeconds)
      if (refill.kind === 'soil') state.soil = Math.min(cap, state.soil + cap * dt / MARS.refillSeconds * 1.05)
      else state.water = Math.min(cap, state.water + cap * dt / MARS.refillSeconds * 1.05)
      const sp0 = refill.kind === 'soil' ? lander.spots.soil : lander.spots.water
      if (Math.random() < 0.8) fx.spark(tmp.set(sp0.x + 0.1, 0.9, sp0.z), new Vector3((Math.random() - 0.5) * 0.3, -1.5, (Math.random() - 0.5) * 0.3), refill.kind === 'soil' ? { color: '#6b4430', size: 0.05, life: 0.35, gravity: -9, shape: 1 } : { color: '#9fdcff', size: 0.05, life: 0.35, gravity: -9, shape: 2 })
      if (k >= 1) {
        if (refill.kind === 'soil') state.soil = cap
        else state.water = cap
        trip?.refill(refill.kind) // the room fills its own count (it answers with `me`)
        hud.toast(`${refill.kind === 'soil' ? 'Soil' : 'Water'} refilled`, refill.kind === 'soil' ? 'ok' : 'info', 1.3)
        vm.bump()
        refill = null
        emptyWarned = false
        dirtySave = true
      }
    }

    // --- Pour ---
    const wantPour = (input.pourMouse || input.pourTouch) && !hud.panel && !refill
    let pouring = false
    let localPct = null
    if (wantPour && amount > 0.0005) {
      if (sqLive) {
        // Rounded as it goes to the room, so the room paints exactly what we did.
        const px = Math.round(aim.x * 100) / 100
        const pz = Math.round(aim.z * 100) / 100
        const pdt = Math.round(Math.min(dt, 0.1) * 1e4) / 1e4
        // A line brush lands along the way we look (from our feet to the aim).
        const pang = brush.line ? Math.round(Math.atan2(px - lp.x, pz - lp.z) * 100) / 100 : 0
        const touched = paintStroke(brush, px, pz, pdt, pang)
        trip?.pour(toolId, kind, px, pz, pdt, { x: lp.x, y: lp.y, z: lp.z, yaw: player.facing, speed: Math.hypot(player.velocity.x, player.velocity.z) }, brush.line ? pang : null)
        if (touched) {
          for (const k of kinds) state[k] = Math.max(0, state[k] - brush.use * pdt)
          dirtySave = true
        }
        pouring = true
        localPct = sqLive.plot.localCoverage(brush.kind === 'both' ? (sqLive.soilPaid ? 'water' : 'soil') : kind, aim.x, aim.z, brushRadius)
      } else pouring = true // pours on sand: just the show, no soil spent
    } else if (wantPour && amount <= 0.0005 && !emptyWarned) {
      emptyWarned = true
      sfx.empty()
      hud.toast(`Out of ${kinds.find((k) => state[k] <= 0.0005) ?? kind}!`, 'warn', 1.4)
    }
    if (pouring) {
      pourTime += dt
      const d = vm.nozzle(ndc)
      tmp.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize()
      nozzleL.copy(camera.position).addScaledVector(tmp, d).sub(root.position)
      const onSoil = !!sqLive
      if (kinds.includes('soil')) {
        fx.soilStream(nozzleL, aim, onSoil ? 90 : 50, dt, brushRadius * 0.7)
        fx.soilPuff(aim, brushRadius)
      }
      if (kinds.includes('water')) {
        const spray = toolId !== 'can'
        fx.waterStream(nozzleL, aim, onSoil ? 110 : 60, dt, brushRadius, spray)
        fx.waterSplash(aim, tool.radius)
        sproutTimer += dt
        if (onSoil && sproutTimer > 0.12) {
          sproutTimer = 0
          fx.sprout(aim.x + (Math.random() - 0.5) * tool.radius, aim.z + (Math.random() - 0.5) * tool.radius)
        }
      }
    } else pourTime = 0
    pouringNow = pouring
    setPourSound(pouring ? kind : null, 1)
    setSpeedScale((pouring ? MARS.pourSpeedScale : MARS.speedScale) * (ride?.speed ?? 1))

    // --- Squares: pay out soil / grass, finish areas ---
    for (const a of areas) {
      if (a.status !== 'active') {
        if (a.building && a.rise < 1) {
          a.rise = Math.min(1, a.rise + dt / 1.4)
          const e = a.rise
          const over = 1 + Math.sin(e * Math.PI) * 0.12 * (1 - e)
          a.building.group.scale.set(1, Math.max(0.001, e * e * (3 - 2 * e) * over), 1)
          if (a.rise >= 1) a.building.group.scale.set(1, 1, 1)
        }
        a.building?.update(dt, t)
        continue
      }
      for (const s of a.squares) {
        s.plot.update(dt, camL)
        if (trip) continue // online, the room decides (squareDone)
        const c = s.plot.counts
        if (!s.soilPaid && c.soil >= MARS.doneAt) {
          s.soilPaid = true
          s.plot.finish('soil')
          earn(a.def.pay, 'Square filled!', groundOf(a.def.ground).units)
          sfx.squareFilled()
          fx.celebrate(s.i * S, 0.4, s.j * S, ['#8a5b3c', '#ffcf3a', '#ffffff', '#ff8a2a'], 70, 1.2)
          dirtySave = true
        }
        if (s.soilPaid && !s.grassPaid && c.wet >= MARS.doneAt) {
          s.grassPaid = true
          s.plot.finish('water')
          earn(a.def.pay, 'Grass grown!', groundOf(a.def.ground).units, 'grass')
          sfx.grow()
          fx.celebrate(s.i * S, 0.4, s.j * S, ['#7ad14b', '#c9ff6a', '#ffffff', '#ffcf3a'], 70, 1.2)
          dirtySave = true
        }
      }
      if (a.squares.every((s) => s.grassPaid) && !a.squares.some((s) => s.plot.filling)) completeArea(a)
    }
    // Done areas' squares keep updating (grass growth animation) until they are baked to turf.
    for (const a of areas) {
      if (a.status !== 'done') continue
      for (const s of a.squares) s.plot?.update(dt, camL)
      if (a.bakeAt && performance.now() > a.bakeAt && !a.squares.some((s) => s.plot?.filling)) bakeArea(a)
    }
    turf.update(dt, t, lp)

    // Door shop opens once the Tool bay has grown.
    lander.setDoor(areas[0].status === 'done')
    if (areas[0].status === 'done' && !doorSounded) {
      doorSounded = true
      if (!state.owned.includes('duckbill')) sfx.door()
    }
    lander.update(dt, t)

    // Solar income.
    if (!trip && areas.find((a) => a.def.id === 'solar')?.status === 'done') {
      solarTimer += dt
      if (solarTimer >= MARS.solarIncome.every) {
        solarTimer = 0
        analytics.earn('solar', 'solar', pay(MARS.solarIncome.amount, 'Solar'))
        sfx.coin(1)
      }
    }

    // --- Interactables ---
    target = null
    let best = 0.62
    for (const it of interactables()) {
      tmp.set(it.pos.x - camL.x, it.pos.y - camL.y, it.pos.z - camL.z)
      const d = tmp.length()
      if (d > it.range) continue
      const dot = tmp.normalize().dot(fwd)
      const score = dot + (1 - d / it.range) * 0.3
      if (dot > 0.55 && score > best) {
        best = score
        target = it
      }
    }

    // --- Objective, guide, pin, compass ---
    const step = tutorialStep()
    if (step !== shownStep) {
      // First-time funnel, the host's own planet only (a guest's steps are someone else's).
      if (isHost && step) analytics.designOnce(`tutorial:step:${step}`)
      else if (isHost && shownStep > 0) analytics.designOnce('tutorial:done')
      shownStep = step
    }
    const obj = objective(step)
    if (obj) {
      const dist = Math.hypot(obj.pos.x - lp.x, obj.pos.z - lp.z)
      // Guide line, routed round the rocket.
      const pts = []
      const dx = obj.pos.x - lp.x
      const dz = obj.pos.z - lp.z
      const L = Math.hypot(dx, dz) || 1
      const tt = Math.max(0, Math.min(1, -(lp.x * dx + lp.z * dz) / (L * L)))
      const cx = lp.x + dx * tt
      const cz = lp.z + dz * tt
      if (Math.hypot(cx, cz) < 5.5 && tt > 0.05 && tt < 0.95 && obj.why === 'area') {
        const nx = -dz / L
        const nz = dx / L
        const side = cx * nx + cz * nz >= 0 ? 1 : -1
        pts.push([nx * 7.5 * side, nz * 7.5 * side])
      }
      const stopShort = obj.why === 'area' ? 0 : 1.6
      pts.push([obj.pos.x - (dx / L) * stopShort, obj.pos.z - (dz / L) * stopShort])
      fx.setGuide(lp, dist > 3 ? pts : null)
      hud.setCompass(bearing(), (Math.atan2(dx, -dz) * 180) / Math.PI, dist)
      tmp.set(obj.pos.x, (obj.pos.y || 0) + 2.6, obj.pos.z)
      toScreen(tmp, sp)
      hud.setPin(dist > 5 && sp.on ? { x: sp.x, y: sp.y, dist, icon: obj.wrench ? null : obj.icon } : null)
    } else {
      fx.setGuide(lp, null)
      hud.setCompass(bearing(), null)
      hud.setPin(null)
    }

    // --- Cursor ring + its % label ---
    const ringColor = kind === 'soil' ? '#ff8a2a' : '#3d9bff'
    const showRing = !hud.panel && (sqLive || pouring)
    fx.setCursor(showRing, aim.x, sqLive ? 0.2 : 0.06, aim.z, tool.radius, ringColor, sqLive ? 0.1 : 0.04)
    if (showRing && localPct != null) {
      toScreen(tmp.set(aim.x, 0.2, aim.z), sp)
      const below = toScreen(tmp.set(aim.x - fwd.x * tool.radius, 0.2, aim.z - fwd.z * tool.radius), { x: 0, y: 0, on: false })
      hud.setRingLabel({ text: `${Math.floor(localPct * 100)}%`, x: sp.x, y: below.y + 4 })
    } else hud.setRingLabel(null)

    // --- HUD (throttled) ---
    hudTimer -= dt
    hud.setMeters(state.soil, soilCap(), state.water, waterCap())
    vm.setFill(state.equip.soil, state.soil / soilCap())
    vm.setFill(state.equip.water, state.water / waterCap())
    if (hudTimer <= 0) {
      hudTimer = 0.1
      hud.setMoney(state.money)
      hud.setLevel(level(), levelProgress(state.xp))
      const handTool = TOOLS[state.equip[kind]]
      hud.setHotbar([{ icon: icons[state.equip.soil] }, { icon: icons[state.equip.water] }], kind === 'soil' ? 0 : 1, shortName(state.equip[kind]), kind === 'soil' ? 'Hold to pour' : 'Hold to water')
      hud.setFreeMouse(isLocked())
      // Step banner.
      const cap = step ? `Step ${step} of 6 - ${STEPS[step - 1]}` : ''
      hud.setStep(cap, hintText(step, sqLive, obj))
      if (step !== lastStep) {
        if (lastStep > 0 && step !== lastStep) sfx.select()
        lastStep = step
      }
      // Area panel.
      const f = focusArea()
      if (f) {
        const a = f.a
        let sum = 0
        for (const s of a.squares) {
          if (s.grassPaid) sum += 1
          else if (s.plot) {
            const c = s.plot.counts
            sum += Math.min(1, c.soil / MARS.doneAt) * 0.5 + Math.min(1, c.wet / MARS.doneAt) * 0.5
          }
        }
        const price = fillPrice(a)
        hud.setArea({ here: f.here, name: a.def.name, icon: areaIcon(a.def), pct: (sum / a.squares.length) * 100, left: squaresLeft(a), fillPrice: step === 1 || step === 2 ? 0 : price, canFill: state.money >= price })
      } else hud.setArea(null)
      // Billboards over the marked areas.
      const bills = []
      for (const a of areas) {
        if (a.status !== 'active') continue
        const d = Math.hypot(a.center.x - lp.x, a.center.z - lp.z)
        const inside = squareAt(lp.x, lp.z)?.area === a
        if (inside || d < 7) continue
        toScreen(tmp.set(a.center.x, 7, a.center.z), sp)
        if (!sp.on) continue
        bills.push({ id: a.def.id, x: sp.x, y: sp.y, scale: Math.max(0.45, Math.min(1.1, 22 / d)), title: a.def.teaser, sub: a.def.teaserSub || '', foot: `${a.def.name} · ${squaresLeft(a)} square${squaresLeft(a) === 1 ? '' : 's'} left`, icon: areaIcon(a.def), blue: a.def.reward.tool && TOOLS[a.def.reward.tool]?.kind === 'water', alpha: Math.min(1, (d - 7) / 6) })
      }
      hud.setBillboards(bills)
    }
    // Prompt follows its object every frame.
    if (target && !hud.panel) {
      toScreen(target.pos, sp)
      hud.setPrompt(sp.on ? { x: sp.x, y: sp.y, title: target.title, action: target.action(), poor: target.poor?.() } : null)
    } else hud.setPrompt(null)

    // --- Footsteps on sand ---
    const spd = Math.hypot(player.velocity.x, player.velocity.z)
    if (player.grounded && spd > 1) {
      stepTimer -= dt * spd
      if (stepTimer <= 0) {
        stepTimer = 2.2
        sfx.sand()
      }
    }

    // --- World bits ---
    hud.tick(dt)
    desert.update(dt, t, camL)
    shared.time.value = t
    fx.update(dt)
    const px = renderer.getDrawingBufferSize(tmpSize).y
    desert.setScale(px * 0.5)
    fx.setScale(px * 0.5)

    // --- Team: our pose up, teammates drawn, who came and went, the host's countdown ---
    if (trip) {
      trip.update(dt, { x: player.position.x - O.x, y: player.position.y, z: player.position.z - O.z, yaw: player.facing, speed: Math.hypot(player.velocity.x, player.velocity.z) })
      teamTimer -= dt
      if (teamTimer <= 0) {
        teamTimer = 0.5
        updateTeam()
      }
    }
    remotes.update(dt, lp)
    updateRobots(dt, t)
    updateMachines(dt, t)

    // --- Save ---
    saveTimer += dt
    if ((dirtySave || pushAll) && saveTimer > MARS_NET.saveEvery) {
      saveTimer = 0
      saveNow()
    }
    // Keep areas in step (purchases elsewhere can unlock), and the Terraform % with them.
    if ((t * 2) % 1 < dt * 2) {
      refreshAreas()
      updateTerraform()
    }
  }
  let doorSounded = false
  const tmpSize = new Vector2()

  // --- Terraforming ------------------------------------------------------------------------------
  // Work units grown on this planet (Ring 1 is sand: 1 a square), the Terraform % and stage
  // (economy.js), and the sky: Red Mars warms toward the Pink Sky as Ring 1 grows.
  let skyT = -1
  let shownStage = -1
  let stageCard = -1 // a stage reached, waiting for its card
  let areaCardAt = -1e9 // when the last "The base grew" card went up (the stage card waits for it)
  const skyA = new Color()
  const skyB = new Color()
  function mixMood(a, b, t) {
    const out = {}
    for (const k of Object.keys(a)) {
      if (typeof a[k] === 'number') out[k] = a[k] + (b[k] - a[k]) * t
      else if (typeof a[k] === 'string' && a[k].startsWith('#')) out[k] = `#${skyA.set(a[k]).lerp(skyB.set(b[k]), t).getHexString()}`
      else out[k] = a[k]
    }
    return out
  }
  function grownUnits() {
    let n = 0
    for (const a of areas) n += (a.status === 'done' ? a.squares.length : a.squares.filter((s) => s.grassPaid).length) * groundOf(a.def.ground).units
    return n
  }
  const MOODS = [MARS.mood, MARS.skies.pink, MARS.skies.clouds, MARS.skies.rain, MARS.skies.green, MARS.skies.blue]
  function updateTerraform() {
    const units = grownUnits()
    const stations = state.stations
    const stage = stageFor(units, stations)
    const st = TERRAFORM.stages
    hud.setTerraform({ pct: terraformPct(units), stage: st[stage].name, next: st[stage + 1]?.name ?? '', progress: stageProgress(units, stations) })
    // The sky: each ring blends its stage's sky into the next one's (eased in); the last step, to
    // Blue Mars, goes only MARS.blueBeforeIgnition of the way until the Ignition (then its finale).
    let seg = 0
    while (seg + 2 < st.length && units >= st[seg + 1].units) seg++
    let t = Math.min(1, Math.max(0, (units - st[seg].units) / (st[seg + 1].units - st[seg].units)))
    t *= t
    if (seg === st.length - 2) t = stations.includes('ignition') ? finale.t : Math.min(t, MARS.blueBeforeIgnition)
    const k = seg + Math.round(t / MARS.skyStep) * MARS.skyStep
    if (k !== skyT) {
      skyT = k
      const mood = mixMood(MOODS[seg], MOODS[seg + 1], k - seg)
      lighting.setMoods({ day: mood, night: mood })
    }
    if (shownStage >= 0 && stage > shownStage && !st[stage].station) stageCard = stage
    shownStage = stage
    // A ring ends with an area growing: its card goes first, the stage's after it.
    if (stageCard >= 0 && performance.now() - areaCardAt > 6200) {
      const n = stageCard
      stageCard = -1
      sfx.areaGrown()
      fx.celebrate(lp.x, 2, lp.z, ['#ff9a8a', '#e4608a', '#ffffff', '#ffd23a'], 160, 2)
      analytics.design(`terraform:stage:${st[n].name}`)
      hud.card({ kicker: 'Terraform stage reached', title: st[n].name, body: st[n + 1] ? `The air thickens: Mars changes for good. Next: ${st[n + 1].name}` : 'Mars is terraformed!', icon: icons.solar }, 7)
    }
  }

  let teamTimer = 0
  function updateTeam() {
    const list = trip.roster()
    if (!list) return
    const seen = new Set()
    list.forEach((p, sid) => {
      if (sid === trip.sessionId) return
      seen.add(sid)
      if (!crew.has(sid)) {
        crew.set(sid, p.username || 'Player')
        hud.toast(`${p.username || 'A teammate'} landed`, 'info')
      }
    })
    for (const [sid, name] of crew) {
      if (seen.has(sid)) continue
      crew.delete(sid)
      hud.toast(`${name} went back to the station`, 'info')
    }
    const left = trip.closingIn
    if (left > 0 && left < 3 && dirtySave) saveNow() // the room is about to close: our last money goes up
    if (left > 0) hud.setTeam(`${hostName} left: back to the station in ${Math.ceil(left)} s`, true)
    else if (crew.size || !isHost) hud.setTeam(`${isHost ? 'Your' : `${hostName}'s`} Mars · ${crew.size + 1} on board`)
    else hud.setTeam(null)
  }

  function bearing() {
    const deg = (-getYaw() * 180) / Math.PI
    return ((deg % 360) + 360) % 360
  }

  function hintText(step, sqLive, obj) {
    if (refill) return `Refilling ${refill.kind}...`
    const kind = state.hand
    const amt = kind === 'soil' ? state.soil : state.water
    if (amt <= 0.001) return `Out of ${kind}: follow the line to refill`
    if (step === 3) return target?.id === 'duck' ? 'Press E to buy the Duckbill' : 'Follow the line into the rocket'
    if (obj?.why === 'station') {
      const st = STATIONS[obj.station]
      const verb = st.final ? 'Light the' : 'Build the'
      return isHost ? `${verb} ${st.name}: Level ${st.level}, $${st.price.toLocaleString('en-US')}` : `${hostName} can ${verb.toLowerCase()} ${st.name}`
    }
    if (step === 5) return 'Choose your free upgrade'
    if (obj?.why === 'shop') {
      const b = areas.find((a) => a.building?.spot === obj.pos)?.building
      if (b) return `You can buy the ${shortName(b.tool)} now`
    }
    if (sqLive) {
      const done = sqLive.soilPaid
      if (kind === 'soil') return done ? (sqLive.grassPaid ? 'This square is grown' : 'Press 2 for water') : 'Hold to pour soil'
      if (!done && sqLive.plot.counts.soil < 0.05) return 'Press 1 for soil'
      return sqLive.grassPaid ? 'This square is grown' : 'Hold to water the soil'
    }
    if (obj?.why === 'area') {
      const left = squaresLeft(obj.area)
      return `${left} more square${left === 1 ? '' : 's'} for the ${obj.area.def.name}`
    }
    if (!step) {
      const n = areas.filter((a) => a.status === 'active').length
      return n ? `Choose what to build next: ${n} site${n === 1 ? ' is' : 's are'} marked` : 'Every site is grown. More of Mars soon!'
    }
    return ''
  }

  // Draws the held tool over the world (call right after the world render).
  function renderOverlay(dt) {
    if (!active || !vm) return
    vm.update(dt, {
      speed: Math.hypot(player.velocity.x, player.velocity.z),
      grounded: player.grounded,
      lookDx: lookD.x,
      lookDy: lookD.y,
      pouring: pouringNow,
      aspect: window.innerWidth / window.innerHeight,
      fov: camera.fov,
    })
    lookD.x = lookD.y = 0
    vm.scene.environment = scene.environment
    const auto = renderer.autoClear
    renderer.autoClear = false
    renderer.clearDepth()
    renderer.render(vm.scene, vm.camera)
    renderer.autoClear = auto
  }
  const lookD = { x: 0, y: 0 }
  // Look deltas for the tool's sway (read before the camera consumes them).
  function sampleLook() {
    lookD.x += inputState.look.dx
    lookD.y += inputState.look.dy
  }

  return {
    get active() {
      return active
    },
    get panelOpen() {
      return !!hud?.panel
    },
    // For platform.js: our emote to the team, a toast, and a teammate's body by Boxity id.
    emote(id) {
      if (active) trip?.emote(id)
    },
    toast(text) {
      hud?.toast(text, 'ok', 4)
    },
    groupOf: (uid, username) => remotes?.groupOf(uid, username) ?? null,
    prepare,
    enter,
    leave,
    update,
    // fn(text): a toast on the station after the trip ended (main.js wires the lobby's).
    set onLobbyToast(fn) {
      toastLobby = fn
    },
    get trip() {
      return trip
    },
    sampleLook,
    renderOverlay,
    setReserved(areasList) {
      reservedAreas = areasList
      hud?.setReserved(areasList)
    },
    get state() {
      return state
    },
    // Dev helpers.
    debug: {
      money(n) {
        state.money += n
      },
      fillArea(id) {
        const a = areas.find((x) => x.def.id === id)
        if (trip?.fillArea(id)) return
        a?.squares.forEach((s) => {
          s.plot?.finish('soil')
          s.plot?.finish('water')
        })
      },
      areas: () => areas,
      // What E does at an interactable, by id ('station', 'soil', an area id...), from anywhere.
      interact(id) {
        interactables().find((it) => it.id === id)?.go()
      },
    },
  }
}
