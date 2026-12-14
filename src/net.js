// Colyseus link to ../Plant-grass-on-mars-backend (room "world"): the lobby. This player's pose
// and Bloxity look go up (the others draw them: lobby/remotes.js), the roster and the launch-pad
// parties come down (state.pads + `party` events: lobby/netParty.js), and the Station Rewards and
// leaderboards (ui/rewards.js). A Mars trip has its own room
// on the same server (mars/net.js, through `net.client`). Never throws and never blocks play:
// without a server the lobby runs offline (lobby/partyLink.js).
import { Client } from '@colyseus/sdk'
import * as analytics from './analytics.js'
import { DEV_MODE, NET, SERVER_URL } from './config.js'
import {
  authState, canResolveServer, displayName, getEquippedAvatar, getOutfitKey, getToken, onEnvironment, getPfp, getProportions, getSkinTextureUrl, launchRoomId, locateRoom, resolveServerEndpoint, subscribeAuth, updateRoom,
} from './bloxity.js'

// connected: the socket is up. dropped: it fell and the SDK is reconnecting to the same session
// (the server keeps it, and its party seat, for RECONNECT_SECONDS): hold on until it gives up.
// client: the Colyseus client of the server the room is on (the Mars rooms go there too).
export const net = { room: null, client: null, connected: false, dropped: false }

// --- Identity ---------------------------------------------------------------------
// Signed-in players use their Bloxity id; everyone else a per-browser guest id (the server never
// saves guests). Dev mode (no SDK) plays as a per-TAB dev id, so two tabs are two players.
function storedId(store, key, make) {
  try {
    let id = store.getItem(key)
    if (!id) store.setItem(key, (id = make()))
    return id
  } catch {
    return make()
  }
}
const rand = () => Math.random().toString(36).slice(2, 6)
const GUEST = storedId(globalThis.localStorage, 'pgom.guest', () => `guest-${rand()}${rand()}`)
const DEV = DEV_MODE ? storedId(globalThis.sessionStorage, 'pgom.dev', () => `dev-${rand()}`) : ''

// { userId, username }: who this client plays as (also the lobby's name for the player).
export function identity() {
  if (DEV) return { userId: DEV, username: `Dev ${DEV.slice(4)}` }
  const u = authState.user
  const id = u && (u._id || u.id || u.userId || u.uid)
  const name = displayName()
  // The server checks the token with Boxity and ignores userId for a signed-in player.
  return { userId: id ? String(id) : GUEST, username: name === 'Offline' ? 'Player' : name, token: (id && getToken()) || '' }
}

export const hasServer = () => !!(SERVER_URL || canResolveServer())

function send(type, payload) {
  try {
    net.room?.send(type, payload)
  } catch (err) {
    console.warn('[net] send failed', type, err)
  }
}
export const sendMessage = (type, payload = {}) => net.connected && send(type, payload)

// --- Server clock -------------------------------------------------------------------
// Party timers are server epoch ms: messages carrying `serverTime` keep the offset. A message is
// only ever late (in flight, or queued for the next patch), never early, so the largest offset
// seen on this connection is the best estimate.
let clockOffset = 0
let clockSet = false
export const serverNow = () => Date.now() + clockOffset
export function keepClock(msg) {
  if (typeof msg?.serverTime !== 'number') return
  const o = msg.serverTime - Date.now()
  if (!clockSet || o > clockOffset) clockOffset = o
  clockSet = true
}

// --- Presence -----------------------------------------------------------------------
let getPose = () => null
// The Bloxity look as the server relays it: JSON { equipped, proportions, skin, outfit },
// length-capped. '' = the default character.
export function avatarJson() {
  const equipped = getEquippedAvatar() // guests have one too
  if (!equipped) return ''
  const outfit = getOutfitKey()
  // Too long for the server: the skin address goes first (others rebuild it), then the outfit key.
  for (const extra of [{ skin: getSkinTextureUrl(), outfit }, { outfit }, {}]) {
    try {
      const json = JSON.stringify({ equipped, proportions: getProportions(), ...extra })
      if (json.length <= NET.avatarMax) return json
    } catch {
      return ''
    }
  }
  return ''
}
let sentPose = ''
let sentAvatar = ''
function poseNow() {
  const p = getPose()
  if (!p) return null
  const r = (n) => Math.round(n * 100) / 100
  return { x: r(p.x), y: r(p.y), z: r(p.z), yaw: r(p.yaw), speed: r(p.speed) }
}
function sendPose() {
  if (!net.connected) return
  const msg = poseNow()
  const key = msg && JSON.stringify(msg)
  if (!msg || key === sentPose) return
  sentPose = key
  send('pose', msg)
}
function syncAvatar() {
  if (!net.connected) return
  const a = avatarJson()
  if (a !== sentAvatar) send('setAvatar', { avatar: (sentAvatar = a) })
}

// The other players in the room (sessionId -> PlayerState), or null when not connected.
export const roster = () => (net.connected || net.dropped ? net.room?.state?.players ?? null : null)
export const mySessionId = () => net.room?.sessionId ?? ''
// How many OTHER players share the room (0 offline).
export function othersInRoom() {
  const players = roster()
  if (!players) return 0
  const n = players.size ?? 0
  return Math.max(0, players.has?.(mySessionId()) ? n - 1 : n)
}

// --- Connection -------------------------------------------------------------------
// fn(room) on every attach (handlers go on the new room), fn(null) when the link drops.
const roomListeners = new Set()
export function onRoom(fn) {
  roomListeners.add(fn)
  if (net.room) fn(net.room)
}
function attach(room) {
  net.room = room
  net.connected = true
  clockSet = false // another server, maybe another clock
  room.onMessage('clock', keepClock)
  // The SDK's own reconnect, kept inside the server's RECONNECT_SECONDS window (~21 s of backoff).
  room.reconnection.maxRetries = NET.reconnectRetries
  room.onDrop(() => {
    if (net.room !== room) return
    net.connected = false
    net.dropped = true
  })
  room.onReconnect(() => {
    if (net.room !== room) return
    net.connected = true
    net.dropped = false
    sentPose = '' // resend: the server may have missed some
  })
  for (const fn of roomListeners) fn(room)
  room.onLeave(() => {
    if (net.room !== room) return
    net.room = null
    net.connected = false
    net.dropped = false
    updateRoom('')
    for (const fn of roomListeners) fn(null)
    setTimeout(connect, NET.rejoin * 1000)
  })
}

let launchRoom = launchRoomId()
async function joinLaunchRoom(options) {
  const id = launchRoom
  launchRoom = ''
  if (!id) return null
  try {
    if (SERVER_URL) {
      const client = new Client(SERVER_URL)
      return { client, room: await client.joinById(id.split('~').pop(), options), relay: '' }
    }
    const at = await locateRoom(id)
    if (at) {
      const client = new Client(at.endpoint)
      return { client, room: await client.joinById(at.roomId, options), relay: at.relayRoomId }
    }
  } catch (err) {
    console.info('[net] the invited room is gone or full; matchmaking instead', err?.message ?? err)
  }
  return null
}

async function joinAnyRoom(options) {
  const { endpoint, relayRoomId } = SERVER_URL ? { endpoint: SERVER_URL, relayRoomId: '' } : await resolveServerEndpoint(/^(guest|dev)-/.test(options.userId) ? undefined : options.userId)
  const client = new Client(endpoint)
  return { client, room: await client.joinOrCreate('world', options), relay: relayRoomId }
}

let connecting = false
let retryIn = NET.retry
let attempts = 0 // analytics: tries until the first join, reported once per page
let reported = ''
async function connect() {
  if (!hasServer() || connecting || net.connected) return
  connecting = true
  try {
    const id = identity()
    // Presence rides along so the others draw the newcomer right away.
    const pose = poseNow()
    sentPose = pose ? JSON.stringify(pose) : ''
    sentAvatar = avatarJson()
    const options = { ...id, pfp: getPfp(), pose, avatar: sentAvatar }
    attempts++
    const { client, room, relay } = (await joinLaunchRoom(options)) ?? (await joinAnyRoom(options))
    if (reported !== 'ok') analytics.design('net:lobby:ok', attempts)
    reported = 'ok'
    retryIn = NET.retry
    net.client = client
    attach(room)
    updateRoom(relay ? `${relay}~${room.roomId}` : room.roomId)
  } catch (err) {
    console.info(`[net] could not reach the server (retrying in ${retryIn}s); the lobby runs offline`, err?.message ?? err)
    if (!reported) analytics.design('net:lobby:fail')
    reported ||= 'fail'
    setTimeout(connect, retryIn * 1000)
    retryIn = Math.min(retryIn * 2, NET.retryMax)
  } finally {
    connecting = false
  }
}

// pose(): { x, y, z, yaw, speed } of this player (feet, metres; yaw = the avatar's rotation.y).
export function initNet({ pose } = {}) {
  if (pose) getPose = pose
  if (!hasServer()) return console.info('[net] no server configured; the lobby runs offline')
  setInterval(sendPose, 1000 / NET.poseHz)
  setInterval(syncAvatar, 1000)
  // Told we are on another Boxity (stage / local): leave, and the rejoin resolves a server there.
  let play = ''
  onEnvironment((e) => {
    if (play && e?.playUrl !== play) net.room?.leave()
    play = e?.playUrl ?? ''
  })
  subscribeAuth((s) => {
    if (!s.ready) return
    if (!net.connected) return void connect()
    send('identify', { ...identity(), pfp: getPfp() })
  })
}
