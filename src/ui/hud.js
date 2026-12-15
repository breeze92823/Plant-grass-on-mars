import './hud.css'
import { MARS_LIST, PARTY } from '../config.js'
import { isEmbedded } from '../bloxity.js'

// The lobby HUD, plain DOM over the canvas:
//   banner        "Step onto a launch pad..." (top centre, under Boxity's toolbar if it overlaps)
//   party         "Your party n/4 • status" bar with a red X, and the seat list with Kick buttons
//   Pick a Mars   orange-headed panel: three Mars cards, the crew seats, LAUNCH, a closing timer
//   corner        music / sound toggles (top right; Boxity owns the top left), and the buttons
//                 rewards.js adds (Station Rewards)
//   toasts        short notes at the bottom (joins, kicks, ...)
//   overlays      the launch flash + title card, the intro title
// Game logic lives in lobby/; this file only draws what it is told and reports clicks.

const ICON_X = '<svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19" stroke="#1d1e2a" stroke-width="7" stroke-linecap="round"/><path d="M5 5l14 14M19 5L5 19" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/></svg>'
const ICON_PERSON = '<svg viewBox="0 0 24 24" fill="#111"><circle cx="12" cy="6.6" r="4.6"/><path d="M3.6 23c0-6.2 3.8-9.6 8.4-9.6s8.4 3.4 8.4 9.6z"/></svg>'
const ICON_MUSIC = '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/><path class="slash" d="M3 3l18 18"/></svg>'
const ICON_SOUND = '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/><path class="slash" d="M3 3l18 18"/></svg>'
export const ROCKET =
  '<svg class="rocket" viewBox="0 0 64 64"><g transform="rotate(40 32 32)">' +
  '<path d="M26 44c-2 6 0 12 6 16 6-4 8-10 6-16z" fill="#ffb02e"/><path d="M29 46c-1 4 0 7 3 10 3-3 4-6 3-10z" fill="#fff2a8"/>' +
  '<path d="M22 34l-8 10 10-2zM42 34l8 10-10-2z" fill="#e8434a" stroke="#1d1e2a" stroke-width="2" stroke-linejoin="round"/>' +
  '<path d="M32 4c9 7 12 18 10 40H22C20 22 23 11 32 4z" fill="#f4f6fb" stroke="#1d1e2a" stroke-width="2.4"/>' +
  '<path d="M32 4c4 3 7 7 8.5 12h-17C25 11 28 7 32 4z" fill="#e8434a" stroke="#1d1e2a" stroke-width="2.4" stroke-linejoin="round"/>' +
  '<circle cx="32" cy="26" r="5.5" fill="#6ec3ff" stroke="#1d1e2a" stroke-width="2.4"/><circle cx="30.5" cy="24.5" r="1.6" fill="#fff"/>' +
  '<rect x="28" y="42" width="8" height="4" rx="1" fill="#9aa3b8" stroke="#1d1e2a" stroke-width="2"/></g></svg>'

function el(tag, cls, html) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html != null) e.innerHTML = html
  return e
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// Taps on HUD buttons must not reach the world (pointer lock, touch look).
function tap(btn, fn) {
  btn.addEventListener('pointerdown', (e) => e.stopPropagation())
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    fn(e)
  })
}

// opts: { marsArt: [url], onPick(i), onLaunch(), onLaunchNow(), onClosePick(), onLeave(), onKick(id), onMusic(), onSound(), sfx }
export function createHud(opts) {
  const root = el('div', 'hud hidden')
  document.body.appendChild(root)

  // --- Top ---
  const top = el('div', 'hud-top hud-fade')
  const banner = el('div', 'hud-banner navy-pill ol-thin')
  const party = el('div', 'party off')
  const bar = el('div', 'party-bar navy-pill ol-thin')
  const pbTitle = el('span', 'pb-title', 'Your party')
  const pbCount = el('span', 'pb-count', '1/4')
  const pbDot = el('span', 'pb-dot', '•')
  const pbStatus = el('span', 'pb-status', 'Waiting for guests')
  const pbX = el('button', 'x-btn', ICON_X)
  pbX.setAttribute('aria-label', 'Leave party')
  tap(pbX, () => opts.onLeave())
  bar.append(pbTitle, pbCount, pbDot, pbStatus, pbX)
  // The leader's "stop waiting for guests" button (an open party only).
  const pbGo = el('button', 'launch-btn party-go off', `${ROCKET}<span class="ol">LAUNCH NOW</span>`)
  tap(pbGo, () => opts.onLaunchNow?.())
  const list = el('div', 'party-list navy-pill ol-thin')
  party.append(bar, pbGo, list)
  top.append(banner, party)

  // --- Corner ---
  const corner = el('div', 'hud-corner hud-fade')
  const musicBtn = el('button', 'round-btn', ICON_MUSIC)
  musicBtn.setAttribute('aria-label', 'Music')
  const soundBtn = el('button', 'round-btn', ICON_SOUND)
  soundBtn.setAttribute('aria-label', 'Sound effects')
  tap(musicBtn, () => opts.onMusic())
  tap(soundBtn, () => opts.onSound())
  corner.append(musicBtn, soundBtn)
  // Inside Boxity its menu has the volume sliders, and a game draws no settings buttons of its own.
  if (isEmbedded()) musicBtn.style.display = soundBtn.style.display = 'none'

  const toasts = el('div', 'hud-toasts')

  // --- Pick a Mars ---
  const pickWrap = el('div', 'pick-wrap')
  const pick = el('div', 'pick')
  const pickClose = el('button', 'x-btn pick-close', ICON_X)
  pickClose.setAttribute('aria-label', 'Close')
  tap(pickClose, () => opts.onClosePick())
  const head = el('div', 'pick-head')
  head.innerHTML = `${ROCKET}<h1 class="ol">Pick a Mars</h1>`
  const closes = el('span', 'closes ol-thin', 'Closes in 30 s')
  head.append(closes)
  const squares = PARTY.marsGrid * PARTY.marsGrid - 1
  const body = el('div', 'pick-body')
  body.innerHTML = `<p class="pick-info">New Mars &nbsp;·&nbsp; ${PARTY.marsGrid} × ${PARTY.marsGrid} &nbsp;·&nbsp; ${squares} squares &nbsp;·&nbsp; scales with party</p>`
  const main = el('div', 'pick-main')
  const cards = el('div', 'mars-cards')
  const cardEls = MARS_LIST.map((m, i) => {
    const c = el('button', 'mars-card')
    c.innerHTML = `<span class="mars-ring"><span class="mars-art" style="background-image:url(${opts.marsArt[i]});animation-delay:${-i * 9}s"></span></span><b>${esc(m.name)}</b><small>${esc(m.sub)}</small>`
    tap(c, () => opts.onPick(i))
    cards.append(c)
    return c
  })
  const crew = el('div', 'crew')
  const crewWho = el('span', '', 'Just you')
  const crewHead = el('div', 'crew-head')
  crewHead.append(el('b', '', 'Crew'), crewWho)
  const slots = el('div', 'crew-slots')
  const slotEls = Array.from({ length: PARTY.maxSize }, () => slots.appendChild(el('div', 'slot', '+')))
  const launch = el('button', 'launch-btn', `${ROCKET}<span class="ol">LAUNCH</span>`)
  tap(launch, () => opts.onLaunch())
  crew.append(crewHead, slots, el('p', '', 'Friends join by stepping on your pad'), launch)
  main.append(cards, crew)
  body.append(main)
  pick.append(pickClose, head, body)
  pickWrap.append(pick)

  // --- Overlays ---
  const flash = el('div', 'flash')
  const card = el('div', 'launch-card')
  const intro = el('div', 'intro-title')
  intro.innerHTML = '<h1 class="ol">PLANTING GRASS ON MARS</h1><p class="ol-thin">Greenhouse Station</p>'

  root.append(top, corner, toasts, pickWrap, flash, card, intro)

  let pickOpen = false
  let reserved = []
  const hideFns = []
  function layoutTop() {
    const w = window.innerWidth
    const margin = 12
    const cornerW = corner.offsetWidth + 20
    let left = margin
    let bottom = 0
    for (const a of reserved) {
      if (a.top < 130) {
        left = Math.max(left, a.left + a.width + margin)
        bottom = Math.max(bottom, a.top + a.height)
      }
    }
    // The corner buttons drop under a reserved area that reaches them (narrow phones).
    let cornerTop = 0
    for (const a of reserved) if (a.top < 130 && a.left + a.width > w - cornerW) cornerTop = Math.max(cornerTop, a.top + a.height + 8)
    corner.style.top = cornerTop ? `${cornerTop}px` : ''
    // Touch controls' small buttons sit right under this corner (touch.css reads it).
    document.documentElement.style.setProperty('--hud-corner-bottom', `${corner.offsetTop + corner.offsetHeight}px`)
    const right = w - margin - cornerW
    if (right - left >= 360) {
      const width = Math.min(880, right - left)
      top.style.left = `${left + (right - left - width) / 2}px`
      top.style.width = `${width}px`
      top.style.transform = 'none'
      root.style.setProperty('--top', '')
    } else {
      top.style.left = top.style.width = top.style.transform = ''
      const below = Math.max(bottom, corner.offsetTop + corner.offsetHeight, cornerTop + corner.offsetHeight)
      root.style.setProperty('--top', '')
      top.style.top = `${below + 8}px`
      return
    }
    top.style.top = ''
  }
  window.addEventListener('resize', layoutTop)
  let selected = 0
  let lastCrew = ''

  // Keyboard shortcuts while the panel is open: 1-3 pick, Enter launches.
  window.addEventListener('keydown', (e) => {
    if (!pickOpen || e.repeat) return
    const n = Number(e.key)
    if (n >= 1 && n <= MARS_LIST.length) opts.onPick(n - 1)
    else if (e.key === 'Enter') opts.onLaunch()
  })

  const hud = {
    setVisible(on) {
      root.classList.toggle('hidden', !on)
      if (!on) for (const fn of hideFns) fn()
    },
    setBanner(text) {
      if (text) banner.textContent = text
      banner.classList.toggle('off', !text)
    },
    setAudio(prefs) {
      musicBtn.classList.toggle('muted', !prefs.music)
      soundBtn.classList.toggle('muted', !prefs.sfx)
    },

    // --- What rewards.js adds ---
    // A round button in the corner, left of the audio toggles.
    addButton(icon, label, onTap) {
      const b = el('button', 'round-btn', icon)
      b.setAttribute('aria-label', label)
      tap(b, onTap)
      corner.insertBefore(b, musicBtn)
      layoutTop()
      return b
    },
    mount(node) {
      root.append(node)
    },
    // fn() when the lobby HUD is hidden (we left for Mars).
    onHide(fn) {
      hideFns.push(fn)
    },
    layout() {
      layoutTop()
    },

    // --- Pick a Mars ---
    get pickOpen() {
      return pickOpen
    },
    openPick(sel = 0) {
      pickOpen = true
      lastCrew = ''
      hud.selectMars(sel)
      pickWrap.classList.add('on')
      if (document.pointerLockElement) document.exitPointerLock?.()
    },
    closePick() {
      pickOpen = false
      pickWrap.classList.remove('on')
    },
    // [{ sub, locked }] per MARS_LIST card: what the card says under the name, and whether it is shut.
    setMarsInfo(list) {
      list.forEach((info, i) => {
        const c = cardEls[i]
        if (!c || !info) return
        c.querySelector('small').textContent = info.sub
        c.classList.toggle('locked', !!info.locked)
      })
    },
    selectMars(i) {
      selected = i
      cardEls.forEach((c, k) => c.classList.toggle('sel', k === i))
    },
    get selectedMars() {
      return selected
    },
    setPickTimer(seconds) {
      closes.textContent = `Closes in ${seconds} s`
      closes.classList.toggle('hot', seconds <= 5)
    },
    // members: [{ id, name, isPlayer }]
    setCrew(members) {
      const key = members.map((m) => m.id).join(',')
      if (key === lastCrew) return
      const prev = lastCrew ? lastCrew.split(',').length : 0
      lastCrew = key
      crewWho.textContent = members.length <= 1 ? 'Just you' : `${members.length} of ${PARTY.maxSize}`
      slotEls.forEach((s, i) => {
        const m = members[i]
        s.className = `slot${m ? ' me' : ''}${m && i >= prev ? ' pop' : ''}`
        s.innerHTML = m ? ICON_PERSON : '+'
        s.title = m ? m.name : 'Open seat'
      })
    },

    // --- Party bar + list ---
    // view: null | { members, status, hot, isLeader, selfId, canLaunch }
    setParty(view) {
      party.classList.toggle('off', !view)
      pbGo.classList.toggle('off', !view?.canLaunch)
      if (!view) return
      pbTitle.textContent = 'Your party'
      pbCount.textContent = `${view.members.length}/${PARTY.maxSize}`
      pbStatus.textContent = view.status
      pbStatus.classList.toggle('hot', !!view.hot)
      const others = view.members.filter((m) => m.id !== view.selfId)
      const key = `${view.isLeader}|${others.map((m) => m.id).join(',')}`
      if (list.dataset.key === key) return
      list.dataset.key = key
      list.textContent = ''
      for (let i = 0; i < PARTY.maxSize - 1; i++) {
        const m = others[i]
        const row = el('div', `party-row${m ? '' : ' open'}`)
        if (!m) {
          row.append(el('span', 'who', 'Open seat'))
        } else {
          row.append(el('span', 'who', `${esc(m.name)}<span class="handle">@${esc(m.handle)}</span>`))
          if (view.isLeader) {
            const kick = el('button', 'kick-btn ol-thin', 'Kick')
            tap(kick, () => opts.onKick(m.id))
            row.append(kick)
          } else if (m === view.members[0]) row.append(el('span', 'tag', 'Leader'))
        }
        list.append(row)
      }
    },

    toast(text, color = '#5ff4e6') {
      const t = el('div', 'toast ol-thin', `<i style="background:${color}"></i>${esc(text)}`)
      toasts.prepend(t)
      while (toasts.children.length > 3) toasts.lastChild.remove()
      setTimeout(() => {
        t.classList.add('out')
        setTimeout(() => t.remove(), 450)
      }, 2600)
    },

    // --- Overlays ---
    flash(on) {
      flash.classList.toggle('on', on)
    },
    launchCard(info) {
      if (!info) {
        card.classList.remove('on')
        return
      }
      card.innerHTML = `<span class="mars-art" style="background-image:url(${opts.marsArt[info.mars] ?? opts.marsArt[0]})"></span><h2 class="ol">${esc(info.title)}</h2><p>${esc(info.sub)}</p>`
      card.classList.add('on')
    },
    introTitle(on) {
      intro.classList.toggle('on', on)
    },

    // Boxity's toolbar / chat rectangles (top left) and our own corner buttons (top right):
    // the top row fits between them when there is room, else drops below them.
    setReserved(areas) {
      reserved = areas
      layoutTop()
    },
  }
  return hud
}
