// Bloxity avatar CDN — asset URL builders for the hat/back .obj accessories
// the game attaches to its own character. Mirrors the path convention the
// Legion SDK's own customizer uses, so an item id resolves to the exact asset
// it would load. Pure string-building only — avatar/loader.js is the
// sole consumer. Ported from Clean Leaves for Loot.

import { environment } from '../bloxity.js'

// Boxity's asset host for whichever platform we are on (prod, stage, local).
const staticUrl = () => environment().staticUrl
const avatarCdn = () => `${staticUrl()}/avatars`

// The SDK's own "nothing equipped" sentinels — '' / 'undefined' (as literal
// strings) / null for hats/back items — collapsed to one check so callers
// don't need to know which sentinel a given slot uses.
export function isEquipped(id) {
  return id != null && id !== '-1' && id !== -1 && id !== '' && id !== 'undefined' && id !== 'null'
}

// Equipped-slot table, same shape as SDK.avatar.getEquipped(). `part` slots
// swap the geometry of the matching default_* SkinnedMesh in the base rig;
// `item` slots are extra .obj meshes parented to a bone.
export const AVATAR_SLOTS = [
  { key: 'headId', kind: 'part', type: 'head', replaces: 'default_head' },
  { key: 'torsoId', kind: 'part', type: 'torso', replaces: 'default_torso' },
  { key: 'armLId', kind: 'part', type: 'arms', side: 'L', replaces: 'default_arm_L' },
  { key: 'armRId', kind: 'part', type: 'arms', side: 'R', replaces: 'default_arm_R' },
  { key: 'legLId', kind: 'part', type: 'legs', side: 'L', replaces: 'default_leg_L' },
  { key: 'legRId', kind: 'part', type: 'legs', side: 'R', replaces: 'default_leg_R' },
  { key: 'hatId', kind: 'item', type: 'hats', attach: 'Neck1' },
  { key: 'backId', kind: 'item', type: 'back', attach: 'Spine2' },
  // Hair and masks load exactly like hats (same folders, same anchor).
  { key: 'hairId', kind: 'item', type: 'hats', attach: 'Neck1', at: [0, 0.8, 0] },
  { key: 'maskId', kind: 'item', type: 'hats', attach: 'Neck1', at: [0, 0.8, 0] },
  // The docs give these origins in model space; converted to each bone's local
  // space (Spine2 sits at y 4.2, Spine1 at y 2.4). No URL pattern is documented,
  // so they load through the catalogue's assetPaths only.
  { key: 'neckId', kind: 'item', attach: 'Spine2', at: [0, 0.6, 0] },
  { key: 'chestId', kind: 'item', attach: 'Spine2', at: [0, -0.6, 0] },
  { key: 'waistId', kind: 'item', attach: 'Spine1', at: [0, 0, 0] },
]

export function partUrl(slot, id) {
  const suffix = slot.side ? `_${slot.side}` : ''
  return `${avatarCdn()}/parts/${slot.type}/${id}${suffix}.glb`
}

export function itemUrls(slot, id) {
  return {
    mesh: `${avatarCdn()}/items/${slot.type}/${id}.obj`,
    texture: `${avatarCdn()}/textures/${slot.type}/${id}.png`,
  }
}

export function skinUrl(id) {
  return `${avatarCdn()}/skins/${id}.png`
}

// The skin with the worn face, shirt and pants drawn on, built by hand for
// players whose SDK we can't ask (the docs' pattern). Null when none of the
// four is equipped, so the plain skin path is used.
export function composedSkinUrl(equipped) {
  if (!equipped) return null
  const { skinId, pantsId, shirtId, faceId } = equipped
  if (!isEquipped(pantsId) && !isEquipped(shirtId) && !isEquipped(faceId)) return null
  let name = `s${isEquipped(skinId) ? skinId : 0}`
  if (isEquipped(pantsId)) name += `_pn${pantsId}`
  if (isEquipped(shirtId)) name += `_sh${shirtId}`
  if (isEquipped(faceId)) name += `_fc${faceId}`
  return `${environment().apiUrl}/v1/avatar/skin-texture/${name}.png`
}

// --- Catalogue ---------------------------------------------------------
// The portal's own renderer resolves each item through the public catalogue
// (`assetPaths` per item) rather than a URL pattern, so an item stored
// somewhere unexpected still loads. Cached by id; a failed lookup resolves to
// null so callers fall back to the pattern URLs above.
const catalogue = new Map()

export function describeItem(id) {
  if (!isEquipped(id)) return Promise.resolve(null)
  const key = String(id)
  let request = catalogue.get(key)
  if (!request) {
    request = fetch(`${environment().apiUrl}/v1/avatar/items/${encodeURIComponent(key)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.json()
      })
      .catch(() => null)
    catalogue.set(key, request)
  }
  return request
}

// `assetPaths` entries are host-relative ('/avatars/...') or absolute.
export function assetUrl(path) {
  if (!path) return null
  return path.startsWith('http') ? path : `${staticUrl()}${path}`
}

export function hatObjUrl(id) {
  return isEquipped(id) ? `${avatarCdn()}/items/hats/${id}.obj` : null
}

export function hatTextureUrl(id) {
  return isEquipped(id) ? `${avatarCdn()}/textures/hats/${id}.png` : null
}

export function backObjUrl(id) {
  return isEquipped(id) ? `${avatarCdn()}/items/back/${id}.obj` : null
}

export function backTextureUrl(id) {
  return isEquipped(id) ? `${avatarCdn()}/textures/back/${id}.png` : null
}
