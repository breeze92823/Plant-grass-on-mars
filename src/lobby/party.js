import { MARS_LIST, PARTY } from '../config.js'

// Party rules for the launch pads, independent of drawing and of who is playing
// (the local player uses the same calls; a server can take this
// over later by sending the same events).
//
//   free ──reserve──▶ reserved ──confirm(mars)──▶ open ──full or wait over──▶ launching ──▶ launch ──▶ free
//                         │ pick timer / cancel             │ leader disbands
//                         └──────────────▶ free ◀───────────┘
//
// A member is { id, name, handle, isPlayer }. Members may join a reserved or open
// party with room (not while it launches), unless the leader kicked them recently.
// Events (on(name, fn)): change(padIndex), joined/left/kicked({ pad, member }),
// confirmed({ pad }), countdown({ pad, seconds }), launch({ pad, members, mars }),
// launchNow(i): the leader stops waiting for guests (a short countdown, PARTY.quickSeconds).
// disbanded({ pad, members, reason: 'cancel' | 'timeout' | 'leader' }).
// alone(): nobody else can join, so an open pad counts down at once instead of waiting.
export function createParty(padCount, { alone = () => false } = {}) {
  const pads = Array.from({ length: padCount }, (_, i) => ({
    index: i,
    state: 'free',
    members: [], // [0] is the leader
    mars: -1,
    timer: 0, // pick time left (reserved), wait time left (open), countdown (launching)
    shownSecond: -1,
    kicked: new Map(), // member id -> seconds left
  }))
  const listeners = {}
  const emit = (name, data) => listeners[name]?.forEach((fn) => fn(data))

  const membership = new Map() // member id -> pad index
  const padOf = (member) => membership.get(member.id) ?? -1

  function setState(pad, state, timer) {
    pad.state = state
    pad.timer = timer
    pad.shownSecond = -1
    emit('change', pad.index)
  }

  function release(pad, reason) {
    const members = pad.members
    for (const m of members) membership.delete(m.id)
    pad.members = []
    pad.mars = -1
    setState(pad, 'free', 0)
    if (reason) emit('disbanded', { pad: pad.index, members, reason })
  }

  function maybeStartCountdown(pad) {
    if (pad.state === 'open' && (pad.members.length >= PARTY.maxSize || alone())) setState(pad, 'launching', PARTY.launchSeconds)
  }

  const api = {
    pads,
    on(name, fn) {
      ;(listeners[name] ||= []).push(fn)
    },
    padOf,
    isLeader: (member) => {
      const i = padOf(member)
      return i >= 0 && pads[i].members[0]?.id === member.id
    },
    leaderOf: (i) => pads[i].members[0] ?? null,
    canJoin(i, member) {
      const pad = pads[i]
      return (pad.state === 'reserved' || pad.state === 'open') && pad.members.length < PARTY.maxSize && padOf(member) < 0 && !(pad.kicked.get(member.id) > 0)
    },
    reserve(i, member) {
      const pad = pads[i]
      if (pad.state !== 'free' || padOf(member) >= 0) return false
      pad.members = [member]
      pad.kicked.clear()
      membership.set(member.id, i)
      setState(pad, 'reserved', PARTY.pickSeconds)
      emit('joined', { pad: i, member })
      return true
    },
    // now: launch at once (no waiting for guests).
    confirm(i, marsIndex, { now = false } = {}) {
      const pad = pads[i]
      if (pad.state !== 'reserved') return false
      pad.mars = Math.max(0, Math.min(MARS_LIST.length - 1, marsIndex))
      setState(pad, 'open', PARTY.waitSeconds)
      emit('confirmed', { pad: i })
      maybeStartCountdown(pad)
      if (now) api.launchNow(i)
      return true
    },
    launchNow(i) {
      const pad = pads[i]
      if (pad.state === 'open' || (pad.state === 'launching' && pad.timer > PARTY.quickSeconds)) setState(pad, 'launching', PARTY.quickSeconds)
    },
    join(i, member) {
      if (!api.canJoin(i, member)) return false
      const pad = pads[i]
      pad.members.push(member)
      membership.set(member.id, i)
      emit('joined', { pad: i, member })
      emit('change', i)
      maybeStartCountdown(pad)
      return true
    },
    // A member walks away. The leader leaving takes the whole party down.
    leave(member) {
      const i = padOf(member)
      if (i < 0) return
      const pad = pads[i]
      if (pad.members[0]?.id === member.id) {
        release(pad, 'leader')
        return
      }
      pad.members = pad.members.filter((m) => m.id !== member.id)
      membership.delete(member.id)
      emit('left', { pad: i, member })
      emit('change', i)
    },
    kick(i, memberId) {
      const pad = pads[i]
      const member = pad.members.find((m) => m.id === memberId)
      if (!member || member === pad.members[0]) return
      pad.members = pad.members.filter((m) => m !== member)
      membership.delete(member.id)
      pad.kicked.set(member.id, PARTY.kickCooldown)
      if (pad.state === 'launching' && pad.members.length < PARTY.maxSize) setState(pad, 'open', PARTY.waitSeconds)
      emit('kicked', { pad: i, member })
      emit('change', i)
    },
    cancel(i) {
      if (pads[i].state !== 'free') release(pads[i], 'cancel')
    },
    marsName: (i) => (pads[i].mars >= 0 ? MARS_LIST[pads[i].mars].name : ''),
    update(dt) {
      for (const pad of pads) {
        for (const [id, left] of pad.kicked) {
          if (left - dt <= 0) pad.kicked.delete(id)
          else pad.kicked.set(id, left - dt)
        }
        if (pad.state === 'free') continue
        pad.timer -= dt
        const second = Math.max(0, Math.ceil(pad.timer))
        if (second !== pad.shownSecond) {
          pad.shownSecond = second
          emit('countdown', { pad: pad.index, seconds: second, state: pad.state })
        }
        if (pad.timer > 0) continue
        if (pad.state === 'reserved') release(pad, 'timeout')
        else if (pad.state === 'open') setState(pad, 'launching', PARTY.launchSeconds)
        else if (pad.state === 'launching') {
          const members = pad.members
          const mars = pad.mars
          for (const m of members) membership.delete(m.id)
          pad.members = []
          pad.mars = -1
          setState(pad, 'free', 0)
          emit('launch', { pad: pad.index, members, mars })
        }
      }
    },
  }
  return api
}
