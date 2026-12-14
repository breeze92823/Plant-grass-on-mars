import { MARS, MARS_LIST } from '../config.js'
import { STATIONS, TERRAFORM, groundOf, moneyMult, stageFor, tankCap, terraformPct } from './economy.js'

// Mars progress in two parts:
//  - the PLANET (shared by everyone who lands on it): per area done, or per square the soil and
//    water masks plus whether its soil / grass has been paid out;
//  - the PLAYER (theirs alone, travels from planet to planet): money, XP, tools, tank / money
//    levels, the free claim, the intro. Online the server keeps it (backend wallet.ts): the
//    browser copy then only mirrors what the room says.
// Online, both live on the server (mars/net.js, backend MarsRoom). The browser keeps a copy of
// the player and of the planets this browser hosts: the save when offline, and what seeds the
// server the first time.
// The orchestrator plays on one merged object (composeState); playerPart() takes the player back out.
// A browser copy written while offline is marked `offline`: it is newer than the server's, so the
// next trip plays on it and sends it up instead of taking the server's.

export function freshState() {
  return {
    v: 2,
    money: 0,
    xp: 0, // Level comes from it (economy.js)
    owned: ['canister', 'can'],
    equip: { soil: 'canister', water: 'can' },
    hand: 'soil',
    soil: 1,
    water: 1,
    tank: { soil: 0, water: 0 }, // indices into MARS.tanks.sizes
    moneyLevel: 0,
    claimed: false,
    seenIntro: false,
    robots: [], // { kind, speed, tank, radius } (economy.js ROBOTS, upgrade levels)
    slots: 1, // robots at work at once
    vehicles: {}, // owned economy.js VEHICLES id -> { speed, tank, width } upgrade levels
    riding: '', // the vehicle ridden, '' = on foot
    blue: [], // our Mars that reached Blue Mars (economy.js NEW_WORLD: Mars 2-3 and a pay bonus)
    areas: {},
    stations: [], // the planet's stage stations built (economy.js STATIONS ids) // id -> { done } | { squares: { "i,j": { m: base64, s: soilPaid, g: grassPaid } } }
  }
}

const PLAYER_KEYS = ['money', 'xp', 'owned', 'equip', 'hand', 'soil', 'water', 'tank', 'moneyLevel', 'claimed', 'seenIntro', 'robots', 'slots', 'vehicles', 'riding', 'blue']

// The player's part of a merged state (a copy).
export function playerPart(state) {
  const out = {}
  for (const k of PLAYER_KEYS) out[k] = state[k]
  out.owned = [...state.owned]
  out.equip = { ...state.equip }
  out.tank = { ...state.tank }
  out.robots = (state.robots ?? []).map((r) => ({ ...r }))
  out.vehicles = Object.fromEntries(Object.entries(state.vehicles ?? {}).map(([id, u]) => [id, { ...u }]))
  out.blue = [...(state.blue ?? [])]
  return out
}

// One state to play on: a player part over the defaults, plus a planet's areas and stations.
export function composeState(player, areas, stations = []) {
  const fresh = freshState()
  const s = { ...fresh, ...(player ?? {}) }
  s.owned = Array.isArray(s.owned) && s.owned.length ? [...new Set([...fresh.owned, ...s.owned])] : fresh.owned
  s.equip = { ...fresh.equip, ...s.equip }
  for (const k of ['soil', 'water']) if (!s.owned.includes(s.equip[k])) s.equip[k] = fresh.equip[k]
  s.tank = { ...fresh.tank, ...s.tank }
  s.areas = areas && typeof areas === 'object' ? areas : {}
  s.stations = Array.isArray(stations) ? [...stations] : []
  s.robots = Array.isArray(s.robots) ? s.robots.map((r) => ({ ...r })) : []
  s.vehicles = s.vehicles && typeof s.vehicles === 'object' ? { ...s.vehicles } : {}
  if (s.riding && !s.vehicles[s.riding]) s.riding = ''
  return s
}

// --- Browser copy ---------------------------------------------------------------------------
const planetKey = (marsId) => `${MARS.saveKey}:${marsId}`
const PLAYER_KEY = `${MARS.saveKey}:player`

function read(key) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}
function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false // full or blocked storage: keep playing
  }
}

export const loadLocalPlanet = (marsId) => read(planetKey(marsId))?.areas ?? {}
export const loadLocalStations = (marsId) => read(planetKey(marsId))?.stations ?? []
export const localPlanetOffline = (marsId) => read(planetKey(marsId))?.offline === true
export const saveLocalPlanet = (marsId, areas, offline = false, stations = []) => write(planetKey(marsId), { v: 2, offline, areas, stations })

// The player's own progress. Saves from before the split kept it inside each planet's save: the
// first load takes the richest of those.
export function loadLocalPlayer() {
  const saved = read(PLAYER_KEY)
  if (saved) return saved
  let best = null
  for (const m of MARS_LIST) {
    const old = read(planetKey(m.id))
    if (old && typeof old.money === 'number' && (!best || old.money > best.money)) best = old
  }
  return best ? playerPart(composeState(best, {})) : null
}
export const saveLocalPlayer = (player, offline = false) => write(PLAYER_KEY, { ...player, offline })

// What this browser knows of one of our planets, for the lobby's cards: % terraformed, its stage
// and the outermost ring open.
export function planetSummary(marsId) {
  const saved = read(planetKey(marsId))
  if (!saved) return null
  const stations = saved.stations ?? []
  let units = 0
  for (const def of MARS.areas) {
    const a = saved.areas?.[def.id]
    if (!a) continue
    const per = groundOf(def.ground).units
    if (a.done) units += per * (def.sq[1] - def.sq[0] + 1) * (def.sq[3] - def.sq[2] + 1)
    else for (const sq of Object.values(a.squares ?? {})) if (sq.s && sq.g) units += per
  }
  const ring = 1 + stations.filter((id) => STATIONS[id]?.opens).length
  return { pct: terraformPct(units), stage: TERRAFORM.stages[stageFor(units, stations)].name, ring, blue: stations.includes('ignition') }
}

export function clearLocalPlanet(marsId) {
  try {
    localStorage.removeItem(planetKey(marsId))
  } catch {
    // Ignore.
  }
}

// --- Masks on the wire -----------------------------------------------------------------------
// A square's mask is 2 x 128 x 128 bytes (base64 ~44 KB). To the server it goes deflated when
// the browser can ("z:" + base64), else as it is; the server stores it as sent.
const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
function bytesToB64(bytes) {
  let bin = ''
  for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000))
  return btoa(bin)
}
async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}
const canDeflate = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'

export async function packMask(b64) {
  if (!b64 || !canDeflate) return b64 ?? ''
  try {
    return `z:${bytesToB64(await pipe(b64ToBytes(b64), new CompressionStream('deflate-raw')))}`
  } catch {
    return b64
  }
}
export async function unpackMask(packed) {
  if (!packed?.startsWith('z:')) return packed ?? ''
  try {
    return bytesToB64(await pipe(b64ToBytes(packed.slice(2)), new DecompressionStream('deflate-raw')))
  } catch {
    return '' // a broken mask: the square starts fresh
  }
}
// Every packed mask of a planet from the server, unpacked in place.
export async function unpackAreas(areas) {
  const jobs = []
  for (const a of Object.values(areas ?? {})) {
    for (const sq of Object.values(a?.squares ?? {})) {
      if (sq?.m) jobs.push(unpackMask(sq.m).then((m) => (sq.m = m)))
    }
  }
  await Promise.all(jobs)
  return areas ?? {}
}

export { moneyMult, tankCap }
