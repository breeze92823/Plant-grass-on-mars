// What Boxity asks of the running game (bloxity.js talks to the SDK; this connects it to the game):
// emotes, overhead chat, friend join toasts, parties, ad breaks, which screen is showing (banners),
// live events and the portal's pointer lock.
import * as THREE from 'three'
import * as bloxity from './bloxity.js'
import * as analytics from './analytics.js'
import { setMuted } from './audio.js'
import { requestLock } from './input.js'
import { mySessionId, net, onRoom, roster, sendMessage } from './net.js'

export function installPlatform({ lobby, mars, playerGroup, cutscene, animator }) {
  let paused = false
  let screen = ''
  let emoting = false
  let t = 0
  let known = null // session ids seen in the lobby room, null until its first roster
  let listT = 0 // s until the menu's player list is refreshed

  const say = (text) => (mars.active ? mars.toast(text) : lobby.hud.toast(text, '#ffcf3a'))

  // --- Ad breaks: pause and mute until it is over ---
  bloxity.onAdBreak((on) => {
    if (on) analytics.ad('show', 'interstitial', screen || 'break')
    paused = on
    setMuted(on)
    if (on) document.exitPointerLock?.()
  })

  // --- Emotes: play ours, and tell the others (both rooms) ---
  function emote(id) {
    animator()?.playEmote(id)
    sendMessage('emote', { id })
    mars.emote(id)
    emoting = !!id
  }
  bloxity.onEmote(emote)

  // --- Overhead chat ---
  bloxity.onChat((message) => {
    const target = message?.isLocalPlayer
      ? (mars.active ? null : playerGroup)
      : mars.active ? mars.groupOf(message?.userId, message?.username) : lobby.remotes.groupOf(message?.userId, message?.username)
    if (target) bloxity.chatAttach(THREE, target, message)
  })

  // --- Friends in the room, and a Boxity party that came together ---
  onRoom((room) => {
    known = null
    if (room) void bloxity.reportParty(room.roomId)
  })
  // The menu's player list: everyone else in our game room, on the station or on Mars.
  function playerList() {
    const names = []
    const players = roster()
    players?.forEach((p, id) => {
      if (id !== mySessionId()) names.push(p.username || 'Player')
    })
    bloxity.setRoomPlayers(names)
  }

  function joins() {
    const players = roster()
    if (!players?.size || !net.connected) return
    const first = !known
    known ||= new Set()
    players.forEach((p, id) => {
      if (known.has(id) || id === mySessionId() || !p.username) return
      known.add(id)
      bloxity.reportPlayer(p.username, first)
    })
  }

  // --- Live events ---
  let announced = ''
  bloxity.onGameEvents((events) => {
    const text = events.map((e) => `${e.emoji ?? ''} ${e.name}`.trim()).join(', ')
    if (text && text !== announced) say(`Live now: ${text}`)
    announced = text
  })

  // --- The portal's own pointer lock changes (its menu opening over the game) ---
  bloxity.onPointerLock((locked) => {
    if (!locked) document.exitPointerLock?.()
    else if (mars.active) requestLock()
  })

  return {
    get paused() {
      return paused
    },
    update(dt) {
      if (emoting && !animator()?.emoting) {
        // Moving ended it (the clip loads first, so give it a moment before calling it over).
        t += dt
        if (t > 0.6) emote('')
      }
      if (!emoting || animator()?.emoting) t = 0
      const next = cutscene.active ? screen : mars.active ? (mars.panelOpen ? 'panel' : 'gameplay') : lobby.busy ? 'panel' : 'lobby'
      if (next !== screen) bloxity.showScreen((screen = next))
      joins()
      listT -= dt
      if (listT <= 0) {
        listT = 1
        playerList()
      }
    },
  }
}
