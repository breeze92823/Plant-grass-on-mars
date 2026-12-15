// The GameAnalytics facade (docs.gameanalytics.com, npm `gameanalytics`). Every GA call goes
// through here, and nothing here may throw: without keys (config.js ANALYTICS.keys), with the
// player's "Share play stats" off, or with the SDK failing, the game plays the same and every
// call is a no-op. Calls made before start() wait in a queue.
//
// What is sent (see CLAUDE.md "GameAnalytics"): no names, no Bloxity ids, no chat. GA makes its
// own random user id. Money is reported only once the game server (or the offline rules) has
// paid or charged it, and money earned is summed (ANALYTICS.flushSeconds), never per square.
import { gameanalytics } from 'gameanalytics'
import { ANALYTICS } from './config.js'

const GA = gameanalytics.GameAnalytics
const { EGAProgressionStatus, EGAResourceFlowType, EGAErrorSeverity, EGAAdAction, EGAAdType, EGAAdError } = gameanalytics

let started = false
let failed = false // the SDK threw while starting: stay quiet from then on
const queue = []
const dims = { account: 'offline', crew: 'lobby', progress: 'ring1' }
const earned = new Map() // "itemType|itemId" -> money waiting for the next flush

function safely(what, fn) {
  try {
    fn()
  } catch (err) {
    if (ANALYTICS.log) console.warn(`[analytics] ${what} failed`, err)
  }
}

// --- Consent -----------------------------------------------------------------------------------
// On unless the player turned it off (Mars settings), or the browser asks for no tracking (Global
// Privacy Control) and the player never turned it on.
function readEnabled() {
  try {
    const stored = localStorage.getItem(ANALYTICS.optOutKey)
    if (stored === '1') return false
    if (stored === '0') return true
  } catch {
    // Storage blocked: fall through.
  }
  return !(typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true)
}
let enabled = readEnabled()

export const available = () => !!ANALYTICS.keys && !failed
export const isEnabled = () => enabled

export function setEnabled(on) {
  enabled = !!on
  try {
    localStorage.setItem(ANALYTICS.optOutKey, enabled ? '0' : '1')
  } catch {
    // The choice lasts this visit only.
  }
  if (!enabled) {
    queue.length = 0
    earned.clear()
  }
  if (started) safely('consent', () => GA.setEnabledEventSubmission(enabled))
}

// Runs fn against the SDK now, or once start() has run. Dropped when analytics is off.
function send(fn) {
  if (!available() || !enabled) return
  if (!started) {
    if (queue.length < 200) queue.push(fn)
    return
  }
  safely('event', fn)
}

// --- Start ---------------------------------------------------------------------------------------
// Once, after the Bloxity SDK has said who is playing (main.js), so the first session carries the
// account dimension.
export function start() {
  if (started || !available()) return
  try {
    const keys = ANALYTICS.keys
    if (keys.sandbox) {
      // GA's sandbox keys only work on its sandbox host; the SDK has the live one built in. The
      // sandbox also refuses the SDK's start call (remote configs, 401), so the start goes to the
      // plain Collection API init there instead (`/v2/<game key>/init`, same answer shape).
      const api = gameanalytics.http.GAHTTPApi.instance
      api.hostName = 'sandbox-api.gameanalytics.com'
      api.baseUrl = `${api.protocol}://${api.hostName}/${api.version}`
      api.remoteConfigsBaseUrl = `${api.baseUrl}/${keys.gameKey}`
    }
    GA.setEnabledInfoLog(ANALYTICS.log)
    GA.setEnabledVerboseLog(ANALYTICS.verbose)
    GA.configureBuild(ANALYTICS.build)
    GA.configureAvailableResourceCurrencies(ANALYTICS.currencies)
    GA.configureAvailableResourceItemTypes(ANALYTICS.itemTypes)
    GA.configureAvailableCustomDimensions01(ANALYTICS.dimensions.account)
    GA.configureAvailableCustomDimensions02(ANALYTICS.dimensions.crew)
    GA.configureAvailableCustomDimensions03(ANALYTICS.dimensions.progress)
    GA.setCustomDimension01(dims.account)
    GA.setCustomDimension02(dims.crew)
    GA.setCustomDimension03(dims.progress)
    GA.setEnabledEventSubmission(enabled)
    GA.initialize(keys.gameKey, keys.secretKey)
    started = true
  } catch (err) {
    failed = true
    queue.length = 0
    console.warn('[analytics] GameAnalytics failed to start; playing on without it', err)
    return
  }
  for (const fn of queue.splice(0)) safely('queued event', fn)
  setInterval(flush, ANALYTICS.flushSeconds * 1000)
  // Money earned since the last flush goes before the page closes or hides (GA ends the session
  // itself on beforeunload and sends what is left on the next visit).
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
}

// --- Custom dimensions ---------------------------------------------------------------------------
function dimension(key, n, value) {
  if (!ANALYTICS.dimensions[key].includes(value) || dims[key] === value) return
  dims[key] = value
  if (started && available()) safely('dimension', () => GA[`setCustomDimension0${n}`](value))
}
export const setAccount = (v) => dimension('account', 1, v) // signed_in | guest | offline
export const setCrew = (v) => dimension('crew', 2, v) // lobby | solo | team
export const setProgress = (v) => dimension('progress', 3, v) // ring1..ring5 | blue

// --- Events --------------------------------------------------------------------------------------
// One part of an event id: GA takes [A-Za-z0-9 -_.()!?], 1-64 characters.
export function part(s) {
  const clean = String(s ?? '').replace(/[^A-Za-z0-9 \-_.()!?]/g, '_').slice(0, 64)
  return clean || 'unknown'
}

// Design event: up to 5 parts ("lobby:launch:solo"), an optional number.
export function design(id, value) {
  const eventId = String(id).split(':').slice(0, 5).map(part).join(':')
  send(() => (Number.isFinite(value) ? GA.addDesignEvent(eventId, value) : GA.addDesignEvent(eventId)))
}

// --- First-time events -----------------------------------------------------------------------------
// Funnels count players, so their steps are sent once per browser. GA shows no time between funnel
// steps: a first-time event carries the minutes since this browser first played instead.
const ONCE_KEY = 'pgom-analytics-once'
const FIRST_KEY = 'pgom-analytics-first' // epoch ms of this browser's first play

// True the first time `key` is claimed in this browser; false after, and without storage (so a
// "once" event is never repeated).
function claimOnce(key) {
  if (!available() || !enabled) return false
  try {
    let seen = JSON.parse(localStorage.getItem(ONCE_KEY) || '[]')
    if (!Array.isArray(seen)) seen = []
    if (seen.includes(key)) return false
    seen.push(key)
    localStorage.setItem(ONCE_KEY, JSON.stringify(seen.slice(-ANALYTICS.onceMax)))
    return true
  } catch {
    return false
  }
}

// Minutes (one decimal) since this browser first played; the clock starts on the first call.
export function minutesPlayed() {
  try {
    let first = Number(localStorage.getItem(FIRST_KEY))
    if (!(first > 0)) {
      first = Date.now()
      localStorage.setItem(FIRST_KEY, String(first))
    }
    return Math.round((Date.now() - first) / 6000) / 10
  } catch {
    return 0
  }
}

// A design event sent once per browser, its value the minutes since first play (unless given).
export function designOnce(id, value) {
  if (claimOnce(`d:${id}`)) design(id, Number.isFinite(value) ? value : minutesPlayed())
}

// The first of a set of events, once per browser: `key` is claimed, `id` is what is sent (e.g. the
// first landing is `funnel:first_land:own` or `:guest`, never both).
export function designFirst(key, id, value) {
  if (claimOnce(`d:${key}`)) design(id, Number.isFinite(value) ? value : minutesPlayed())
}

// A progression Start sent once per browser and area (opening on a later landing is not a new try).
export function progressionStartOnce(p1, p2, p3) {
  if (claimOnce(`p:${[p1, p2, p3].filter(Boolean).join(':')}`)) progression('start', p1, p2, p3)
}

// Progression: status start | complete | fail, then 1-3 levels (mars-1, ring1, toolBay).
export function progression(status, p1, p2, p3) {
  const s = { start: EGAProgressionStatus.Start, complete: EGAProgressionStatus.Complete, fail: EGAProgressionStatus.Fail }[status]
  if (!s || !p1) return
  const parts = [p1, p2, p3].filter(Boolean).map(part)
  send(() => GA.addProgressionEvent(s, ...parts))
}

// Money in: summed per item and sent on flush().
export function earn(itemType, itemId, amount) {
  const n = Number(amount)
  if (!(n > 0) || !ANALYTICS.itemTypes.includes(itemType) || !available() || !enabled) return
  const key = `${itemType}|${part(itemId)}`
  earned.set(key, (earned.get(key) ?? 0) + n)
}
// Money out: one event per purchase (GA takes a positive amount for a sink).
export function spend(itemType, itemId, amount) {
  const n = Number(amount)
  if (!(n > 0) || !ANALYTICS.itemTypes.includes(itemType)) return
  send(() => GA.addResourceEvent(EGAResourceFlowType.Sink, 'Money', Math.round(n), itemType, part(itemId)))
}
export function flush() {
  if (!earned.size) return
  const batch = [...earned]
  earned.clear()
  for (const [key, n] of batch) {
    const [itemType, itemId] = key.split('|')
    send(() => GA.addResourceEvent(EGAResourceFlowType.Source, 'Money', Math.round(n), itemType, itemId))
  }
}

// Ads (Boxity's): action show | rewarded | failed | clicked; type rewarded | interstitial | banner.
export function ad(action, type, placement, noAdReason) {
  const a = { show: EGAAdAction.Show, rewarded: EGAAdAction.RewardReceived, failed: EGAAdAction.FailedShow, clicked: EGAAdAction.Clicked }[action]
  const t = { rewarded: EGAAdType.RewardedVideo, interstitial: EGAAdType.Interstitial, banner: EGAAdType.Banner }[type]
  if (!a || !t) return
  const where = part(placement || 'default')
  const why = { offline: EGAAdError.Offline, nofill: EGAAdError.NoFill, error: EGAAdError.InternalError }[noAdReason]
  send(() => (a === EGAAdAction.FailedShow && why ? GA.addAdEventWithNoAdReason(a, t, 'bloxity', where, why) : GA.addAdEvent(a, t, 'bloxity', where)))
}

// --- Errors --------------------------------------------------------------------------------------
// At most ANALYTICS.maxErrors a page load, each message once.
const reported = new Set()
export function error(message, severity = 'error') {
  const text = String(message ?? '').slice(0, ANALYTICS.errorChars)
  if (!text || reported.has(text) || reported.size >= ANALYTICS.maxErrors) return
  reported.add(text)
  const s = { warning: EGAErrorSeverity.Warning, error: EGAErrorSeverity.Error, critical: EGAErrorSeverity.Critical }[severity] ?? EGAErrorSeverity.Error
  send(() => GA.addErrorEvent(s, text))
}

// Uncaught errors and rejections, from the moment this module loads.
if (typeof window !== 'undefined') {
  window.addEventListener('error', (e) => {
    // A failed script / image load has no message; keep only real script errors.
    if (!e?.message) return
    const where = e.filename ? ` @ ${e.filename.split('/').pop()}:${e.lineno}` : ''
    error(`${e.message}${where}`)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const r = e?.reason
    error(`Unhandled rejection: ${r?.message ?? r}`)
  })
}
