import { net, sendMessage } from '../net.js'
import { createParty } from './party.js'
import { createNetParty } from './netParty.js'

// One party API for the lobby (the party.js calls and events), served by either
//  - the local rules (party.js) while there is no server, or
//  - the server's parties (netParty.js) whenever connected, shared by everyone in the room.
//
// A switch waits while the player's own party is launching or the launch cutscene plays
// (busy()). On a switch the player keeps a party they lead (re-made on the other side, Mars and
// all; absent players drop out of it); a guest is dropped. While the socket is down and
// reconnecting (net.dropped) nothing switches.
// Events: the party.js ones from the active side, plus 'refused' (server only) and 'switched'
// { online, pad, kept } after a switch.
export function createPartyLink(padCount, me, { busy = () => false } = {}) {
  const listeners = {}
  const emitAll = (name, data) => listeners[name]?.forEach((fn) => fn(data))
  let active = null
  const local = createParty(padCount, { alone: () => true }) // offline: just this player
  const remote = createNetParty(padCount, me, (name, data) => active === remote && emitAll(name, data))
  for (const name of ['change', 'joined', 'left', 'kicked', 'confirmed', 'countdown', 'launch', 'disbanded']) {
    local.on(name, (data) => active === local && emitAll(name, data))
  }
  active = local

  // The player's party on the active side: { pad, lead, state, mars } (pad -1 = none).
  function mine() {
    const i = active.padOf(me)
    const p = i >= 0 ? active.pads[i] : null
    return { pad: i, lead: !!p && p.members[0] === me, state: p?.state, mars: p?.mars ?? -1 }
  }
  // Kept while the link is up: when it falls, the mirror empties before the switch can read it.
  let lastOnline = mine()

  function switchTo(next) {
    const prev = active
    const { pad: i, lead: leads, state, mars } = prev === remote && !net.connected ? lastOnline : mine()
    const lead = leads && (state === 'reserved' || state === 'open' || state === 'launching')
    // Leave the old side quietly: its events are no longer forwarded.
    active = next
    if (prev === local) for (let k = 0; k < local.pads.length; k++) local.cancel(k)
    else if (i >= 0 && net.connected) sendMessage('partyLeave')
    let kept = false
    if (lead) {
      kept = next.reserve(i, me)
      if (kept && state !== 'reserved') next.confirm(i, Math.max(0, mars))
    }
    for (let k = 0; k < next.pads.length; k++) emitAll('change', k)
    emitAll('switched', { online: next === remote, pad: i, kept })
  }

  const api = {
    get pads() {
      return active.pads
    },
    get online() {
      return active === remote
    },
    on(name, fn) {
      ;(listeners[name] ||= []).push(fn)
    },
    padOf: (m) => active.padOf(m),
    isLeader: (m) => active.isLeader(m),
    leaderOf: (i) => active.leaderOf(i),
    canJoin: (i, m) => active.canJoin(i, m),
    reserve: (i, m) => active.reserve(i, m),
    confirm: (i, mars, opts) => active.confirm(i, mars, opts),
    launchNow: (i) => active.launchNow(i),
    join: (i, m) => active.join(i, m),
    leave: (m) => active.leave(m),
    kick: (i, id) => active.kick(i, id),
    cancel: (i) => active.cancel(i),
    marsName: (i) => active.marsName(i),
    // Does this room session lead a party on the server? (LEADER tags over other players.)
    leadsOnline: (sessionId) => remote.leads(sessionId),
    update(dt) {
      remote.update(dt)
      if (active === local) local.update(dt)
      if (active === remote && net.connected) lastOnline = mine()
      if (net.dropped) return // reconnecting: the server holds our seat, so does the lobby
      const myPad = active.padOf(me)
      const launching = myPad >= 0 && active.pads[myPad].state === 'launching'
      if (active === local && net.connected && !launching && !busy()) switchTo(remote)
      else if (active === remote && !net.connected) switchTo(local)
    },
  }
  return api
}
