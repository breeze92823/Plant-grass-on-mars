import { AUDIO } from './config.js'

// Everything you hear is synthesised with Web Audio: no files to download.
//   music    a calm generative "space greenhouse" groove: warm pad chords, a bell
//            arpeggio through a dotted-eighth echo, soft bass, brushed percussion
//            that comes and goes, and a little lead melody every few phrases
//   ambience the station hum and birds chirping in the tree (louder near it)
//   sfx      UI clicks, pad steps, joins, kicks, countdown ticks, the launch
// The context starts on the first tap / key (browsers block sound before that),
// pauses while the tab is hidden, and the music / sound toggles are remembered.

let ctx = null
let master = null
let musicBus = null
let musicSends = null // { rev, echo }: music's reverb / echo sends, muted with it
let sfxBus = null
let ambBus = null
let reverb = null
let echo = null
let noiseBuf = null
const prefs = loadPrefs()
const listeners = new Set()
// 'station' (the lobby) or 'mars': picks the music theme and the ambience bed.
let scene = 'station'
let stationAmb = null
let marsAmb = null

function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(AUDIO.storageKey) || '{}')
    return { music: raw.music !== false, sfx: raw.sfx !== false }
  } catch {
    return { music: true, sfx: true }
  }
}
function savePrefs() {
  try {
    localStorage.setItem(AUDIO.storageKey, JSON.stringify(prefs))
  } catch {
    // Storage may be blocked (private mode, sandboxed frame).
  }
}

export const audioPrefs = () => ({ ...prefs })
export function onAudioPrefs(fn) {
  listeners.add(fn)
  fn(audioPrefs())
}
// Boxity's volume sliders (0..100) on top of the game's own mix; muted while an ad plays.
const volume = { master: 1, music: 1 }
let muted = false
const musicLevel = () => (prefs.music ? AUDIO.music * volume.music : 0)
export function setVolume(kind, percent) {
  volume[kind] = Math.min(1, Math.max(0, Number(percent) / 100 || 0))
  if (master) master.gain.setTargetAtTime(AUDIO.master * volume.master, ctx.currentTime, 0.05)
  if (musicBus) musicBus.gain.setTargetAtTime(musicLevel(), ctx.currentTime, 0.1)
}
export function setMuted(on) {
  muted = on
  if (!ctx) return
  if (on) ctx.suspend()
  else if (!document.hidden) ctx.resume()
}

export function setMusicOn(on) {
  prefs.music = on
  savePrefs()
  if (musicBus) {
    musicBus.gain.setTargetAtTime(musicLevel(), ctx.currentTime, 0.3)
    musicSends.rev.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.3)
    musicSends.echo.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.3)
  }
  listeners.forEach((fn) => fn(audioPrefs()))
}
export function setSfxOn(on) {
  prefs.sfx = on
  savePrefs()
  if (sfxBus) sfxBus.gain.setTargetAtTime(on ? AUDIO.sfx : 0, ctx.currentTime, 0.05)
  if (ambBus) ambBus.gain.setTargetAtTime(on ? AUDIO.ambience : 0, ctx.currentTime, 0.3)
  listeners.forEach((fn) => fn(audioPrefs()))
}

// --- Setup ------------------------------------------------------------------------
function impulse(seconds, decay) {
  const rate = ctx.sampleRate
  const len = Math.floor(rate * seconds)
  const buf = ctx.createBuffer(2, len, rate)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay)
  }
  return buf
}

function start() {
  if (ctx) {
    if (ctx.state === 'suspended' && !document.hidden && !muted) ctx.resume()
    return
  }
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return
  ctx = new AC({ latencyHint: 'interactive' })
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -14
  comp.ratio.value = 3
  master = ctx.createGain()
  master.gain.value = AUDIO.master * volume.master
  master.connect(comp).connect(ctx.destination)

  reverb = ctx.createConvolver()
  reverb.buffer = impulse(2.8, 2.6)
  const revGain = ctx.createGain()
  revGain.gain.value = 0.32
  reverb.connect(revGain).connect(master)

  echo = ctx.createDelay(1)
  echo.delayTime.value = (60 / AUDIO.bpm) * 0.75
  const fb = ctx.createGain()
  fb.gain.value = 0.38
  const echoTone = ctx.createBiquadFilter()
  echoTone.type = 'lowpass'
  echoTone.frequency.value = 2600
  echo.connect(echoTone).connect(fb).connect(echo)
  const echoOut = ctx.createGain()
  echoOut.gain.value = 0.35
  echoTone.connect(echoOut)
  echoOut.connect(master)
  echoOut.connect(reverb)

  musicBus = ctx.createGain()
  musicBus.gain.value = 0
  musicBus.connect(master)
  musicBus.gain.setTargetAtTime(musicLevel(), ctx.currentTime + 0.2, 1.2)
  musicSends = { rev: ctx.createGain(), echo: ctx.createGain() }
  musicSends.rev.gain.value = musicSends.echo.gain.value = prefs.music ? 1 : 0
  musicSends.rev.connect(reverb)
  musicSends.echo.connect(echo)
  sfxBus = ctx.createGain()
  sfxBus.gain.value = prefs.sfx ? AUDIO.sfx : 0
  sfxBus.connect(master)
  ambBus = ctx.createGain()
  ambBus.gain.value = prefs.sfx ? AUDIO.ambience : 0
  ambBus.connect(master)
  // Post-fader reverb sends: they go quiet with their bus.
  const sfxRev = ctx.createGain()
  sfxRev.gain.value = 0.3
  sfxBus.connect(sfxRev).connect(reverb)
  const ambRev = ctx.createGain()
  ambRev.gain.value = 0.5
  ambBus.connect(ambRev).connect(reverb)

  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const nd = noiseBuf.getChannelData(0)
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1

  startAmbience()
  startMusic()
}

export function installAudio() {
  const kick = () => start()
  window.addEventListener('pointerdown', kick, { capture: true })
  window.addEventListener('keydown', kick, { capture: true })
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return
    if (document.hidden) ctx.suspend()
    else if (!muted) ctx.resume()
  })
}

// --- Building blocks ---------------------------------------------------------------------
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12)

function env(gainNode, t, attack, peak, decay, sustain = 0, release = 0.05, hold = 0) {
  const g = gainNode.gain
  g.cancelScheduledValues(t)
  g.setValueAtTime(0.0001, t)
  g.linearRampToValueAtTime(peak, t + attack)
  if (sustain > 0) {
    g.setTargetAtTime(sustain, t + attack, decay / 3)
    g.setTargetAtTime(0.0001, t + attack + hold, release / 3)
  } else {
    g.setTargetAtTime(0.0001, t + attack, decay / 3)
  }
}

function tone(type, freq, t, dur, peak, dest, { attack = 0.005, detune = 0, glideTo = 0, pan = 0 } = {}) {
  const o = ctx.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(freq, t)
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur)
  o.detune.value = detune
  const g = ctx.createGain()
  env(g, t, attack, peak, dur)
  let node = o.connect(g)
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner()
    p.pan.value = pan
    node = node.connect(p)
  }
  node.connect(dest)
  o.start(t)
  o.stop(t + dur * 2 + 0.1)
  return o
}

function noise(t, dur, peak, dest, { type = 'bandpass', freq = 2000, q = 1, attack = 0.002, sweepTo = 0 } = {}) {
  const s = ctx.createBufferSource()
  s.buffer = noiseBuf
  s.loop = true
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.setValueAtTime(freq, t)
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur)
  f.Q.value = q
  const g = ctx.createGain()
  env(g, t, attack, peak, dur)
  s.connect(f).connect(g).connect(dest)
  s.start(t, Math.random() * 1.5)
  s.stop(t + dur * 2 + 0.1)
}

// --- Music --------------------------------------------------------------------------------
// I - vi - IV - V flavoured with sevenths and ninths, in D major (bright, calm).
const PROGRESSION = [
  { root: 50, chord: [62, 66, 69, 73] }, // Dmaj7
  { root: 47, chord: [59, 62, 66, 69] }, // Bm7
  { root: 43, chord: [59, 62, 67, 71] }, // Gmaj7
  { root: 45, chord: [61, 64, 69, 71] }, // A6/9-ish
  { root: 50, chord: [62, 66, 69, 76] }, // Dadd9
  { root: 42, chord: [61, 66, 69, 73] }, // F#m7
  { root: 43, chord: [59, 62, 67, 74] }, // Gmaj9
  { root: 45, chord: [61, 64, 67, 69] }, // A7sus-ish
]
const SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81] // D major pentatonic for the lead

// Mars: a warmer, dustier groove in A minor / dorian with kalimba plucks.
const MARS_PROGRESSION = [
  { root: 45, chord: [57, 60, 64, 67] }, // Am7
  { root: 41, chord: [57, 60, 65, 69] }, // Fmaj7
  { root: 43, chord: [55, 59, 62, 67] }, // G
  { root: 38, chord: [57, 62, 65, 69] }, // Dm7
  { root: 45, chord: [57, 60, 64, 71] }, // Am9
  { root: 40, chord: [56, 59, 64, 67] }, // E7sus-ish
  { root: 41, chord: [57, 60, 64, 69] }, // Fmaj7#11-ish
  { root: 43, chord: [55, 59, 62, 66] }, // G6
]
const MARS_SCALE = [57, 60, 62, 64, 67, 69, 72, 74, 76]
const THEMES = {
  station: { bpm: AUDIO.bpm, prog: PROGRESSION, scale: SCALE },
  mars: { bpm: 88, prog: MARS_PROGRESSION, scale: MARS_SCALE },
}
const theme = () => THEMES[scene] ?? THEMES.station

let musicTimer = 0
let nextBar = 0
let bar = 0
function startMusic() {
  nextBar = ctx.currentTime + 0.4
  musicTimer = setInterval(scheduleMusic, 120)
  scheduleMusic()
}

function scheduleMusic() {
  if (!ctx || ctx.state !== 'running') return
  const beat = 60 / theme().bpm
  while (nextBar < ctx.currentTime + 0.6) {
    if (scene === 'mars') playMarsBar(nextBar, bar, beat)
    else playBar(nextBar, bar, beat)
    nextBar += beat * 4
    bar++
  }
}

function pad(t, notes, dur) {
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(700, t)
  filter.frequency.linearRampToValueAtTime(1300, t + dur * 0.5)
  filter.frequency.linearRampToValueAtTime(800, t + dur)
  filter.Q.value = 0.4
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(0.07, t + 1.2)
  g.gain.setTargetAtTime(0.0001, t + dur - 0.4, 0.5)
  filter.connect(g)
  g.connect(musicBus)
  g.connect(musicSends.rev)
  for (const n of notes) {
    for (const det of [-7, 7]) {
      const o = ctx.createOscillator()
      o.type = 'sawtooth'
      o.frequency.value = mtof(n)
      o.detune.value = det
      o.connect(filter)
      o.start(t)
      o.stop(t + dur + 1.6)
    }
  }
}

function bell(t, midi, peak = 0.08, pan = 0) {
  const f = mtof(midi)
  const car = ctx.createOscillator()
  car.type = 'sine'
  car.frequency.value = f
  const mod = ctx.createOscillator()
  mod.type = 'sine'
  mod.frequency.value = f * 3.5
  const modGain = ctx.createGain()
  modGain.gain.setValueAtTime(f * 1.2, t)
  modGain.gain.exponentialRampToValueAtTime(1, t + 0.6)
  mod.connect(modGain).connect(car.frequency)
  const g = ctx.createGain()
  env(g, t, 0.004, peak, 1.1)
  let out = car.connect(g)
  if (ctx.createStereoPanner) {
    const p = ctx.createStereoPanner()
    p.pan.value = pan
    out = out.connect(p)
  }
  out.connect(musicBus)
  out.connect(musicSends.echo)
  out.connect(musicSends.rev)
  car.start(t)
  mod.start(t)
  car.stop(t + 2.2)
  mod.stop(t + 2.2)
}

function playBar(t, n, beat) {
  const step = PROGRESSION[n % PROGRESSION.length]
  const phrase = Math.floor(n / 8)
  pad(t, step.chord, beat * 4)

  // Bass: root on 1, fifth or root on 3, soft sine with a little body.
  tone('sine', mtof(step.root - 12), t, beat * 1.6, 0.16, musicBus, { attack: 0.02 })
  tone('triangle', mtof(step.root), t, beat * 0.5, 0.025, musicBus, { attack: 0.01 })
  tone('sine', mtof(step.root - 12 + (n % 2 ? 7 : 0)), t + beat * 2, beat * 1.4, 0.13, musicBus, { attack: 0.02 })

  // Bell arpeggio in eighths; pattern varies per bar, with rests.
  const tones = [...step.chord, step.chord[0] + 12, step.chord[1] + 12]
  for (let i = 0; i < 8; i++) {
    if (Math.random() < (i % 2 ? 0.45 : 0.18)) continue
    const idx = (i * (phrase % 2 ? 3 : 2) + n) % tones.length
    bell(t + i * beat * 0.5 + (i % 2 ? beat * 0.04 : 0), tones[idx] + 12, i === 0 ? 0.075 : 0.05, ((i % 4) - 1.5) * 0.35)
  }

  // Percussion: enters on the second phrase, breathes out every fourth.
  const drums = phrase >= 1 && phrase % 4 !== 3
  if (drums) {
    for (let b = 0; b < 4; b++) {
      const bt = t + b * beat
      if (b === 0 || b === 2) tone('sine', 110, bt, 0.25, 0.2, musicBus, { glideTo: 45 }) // soft kick
      if (b === 1 || b === 3) noise(bt, 0.18, 0.05, musicBus, { type: 'bandpass', freq: 1800, q: 0.8 }) // brushed snare
      for (const off of [0.5]) noise(bt + beat * off, 0.05, 0.035, musicBus, { type: 'highpass', freq: 7000 }) // shaker
    }
  }

  // Lead: a short pentatonic phrase every other phrase, on bars 2 and 3.
  if (phrase % 2 === 1 && (n % 8 === 2 || n % 8 === 3)) {
    let note = 3 + Math.floor(Math.random() * 3)
    for (let i = 0; i < 6; i++) {
      if (Math.random() < 0.3) continue
      note = Math.max(0, Math.min(SCALE.length - 1, note + Math.floor(Math.random() * 3) - 1))
      const o = tone('triangle', mtof(SCALE[note]), t + i * beat * 0.66, beat * 0.6, 0.045, musicBus, { attack: 0.03 })
      const vib = ctx.createOscillator()
      vib.frequency.value = 5.5
      const vg = ctx.createGain()
      vg.gain.value = 6
      vib.connect(vg).connect(o.detune)
      vib.start(t + i * beat * 0.66)
      vib.stop(t + i * beat * 0.66 + beat * 1.4)
    }
  }
}

// Mars groove: pad, kalimba arpeggio through the echo, a walking bass, a soft
// kick / clap / shaker kit, and a whistly lead every other phrase.
function kalimba(t, midi, peak = 0.06, pan = 0) {
  const f = mtof(midi)
  const o = ctx.createOscillator()
  o.type = 'triangle'
  o.frequency.value = f
  const o2 = ctx.createOscillator()
  o2.type = 'sine'
  o2.frequency.value = f * 4.02
  const g = ctx.createGain()
  env(g, t, 0.002, peak, 0.55)
  const g2 = ctx.createGain()
  env(g2, t, 0.001, peak * 0.4, 0.08)
  let out = ctx.createGain()
  o.connect(g).connect(out)
  o2.connect(g2).connect(out)
  if (ctx.createStereoPanner) {
    const p = ctx.createStereoPanner()
    p.pan.value = pan
    out = out.connect(p)
  }
  out.connect(musicBus)
  out.connect(musicSends.echo)
  out.connect(musicSends.rev)
  o.start(t)
  o2.start(t)
  o.stop(t + 1.4)
  o2.stop(t + 0.4)
}

function playMarsBar(t, n, beat) {
  const step = MARS_PROGRESSION[n % MARS_PROGRESSION.length]
  const phrase = Math.floor(n / 8)
  pad(t, step.chord.map((m) => m - 12 + 12), beat * 4)
  // Walking bass: root, octave, fifth, approach.
  const bassNotes = [step.root - 12, step.root, step.root - 5, step.root - 1 - 12]
  bassNotes.forEach((m, i) => {
    if (i === 3 && Math.random() < 0.4) return
    tone('sine', mtof(m), t + i * beat, beat * 0.85, 0.15, musicBus, { attack: 0.015 })
    tone('triangle', mtof(m + 12), t + i * beat, beat * 0.25, 0.02, musicBus, { attack: 0.01 })
  })
  // Kalimba sixteenth-ish arpeggio with gaps.
  const tones = [...step.chord, step.chord[0] + 12, step.chord[2] + 12]
  for (let i = 0; i < 8; i++) {
    if (Math.random() < (i % 2 ? 0.4 : 0.12)) continue
    const idx = (i * (phrase % 2 ? 2 : 3) + n) % tones.length
    kalimba(t + i * beat * 0.5 + (i % 2 ? beat * 0.06 : 0), tones[idx] + 12, i === 0 ? 0.07 : 0.05, ((i % 4) - 1.5) * 0.4)
  }
  const drums = phrase % 4 !== 3
  if (drums) {
    for (let b = 0; b < 4; b++) {
      const bt = t + b * beat
      if (b === 0 || b === 2 || (b === 3 && n % 2)) tone('sine', 120, bt + (b === 3 ? beat * 0.5 : 0), 0.28, 0.24, musicBus, { glideTo: 42 })
      if (b === 1 || b === 3) {
        noise(bt, 0.12, 0.07, musicBus, { type: 'bandpass', freq: 1500, q: 1.2 })
        noise(bt + 0.012, 0.1, 0.05, musicBus, { type: 'bandpass', freq: 2300, q: 1.5 })
      }
      for (const off of [0.25, 0.5, 0.75]) noise(bt + beat * off, 0.04, off === 0.5 ? 0.035 : 0.018, musicBus, { type: 'highpass', freq: 7500 })
    }
  }
  if (phrase % 2 === 1 && (n % 8 === 1 || n % 8 === 5)) {
    let note = 4
    for (let i = 0; i < 7; i++) {
      if (Math.random() < 0.28) continue
      note = Math.max(0, Math.min(MARS_SCALE.length - 1, note + Math.floor(Math.random() * 3) - 1))
      const st = t + i * beat * 0.5
      const o = tone('sine', mtof(MARS_SCALE[note] + 12), st, beat * 0.55, 0.04, musicBus, { attack: 0.04 })
      const vib = ctx.createOscillator()
      vib.frequency.value = 5
      const vg = ctx.createGain()
      vg.gain.value = 9
      vib.connect(vg).connect(o.detune)
      vib.start(st)
      vib.stop(st + beat * 1.2)
    }
  }
}

// Fades the music under a big moment (launch), then back.
export function duckMusic(seconds = 3) {
  if (!ctx || !prefs.music) return
  const t = ctx.currentTime
  musicBus.gain.setTargetAtTime(AUDIO.music * 0.25, t, 0.15)
  musicBus.gain.setTargetAtTime(AUDIO.music, t + seconds, 0.8)
}

// --- Ambience -------------------------------------------------------------------------------
let birdGain = null
let birdTimer = 0
function startAmbience() {
  stationAmb = ctx.createGain()
  stationAmb.gain.value = scene === 'station' ? 1 : 0
  stationAmb.connect(ambBus)
  marsAmb = ctx.createGain()
  marsAmb.gain.value = scene === 'mars' ? 1 : 0
  marsAmb.connect(ambBus)
  startWind()
  // Station hum: two low sines beating slowly + filtered air.
  const hum = ctx.createGain()
  hum.gain.value = 0.05
  hum.connect(stationAmb)
  for (const f of [55, 55.4, 110.2]) {
    const o = ctx.createOscillator()
    o.frequency.value = f
    o.connect(hum)
    o.start()
  }
  const air = ctx.createBufferSource()
  air.buffer = noiseBuf
  air.loop = true
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 380
  const airGain = ctx.createGain()
  airGain.gain.value = 0.05
  air.connect(lp).connect(airGain).connect(stationAmb)
  air.start()

  birdGain = ctx.createGain()
  birdGain.gain.value = 0
  birdGain.connect(stationAmb)
  birdTimer = setInterval(() => {
    if (!ctx || ctx.state !== 'running' || scene !== 'station' || Math.random() < 0.35) return
    chirp(ctx.currentTime + Math.random() * 0.5)
  }, 1700)
}

function chirp(t) {
  const base = 2600 + Math.random() * 1800
  const notes = 2 + Math.floor(Math.random() * 4)
  const pan = Math.random() * 1.6 - 0.8
  for (let i = 0; i < notes; i++) {
    const s = t + i * (0.07 + Math.random() * 0.05)
    tone('sine', base * (1 + Math.random() * 0.2), s, 0.08, 0.12, birdGain, { glideTo: base * (Math.random() < 0.5 ? 1.5 : 0.75), pan })
  }
}

// 0..1: how close the listener is to the tree (birds get louder).
export function setTreeProximity(k) {
  if (birdGain) birdGain.gain.setTargetAtTime(0.15 + k * 0.85, ctx.currentTime, 0.4)
}

// --- Mars: wind bed, pour loops ---------------------------------------------------------------------
let windGain = null
function startWind() {
  const src = ctx.createBufferSource()
  src.buffer = noiseBuf
  src.loop = true
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = 420
  bp.Q.value = 0.6
  const lfo = ctx.createOscillator()
  lfo.frequency.value = 0.07
  const lfoGain = ctx.createGain()
  lfoGain.gain.value = 260
  lfo.connect(lfoGain).connect(bp.frequency)
  windGain = ctx.createGain()
  windGain.gain.value = 0.12
  const gust = ctx.createOscillator()
  gust.frequency.value = 0.11
  const gustGain = ctx.createGain()
  gustGain.gain.value = 0.06
  gust.connect(gustGain).connect(windGain.gain)
  src.connect(bp).connect(windGain).connect(marsAmb)
  const low = ctx.createBufferSource()
  low.buffer = noiseBuf
  low.loop = true
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 140
  const lowGain = ctx.createGain()
  lowGain.gain.value = 0.14
  low.connect(lp).connect(lowGain).connect(marsAmb)
  src.start()
  low.start(0, 0.7)
  lfo.start()
  gust.start()
}

// Switches the music theme and the ambience bed ('station' | 'mars').
export function setAudioScene(name) {
  if (scene === name) return
  scene = name
  if (!ctx) return
  const t = ctx.currentTime
  stationAmb?.gain.setTargetAtTime(name === 'station' ? 1 : 0, t, 0.6)
  marsAmb?.gain.setTargetAtTime(name === 'mars' ? 1 : 0, t, 0.6)
  echo.delayTime.setTargetAtTime((60 / theme().bpm) * 0.75, t, 0.1)
  musicBus.gain.setTargetAtTime(0.0001, t, 0.2)
  if (prefs.music) musicBus.gain.setTargetAtTime(AUDIO.music, t + 0.9, 0.8)
  nextBar = Math.max(nextBar, t + 0.9)
  bar = 0
}

// Continuous pour sounds: kind 'soil' | 'water' | null, level 0..1 (fades in/out).
const loops = {}
let grainTimer = 0
function makeLoop(kind) {
  const src = ctx.createBufferSource()
  src.buffer = noiseBuf
  src.loop = true
  const f = ctx.createBiquadFilter()
  const f2 = ctx.createBiquadFilter()
  if (kind === 'soil') {
    f.type = 'bandpass'
    f.frequency.value = 900
    f.Q.value = 0.7
    f2.type = 'lowshelf'
    f2.frequency.value = 300
    f2.gain.value = 6
  } else {
    f.type = 'bandpass'
    f.frequency.value = 2600
    f.Q.value = 0.5
    f2.type = 'highshelf'
    f2.frequency.value = 5000
    f2.gain.value = -6
  }
  const g = ctx.createGain()
  g.gain.value = 0
  const am = ctx.createOscillator()
  am.frequency.value = kind === 'soil' ? 13 : 7
  const amg = ctx.createGain()
  amg.gain.value = 0
  am.connect(amg).connect(g.gain)
  src.connect(f).connect(f2).connect(g).connect(sfxBus)
  src.start()
  am.start()
  return { g, amg, f, level: 0 }
}
export function setPourSound(kind, level = 1) {
  if (!ctx || ctx.state !== 'running') return
  for (const k of ['soil', 'water']) {
    const on = k === kind && prefs.sfx
    if (!loops[k] && !on) continue
    loops[k] ||= makeLoop(k)
    const L = loops[k]
    const target = on ? (k === 'soil' ? 0.22 : 0.16) * level : 0
    if (Math.abs(L.level - target) > 0.001) {
      L.g.gain.setTargetAtTime(target, ctx.currentTime, 0.06)
      L.amg.gain.setTargetAtTime(target * 0.35, ctx.currentTime, 0.06)
      L.level = target
    }
  }
  // Granular extras: pebble ticks for soil, bubbly blips for water.
  if (kind && prefs.sfx) {
    grainTimer += 1
    const t = ctx.currentTime
    if (kind === 'soil' && Math.random() < 0.45) {
      noise(t + Math.random() * 0.03, 0.02, 0.05 + Math.random() * 0.05, sfxBus, { type: 'bandpass', freq: 1800 + Math.random() * 2600, q: 6 })
    } else if (kind === 'water' && Math.random() < 0.18) {
      const f0 = 500 + Math.random() * 700
      tone('sine', f0, t, 0.06, 0.03, sfxBus, { glideTo: f0 * 1.8 })
    }
  }
}

// --- Sound effects ---------------------------------------------------------------------------
const ready = () => ctx && ctx.state === 'running' && prefs.sfx

export const sfx = {
  // --- Mars ---
  refill(kind) {
    if (!ready()) return
    const t = ctx.currentTime
    if (kind === 'soil') {
      noise(t, 0.9, 0.22, sfxBus, { type: 'lowpass', freq: 500, sweepTo: 1400, attack: 0.05 })
      for (let i = 0; i < 9; i++) noise(t + i * 0.08 + Math.random() * 0.04, 0.03, 0.08, sfxBus, { type: 'bandpass', freq: 900 + Math.random() * 1500, q: 5 })
    } else {
      noise(t, 0.9, 0.14, sfxBus, { type: 'bandpass', freq: 900, q: 0.8, sweepTo: 2600, attack: 0.05 })
      for (let i = 0; i < 7; i++) {
        const f0 = 300 + i * 80 + Math.random() * 60
        tone('sine', f0, t + i * 0.11, 0.08, 0.06, sfxBus, { glideTo: f0 * 1.7 })
      }
    }
    tone('sine', mtof(72), t + 0.95, 0.2, 0.12, sfxBus)
    tone('sine', mtof(79), t + 1.03, 0.3, 0.12, sfxBus)
  },
  equip() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 0.12, 0.08, sfxBus, { type: 'bandpass', freq: 1200, q: 1, sweepTo: 3000 })
    tone('triangle', 420, t + 0.05, 0.06, 0.1, sfxBus, { glideTo: 640 })
  },
  empty() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('square', 220, t, 0.1, 0.05, sfxBus, { glideTo: 160 })
    tone('square', 180, t + 0.12, 0.14, 0.05, sfxBus, { glideTo: 120 })
  },
  deny() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sawtooth', 160, t, 0.16, 0.06, sfxBus, { glideTo: 110 })
  },
  coin(n = 1) {
    if (!ready()) return
    const t = ctx.currentTime
    for (let i = 0; i < Math.min(5, n); i++) {
      bellSfx(t + i * 0.07, 88 + (i % 2) * 5, 0.09)
      bellSfx(t + i * 0.07 + 0.035, 95, 0.05)
    }
  },
  squareFilled() {
    if (!ready()) return
    const t = ctx.currentTime
    ;[72, 76, 79, 84].forEach((m, i) => bellSfx(t + i * 0.07, m, 0.12))
    noise(t, 0.5, 0.08, sfxBus, { type: 'bandpass', freq: 600, q: 0.6, sweepTo: 3000 })
    sfx.coin(3)
  },
  grow() {
    if (!ready()) return
    const t = ctx.currentTime
    ;[69, 72, 76, 81, 84, 88].forEach((m, i) => bellSfx(t + i * 0.06, m, 0.06))
  },
  areaGrown() {
    if (!ready()) return
    const t = ctx.currentTime
    const chord = [60, 64, 67, 72, 76, 79, 84]
    chord.forEach((m, i) => bellSfx(t + i * 0.08, m + 12, 0.11))
    ;[48, 55, 60].forEach((m) => tone('triangle', mtof(m), t + 0.5, 1.2, 0.08, sfxBus, { attack: 0.05 }))
    noise(t + 0.4, 1.2, 0.12, sfxBus, { type: 'bandpass', freq: 400, q: 0.5, sweepTo: 5000, attack: 0.2 })
    tone('sine', 80, t + 0.5, 0.6, 0.3, sfxBus, { glideTo: 40 })
    sfx.coin(5)
  },
  buy() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 0.05, 0.12, sfxBus, { type: 'highpass', freq: 3000 })
    tone('square', 1200, t + 0.04, 0.05, 0.05, sfxBus)
    ;[84, 88, 91, 96].forEach((m, i) => bellSfx(t + 0.08 + i * 0.06, m, 0.1))
  },
  door() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 0.9, 0.12, sfxBus, { type: 'bandpass', freq: 300, q: 2, sweepTo: 900, attack: 0.05 })
    tone('sawtooth', 70, t, 0.8, 0.04, sfxBus, { glideTo: 110 })
    tone('sine', 60, t + 0.85, 0.2, 0.2, sfxBus, { glideTo: 40 })
  },
  rise() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 1.4, 0.25, sfxBus, { type: 'lowpass', freq: 160, sweepTo: 900, attack: 0.2 })
    tone('sine', 50, t, 1.4, 0.3, sfxBus, { glideTo: 90, attack: 0.2 })
    ;[67, 72, 76, 79].forEach((m, i) => bellSfx(t + 1.1 + i * 0.07, m + 12, 0.08))
  },
  sand() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 0.06, 0.05, sfxBus, { type: 'lowpass', freq: 900 + Math.random() * 500 })
    noise(t + 0.01, 0.03, 0.025, sfxBus, { type: 'bandpass', freq: 3500 + Math.random() * 1500, q: 2 })
  },
  click() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('triangle', 880, t, 0.06, 0.18, sfxBus, { glideTo: 1250 })
    noise(t, 0.02, 0.06, sfxBus, { type: 'highpass', freq: 4000 })
  },
  select() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', mtof(76), t, 0.12, 0.2, sfxBus)
    tone('sine', mtof(81), t + 0.07, 0.2, 0.2, sfxBus)
    tone('triangle', mtof(88), t + 0.07, 0.15, 0.04, sfxBus)
  },
  open() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 0.35, 0.12, sfxBus, { type: 'bandpass', freq: 500, q: 1.5, sweepTo: 3200, attack: 0.05 })
    ;[69, 74, 78, 81].forEach((m, i) => bellSfx(t + 0.05 + i * 0.06, m + 12, 0.09))
  },
  close() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 0.25, 0.08, sfxBus, { type: 'bandpass', freq: 2600, q: 1.5, sweepTo: 500 })
    tone('sine', mtof(74), t, 0.12, 0.12, sfxBus, { glideTo: mtof(67) })
  },
  padStep() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', 140, t, 0.2, 0.3, sfxBus, { glideTo: 70 })
    ;[62, 66, 69, 74, 78].forEach((m, i) => bellSfx(t + i * 0.05, m + 12, 0.08))
  },
  join() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', 520, t, 0.08, 0.25, sfxBus, { glideTo: 900 })
    bellSfx(t + 0.08, 81, 0.12)
    bellSfx(t + 0.16, 86, 0.1)
  },
  leave() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', 700, t, 0.18, 0.2, sfxBus, { glideTo: 300 })
  },
  kick() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('square', 160, t, 0.15, 0.08, sfxBus, { glideTo: 60 })
    noise(t, 0.12, 0.15, sfxBus, { type: 'lowpass', freq: 900 })
  },
  tick(final = false) {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', final ? 1320 : 990, t, 0.09, 0.22, sfxBus)
    noise(t, 0.03, 0.08, sfxBus, { type: 'bandpass', freq: 3000, q: 4 })
  },
  launch() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 2.6, 0.5, sfxBus, { type: 'lowpass', freq: 200, sweepTo: 2400, attack: 0.3 })
    tone('sawtooth', 80, t, 2.4, 0.08, sfxBus, { glideTo: 900, attack: 0.4 })
    tone('sine', 60, t, 1.8, 0.35, sfxBus, { glideTo: 30 })
    ;[62, 66, 69, 74, 78, 81, 86].forEach((m, i) => bellSfx(t + 0.6 + i * 0.07, m + 12, 0.07))
  },
  whoosh() {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, 0.9, 0.25, sfxBus, { type: 'bandpass', freq: 300, q: 0.8, sweepTo: 4000, attack: 0.2 })
  },
  arrive() {
    if (!ready()) return
    const t = ctx.currentTime
    ;[86, 81, 78, 74].forEach((m, i) => bellSfx(t + i * 0.06, m, 0.05))
  },
  // --- Intro cutscene (cutscene/intro.js) ---
  cutRumble(seconds = 4, peak = 0.22) {
    if (!ready()) return
    const t = ctx.currentTime
    noise(t, seconds, peak, sfxBus, { type: 'lowpass', freq: 160, sweepTo: 420, attack: 0.4 })
    tone('sawtooth', 48, t, seconds, 0.03, sfxBus, { glideTo: 56, attack: 0.5 })
  },
  cutBoom(far = 0) {
    if (!ready()) return
    const t = ctx.currentTime
    const k = 1 - far * 0.6
    noise(t, 1.6, 0.5 * k, sfxBus, { type: 'lowpass', freq: 900 - far * 500, sweepTo: 80, attack: 0.005 })
    tone('sine', 70, t, 1.2, 0.45 * k, sfxBus, { glideTo: 28 })
    noise(t + 0.05, 0.4, 0.12 * k, sfxBus, { type: 'bandpass', freq: 2400, q: 0.7, sweepTo: 600 })
  },
  cutThud() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', 90, t, 0.7, 0.4, sfxBus, { glideTo: 35 })
    noise(t, 1.8, 0.2, sfxBus, { type: 'lowpass', freq: 700, sweepTo: 150, attack: 0.01 })
  },
  cutSting() {
    if (!ready()) return
    const t = ctx.currentTime
    ;[48, 55, 60, 64, 67].forEach((m) => tone('triangle', mtof(m), t, 3.2, 0.05, sfxBus, { attack: 0.4 }))
    ;[72, 76, 79, 84, 88].forEach((m, i) => bellSfx(t + 0.3 + i * 0.12, m, 0.08))
  },
  pop() {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', 600, t, 0.07, 0.18, sfxBus, { glideTo: 1100 })
  },
  jump() {
    if (!ready()) return
    noise(ctx.currentTime, 0.14, 0.07, sfxBus, { type: 'bandpass', freq: 700, q: 1, sweepTo: 1800 })
  },
  land(hard = 0) {
    if (!ready()) return
    const t = ctx.currentTime
    tone('sine', 120, t, 0.1, 0.12 + hard * 0.18, sfxBus, { glideTo: 55 })
    noise(t, 0.06, 0.05 + hard * 0.06, sfxBus, { type: 'lowpass', freq: 600 })
  },
  step(grass) {
    if (!ready()) return
    const t = ctx.currentTime
    if (grass) noise(t, 0.07, 0.05, sfxBus, { type: 'bandpass', freq: 2400 + Math.random() * 800, q: 0.7 })
    else {
      noise(t, 0.035, 0.05, sfxBus, { type: 'bandpass', freq: 1300 + Math.random() * 400, q: 2 })
      tone('sine', 190 + Math.random() * 30, t, 0.04, 0.035, sfxBus)
    }
  },
}

function bellSfx(t, midi, peak) {
  const f = mtof(midi)
  const o = ctx.createOscillator()
  o.type = 'sine'
  o.frequency.value = f
  const o2 = ctx.createOscillator()
  o2.type = 'sine'
  o2.frequency.value = f * 2.01
  const g = ctx.createGain()
  env(g, t, 0.003, peak, 0.5)
  const g2 = ctx.createGain()
  g2.gain.value = 0.3
  o.connect(g)
  o2.connect(g2).connect(g)
  g.connect(sfxBus)
  o.start(t)
  o2.start(t)
  o.stop(t + 1.2)
  o2.stop(t + 1.2)
}

export function stopAudio() {
  clearInterval(musicTimer)
  clearInterval(birdTimer)
  ctx?.close()
}
