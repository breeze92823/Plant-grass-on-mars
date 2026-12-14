import { MARS_NET, NET } from '../config.js'
import { getPfp } from '../bloxity.js'
import { avatarJson, hasServer, identity, keepClock, net, serverNow } from '../net.js'
import { packMask } from './state.js'

// One Mars trip's room on the server (backend MarsRoom), on the server the lobby is on
// (`net.client`). A launched party's room comes from the launch event (`trip`, its id); a player
// going alone, or whose party room is gone, makes their own. Never throws: null = play offline.
//
// After joining, the room sends this player's own progress (`player`, null = none stored: play on
// the browser save) and the planet (`planet`), or asks the host for their browser save first
// (`needSeed`). ready() waits for both, up to MARS_NET.joinWait s.
// Up: the pose (Mars-local metres) and look, `savePlayer`, our pour strokes (`pour`, batched ~10
// a second), `fillArea`, and from the host its browser save when the room has no planet yet
// (`planetPart`, masks packed). Down: the roster (teammates), teammates' strokes (`pours`), the
// squares the room decided are done (`squareDone`), `closingAt` while the host is gone,
// `closing` { reason: host | reset } as the room ends.
// Events: 'closed' (reason) when the room ended, 'lost' when the link fell for good.
// Money (the room keeps our wallet): `me` (our money, XP, tools, upgrades), `paid` (what a square
// or the Solar farm paid us), `buyResult` (a `buy` / `fillArea` answered); `refill` at a spout,
// `seedPlayer` our browser copy when the room has none stored, `collectGift` once landed (`gift`:
// the Station Reward money claimed in the lobby).
// `pours` / `squareDone` / `me` / `paid` / `buyResult` wait in a queue until listen(fn) (the
// world is built), so none is lost between the planet arriving and landing.

// Waits up to `seconds` for the lobby's link (a page that just reloaded onto Mars is still
// connecting).
async function lobbyLink(seconds) {
  if (!hasServer()) return false
  for (let t = 0; t < seconds * 10 && !net.connected; t++) await new Promise((r) => setTimeout(r, 100))
  return net.connected && !!net.client
}

// trip: the party's room id ('' = go alone); mars: MARS_LIST index (a room of our own). wait:
// give a lobby link that is still coming up the time to (a page reloaded onto Mars); otherwise no
// link now means offline now.
export async function joinTrip({ trip = '', mars = 0, pose = null, wait = false } = {}) {
  if (!(await lobbyLink(wait || trip ? MARS_NET.joinWait : 0))) return null
  const options = { ...identity(), pfp: getPfp(), pose, avatar: avatarJson() }
  let room = null
  let team = false
  if (trip) {
    try {
      room = await net.client.joinById(trip, options)
      team = true
    } catch (err) {
      console.info('[mars] the team trip is gone; going alone', err?.message ?? err)
    }
  }
  if (!room) {
    try {
      room = await net.client.create('mars', { ...options, mars })
    } catch (err) {
      console.info('[mars] no Mars room; playing offline', err?.message ?? err)
      return null
    }
  }
  const t = createTrip(room, team)
  if (await t.ready()) return t
  console.info('[mars] the Mars room did not answer in time; playing offline')
  t.leave()
  return null
}

function createTrip(room, team) {
  const listeners = {}
  const emit = (name, data) => listeners[name]?.forEach((fn) => fn(data))
  const data = { planet: null, needSeed: false, player: undefined, playerError: false, hostName: '', source: '' }
  let gotPlanet = false
  let left = false
  let dropped = false
  let closingReason = ''
  let wake = null
  const settled = () => gotPlanet && data.player !== undefined
  const poke = () => settled() && wake?.(true)

  function send(type, payload) {
    if (left || dropped) return false
    try {
      room.send(type, payload)
      return true
    } catch (err) {
      console.warn('[mars] send failed', type, err)
      return false
    }
  }

  room.onMessage('clock', keepClock)
  room.onMessage('planet', (m) => {
    if (gotPlanet) return // the first answer is the one played on
    gotPlanet = true
    data.planet = m?.areas && typeof m.areas === 'object' ? m.areas : {}
    data.stations = Array.isArray(m?.stations) ? m.stations : []
    data.hostName = String(m?.hostName ?? '')
    data.source = String(m?.source ?? '')
    poke()
  })
  room.onMessage('needSeed', () => {
    if (gotPlanet) return
    gotPlanet = true
    data.needSeed = true
    poke()
  })
  room.onMessage('player', (m) => {
    data.player = m?.data && typeof m.data === 'object' ? m.data : null
    data.playerError = !!m?.error
    poke()
  })
  const queue = []
  let sink = null
  for (const type of ['pours', 'squareDone', 'me', 'paid', 'buyResult', 'station', 'gift', 'knobs']) {
    room.onMessage(type, (m) => (sink ? sink(type, m) : queue.push([type, m])))
  }
  room.onMessage('closing', (m) => {
    closingReason = String(m?.reason ?? 'host')
  })
  room.reconnection.maxRetries = NET.reconnectRetries
  room.onDrop(() => {
    dropped = true
  })
  room.onReconnect(() => {
    dropped = false
    sentPose = ''
  })
  room.onLeave(() => {
    wake?.(false)
    if (left) return
    left = true
    emit(closingReason ? 'closed' : 'lost', closingReason)
  })

  let poseT = 0
  let avatarT = 0
  let sentPose = ''
  let sentAvatar = avatarJson()
  let sentPlayer = ''
  let strokeTool = ''
  let strokes = []
  let strokeT = 0
  // The pose up (rounded, repeats skipped). The room checks each stroke's reach against our last
  // pose, so a batch of strokes is always preceded by the pose they were poured from.
  const poseNow = { x: 0, y: 0, z: 0, yaw: 0, speed: 0 }
  const strokePose = { x: 0, y: 0, z: 0, yaw: 0, speed: 0 }
  function sendPose(pose) {
    const r = (n) => Math.round(n * 100) / 100
    const msg = { x: r(pose.x), y: r(pose.y), z: r(pose.z), yaw: r(pose.yaw), speed: r(pose.speed) }
    const key = JSON.stringify(msg)
    if (key !== sentPose && send('pose', msg)) sentPose = key
  }
  function flushStrokes() {
    if (strokes.length) {
      sendPose(strokePose)
      const [t, h] = strokeTool.split('|')
      send('pour', { t, h, s: strokes })
    }
    strokes = []
  }

  return {
    data,
    team, // joined the party's room (false: going alone)
    get sessionId() {
      return room.sessionId
    },
    get isHost() {
      return data.needSeed || !!room.state?.players?.get?.(room.sessionId)?.host
    },
    get hostName() {
      return room.state?.hostName || data.hostName || 'Player'
    },
    // Server epoch ms the room closes (the host left), 0 = it stays.
    get closingIn() {
      const at = room.state?.closingAt ?? 0
      return at > 0 ? Math.max(0, (at - serverNow()) / 1000) : 0
    },
    roster: () => (left ? null : room.state?.players ?? null),
    // Robots at work on this planet (key -> { owner, kind, x, z, yaw, pouring }).
    robots: () => (left ? null : room.state?.robots ?? null),
    on(name, fn) {
      ;(listeners[name] ||= []).push(fn)
    },
    ready() {
      if (settled()) return Promise.resolve(true)
      if (left) return Promise.resolve(false)
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), MARS_NET.joinWait * 1000)
        wake = (ok) => {
          clearTimeout(timer)
          wake = null
          resolve(ok)
        }
      })
    },
    // Every frame: the pose (Mars-local feet, facing, ground speed) at most NET.poseHz a second,
    // repeats skipped; the look once a second when it changed.
    update(dt, pose) {
      poseT += dt
      avatarT += dt
      strokeT += dt
      Object.assign(poseNow, pose)
      if (strokeT >= 0.1) {
        strokeT = 0
        flushStrokes()
      }
      if (poseT >= 1 / NET.poseHz) {
        poseT = 0
        sendPose(poseNow)
      }
      if (avatarT >= 1) {
        avatarT = 0
        const a = avatarJson()
        if (a !== sentAvatar && send('setAvatar', { avatar: a })) sentAvatar = a
      }
    },
    // fn(type, msg) for the queued messages, starting with what came while landing.
    listen(fn) {
      sink = fn
      for (const [type, m] of queue.splice(0)) fn(type, m)
    },
    // One pour stroke of ours (already painted here): tool id, Mars-local aim, seconds.
    // hand: soil | water (which slot the tool is in); from: our pose as we poured it (a jump, like a
    // respawn, sends what came before it first); angle: a line brush's direction (null otherwise).
    pour(tool, hand, x, z, dt, from, angle = null) {
      const key = `${tool}|${hand}`
      if (key !== strokeTool || strokes.length >= 48 || Math.hypot(from.x - strokePose.x, from.z - strokePose.z) > 2) flushStrokes()
      strokeTool = key
      strokes.push(x, z, dt)
      if (angle !== null) strokes.push(angle)
      Object.assign(strokePose, from)
    },
    get roomId() {
      return room.roomId
    },
    fillArea(area) {
      return send('fillArea', { area })
    },
    // { what: tool | tank | money, id?, kind? }: answered by `buyResult`.
    buy(req) {
      return send('buy', req)
    },
    refill(kind) {
      return send('refill', { kind })
    },
    // Get on an owned vehicle (id), or off it ('').
    ride(id) {
      return send('ride', { id })
    },
    // The Boxity emote we are playing ('' = stopped).
    emote(id) {
      return send('emote', { id })
    },
    // Once landed: the room pays the Station Rewards waiting from the lobby (`gift`, then `me`).
    collectGift() {
      return send('collectGift', {})
    },
    seedPlayer(player) {
      return send('seedPlayer', player)
    },
    savePlayer(player) {
      const key = JSON.stringify(player)
      if (key !== sentPlayer && send('savePlayer', player)) sentPlayer = key
    },
    // Host: planet changes [{ area, done: true } | { area, key, sq: { m, s, g } }] (m = the raw
    // base64 mask), packed and grouped under MARS_NET.partBytes a message; `final` (the seed)
    // rides on the last one. True when all of it went out.
    async pushPlanet(changes, final = false, stations = []) {
      const parts = [{}]
      let size = 0
      for (const c of changes) {
        const m = c.done ? '' : await packMask(c.sq.m)
        const bytes = m.length + 64
        if (size > 0 && size + bytes > MARS_NET.partBytes) {
          parts.push({})
          size = 0
        }
        const cur = parts[parts.length - 1]
        if (c.done) cur[c.area] = { done: true }
        else ((cur[c.area] ||= {}).squares ||= {})[c.key] = { ...(m ? { m } : {}), s: c.sq.s ? 1 : 0, g: c.sq.g ? 1 : 0 }
        size += bytes
      }
      let ok = true
      parts.forEach((areas, i) => {
        if (!final && !Object.keys(areas).length) return
        ok = send('planetPart', { areas, final: final && i === parts.length - 1, ...(i === 0 && stations.length && { stations }) }) && ok
      })
      return ok
    },
    // Host: "Start this Mars over". The room stores an empty planet and ends with `closing` reset.
    reset() {
      return send('resetPlanet', {})
    },
    leave() {
      if (left) return
      flushStrokes()
      left = true
      wake?.(false)
      try {
        room.leave(true)
      } catch {
        // Already gone.
      }
    },
  }
}
