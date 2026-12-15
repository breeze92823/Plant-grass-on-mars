import { MARS_LIST, NET, PARTY } from '../config.js'
import { keepClock, mySessionId, net, onRoom, roster, sendMessage, serverNow } from '../net.js'

// The launch-pad parties as the server runs them (backend party.ts), behind the same API and the
// same events as party.js, so index.js / hud.js / pads.js do not care which one they talk to
// (partyLink.js picks). The pads mirror state.pads; the events are the server's `party` messages,
// which arrive after the patch that carries them (afterNextPatch), so the mirror is synced first.
//
// The local player's requests are sent and shown at once (pending, NET.pendingSeconds) until the
// server's state agrees, refuses (`partyRefused` -> the 'refused' event { action, pad, reason })
// or the time runs out.
//
// Members are { id: sessionId, name, handle, isPlayer: true }, one object per id (the lobby
// compares them by reference); this client's own session maps to the lobby's `me`.
// The longest each state's timer runs (s): a late clock estimate must not show more.
const SPAN = { reserved: PARTY.pickSeconds, open: PARTY.waitSeconds, launching: Math.max(PARTY.launchSeconds, PARTY.quickSeconds) }
const timeLeft = (pad) => (pad.endsAt ? Math.min(SPAN[pad.state] ?? 0, Math.max(0, (pad.endsAt - serverNow()) / 1000)) : 0)

export function createNetParty(padCount, me, emit) {
  const pads = Array.from({ length: padCount }, (_, i) => ({
    index: i,
    state: 'free',
    members: [],
    mars: -1,
    timer: 0,
    endsAt: 0,
    shownSecond: -1,
    kicked: new Map(), // only ever this player: member id -> seconds left (the server enforces it)
    key: '',
  }))
  const membership = new Map() // member id -> pad index
  const people = new Map() // sessionId -> member
  let pending = null // { kind: 'reserve' | 'join' | 'leave', pad, until, endsAt }

  function memberFor(id, name) {
    if (id === mySessionId()) return me
    let m = people.get(id)
    if (!m) people.set(id, (m = { id, name: name || 'Player', handle: name || 'player', isPlayer: true }))
    const live = roster()?.get?.(id)?.username || name
    if (live && live !== m.name) m.name = m.handle = live
    return m
  }

  // The pad as the server has it, with this player's pending request laid over it.
  function view(i) {
    const s = net.room?.state?.pads?.[i]
    let state = s?.state ?? 'free'
    let ids = s?.members ? [...s.members] : []
    let mars = s?.mars ?? -1
    let endsAt = s?.endsAt ?? 0
    const my = mySessionId()
    if (pending && my) {
      const has = ids.includes(my)
      if (pending.pad === i && !has) {
        if (pending.kind === 'reserve' && state === 'free') {
          state = 'reserved'
          ids = [my]
          endsAt = pending.endsAt
        } else if (pending.kind === 'join' && (state === 'reserved' || state === 'open') && ids.length < PARTY.maxSize) ids.push(my)
      } else if (pending.kind === 'leave' && has) {
        if (ids[0] === my) {
          state = 'free'
          ids = []
          mars = -1
          endsAt = 0
        } else ids = ids.filter((id) => id !== my)
      }
    }
    return { state, ids, mars, endsAt }
  }

  // Server truth reached the pending request (or it timed out): stop overlaying it.
  function settlePending() {
    if (!pending) return
    const my = mySessionId()
    const at = (net.room?.state?.pads ?? []).findIndex?.((p) => p?.members?.includes?.(my)) ?? -1
    const done = pending.kind === 'leave' ? at < 0 : at === pending.pad
    if (done || performance.now() > pending.until || !net.connected) pending = null
  }

  function sync() {
    settlePending()
    for (let i = 0; i < pads.length; i++) {
      const v = view(i)
      const key = `${v.state}|${v.ids.join(',')}|${v.mars}|${v.endsAt}`
      const pad = pads[i]
      if (key === pad.key) continue
      pad.key = key
      for (const m of pad.members) if (membership.get(m.id) === i) membership.delete(m.id)
      pad.state = v.state
      pad.members = v.ids.map((id) => memberFor(id))
      for (const m of pad.members) membership.set(m.id, i)
      pad.mars = v.mars
      pad.endsAt = v.endsAt
      pad.timer = timeLeft(pad)
      pad.shownSecond = -1
      emit('change', i)
    }
  }

  function startPending(kind, pad) {
    pending = { kind, pad, until: performance.now() + NET.pendingSeconds * 1000, endsAt: serverNow() + PARTY.pickSeconds * 1000 }
    sync()
  }

  const members = (list) => (Array.isArray(list) ? list.map((m) => memberFor(String(m?.id ?? ''), String(m?.name ?? ''))) : [])

  // Server events -> the party.js events.
  function onEvent(e) {
    keepClock(e)
    sync()
    const pad = Number.isInteger(e?.pad) && e.pad >= 0 && e.pad < pads.length ? e.pad : -1
    if (pad < 0) return
    switch (e.type) {
      case 'joined':
      case 'left':
      case 'kicked': {
        const member = memberFor(String(e.member?.id ?? ''), String(e.member?.name ?? ''))
        if (e.type === 'kicked' && member === me) {
          pads[pad].kicked.set(me.id, PARTY.kickCooldown)
          if (pending?.pad === pad) pending = null
        }
        emit(e.type, { pad, member })
        break
      }
      case 'confirmed':
        emit('confirmed', { pad })
        break
      case 'launch':
        // trip: the server's Mars room for this party (backend MarsRoom), '' = none.
        emit('launch', { pad, members: members(e.members), mars: Number.isInteger(e.mars) ? e.mars : 0, trip: typeof e.trip === 'string' ? e.trip : '' })
        break
      case 'disbanded':
        emit('disbanded', { pad, members: members(e.members), reason: e.reason })
        break
    }
  }

  onRoom((room) => {
    pending = null
    if (room) {
      room.onMessage('party', onEvent)
      room.onMessage('partyRefused', (r) => {
        keepClock(r)
        pending = null
        sync()
        emit('refused', { action: String(r?.action ?? ''), pad: Number.isInteger(r?.pad) ? r.pad : -1, reason: String(r?.reason ?? '') })
      })
    }
    sync() // offline: every pad reads free
  })

  const padOf = (member) => membership.get(member.id) ?? -1
  const api = {
    pads,
    padOf,
    isLeader: (member) => {
      const i = padOf(member)
      return i >= 0 && pads[i].members[0]?.id === member.id
    },
    leaderOf: (i) => pads[i].members[0] ?? null,
    // Is this session id leading a party right now?
    leads: (id) => pads.some((p) => p.members[0] && (p.members[0] === me ? mySessionId() : p.members[0].id) === id),
    canJoin(i, member) {
      const pad = pads[i]
      return (pad.state === 'reserved' || pad.state === 'open') && pad.members.length < PARTY.maxSize && padOf(member) < 0 && !(pad.kicked.get(member.id) > 0)
    },
    // Only the local player asks the server; the calls answer like party.js's would, optimistically.
    reserve(i, member) {
      if (member !== me || !net.connected || pads[i].state !== 'free' || padOf(me) >= 0) return false
      sendMessage('partyReserve', { pad: i })
      startPending('reserve', i)
      return true
    },
    confirm(i, marsIndex, { now = false } = {}) {
      if (!net.connected || pads[i].state !== 'reserved' || pads[i].members[0] !== me) return false
      sendMessage('partyConfirm', { mars: Math.max(0, Math.min(MARS_LIST.length - 1, marsIndex)), now: !!now })
      return true
    },
    launchNow(i) {
      if (pads[i].members[0] === me && (pads[i].state === 'open' || pads[i].state === 'launching')) sendMessage('partyLaunchNow')
    },
    join(i, member) {
      if (member !== me || !net.connected || !api.canJoin(i, me)) return false
      sendMessage('partyJoin', { pad: i })
      startPending('join', i)
      return true
    },
    leave(member) {
      if (member !== me || padOf(me) < 0) return
      sendMessage('partyLeave')
      startPending('leave', -1)
    },
    kick(i, memberId) {
      if (pads[i].members[0] === me && memberId !== me.id) sendMessage('partyKick', { id: memberId })
    },
    cancel(i) {
      if (pads[i].members[0] !== me) return
      sendMessage('partyCancel')
      startPending('leave', -1)
    },
    marsName: (i) => (pads[i].mars >= 0 ? MARS_LIST[pads[i].mars]?.name ?? '' : ''),
    update(dt) {
      sync()
      for (const pad of pads) {
        for (const [id, left] of pad.kicked) {
          if (left - dt <= 0) pad.kicked.delete(id)
          else pad.kicked.set(id, left - dt)
        }
        if (pad.state === 'free') continue
        pad.timer = timeLeft(pad)
        const second = Math.ceil(pad.timer)
        if (second !== pad.shownSecond) {
          pad.shownSecond = second
          emit('countdown', { pad: pad.index, seconds: second, state: pad.state })
        }
      }
    },
  }
  return api
}
