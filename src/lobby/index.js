import { Quaternion, Vector3 } from 'three'
import { INTRO, MARS_LIST, PAD_COLORS, PARTY, SPACE, SPAWN, STATION } from '../config.js'
import * as bloxity from '../bloxity.js'
import * as analytics from '../analytics.js'
import { inputState } from '../input.js'
import { player, resetPlayer, setFrozen } from '../player.js'
import { syncYawToPlayer } from '../camera.js'
import { label } from '../propkit.js'
import { duckMusic, installAudio, onAudioPrefs, audioPrefs, setMusicOn, setSfxOn, setTreeProximity, sfx } from '../audio.js'
import { createHud } from '../ui/hud.js'
import { createRewards } from '../ui/rewards.js'
import { buildStation } from './station.js'
import { createPads } from './pads.js'
import { createPartyLink } from './partyLink.js'
import { createRemotes } from './remotes.js'
import { identity, othersInRoom } from '../net.js'
import { loadLocalPlayer, planetSummary } from '../mars/state.js'
import { marsOpen } from '../mars/economy.js'
import { isNewPlayer } from '../cutscene/intro.js'
import { createSpace, paintMars } from './space.js'
import { createFx } from './fx.js'
import { clamp01, easeInOut, polar, rand } from './geo.js'

// The Greenhouse Station lobby. Owns the scene dressing (station, pads, space,
// particles), the party rules, the HUD and the sound, and links
// them to the local player:
//  - step on a free pad: you lead it, Pick a Mars opens (30 s to choose, X cancels)
//  - LAUNCH: the pad opens for guests (players join; Kick sends one away)
//  - full, or the wait runs out: "Launching in 7 s", then the launch cutscene
//  - step on someone else's open pad to join; step off it to leave
// Party rules: party.js offline, the server's whenever connected (netParty.js;
// partyLink.js switches). Other players: remotes.js. Drawing: station/pads/space/fx. Talking: hud + audio.
const BANNER = 'Step onto a launch pad to start a Mars: you lead its party'

export function createLobby({ scene, lighting, preset, playerGroup, onLaunch, onArrive }) {
  lighting.setMoods({ day: SPACE.mood, night: SPACE.mood })

  const station = buildStation(scene, preset)
  const pads = createPads(scene, preset, station.grass.color)
  const space = createSpace(scene, preset)
  const fx = createFx(scene, preset)
  const me = { id: 'me', name: 'Player', handle: 'player', isPlayer: true }
  let launchToasted = false // the "Launching..." toast of this countdown went up
  const party = createPartyLink(pads.pads.length, me, { busy: () => !!launchSeq })
  const remotes = createRemotes(scene, { leads: (id) => party.online && party.leadsOnline(id) })

  installAudio()
  function refreshName() {
    me.name = identity().username
    const u = bloxity.authState.user || bloxity.authState.guest
    me.handle = u?.username || u?.name || me.name
    for (let i = 0; i < party.pads.length; i++) refreshPad(i)
  }

  // --- HUD -------------------------------------------------------------------------
  const marsArt = MARS_LIST.map((m) => paintMars(512, 256, m.seed, m.hue).toDataURL('image/jpeg', 0.85))
  const hud = createHud({
    marsArt,
    onPick(i) {
      if (!hud.pickOpen) return
      if (marsInfo()[i]?.locked) {
        sfx.deny?.()
        hud.toast(`${MARS_LIST[i].name} opens once your Mars 1 is Blue Mars`, PAD_COLORS.launching)
        return
      }
      hud.selectMars(i)
      sfx.select()
    },
    onLaunch: confirmPick,
    onLaunchNow() {
      const i = party.padOf(me)
      if (i < 0 || !party.isLeader(me) || party.pads[i].state !== 'open') return
      sfx.select()
      party.launchNow(i)
      analytics.design('lobby:launch_now')
    },
    onClosePick() {
      const i = party.padOf(me)
      sfx.close()
      hud.closePick()
      if (i >= 0) {
        stepOff = i
        party.cancel(i)
      }
    },
    onLeave() {
      const i = party.padOf(me)
      if (i < 0) return
      sfx.close()
      stepOff = i
      const leading = party.isLeader(me)
      party.leave(me)
      hud.toast(leading ? 'You closed your party' : 'You left the party', '#9aa3c6')
    },
    onKick(id) {
      const i = party.padOf(me)
      if (i >= 0 && party.isLeader(me)) party.kick(i, id)
    },
    onMusic: () => {
      setMusicOn(!audioPrefs().music)
      sfx.click()
    },
    onSound: () => {
      setSfxOn(!audioPrefs().sfx)
      sfx.click()
    },
  })
  onAudioPrefs((p) => hud.setAudio(p))
  // Daily reward, spin wheel and leaderboards (online only).
  const rewards = createRewards(hud)
  bloxity.onReservedAreas((areas) => hud.setReserved(areas))

  // Each card: our planet's progress (this browser's copy) and whether it is open to us (the New
  // World: Mars 2 and 3 wait for a Blue Mars 1).
  function marsInfo() {
    const blue = loadLocalPlayer()?.blue ?? []
    return MARS_LIST.map((m) => {
      const p = planetSummary(m.id)
      const locked = !marsOpen(m.id, blue)
      return { locked, sub: locked ? 'Opens with a Blue Mars 1' : p?.blue ? 'Blue Mars!' : p && p.pct > 0 ? `${p.pct < 10 ? p.pct.toFixed(1) : Math.floor(p.pct)}% terraformed, Ring ${p.ring}` : m.sub }
    })
  }
  function confirmPick() {
    const i = party.padOf(me)
    if (!hud.pickOpen || i < 0 || !party.isLeader(me)) return
    const mars = hud.selectedMars
    if (marsInfo()[mars]?.locked) return
    hud.closePick()
    // A new player's first trip goes at once: no waiting for guests (they can join a party later).
    const first = isNewPlayer()
    if (party.confirm(i, mars, { now: first })) {
      sfx.whoosh()
      sfx.select()
      const pad = pads.pads[i]
      fx.shockwave(pad.x, 0.25, pad.z, PAD_COLORS.open, 2, 9, 0.9)
      fx.burst(pad.x, 0.6, pad.z, { count: 50, colors: [PAD_COLORS.open, '#ffffff', '#9fe6ff'], speed: 6, up: 7, life: 1.4, size: 1.1 })
      const solo = !party.online || othersInRoom() === 0
      hud.toast(`${MARS_LIST[mars].name} picked! ${solo || first ? 'Get ready...' : 'Waiting for guests... or LAUNCH NOW'}`, PAD_COLORS.open)
    }
  }

  // --- Leader tag over the player --------------------------------------------------------
  const myLeaderTag = label('LEADER', 0.5, { color: '#ffcf3a', outline: '#3a2600', outlineWidth: 14 })
  myLeaderTag.position.y = 2.7
  myLeaderTag.visible = false
  playerGroup.add(myLeaderTag)

  // --- Views ------------------------------------------------------------------------------
  function refreshPad(i) {
    const p = party.pads[i]
    pads.setView(i, {
      state: p.state,
      count: p.members.length,
      leader: p.members[0]?.name ?? '',
      mars: party.marsName(i),
      countdown: Math.max(0, Math.ceil(p.timer)),
    })
  }

  function refreshHud() {
    const i = party.padOf(me)
    const p = i >= 0 ? party.pads[i] : null
    const leading = p && party.isLeader(me)
    myLeaderTag.visible = !!leading
    if (p?.state !== 'launching') launchToasted = false
    hud.setBanner(!p && !launchSeq ? BANNER : null)
    if (p && !(leading && p.state === 'reserved')) {
      const secs = Math.max(0, Math.ceil(p.timer))
      const status = p.state === 'launching' ? `Launching in ${secs} s` : p.state === 'reserved' ? 'Leader is picking a Mars' : 'Waiting for guests'
      hud.setParty({ members: p.members, status, hot: p.state === 'launching', isLeader: leading, selfId: me.id, canLaunch: leading && p.state === 'open' })
    } else hud.setParty(null)
    if (p && hud.pickOpen) hud.setCrew(p.members)
  }

  // --- Party events -------------------------------------------------------------------------
  const mine = (pad) => party.padOf(me) === pad
  party.on('change', (i) => {
    refreshPad(i)
    refreshHud()
  })
  party.on('joined', ({ pad, member }) => {
    const pp = pads.pads[pad]
    if (member === me) return
    const seat = pads.seat(pad, Math.max(0, party.pads[pad].members.indexOf(member)))
    fx.burst(seat.x, 0.5, seat.z, { count: 18, colors: [PAD_COLORS[party.pads[pad].state] ?? '#fff', '#ffffff'], speed: 3, up: 5, life: 0.9, size: 0.8 })
    if (mine(pad)) {
      sfx.join()
      hud.toast(`${member.name} joined your party`, PAD_COLORS.open)
      fx.shockwave(pp.x, 0.25, pp.z, PAD_COLORS.open, 1.5, 5, 0.6)
    }
  })
  party.on('left', ({ pad, member }) => {
    if (mine(pad) && member !== me) {
      sfx.leave()
      hud.toast(`${member.name} left the party`, '#9aa3c6')
    }
  })
  party.on('kicked', ({ pad, member }) => {
    if (member === me) {
      sfx.kick()
      hud.toast('You were removed from the party', '#ff6b6f')
      stepOff = pad
    } else if (mine(pad)) {
      sfx.kick()
      hud.toast(`Kicked ${member.name}`, '#ff6b6f')
    }
  })
  party.on('countdown', ({ pad, seconds, state }) => {
    refreshPad(pad)
    if (!mine(pad)) return
    refreshHud()
    if (state === 'reserved' && party.isLeader(me)) hud.setPickTimer(seconds)
    if (state === 'launching' && seconds > 0) {
      sfx.tick(seconds <= 3)
      if (!launchToasted && (launchToasted = true)) hud.toast(party.pads[pad].members.length >= PARTY.maxSize ? 'Party full! Launching...' : party.pads[pad].members.length > 1 ? 'Launching with your crew...' : 'Launching...', PAD_COLORS.launching)
    }
  })
  party.on('disbanded', ({ pad, members, reason }) => {
    if (!members.includes(me)) return
    hud.closePick()
    stepOff = pad
    if (reason === 'timeout') hud.toast("Time's up! Step on a pad to try again", PAD_COLORS.reserved)
    else if (reason === 'leader' && members[0] !== me) hud.toast(`${members[0].name} closed the party`, '#9aa3c6')
    refreshHud()
  })
  party.on('launch', ({ pad, members, mars, trip = '' }) => {
    const pp = pads.pads[pad]
    fx.beam(pp.x, pp.z, PAD_COLORS.launching, STATION.padRadius * 0.9, 2.8)
    fx.shockwave(pp.x, 0.25, pp.z, PAD_COLORS.launching, 2, 14, 1.2)
    fx.burst(pp.x, 0.5, pp.z, { count: 120, colors: [PAD_COLORS.launching, '#ffd36b', '#ffffff', '#ff7a3a'], speed: 9, up: 12, life: 2, size: 1.3, gravity: -4, radius: 2 })
    // trip: the server's Mars room for this party ('' = none: the player goes on their own).
    if (members.includes(me)) startLaunch(mars, members.length, trip, members[0] === me)
    else sfx.whoosh()
    if (party.online) remotes.launch(members.map((m) => m.id))
  })
  // The server turned a request down (someone got there first, the party filled, a kick...).
  party.on('refused', ({ action, pad, reason }) => {
    if (action !== 'reserve' && action !== 'join') return
    if (action === 'reserve') hud.closePick()
    if (pad >= 0) stepOff = pad // step off and back on to try again
    const why = {
      kicked: "You can't rejoin this party yet",
      full: 'This party is full',
      launching: 'This party is launching',
      taken: action === 'reserve' ? 'Someone got to that pad first' : 'That party just closed',
    }[reason]
    if (why) hud.toast(why, '#ff9f5a')
    refreshHud()
  })
  // The server came or went: a party we could not carry over is closed.
  party.on('switched', ({ pad, kept }) => {
    if (pad >= 0 && !kept) {
      hud.closePick()
      stepOff = pad
      hud.toast('Your party was closed', '#9aa3c6')
    }
    refreshHud()
  })

  // --- Player on the pads ----------------------------------------------------------------------
  let stepOff = -1 // pad the player must leave before it reacts to them again
  let lastWarn = -1
  function playerPads() {
    const onPad = pads.padAt(player.position.x, player.position.z, player.position.y)
    if (stepOff >= 0 && onPad !== stepOff) stepOff = -1
    if (lastWarn >= 0 && onPad !== lastWarn) lastWarn = -1
    const myPad = party.padOf(me)
    // Guests leave by stepping off; the leader may wander.
    if (myPad >= 0 && !party.isLeader(me) && onPad !== myPad && !launchSeq) {
      party.leave(me)
      sfx.leave()
      hud.toast('You left the party', '#9aa3c6')
      return
    }
    if (onPad < 0 || onPad === stepOff || myPad >= 0 || launchSeq || intro.active) return
    const p = party.pads[onPad]
    const pp = pads.pads[onPad]
    if (p.state === 'free') {
      party.reserve(onPad, me)
      analytics.designOnce('funnel:first_pad') // stepped on a free pad: Pick a Mars opens
      stepOff = onPad
      sfx.padStep()
      sfx.open()
      fx.burst(pp.x, 0.5, pp.z, { count: 60, colors: [PAD_COLORS.reserved, '#ffffff', '#fff1a0'], speed: 5, up: 8, life: 1.3, size: 1, radius: 1.5 })
      fx.shockwave(pp.x, 0.25, pp.z, PAD_COLORS.reserved, 2, 8, 0.8)
      rewards.close()
      hud.setMarsInfo(marsInfo())
      hud.openPick(0)
      hud.setPickTimer(PARTY.pickSeconds)
      refreshHud()
    } else if (party.canJoin(onPad, me)) {
      party.join(onPad, me)
      analytics.designOnce('team:first_join') // joined someone else's party
      sfx.padStep()
      sfx.join()
      fx.burst(player.position.x, 0.5, player.position.z, { count: 40, colors: [PAD_COLORS.open, '#ffffff'], speed: 4, up: 7, life: 1.1, size: 0.9 })
      hud.toast(`You joined ${p.members[0].name}'s party`, PAD_COLORS.open)
    } else if (lastWarn !== onPad) {
      lastWarn = onPad
      const why = p.kicked.get(me.id) > 0 ? "You can't rejoin this party yet" : p.state === 'launching' ? 'This party is launching' : 'This party is full'
      hud.toast(why, '#ff9f5a')
    }
  }

  // --- Footsteps, jump, landing ------------------------------------------------------------------
  let stride = 0
  let wasGrounded = true
  let lastVy = 0
  function feet(dt) {
    const speed = Math.hypot(player.velocity.x, player.velocity.z)
    const onGrass = pads.padAt(player.position.x, player.position.z, player.position.y) >= 0 || (player.position.y > 0.5 && Math.hypot(player.position.x, player.position.z) < STATION.planterRadius)
    if (player.grounded && speed > 1) {
      stride += speed * dt
      const every = speed > 10 ? 2.4 : 1.8
      if (stride > every) {
        stride = 0
        sfx.step(onGrass)
      }
    }
    if (wasGrounded && !player.grounded && player.velocity.y > 2) sfx.jump()
    if (!wasGrounded && player.grounded) {
      const hard = clamp01(-lastVy / 16)
      sfx.land(hard)
      if (hard > 0.3) fx.burst(player.position.x, 0.1, player.position.z, { count: 10, colors: [onGrass ? '#b9f08a' : '#ffffff'], speed: 3, up: 1.5, life: 0.5, size: 0.6, gravity: -2 })
    }
    wasGrounded = player.grounded
    lastVy = player.velocity.y
  }

  // --- Intro swoop --------------------------------------------------------------------------------
  const intro = { active: false, t: 0, done: false }
  const introFrom = new Vector3()
  const introLook = new Vector3(0, 3, 0)
  const qFrom = new Quaternion()
  const qTo = new Quaternion()
  const posTo = new Vector3()
  function introCamera(camera, dt) {
    if (!intro.active) return
    // Any movement skips ahead.
    if (inputState.move.x || inputState.move.z) intro.t = Math.max(intro.t, INTRO.seconds - 0.6)
    intro.t += dt
    const k = easeInOut(clamp01(intro.t / INTRO.seconds))
    const sweep = (1 - k) * 70
    const start = polar(INTRO.startDistance * (1 - k * 0.2), INTRO.startBearing + sweep)
    introFrom.set(start.x, INTRO.startHeight * (1 - k * 0.3), start.z)
    posTo.copy(camera.position)
    qTo.copy(camera.quaternion)
    camera.position.copy(introFrom)
    camera.lookAt(introLook)
    qFrom.copy(camera.quaternion)
    camera.position.lerpVectors(introFrom, posTo, k)
    camera.quaternion.slerpQuaternions(qFrom, qTo, k)
    if (intro.t > INTRO.seconds * 0.55) hud.introTitle(false)
    if (intro.t >= INTRO.seconds) {
      intro.active = false
      hud.setVisible(true)
      hud.introTitle(false)
      refreshHud()
    }
  }

  // --- Launch cutscene ----------------------------------------------------------------------------------
  let launchSeq = null
  function startLaunch(mars, crew, trip, lead) {
    hud.closePick()
    rewards.close()
    launchSeq = { t: 0, mars, crew, trip, lead, landed: false, back: false }
    setFrozen(true)
    sfx.launch()
    duckMusic(5)
    refreshHud()
    onLaunch?.({ mars: MARS_LIST[mars] ?? MARS_LIST[0], crew, trip, lead })
  }
  function updateLaunch(dt) {
    if (!launchSeq) return
    const s = launchSeq
    s.t += dt
    if (s.t < 1.9) {
      const lift = Math.pow(s.t / 1.9, 2.2) * 26
      playerGroup.position.y += lift
      playerGroup.rotation.y += s.t * s.t * 2
      if (Math.random() < 0.6) fx.burst(playerGroup.position.x, playerGroup.position.y, playerGroup.position.z, { count: 3, colors: ['#ffd36b', '#ff7a3a', '#ffffff'], speed: 1, up: -6, life: 0.7, size: 1, gravity: 0 })
    }
    if (s.t > 1.25) hud.flash(true)
    if (s.t > 1.9 && !s.landed && onArrive) {
      // The real Mars world takes over from here (mars/index.js).
      s.landed = true
      launchSeq = null
      hud.flash(false)
      hud.setVisible(false)
      setFrozen(false)
      onArrive({ mars: MARS_LIST[s.mars] ?? MARS_LIST[0], crew: s.crew, trip: s.trip, lead: s.lead })
      return
    }
    if (s.t > 1.9 && !s.landed) {
      s.landed = true
      const spot = polar(11.5, rand(-10, 10)) // on the dark ring by the title sign, clear of the pads
      resetPlayer({ x: spot.x, y: SPAWN.y, z: spot.z }, Math.PI + (Math.atan2(spot.x, -spot.z) || 0) * -1)
      syncYawToPlayer()
      const m = MARS_LIST[s.mars] ?? MARS_LIST[0]
      hud.launchCard({ mars: s.mars, title: `${m.name} reached!`, sub: s.crew > 1 ? `Your crew of ${s.crew} touched down. Planting on Mars opens in the next update!` : 'You touched down. Planting on Mars opens in the next update!' })
    }
    if (s.t > 5.2 && !s.back) {
      s.back = true
      hud.launchCard(null)
      hud.flash(false)
      setFrozen(false)
      sfx.arrive()
      fx.burst(player.position.x, 0.4, player.position.z, { count: 40, colors: ['#5ff4e6', '#ffffff', '#ffd36b'], speed: 3, up: 7, life: 1.2, size: 1 })
      fx.shockwave(player.position.x, 0.02, player.position.z, '#5ff4e6', 0.5, 4, 0.7)
      hud.toast('Welcome back to the Greenhouse Station!', '#5ee0a6')
    }
    if (s.t > 5.8) {
      launchSeq = null
      refreshHud()
    }
  }

  // --- Boot --------------------------------------------------------------------------------------------
  bloxity.subscribeAuth(refreshName)
  refreshName()
  refreshHud()

  return {
    // Called once the first frame is up (loading screen gone): swoop in.
    start() {
      if (import.meta.env.DEV && new URLSearchParams(location.search).has('nointro')) {
        hud.setVisible(true)
        refreshHud()
        return
      }
      intro.active = true
      intro.t = 0
      hud.introTitle(true)
    },
    update(dt, t, camera) {
      party.update(dt)
      remotes.update(dt, player.position)
      if (!intro.active) playerPads()
      feet(dt)
      updateLaunch(dt)
      station.update(dt, t)
      pads.update(dt, t)
      space.update(dt, t, camera)
      fx.update(dt, t)
      setTreeProximity(clamp01(1 - (Math.hypot(player.position.x, player.position.z) - 4) / 14))
    },
    // After the chase camera has placed itself: the intro blends from its own path.
    afterCamera(camera, dt) {
      introCamera(camera, dt)
    },
    // Coming back from Mars: the space sky, the HUD, a spot on the station.
    resume() {
      lighting.setMoods({ day: SPACE.mood, night: SPACE.mood })
      hud.setVisible(true)
      refreshHud()
      const spot = polar(11.5, rand(-10, 10))
      resetPlayer({ x: spot.x, y: SPAWN.y, z: spot.z }, Math.PI + (Math.atan2(spot.x, -spot.z) || 0) * -1)
      syncYawToPlayer()
      sfx.arrive()
      fx.burst(player.position.x, 0.4, player.position.z, { count: 40, colors: ['#5ff4e6', '#ffffff', '#ffd36b'], speed: 3, up: 7, life: 1.2, size: 1 })
      hud.toast('Welcome back to the Greenhouse Station!', '#5ee0a6')
    },
    party,
    pads,
    remotes,
    hud,
    rewards,
    // A full-screen panel of ours is open (banners go round it).
    get busy() {
      return hud.pickOpen || rewards.isOpen
    },
  }
}
