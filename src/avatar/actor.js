// A character's animation: the procedural animator, with Boxity's clips on top: a bought walk in
// place of ours while walking, and emotes while standing still (docs.bloxity.io: degree deltas over
// the bind pose, XYZ, smoothstep between keys).
import { Euler, MathUtils, Quaternion } from 'three'
import { ANIM, PHYSICS } from '../config.js'
import { environment } from '../bloxity.js'
import { disposeAnimator, makeAnimator } from './animator.js'

let emotes = null // id -> { clip }
function emoteCatalogue() {
  emotes ||= fetch(`${environment().apiUrl}/v1/avatar/emotes`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((body) => new Map((body.emotes ?? []).map((e) => [String(e.id), e])))
    .catch(() => {
      emotes = null // try again next time
      return new Map()
    })
  return emotes
}

function sample(keys, t) {
  if (t <= keys[0][0]) return keys[0].slice(1)
  const last = keys[keys.length - 1]
  if (t >= last[0]) return last.slice(1)
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    if (t < a[0] || t > b[0]) continue
    let s = (t - a[0]) / (b[0] - a[0] || 1)
    s = s * s * (3 - 2 * s)
    return [1, 2, 3].map((j) => a[j] + (b[j] - a[j]) * s)
  }
  return null
}

const turn = new Quaternion()
const euler = new Euler()

export function makeActor(root) {
  if (!root) return null
  // The bind pose, read before the animator first writes.
  const bind = new Map()
  for (const [name, node] of Object.entries(root.nodes ?? {})) if (node.isBone) bind.set(name, node.quaternion.clone())
  const animator = makeAnimator(root)
  const posed = new Set() // bones a clip wrote last frame
  let walk = null
  let walkT = 0
  let emote = null // { clip, t }
  let wanted = ''
  let loading = false // the emote's clip is on its way

  function apply(clip, t) {
    const at = clip.loop ? t % clip.len : t
    for (const [name, keys] of Object.entries(clip.tracks ?? {})) {
      const bone = root.nodes[name]
      const rest = bind.get(name)
      const v = bone && rest && keys?.length ? sample(keys, at) : null
      if (!v) continue
      euler.set(v[0] * MathUtils.DEG2RAD, v[1] * MathUtils.DEG2RAD, v[2] * MathUtils.DEG2RAD, 'XYZ')
      bone.quaternion.copy(rest).multiply(turn.setFromEuler(euler))
      posed.add(name)
    }
  }

  return {
    get emoting() {
      return !!emote || loading
    },
    setWalk(next) {
      walk = next?.clip ? next : null
    },
    // value: an emote id, or the roster's "id:startMs"; '' stops.
    async playEmote(value) {
      const [id] = String(value || '').split(':')
      wanted = id
      emote = null
      loading = !!id
      if (!id) return
      const clip = (await emoteCatalogue()).get(id)?.clip
      if (wanted !== id) return
      loading = false
      if (clip) emote = { clip, t: 0 }
    },
    update(dt, input) {
      for (const name of posed) root.nodes[name].quaternion.copy(bind.get(name))
      posed.clear()
      animator?.update(dt, input)
      const moving = !input.grounded || input.speed > ANIM.locomotion.idleSpeed
      if (emote) {
        emote.t += dt
        if (moving || (!emote.clip.loop && emote.t > emote.clip.len)) {
          emote = null
          wanted = ''
        } else apply(emote.clip, emote.t)
      } else if (walk && moving && input.grounded && input.speed <= PHYSICS.walkSpeed * 1.1) {
        walkT += (dt * input.speed) / ANIM.locomotion.strideDistance
        apply(walk.clip, walkT)
      }
    },
    dispose() {
      disposeAnimator(animator)
    },
  }
}
