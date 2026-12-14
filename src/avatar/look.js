// A player's whole Boxity look on a rig, in this order: their uploaded custom character; else the
// platform character kit (when Boxity has it switched on); else our own loader (skin, body parts,
// accessories) plus any further slot the SDK knows (hands, shoes, ...).
import { Matrix4, MeshStandardMaterial, TextureLoader, NearestFilter, SRGBColorSpace } from 'three'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MATERIAL_PBR } from '../config.js'
import { accessorySlots, accessoryUrls, characterMatrix, dressOutfit, getCharacter } from '../bloxity.js'
import { loadBaseCharacter } from './character.js'
import { AVATAR_SLOTS, isEquipped } from './cdn.js'
import { applyProportions, attachEquippedAccessories } from './loader.js'

const objLoader = new OBJLoader()
const textureLoader = new TextureLoader()
const handled = new Set(AVATAR_SLOTS.map((s) => s.key))

async function loadItem(urls) {
  const object = await objLoader.loadAsync(urls.mesh)
  let map = null
  try {
    map = await textureLoader.loadAsync(urls.texture)
    map.colorSpace = SRGBColorSpace
    map.magFilter = NearestFilter
  } catch {
    // untextured is better than missing
  }
  const material = new MeshStandardMaterial({ ...(map ? { map } : { color: '#cccccc' }), ...MATERIAL_PBR.PLAYER })
  object.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.material = material
  })
  return object
}

// Places a model-space item on a bone: the bone's inverse rest transform, then the item's origin.
function place(root, boneName, object, origin, mirrored) {
  const bone = root.nodes[boneName]
  if (!bone) return
  root.updateMatrixWorld(true)
  const rest = new Matrix4().copy(root.matrixWorld).invert().multiply(bone.matrixWorld)
  const [x, y, z] = Array.isArray(origin) ? origin : [origin?.x ?? 0, origin?.y ?? 0, origin?.z ?? 0]
  const local = rest.invert().multiply(new Matrix4().makeTranslation(mirrored ? -x : x, y, z))
  if (mirrored) local.multiply(new Matrix4().makeScale(-1, 1, 1))
  object.applyMatrix4(local)
  bone.add(object)
}

async function extraSlots(root, equipped) {
  await Promise.all(
    accessorySlots()
      .filter((slot) => !handled.has(slot.field) && isEquipped(equipped[slot.field]))
      .map(async (slot) => {
        const urls = accessoryUrls(slot.field, equipped[slot.field])
        if (!urls) return
        try {
          const object = await loadItem(urls)
          if (slot.mirrorBone) place(root, slot.mirrorBone, object.clone(), slot.origin, true)
          place(root, slot.bone, object, slot.origin, false)
        } catch (err) {
          console.warn('[look] accessory failed', slot.field, err)
        }
      }),
  )
}

// An uploaded character replaces the whole body (same bones, so our animations play on it). Head
// and torso items are fitted to it by the SDK's matrix.
async function customCharacter(character, equipped) {
  const root = await loadBaseCharacter(character.glbUrl)
  await Promise.all(
    accessorySlots()
      .filter((slot) => isEquipped(equipped?.[slot.field]))
      .map(async (slot) => {
        const M = characterMatrix(character, slot.bone)
        const urls = accessoryUrls(slot.field, equipped[slot.field])
        if (!M || !urls || !root.nodes[slot.bone]) return
        try {
          const object = await loadItem(urls)
          const [x, y, z] = Array.isArray(slot.origin) ? slot.origin : [slot.origin?.x ?? 0, slot.origin?.y ?? 0, slot.origin?.z ?? 0]
          object.applyMatrix4(new Matrix4().fromArray(M).multiply(new Matrix4().makeTranslation(x, y, z)))
          root.nodes[slot.bone].add(object)
        } catch (err) {
          console.warn('[look] accessory failed on the character', slot.field, err)
        }
      }),
  )
  return root
}

// Give back what a look holds, when its rig is thrown away.
export function disposeLook(root) {
  root?.userData?.outfit?.dispose?.()
}

// look: { equipped, proportions, skin, outfitKey, local } or null (the default character).
export async function buildLook(look) {
  const equipped = look?.equipped
  if (equipped && isEquipped(equipped.characterId)) {
    const character = await getCharacter(look.local ? undefined : equipped)
    if (character?.glbUrl) {
      try {
        return await customCharacter(character, equipped)
      } catch (err) {
        console.warn('[look] custom character failed', err)
      }
    }
  }
  const root = await loadBaseCharacter()
  if (!look) {
    applyProportions(root, null)
    return root
  }
  const outfit = await dressOutfit({ THREE, GLTFLoader, root, outfitKey: look.outfitKey })
  root.userData.outfit = outfit
  if (!outfit) {
    await attachEquippedAccessories(root, equipped, { skinTextureUrl: look.skin || undefined })
    if (equipped) await extraSlots(root, equipped)
  }
  applyProportions(root, look.proportions)
  return root
}
