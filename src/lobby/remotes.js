import { Group, Sprite, SpriteMaterial, SRGBColorSpace, TextureLoader, Vector3 } from 'three'
import { NET, PLAYER_DIMS } from '../config.js'
import { mySessionId, roster } from '../net.js'
import { label } from '../propkit.js'
import { buildDefaultCharacter } from '../avatar/character.js'
import { buildLook, disposeLook } from '../avatar/look.js'
import { getWalk, isBoxityAsset, skinUrlFor } from '../bloxity.js'
import { makeActor } from '../avatar/actor.js'

// The other players in the room: each is the game's character in their Bloxity look, with a name
// tag and a LEADER tag while they lead a party, eased toward the pose the server last relayed
// (net.js sends ours; backend presence.ts). Diffed against the roster every frame, so joins and
// leaves need no events. Only the NET.maxRemotes nearest within NET.remoteRange are drawn.
// launch(ids) lifts those players off like the local launch cutscene and hides them until they
// are back (their client teleports them off the pad meanwhile).
const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))
const LIFT_SECONDS = 1.9
const AWAY_SECONDS = 5.2
const neckAt = new Vector3()
// The top of the head from the rig (the head is 1.6 of its 6.4 units), so wings and tall hats don't
// push the tags up.
function headTop(root) {
  const neck = root.nodes?.Neck1
  if (!neck) return PLAYER_DIMS.height
  root.updateMatrixWorld(true)
  return Math.max(PLAYER_DIMS.height, neck.getWorldPosition(neckAt).y + 1.6 * root.scale.y * neck.scale.y)
}
const pictures = new TextureLoader()

class Remote {
  constructor(parent, tagText) {
    this.parent = parent
    this.group = new Group()
    parent.add(this.group)
    this.avatar = null
    this.animator = null
    this.walk = null
    this.emote = ''
    this.uid = ''
    this.username = ''
    this.pfp = ''
    this.picture = null // their Bloxity profile picture
    this.top = PLAYER_DIMS.height // of the head, m
    this.avatarJson = null // what the current rig was built from
    this.generation = 0
    this.name = null
    this.tag = null
    this.leaderTag = label(tagText, 0.5, { color: '#ffcf3a', outline: '#3a2600', outlineWidth: 14 })
    this.leaderTag.position.y = 2.7
    this.leaderTag.visible = false
    this.group.add(this.leaderTag)
    this.placed = false
    this.vy = 0
    this.launchT = -1 // s since this player launched, -1 = not launching
    this.setAvatar(buildDefaultCharacter())
  }

  setAvatar(next) {
    if (this.avatar) this.group.remove(this.avatar)
    this.animator?.dispose()
    disposeLook(this.avatar)
    this.avatar = next
    // Tags, picture and chat bubble sit above the head, however tall they are.
    this.top = headTop(next)
    this.group.userData.top = this.top
    if (this.tag) this.tag.position.y = this.top + 0.45
    this.leaderTag.position.y = this.top + 0.9
    this.group.add(next)
    this.animator = makeActor(next)
    this.animator.setWalk(this.walk)
    this.animator.playEmote(this.emote)
  }

  setName(name) {
    if (name === this.name) return
    this.name = name
    if (this.tag) {
      this.group.remove(this.tag)
      this.tag.material.map?.dispose()
      this.tag.material.dispose()
    }
    this.tag = label(name, 0.36, { outline: '#14182a', outlineWidth: 10, font: '600 64px Fredoka, "Arial Black", sans-serif' })
    this.tag.position.y = this.top + 0.45
    this.group.add(this.tag)
  }

  setPfp(url) {
    if (url === this.pfp) return
    this.pfp = url
    this.dropPicture()
    if (!url || !isBoxityAsset(url)) return
    pictures.load(url, (map) => {
      if (this.pfp !== url || this.gone) return map.dispose()
      map.colorSpace = SRGBColorSpace
      this.picture = new Sprite(new SpriteMaterial({ map }))
      this.picture.scale.set(0.42, 0.42, 1)
      this.group.add(this.picture)
    })
  }

  dropPicture() {
    if (!this.picture) return
    this.group.remove(this.picture)
    this.picture.material.map?.dispose()
    this.picture.material.dispose()
    this.picture = null
  }

  // A player's look arrives as JSON { equipped, proportions, skin }; '' = the base rig.
  async syncAvatar(json) {
    if (json === this.avatarJson) return
    this.avatarJson = json
    const mine = ++this.generation
    let look = null
    if (json) {
      try {
        look = JSON.parse(json)
      } catch {
        look = null
      }
    }
    try {
      const walk = look?.equipped?.walkId ? await getWalk(look.equipped.walkId) : null
      const skin = (look?.equipped && skinUrlFor(look.equipped)) || look?.skin
      const group = await buildLook(look && { equipped: look.equipped, proportions: look.proportions, skin, outfitKey: look.outfit })
      if (mine !== this.generation) return disposeLook(group)
      this.walk = walk
      this.setAvatar(group)
    } catch (err) {
      console.warn('[remotes] avatar load failed', err) // keep the stand-in
    }
  }

  update(p, dt, leads, label, decorate) {
    this.setName(label(p))
    decorate?.(this, p, dt)
    this.syncAvatar(p.avatar || '')
    this.uid = p.uid || ''
    this.username = p.username || ''
    this.setPfp(p.pfp || '')
    if ((p.emote || '') !== this.emote) {
      this.emote = p.emote || ''
      this.animator?.playEmote(this.emote)
    }

    const g = this.group
    const k = this.placed ? 1 - Math.exp(-NET.remoteLerp * dt) : 1
    const prevY = g.position.y
    g.position.x += (p.x - g.position.x) * k
    g.position.y += (p.y - g.position.y) * k
    g.position.z += (p.z - g.position.z) * k
    g.rotation.y += angleDelta(g.rotation.y, p.yaw) * k
    this.vy = this.placed ? this.vy + ((g.position.y - prevY) / Math.max(dt, 1e-3) - this.vy) * Math.min(1, dt * 10) : 0
    this.placed = true
    this.leaderTag.visible = leads
    if (this.picture) this.picture.position.y = this.top + (leads ? 1.38 : 0.95)

    if (this.launchT >= 0) {
      // Off to Mars: spin up and away, then stay out of sight until they are back.
      this.launchT += dt
      const s = Math.min(this.launchT, LIFT_SECONDS)
      this.avatar.position.y = Math.pow(s / LIFT_SECONDS, 2.2) * 26
      this.avatar.rotation.y += s * s * 120 * dt
      g.visible = this.launchT < LIFT_SECONDS
      if (this.launchT > AWAY_SECONDS) {
        this.launchT = -1
        this.avatar.position.y = 0
        this.avatar.rotation.y = 0
        this.placed = false // snap to wherever they landed
        g.visible = true
      }
      return
    }
    this.animator?.update(dt, { grounded: Math.abs(this.vy) < 1.5, speed: p.speed, verticalVelocity: this.vy, turn: 0 })
  }

  dispose() {
    this.generation++ // drop an avatar load in flight
    this.gone = true
    this.parent.remove(this.group)
    this.animator?.dispose()
    disposeLook(this.avatar)
    this.dropPicture()
    for (const s of [this.tag, this.leaderTag]) {
      s?.material.map?.dispose()
      s?.material.dispose()
    }
  }
}

// leads(sessionId): does that player lead a party right now (party link)? The lobby draws the
// world room's roster; Mars passes its own room's (`roster`, `mine`), tag ('HOST') and name tag
// (`label`: with their Level).
// decorate(remote, p, dt): extra things on them each frame (Mars: the vehicle they ride, on
// remote.group).
export function createRemotes(scene, { leads, roster: players = roster, mine: mineId = mySessionId, tag = 'LEADER', range = NET.remoteRange, label = (p) => p.username || 'Player', decorate = null }) {
  const root = new Group()
  scene.add(root)
  const remotes = new Map() // sessionId -> Remote
  const near = []
  const keep = new Set()

  return {
    get count() {
      return remotes.size
    },
    // The drawn body of a chat message's sender: by verified Boxity id; a guest has none here, so by
    // name among those without one.
    groupOf(uid, username) {
      for (const r of remotes.values()) if (uid && r.uid === uid && r.group.visible) return r.group
      for (const r of remotes.values()) if (!r.uid && username && r.username === username && r.group.visible) return r.group
      return null
    },
    // These session ids just launched (the server's `launch` event).
    launch(ids) {
      for (const id of ids) {
        const r = remotes.get(id)
        if (r && r.launchT < 0) r.launchT = 0
      }
    },
    // Everyone goes (leaving the room).
    clear() {
      for (const r of remotes.values()) r.dispose()
      remotes.clear()
    },
    update(dt, viewer) {
      const list = players()
      if (!list) {
        for (const r of remotes.values()) r.dispose()
        remotes.clear()
        return
      }
      // Nearest first, capped, so a full room does not drown the frame rate.
      near.length = 0
      const mine = mineId()
      list.forEach((p, id) => {
        if (id !== mine) near.push({ id, p, d: Math.hypot(p.x - viewer.x, p.z - viewer.z) })
      })
      near.sort((a, b) => a.d - b.d)
      keep.clear()
      for (let n = 0; n < near.length && n < NET.maxRemotes; n++) {
        const { id, p, d } = near[n]
        keep.add(id)
        let r = remotes.get(id)
        if (!r) remotes.set(id, (r = new Remote(root, tag)))
        if (d < range) {
          if (r.launchT < 0) r.group.visible = true
          r.update(p, dt, leads(id), label, decorate)
        } else {
          r.group.visible = false
          r.placed = false // out of range: skip the work, snap into place when it comes back
        }
      }
      for (const [id, r] of remotes) {
        if (keep.has(id)) continue
        r.dispose()
        remotes.delete(id)
      }
    },
  }
}
