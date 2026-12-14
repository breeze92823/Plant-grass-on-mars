// The Bloxity (Legion) SDK facade. Every SDK call goes through here. Nothing
// here may throw when the SDK is missing: a blocked sdk.bloxity.io leaves the
// game fully playable on the default avatar and keyboard controls.
// Docs: https://docs.bloxity.io/#html5
import { GAME_SLUG, GAME_TITLE, SETTINGS, DEV_MODE, coerceSetting } from './config.js'

export function sdk() {
  if (DEV_MODE) return null
  return (typeof window !== 'undefined' && window.Legion && window.Legion.SDK) || null
}

// --- State --------------------------------------------------------------
export const settings = {}
for (const key of Object.keys(SETTINGS)) settings[key] = coerceSetting(key, SETTINGS[key].def)

// `user` is only written from onUserChanged (re-reading getUser()). `ready`
// flips once auth has settled so the signed-in avatar load isn't pre-empted.
export const authState = { ready: false, user: null, guest: null }

let latestEquipped = null
let latestProportions = null
const avatarListeners = new Set()
const proportionListeners = new Set()
const authListeners = new Set()
const settingListeners = new Set()
const respawnListeners = new Set()
const unsubscribers = []

function emit(listeners, ...args) {
  for (const fn of listeners) {
    try {
      fn(...args)
    } catch (err) {
      console.warn('[bloxity] listener threw', err)
    }
  }
}

// Fires on any customizer change (may fire twice: optimistic, then confirmed;
// keep handlers idempotent). Each returns an unsubscribe.
export function onAvatarChanged(fn) {
  avatarListeners.add(fn)
  return () => avatarListeners.delete(fn)
}
export function onProportionsChanged(fn) {
  proportionListeners.add(fn)
  return () => proportionListeners.delete(fn)
}
export function subscribeAuth(fn) {
  authListeners.add(fn)
  fn(authState)
  return () => authListeners.delete(fn)
}
// fn(key, value) on every change of a SETTINGS key (already coerced).
export function onSetting(fn) {
  settingListeners.add(fn)
  return () => settingListeners.delete(fn)
}
// The portal's own pause-menu "Respawn" button.
export function onRespawnRequest(fn) {
  respawnListeners.add(fn)
  return () => respawnListeners.delete(fn)
}

// --- Auth ---------------------------------------------------------------
// The SDK fires onUserChanged immediately with a null user, then again once the
// portal handshake answers; a null user only settles auth after a grace period.
const GUEST_SETTLE_MS = 2500
let settleTimer = null

function settleAuth() {
  settleTimer = null
  if (authState.ready) return
  authState.ready = true
  emit(authListeners, authState)
}

function onUser() {
  const SDK = sdk()
  const user = SDK ? SDK.auth.getUser() : null
  latestEquipped = null // a different account's equip event must not linger
  latestProportions = null

  if (user || authState.ready) {
    if (settleTimer) clearTimeout(settleTimer)
    settleTimer = null
    authState.ready = true
  } else if (!settleTimer) {
    settleTimer = setTimeout(settleAuth, GUEST_SETTLE_MS)
  }
  authState.user = user
  try {
    authState.guest = user || typeof SDK.auth.getGuest !== 'function' ? null : SDK.auth.getGuest()
  } catch {
    authState.guest = null
  }
  emit(authListeners, authState)
}

// Name for the HUD badge.
export function displayName() {
  const u = authState.user
  if (u) return u.displayName || u.username || u.name || 'Player'
  const g = authState.guest
  if (g) return g.displayName || g.username || g.name || 'Guest'
  return sdk() ? 'Guest' : 'Offline'
}

// The player's Bloxity profile picture (user, else the guest's derived one) as an absolute
// http(s) URL, '' when there is none. Relative paths resolve against the CDN (staticUrl).
export function getPfp() {
  const raw = authState.user?.pfp || authState.guest?.pfp
  if (typeof raw !== 'string' || !raw) return ''
  try {
    let base = 'https://static.bloxity.io'
    try {
      base = sdk()?.environment?.()?.staticUrl || base
    } catch {
      // Older SDK builds have no environment().
    }
    const url = new URL(raw, base)
    return /^https?:$/.test(url.protocol) ? url.href : ''
  } catch {
    return ''
  }
}

// --- Init ---------------------------------------------------------------
let initialised = false

export function init() {
  if (initialised) return
  initialised = true

  const SDK = sdk()
  if (!SDK) {
    if (DEV_MODE) console.info('[bloxity] VITE_DEV_MODE=true: skipping SDK/CDN, running on the default avatar')
    else console.info('[bloxity] SDK not loaded: running offline on the default avatar')
    authState.ready = true
    emit(authListeners, authState)
    return
  }

  try {
    // Deployed, the platform says which Boxity this is. A lone dev server is told nothing, so sign-in
    // there goes to prod.
    const onLocalhost = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)
    SDK.init(onLocalhost && !window.BLOXITY_ENV ? { gameSlug: GAME_SLUG, portalUrl: PROD.portalUrl } : { gameSlug: GAME_SLUG })
    SDK.game.loadingStep(`Loading ${GAME_TITLE}`)

    for (const key of Object.keys(SETTINGS)) {
      const off = SDK.settings.listen(key, (raw) => {
        const next = coerceSetting(key, raw)
        if (settings[key] === next) return
        settings[key] = next
        emit(settingListeners, key, next)
      })
      if (typeof off === 'function') unsubscribers.push(off)
    }
    SDK.settings.triggerAll?.()

    unsubscribers.push(SDK.auth.onUserChanged(onUser))

    if (typeof SDK.avatar?.onAvatarChanged === 'function') {
      unsubscribers.push(
        SDK.avatar.onAvatarChanged((equipped) => {
          // The event payload wins over getEquipped(), which can lag the event.
          if (equipped && typeof equipped === 'object') latestEquipped = equipped
          emit(avatarListeners)
        }),
      )
    }
    if (typeof SDK.avatar?.onProportionsChanged === 'function') {
      unsubscribers.push(
        SDK.avatar.onProportionsChanged((proportions) => {
          if (proportions && typeof proportions === 'object') latestProportions = proportions
          emit(proportionListeners)
        }),
      )
    }

    unsubscribers.push(
      SDK.player.onEvent((event, data) => {
        if (event === 'respawn_request') emit(respawnListeners)
        else if (event === 'play_emote') emit(emoteListeners, String(data ?? ''))
        else if (event === 'stop_emote') emit(emoteListeners, '')
        else if (event === 'pointer_lock_changed') emit(lockListeners, !!data)
      }),
    )
    initPlatform(SDK)
  } catch (err) {
    console.warn('[bloxity] init failed; running without the SDK', err)
    authState.ready = true
    emit(authListeners, authState)
  }
}

export function loadingStep(text) {
  try {
    sdk()?.game.loadingStep(text)
  } catch {
    // Non-fatal.
  }
}

let announcedFirstFrame = false

// Call once the scene has rendered: tells the portal loading is done.
export function notifyFirstFrame() {
  if (announcedFirstFrame) return
  announcedFirstFrame = true
  const SDK = sdk()
  if (!SDK) return
  try {
    SDK.game.loadingEnd()
    SDK.game.gameplayStart()
  } catch {
    // Non-fatal.
  }
}

export function teardown() {
  for (const off of unsubscribers.splice(0)) {
    try {
      off()
    } catch {
      // Tearing down anyway.
    }
  }
  try {
    sdk()?.game.gameplayEnd()
  } catch {
    // Non-fatal.
  }
}

// --- Avatar accessors (null when the SDK is unavailable or the call throws) ---
export function getEquippedAvatar() {
  if (latestEquipped) return latestEquipped
  try {
    return sdk()?.avatar.getEquipped() ?? null
  } catch {
    return null
  }
}

// { height, shoulderWidth, armLength, legOffsetX, torsoScaleX, neckHeight,
// headScale }, normalised around 1.0; loader.js applyProportions() consumes it.
export function getProportions() {
  try {
    const current = sdk()?.avatar.getProportions()
    return latestProportions ? { ...current, ...latestProportions } : current ?? null
  } catch {
    return latestProportions
  }
}

// Skin texture URL with the worn face, shirt and pants already drawn on.
export function getSkinTextureUrl() {
  try {
    const url = sdk()?.avatar?.getSkinTextureUrl?.()
    return typeof url === 'string' && url ? url : null
  } catch {
    return null
  }
}

export const canCustomize = () => typeof sdk()?.avatar?.toggleCustomizer === 'function'

// Opens / closes the portal's avatar editor; edits come back through onAvatarChanged.
export function toggleCustomizer() {
  try {
    sdk()?.avatar.toggleCustomizer()
  } catch {
    // Ignore.
  }
}

// --- Game server ------------------------------------------------------
// Bloxity hosting has no fixed socket URL: the matchmaker picks a pod with room (or wakes one) and
// the SDK returns its endpoint (the dev channel reaches the dev backend, prod the prod one). Each
// endpoint is pinned to one pod, so net.js builds a new Client per resolve.
export function canResolveServer() {
  try {
    return typeof sdk()?.net?.resolveEndpoint === 'function'
  } catch {
    return false
  }
}
// { endpoint, relayRoomId }: relayRoomId is the matchmaker relay pinning the pod (the endpoint is
// {playUrl}/v1/ws/<relayRoomId>). Rejects (net.js retries with backoff) when the matchmaker can't answer.
export async function resolveServerEndpoint(userId) {
  const { endpoint, roomId, cold } = await sdk().net.resolveEndpoint(GAME_SLUG, userId ? { userId } : undefined)
  if (cold) console.info('[net] waking up a server...')
  return { endpoint, relayRoomId: roomId }
}

// The ?roomId= the page was opened with: the game page's Open Rooms Join button (a bare Colyseus
// room id) or a friend invite (what updateRoom() reported: "<relayRoomId>~<colyseusRoomId>").
export function launchRoomId() {
  try {
    return new URLSearchParams(location.search).get('roomId') || ''
  } catch {
    return ''
  }
}

// Where a launch room lives: { endpoint, roomId, relayRoomId }, or null when it is gone, full or
// can't be found. A bare id needs the matchmaker's cross-pod directory (a plain joinById through
// any relay would usually land on another pod); a relay~room id is joined through its relay.
export async function locateRoom(id) {
  const playUrl = (() => {
    try {
      return sdk()?.environment?.()?.playUrl
    } catch {
      return '' // Older SDK builds have no environment().
    }
  })()
  if (!playUrl || !id) return null
  const base = playUrl.replace(/\/$/, '')
  const [relay, roomId] = id.includes('~') ? id.split('~', 2) : ['', id]
  if (relay) return { endpoint: `${base.replace(/^http/i, 'ws')}/v1/ws/${encodeURIComponent(relay)}`, roomId, relayRoomId: relay }
  const res = await fetch(`${base}/v1/dir/${encodeURIComponent(GAME_SLUG)}/list`)
  const rooms = res.ok ? (await res.json())?.rooms ?? [] : []
  const r = rooms.find((r) => r.colyseusRoomId === roomId && !r.locked && r.players < r.maxPlayers)
  return r ? { endpoint: r.joinUrl, roomId: r.colyseusRoomId, relayRoomId: r.relayRoomId } : null
}

// Reports the room this player is in ('' = not in a joinable room), so the portal's friend invites
// land in it.
export function updateRoom(roomId) {
  try {
    sdk()?.game?.updateRoom?.(roomId)
  } catch {
    // Ignore.
  }
}

// --- Portal -----------------------------------------------------------
export function showMenu() {
  try {
    sdk()?.portal.showMenu(true)
  } catch {
    // Ignore.
  }
}

// Where Boxity draws its own controls over the game: the toolbar in the top-left corner and
// the chat feed under it, as [{ id, left, top, width, height }] in CSS px. fn runs now and on
// every change (resize, toolbar change). Without the SDK (dev mode, blocked CDN) it gets the
// default footprint the SDK itself assumes until the portal reports, so the HUD is laid out
// the same everywhere. Returns an unsubscribe.
export function onReservedAreas(fn) {
  try {
    const off = sdk()?.ui?.onReservedAreasChange?.((areas) => fn(Array.isArray(areas) ? areas : []))
    if (typeof off === 'function') return off
  } catch {
    // Fall back to the estimate below.
  }
  const update = () => fn(estimatedReservedAreas(window.innerWidth, window.innerHeight))
  window.addEventListener('resize', update)
  update()
  return () => window.removeEventListener('resize', update)
}

// The SDK's estimate (legion-sdk ui.estimatedAreas): an 8 px margin round one row of buttons,
// the whole width on narrow phones, and the chat feed under it.
function estimatedReservedAreas(w, h) {
  const compact = w < 640 || h <= 500
  const toolbarHeight = 16 + (w < 640 ? 32 : w < 768 ? 40 : 44)
  const chatWidth = compact ? Math.min(w * 0.7, 260) : Math.min(w * 0.8, 360)
  return [
    { id: 'toolbar', left: 0, top: 0, width: Math.min(w, w < 480 ? w : 330), height: toolbarHeight },
    { id: 'chat', left: 0, top: toolbarHeight, width: Math.round(chatWidth + 8), height: compact ? 140 : 180 },
  ]
}

export function requestFullscreen(on) {
  try {
    const SDK = sdk()
    if (!SDK) return
    if (on) SDK.portal.requestFullscreen()
    else SDK.portal.exitFullscreen()
  } catch {
    // Ignore.
  }
}

// --- Platform features -------------------------------------------------------------------------
// Everything below is optional on the SDK: an older build or a blocked script just does nothing.
const emoteListeners = new Set()
const lockListeners = new Set()
const breakListeners = new Set()
const chatListeners = new Set()
const eventListeners = new Set()
const environmentListeners = new Set()

const listen = (set) => (fn) => {
  set.add(fn)
  return () => set.delete(fn)
}
export const onEmote = listen(emoteListeners) // fn(emote id, '' = stop)
export const onPointerLock = listen(lockListeners) // fn(locked)
export const onAdBreak = listen(breakListeners) // fn(true) as an ad covers the game, fn(false) after
export const onChat = listen(chatListeners) // fn({ userId, text, isLocalPlayer })
export const onGameEvents = listen(eventListeners) // fn([{ name, emoji, effects }]) live Boxity events
export const onEnvironment = listen(environmentListeners)

function safely(what, fn, fallback = null) {
  try {
    return fn() ?? fallback
  } catch (err) {
    console.warn(`[bloxity] ${what} failed`, err)
    return fallback
  }
}

// Which Boxity this is (prod, stage or local): told by the platform, never worked out from a URL.
const PROD = { env: 'prod', apiUrl: 'https://api.bloxity.io', playUrl: 'https://play.bloxity.io', portalUrl: 'https://bloxity.io', staticUrl: 'https://static.bloxity.io' }
export function environment() {
  const told = safely('environment', () => sdk()?.environment?.() || window.BLOXITY_ENV, PROD)
  // Told nothing, the SDK on localhost names the page's own server as the API: use prod instead.
  if (!window.BLOXITY_ENV && told.apiUrl === window.location.origin) return { ...told, apiUrl: PROD.apiUrl, portalUrl: PROD.portalUrl }
  return told
}

// The leaderboards Boxity shows behind its own trophy button; the server submits the scores.
const BOARDS = [
  { id: 'level', label: 'Level', mode: 'best', format: 'number' },
  { id: 'money', label: 'Money', mode: 'latest', format: 'compact' },
  { id: 'minutes', label: 'Minutes played', mode: 'best', format: 'number' },
]

function initPlatform(SDK) {
  safely('features', () => {
    SDK.game.registerFeature?.('emotes')
    SDK.game.registerFeature?.('walks')
  })
  safely('leaderboards', () => SDK.leaderboard?.define(BOARDS))
  safely('screens', () => SDK.ads?.declareScreens?.({ lobby: {}, panel: {}, gameplay: {} }))
  const keep = (off) => typeof off === 'function' && unsubscribers.push(off)
  safely('ad breaks', () => {
    keep(SDK.ads?.onBreakStart?.(() => emit(breakListeners, true)))
    keep(SDK.ads?.onBreakEnd?.(() => emit(breakListeners, false)))
  })
  safely('chat', () => keep(SDK.chat?.onMessage?.((m) => emit(chatListeners, m))))
  safely('events', () => keep(SDK.events?.onChange?.(() => emit(eventListeners, SDK.events.active() ?? []))))
  safely('environment', () => keep(SDK.onEnvironmentChanged?.((e) => emit(environmentListeners, e))))
}

// The signed-in player's token: the game server checks it with Boxity (never trusts our userId).
export const getToken = () => safely('token', () => sdk()?.auth?.getToken?.(), '')
export const isEmbedded = () => safely('portal', () => sdk()?.portal?.isEmbeddedInLegion?.(), false)

// Friend toasts: `already` for who was in the room when we joined.
export function reportPlayer(name, already) {
  safely('join toast', () => (already ? sdk()?.game?.playerInRoom?.(name) : sdk()?.game?.playerJoined?.(name)))
}

// Who else is in our game room, by name: Boxity's menu lists them beside the players it knows. The
// SDK sends a list only when it has changed.
export function setRoomPlayers(names) {
  safely('player list', () => sdk()?.game?.setRoomPlayers?.(names))
}

// A Boxity party that arrived together: report the room we ended up in.
export async function reportParty(roomId) {
  try {
    if (await sdk()?.party?.getLaunch?.()) sdk().party.joined(roomId)
  } catch (err) {
    console.warn('[bloxity] party report failed', err)
  }
}

// Which of the game's screens is showing (Boxity puts banners round it): lobby | panel | gameplay.
export const showScreen = (type) => safely('screen', () => sdk()?.ads?.screen?.(type))
export const adsAvailable = () => safely('ads', () => sdk()?.ads?.isAvailable?.(), false)
export async function rewardedAd(placement) {
  try {
    return (await sdk()?.ads?.showRewarded?.(placement)) ?? { status: 'disabled' }
  } catch {
    return { status: 'error' }
  }
}

export const chatAttach = (THREE, target, message) =>
  safely('chat bubble', () => sdk()?.chat?.attachBubble?.(THREE, target, sdk().chat.bubbleText(message), { height: (target.userData.top ?? 1.8) + 0.95 }))

// Another player's skin with their pants, shirt and face on it, built here from their item ids.
export const skinUrlFor = (equipped) => safely('skin', () => sdk()?.avatar?.getSkinTextureUrlFor?.(equipped), '')

// Profile pictures are only fetched from Boxity: another player's address is not to be trusted.
export function isBoxityAsset(url) {
  try {
    const host = new URL(url).hostname
    return host === 'bloxity.io' || host.endsWith('.bloxity.io') || host === new URL(environment().staticUrl).hostname
  } catch {
    return false
  }
}

// Bought walking animations: the local one, or another player's by id. null = the game's own walk.
export async function getWalk(id) {
  try {
    const a = sdk()?.avatar
    return (await (id === undefined ? a?.getWalk?.() : a?.getWalkById?.(id))) ?? null
  } catch {
    return null
  }
}

// Avatar extras: the platform character kit's key, uploaded custom characters, accessory slots.
export const getOutfitKey = () => safely('outfit', () => sdk()?.avatar?.getOutfitKey?.(), '')
export const accessorySlots = () => safely('slots', () => sdk()?.avatar?.getAccessorySlots?.(), [])
export const accessoryUrls = (field, id) => safely('accessory', () => sdk()?.avatar?.getAccessoryUrls?.(field, id))
export async function getCharacter(equipped) {
  try {
    const a = sdk()?.avatar
    return (await (equipped ? a?.getCharacterFor?.(equipped) : a?.getCharacter?.())) ?? null
  } catch {
    return null
  }
}
export const characterMatrix = (character, bone) => safely('character', () => sdk()?.avatar?.characterAccessoryMatrix?.(character, bone))
export async function dressOutfit(options) {
  try {
    const kit = sdk()?.character
    if (!options.outfitKey || !kit?.canDress?.(options.outfitKey)) return null
    return (await kit.dress({ ...options, proportions: 'game' })) ?? null
  } catch {
    return null
  }
}

