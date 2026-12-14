import './hud.css'

// The Mars HUD, plain DOM over the canvas. It only draws what index.js tells
// it and reports clicks through `on`. World-anchored pieces (interaction
// prompt, waypoint pin, ring label, area billboards) take screen positions.

const SVG = {
  shop: '<svg viewBox="0 0 64 64"><path d="M14 24h36l-3 30H17z" fill="#ff8a2a" stroke="#1b1d26" stroke-width="4" stroke-linejoin="round"/><path d="M22 26v-6a10 10 0 0 1 20 0v6" fill="none" stroke="#1b1d26" stroke-width="4" stroke-linecap="round"/><path d="M24 36l8 8 10-14" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  map: '<svg viewBox="0 0 64 64"><path d="M6 14l16-6 20 6 16-6v42l-16 6-20-6-16 6z" fill="#f4d7b0" stroke="#1b1d26" stroke-width="3.5" stroke-linejoin="round"/><path d="M22 8v42M42 14v42" stroke="#1b1d26" stroke-width="3"/><path d="M10 34c8-8 14 6 22-2s14 2 22-6" stroke="#e24a3a" stroke-width="4" fill="none" stroke-dasharray="4 4"/><circle cx="46" cy="26" r="5" fill="#e24a3a" stroke="#1b1d26" stroke-width="2.5"/></svg>',
  base: '<svg viewBox="0 0 64 64"><path d="M10 30L32 10l22 20v24H38V40H26v14H10z" fill="#e9edf4" stroke="#1b1d26" stroke-width="3.5" stroke-linejoin="round"/></svg>',
  gear: '<svg viewBox="0 0 64 64"><path d="M32 6l5 7 8-3 2 8 8 2-3 8 7 5-7 5 3 8-8 2-2 8-8-3-5 7-5-7-8 3-2-8-8-2 3-8-7-5 7-5-3-8 8-2 2-8 8 3z" fill="#e9edf4" stroke="#1b1d26" stroke-width="3.5" stroke-linejoin="round"/><circle cx="32" cy="32" r="11" fill="#ff8a2a" stroke="#1b1d26" stroke-width="3.5"/><circle cx="32" cy="32" r="4.5" fill="#1b1d26"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19" stroke="#1b1d26" stroke-width="7" stroke-linecap="round"/><path d="M5 5l14 14M19 5L5 19" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/></svg>',
  cash: '<svg viewBox="0 0 80 64"><g stroke="#1b1d26" stroke-width="3" stroke-linejoin="round"><rect x="6" y="18" width="50" height="26" rx="4" fill="#5fcf5a" transform="rotate(-14 30 30)"/><rect x="10" y="22" width="50" height="26" rx="4" fill="#7ee06a" transform="rotate(-6 34 34)"/><circle cx="52" cy="42" r="14" fill="#ffd23a"/><circle cx="52" cy="42" r="8" fill="#ffb21d"/></g></svg>',
  soilTop: '<svg viewBox="0 0 30 22"><path d="M2 20c2-10 8-16 13-16s11 6 13 16z" fill="#5a3320" stroke="#1b1d26" stroke-width="2"/><circle cx="10" cy="12" r="2" fill="#8a5a3a"/><circle cx="18" cy="9" r="2.5" fill="#8a5a3a"/></svg>',
  dropTop: '<svg viewBox="0 0 30 26"><path d="M15 1c6 8 10 12 10 17a10 10 0 0 1-20 0C5 13 9 9 15 1z" fill="#4fb2ff" stroke="#1b1d26" stroke-width="2"/><ellipse cx="11" cy="17" rx="2" ry="3.5" fill="#d8f0ff"/></svg>',
  wrench: '<svg viewBox="0 0 64 64"><g transform="rotate(-45 32 32)"><rect x="27" y="8" width="10" height="48" rx="4" fill="#e9edf4" stroke="#1b1d26" stroke-width="3"/><circle cx="32" cy="12" r="9" fill="#e9edf4" stroke="#1b1d26" stroke-width="3"/></g><path d="M40 10l14 0-7 14z" fill="#3ccf5b" stroke="#1b1d26" stroke-width="3" stroke-linejoin="round" transform="rotate(180 47 17)"/></svg>',
}

function el(tag, cls, html) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html != null) e.innerHTML = html
  return e
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
// Taps on HUD buttons never reach the world (pointer lock, touch look, pouring).
function tap(btn, fn) {
  btn.addEventListener('pointerdown', (e) => e.stopPropagation())
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    fn(e)
  })
}
const money = (n) => '$' + Math.floor(n).toLocaleString('en-US')
const num2 = (v) => (v >= 100 ? Math.floor(v).toString() : v.toFixed(2))

export function createMarsHud(on) {
  const root = el('div', 'mh hidden')
  document.body.appendChild(root)
  const anchors = el('div')
  root.append(anchors)

  // --- Top left -----------------------------------------------------------------------
  const tl = el('div', 'mh-tl')
  const shopBtn = el('button', 'mh-shop ol', `${SVG.shop}<span>SHOP</span><span class="mh-key">B</span>`)
  tap(shopBtn, () => on.shop())
  const row = el('div', 'mh-row')
  const mapBtn = el('button', 'mh-sq', `${SVG.map}<span class="mh-key">M</span>`)
  // The base (marks, back to the station): Boxity draws the only Settings and Menu buttons.
  const setBtn = el('button', 'mh-sq', SVG.base)
  setBtn.setAttribute('aria-label', 'Mars base')
  tap(mapBtn, () => on.map())
  tap(setBtn, () => on.settings())
  row.append(mapBtn, setBtn)
  const free = el('button', 'mh-free pill', '<span class="k">V</span><span class="t">Free mouse</span>')
  tap(free, () => on.freeMouse())
  // Get on / off a vehicle you own (G).
  const rideBtn = el('button', 'mh-free mh-ride pill', '<span class="k">G</span><span class="t">Ride</span>')
  rideBtn.style.display = 'none'
  tap(rideBtn, () => on.ride?.())
  tl.append(shopBtn, row, free, rideBtn)

  // --- Top centre ---------------------------------------------------------------------
  const top = el('div', 'mh-top')
  const compass = el('div', 'mh-compass')
  const strip = el('div', 'mh-strip')
  const PX_PER_DEG = 3.4
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }
  for (let d = -360; d <= 720; d += 15) {
    const n = ((d % 360) + 360) % 360
    const t = el('div', 'mh-tick ol' + (names[n] ? (n === 0 ? ' north' : n % 90 === 0 ? ' big' : ' small') : ' bar'), names[n] ?? '')
    t.style.left = `${d * PX_PER_DEG}px`
    strip.append(t)
  }
  compass.append(strip, el('div', 'mh-center'))
  const mark = el('div', 'mh-mark ol', '<i></i><span>0 m</span>')
  const step = el('div', 'mh-step', '<div class="cap"></div><div class="hint"></div>')
  const toast = el('div', 'mh-toast ol')
  // Team trips: whose Mars this is and who is on it, or the countdown once the host has gone.
  const team = el('div', 'mh-team pill')
  team.style.display = 'none'
  top.append(compass, mark, step, toast, team)

  // --- Area panel -----------------------------------------------------------------------
  const area = el('div', 'mh-area')
  area.innerHTML = '<div class="lab">THIS AREA</div><div class="name"><img alt=""><span></span></div><div class="barrow"><div class="mh-bar"><i></i></div><div class="pct">0%</div></div><div class="left"></div>'
  const fillBtn = el('button', 'mh-fill ol', 'FILL THIS AREA<span class="mh-key">F</span>')
  tap(fillBtn, () => on.fill())
  area.append(fillBtn)

  // --- Bottom left ------------------------------------------------------------------------
  const bl = el('div', 'mh-bl')
  const moneyEl = el('div', 'mh-money ol', `${SVG.cash}<span>$0</span>`)
  // Level (economy.js, from XP): the number and the way to the next one.
  const levelEl = el('div', 'mh-level pill', '<b class="ol">LV 1</b><span class="mh-xp"><i></i></span>')
  const meters = el('div', 'mh-meters')
  const meter = (kind, icon) => {
    const m = el('div', `mh-meter ${kind}`, `<div class="mh-tankv"><i></i></div><div><div class="v ol">0.00</div><div class="cap ol">/ 1</div></div>`)
    m.querySelector('.mh-tankv').insertAdjacentHTML('afterbegin', '')
    const b = el('b', '', icon)
    m.querySelector('.mh-tankv').before(b)
    b.style.cssText = 'position:relative;left:auto;top:auto;transform:none;margin-right:-38px;z-index:1;align-self:flex-start;width:28px;height:22px;display:none'
    return m
  }
  const soilM = meter('soil', SVG.soilTop)
  const waterM = meter('water', SVG.dropTop)
  meters.append(soilM, waterM)
  // Terraform % (economy.js TERRAFORM): the planet's, and the way to its next stage.
  const terraEl = el('div', 'mh-terra pill', '<b class="ol">0%</b><span class="tt">terraformed</span><span class="mh-xp"><i></i></span><span class="nx"></span>')
  bl.append(terraEl, levelEl, moneyEl, meters)

  // --- Hotbar -----------------------------------------------------------------------------------
  const hot = el('div', 'mh-hot')
  const head = el('div', 'head', '<span class="tname ol"></span><span class="chip pill"><i></i><span class="ct">Hold to pour</span></span>')
  const slots = el('div', 'mh-slots')
  const slotEls = [0, 1].map((i) => {
    const b = el('button', 'mh-slot', `<span class="n ol">${i + 1}</span><img alt="">`)
    tap(b, () => on.slot(i))
    slots.append(b)
    return b
  })
  hot.append(head, slots, el('div', 'swap ol', 'Q swap'))

  // --- Touch: pour --------------------------------------------------------------------------------
  const pour = el('button', 'mh-pour ol', 'POUR')
  pour.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    try {
      pour.setPointerCapture(e.pointerId)
    } catch {
      // The finger may already be gone.
    }
    pour.classList.add('on')
    on.pour(true)
  })
  const release = () => {
    pour.classList.remove('on')
    on.pour(false)
  }
  pour.addEventListener('pointerup', release)
  pour.addEventListener('pointercancel', release)

  // --- World-anchored -------------------------------------------------------------------------------
  const prompt = el('button', 'mh-prompt mh-anchor', '<div class="e"><span>E</span></div><div><div class="t1"></div><div class="t2"></div></div>')
  tap(prompt, () => on.interact())
  const pin = el('div', 'mh-pin mh-anchor ol', '<span class="d">0 m</span><div class="dot"><i></i></div>')
  const ringLbl = el('div', 'mh-ringlbl mh-anchor ol')
  const bills = new Map()
  anchors.append(ringLbl, pin, prompt)

  // --- Cards ---------------------------------------------------------------------------------------------
  const card = el('div', 'mh-card', '<img alt=""><div><div class="k"></div><div class="tt ol"></div><div class="bb"></div><div class="ll"></div></div>')
  let cardTimer = 0
  const flash = el('div', 'mh-flash')
  let flashLeft = 0
  let flashTotal = 1

  // --- Panels ----------------------------------------------------------------------------------------------
  const veil = el('div', 'mh-veil')
  veil.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
    if (e.target === veil) on.closePanel()
  })
  let panelName = null

  root.append(tl, top, area, bl, hot, pour, card, veil, flash)

  // --- State helpers ------------------------------------------------------------------------------------------
  let lastMoney = -1
  let reserved = []
  function placeTopLeft() {
    let topPx = 0
    for (const a of reserved) if (a.left < 260 && a.top < 140) topPx = Math.max(topPx, a.top + a.height + 6)
    root.style.setProperty('--reserved-top', `${topPx}px`)
  }
  function anchor(elm, x, y) {
    elm.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
  }

  return {
    root,
    setVisible(v) {
      root.classList.toggle('hidden', !v)
      if (!v) veil.classList.remove('on')
    },
    setReserved(areas) {
      reserved = areas || []
      placeTopLeft()
    },
    // owned: a vehicle to ride; riding: on it now.
    setRide(owned, riding) {
      rideBtn.style.display = owned ? '' : 'none'
      const t = riding ? 'Get off' : 'Ride'
      if (rideBtn.querySelector('.t').textContent !== t) rideBtn.querySelector('.t').textContent = t
    },
    setFreeMouse(locked) {
      free.querySelector('.t').textContent = locked ? 'Free mouse' : 'Lock mouse'
    },
    setMoney(n) {
      if (Math.floor(n) === lastMoney) return
      if (lastMoney >= 0 && n > lastMoney) {
        moneyEl.classList.remove('pop')
        void moneyEl.offsetWidth
        moneyEl.classList.add('pop')
      }
      lastMoney = Math.floor(n)
      moneyEl.querySelector('span').textContent = money(n)
    },
    // { pct, stage, next, progress }: pct of the planet, its stage's name, the next one ('' at the
    // last), progress 0..1 toward it.
    setTerraform(t) {
      const pct = `${t.pct < 10 ? t.pct.toFixed(1) : Math.floor(t.pct)}%`
      const b = terraEl.querySelector('b')
      if (b.textContent !== pct) b.textContent = pct
      terraEl.querySelector('i').style.width = `${Math.round(t.progress * 100)}%`
      const nx = t.next ? `to ${t.next}` : t.stage
      const n = terraEl.querySelector('.nx')
      if (n.textContent !== nx) n.textContent = nx
      terraEl.title = `${t.stage}: ${pct} terraformed`
    },
    // progress: 0..1 through the level.
    setLevel(level, progress) {
      const t = `LV ${level}`
      const b = levelEl.querySelector('b')
      if (b.textContent !== t) b.textContent = t
      levelEl.querySelector('i').style.width = `${Math.round(progress * 100)}%`
    },
    setMeters(s, sCap, w, wCap, unitS = 'kg', unitW = 'L') {
      const set = (m, v, cap, unit) => {
        m.querySelector('i').style.height = `${Math.max(0, Math.min(1, v / cap)) * 100}%`
        m.querySelector('.v').textContent = num2(v)
        m.querySelector('.cap').textContent = `/ ${cap} ${unit}`
        m.classList.toggle('low', v < cap * 0.05)
      }
      set(soilM, s, sCap, unitS)
      set(waterM, w, wCap, unitW)
    },
    setHotbar(items, active, name, chip) {
      items.forEach((it, i) => {
        const img = slotEls[i].querySelector('img')
        if (img.getAttribute('src') !== it.icon) img.src = it.icon
        slotEls[i].classList.toggle('on', i === active)
      })
      head.querySelector('.tname').textContent = name
      head.querySelector('.ct').textContent = chip
      pour.textContent = active === 1 ? 'WATER' : 'POUR'
      pour.classList.toggle('water', active === 1)
    },
    setStep(cap, hint) {
      step.classList.toggle('nocap', !cap)
      step.querySelector('.cap').textContent = cap || ''
      step.querySelector('.hint').textContent = hint || ''
      step.style.display = cap || hint ? '' : 'none'
    },
    // null hides it; warn = the trip is ending.
    setTeam(text, warn = false) {
      team.style.display = text ? '' : 'none'
      if (!text) return
      if (team.textContent !== text) team.textContent = text
      team.classList.toggle('warn', warn)
    },
    toast(text, kind = 'ok', seconds = 2.2) {
      toast.textContent = text
      toast.className = `mh-toast ol on ${kind}`
      clearTimeout(toast._t)
      toast._t = setTimeout(() => toast.classList.remove('on'), seconds * 1000)
    },
    setArea(a) {
      if (!a) {
        area.style.display = 'none'
        return
      }
      area.style.display = ''
      area.querySelector('.lab').textContent = a.here ? 'THIS AREA' : 'NEXT AREA'
      const img = area.querySelector('.name img')
      if (img.getAttribute('src') !== a.icon) img.src = a.icon
      area.querySelector('.name span').textContent = a.name
      area.querySelector('.mh-bar i').style.width = `${a.pct}%`
      area.querySelector('.pct').textContent = `${Math.floor(a.pct)}%`
      area.querySelector('.left').textContent = `${a.left} square${a.left === 1 ? '' : 's'} left`
      fillBtn.classList.toggle('on', a.fillPrice > 0)
      fillBtn.classList.toggle('poor', !a.canFill)
      fillBtn.firstChild.textContent = `FILL THIS AREA ${money(a.fillPrice)}`
    },
    // kind 'grew' (green, kicker/title/body/link) or 'goal' (dark with an orange top).
    card(c, seconds = 5) {
      if (!c) {
        card.classList.remove('on')
        return
      }
      card.className = `mh-card ${c.kind === 'goal' ? 'goal' : ''}`
      card.querySelector('img').src = c.icon || ''
      card.querySelector('.k').textContent = c.kicker || ''
      card.querySelector('.tt').textContent = c.title || ''
      card.querySelector('.bb').textContent = c.body || ''
      card.querySelector('.ll').textContent = c.link || ''
      void card.offsetWidth
      card.classList.add('on')
      clearTimeout(cardTimer)
      cardTimer = setTimeout(() => card.classList.remove('on'), seconds * 1000)
    },
    // A white flash that fades over `seconds` (driven by tick, not a CSS transition).
    flash(seconds = 0.8) {
      flashLeft = flashTotal = seconds
      flash.style.opacity = 1
    },
    tick(dt) {
      if (flashLeft <= 0) return
      flashLeft = Math.max(0, flashLeft - dt)
      flash.style.opacity = (flashLeft / flashTotal) ** 2
    },
    setCompass(headingDeg, markBearing, markDist) {
      strip.style.transform = `translateX(${-headingDeg * PX_PER_DEG}px)`
      if (markBearing == null) {
        mark.style.opacity = 0
        return
      }
      let d = ((markBearing - headingDeg + 540) % 360) - 180
      const w = compass.clientWidth / 2 - 20
      const x = Math.max(-w, Math.min(w, d * PX_PER_DEG))
      mark.style.opacity = 1
      mark.style.left = `calc(50% + ${x}px)`
      mark.querySelector('span').textContent = `${Math.round(markDist)} m`
    },
    setPrompt(p) {
      if (!p) {
        prompt.classList.remove('on')
        return
      }
      prompt.classList.add('on')
      prompt.classList.toggle('poor', !!p.poor)
      prompt.querySelector('.t1').textContent = p.title
      prompt.querySelector('.t2').textContent = p.action
      // Keep it fully on screen (it is also the touch button).
      const hw = (prompt.offsetWidth || 200) / 2 + 8
      const hh = (prompt.offsetHeight || 64) / 2 + 8
      anchor(prompt, Math.max(hw, Math.min(window.innerWidth - hw, p.x)), Math.max(hh + 60, Math.min(window.innerHeight - hh - 90, p.y)))
    },
    setPin(p) {
      if (!p) {
        pin.classList.remove('on')
        return
      }
      pin.classList.add('on')
      pin.querySelector('.d').textContent = `${Math.round(p.dist)} m`
      const dot = pin.querySelector('.dot')
      const want = p.icon ? `<img src="${p.icon}" alt="">` : '<i></i>'
      if (dot.dataset.k !== (p.icon || 'dot')) {
        dot.innerHTML = want
        dot.dataset.k = p.icon || 'dot'
      }
      pin.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`
    },
    setRingLabel(p) {
      if (!p) {
        ringLbl.classList.remove('on')
        return
      }
      ringLbl.classList.add('on')
      ringLbl.textContent = p.text
      ringLbl.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, 0)`
    },
    // Area teaser cards floating over the marked areas: [{ id, x, y, scale, title, sub, foot, icon, blue }]
    setBillboards(list) {
      const seen = new Set()
      for (const b of list) {
        seen.add(b.id)
        let e = bills.get(b.id)
        if (!e) {
          e = el('div', 'mh-bill mh-anchor', '<img alt=""><div><div class="bt ol"></div><div class="bs"></div><div class="bf"></div></div>')
          anchors.prepend(e)
          bills.set(b.id, e)
        }
        e.classList.add('on')
        e.classList.toggle('blue', !!b.blue)
        if (e.querySelector('img').getAttribute('src') !== b.icon) e.querySelector('img').src = b.icon
        e.querySelector('.bt').textContent = b.title
        e.querySelector('.bs').textContent = b.sub || ''
        e.querySelector('.bf').textContent = b.foot || ''
        e.style.transform = `translate(${b.x}px, ${b.y}px) translate(-50%, -100%) scale(${b.scale})`
        e.style.opacity = b.alpha ?? 1
      }
      for (const [id, e] of bills) if (!seen.has(id)) e.classList.remove('on')
    },

    // --- Panels ---------------------------------------------------------------------------------
    get panel() {
      return panelName
    },
    closePanel() {
      panelName = null
      veil.classList.remove('on')
      veil.innerHTML = ''
    },
    // Upgrade list: { title, icon (svg/img html), cls, rows: [{ icon, name, desc, levels, level, note, button, state, onBuy, tint }] }
    openList(name, spec) {
      panelName = name
      veil.innerHTML = ''
      const p = el('div', `mh-panel ${spec.cls || ''}`)
      const ph = el('div', 'ph ol', `${spec.icon || ''}<span>${esc(spec.title)}</span>`)
      const x = el('button', 'mh-x', SVG.x)
      tap(x, () => on.closePanel())
      ph.append(x)
      const pb = el('div', 'pb')
      for (const r of spec.rows) {
        if (r.section) {
          pb.append(el('div', 'mh-sec ol', esc(r.section)))
          continue
        }
        const it = el('div', `mh-up ${r.tint || ''} ${r.locked ? 'lock' : ''}`)
        let lv = ''
        if (r.levels) {
          lv = '<div class="lv">' + Array.from({ length: r.levels }, (_, i) => `<i class="${i < r.level ? 'f' : ''}"></i>`).join('') + '</div>'
        }
        it.innerHTML = `<img src="${r.icon}" alt=""><div style="min-width:min(260px,40vw)"><div class="nm ol">${esc(r.name)}</div><div class="ds ol">${esc(r.desc)}</div></div><div class="mid">${lv}<div class="lt">${esc(r.note || '')}</div></div>`
        const b = el('button', `mh-buy ol ${r.state || ''}`, esc(r.button))
        tap(b, () => r.onBuy?.())
        it.append(b)
        pb.append(it)
      }
      p.append(ph, pb)
      veil.append(p)
      veil.classList.add('on')
    },
    openMap(spec) {
      panelName = 'map'
      veil.innerHTML = ''
      const p = el('div', 'mh-panel map')
      const ph = el('div', 'ph ol', `${SVG.map}<span>Map</span>`)
      const x = el('button', 'mh-x', SVG.x)
      tap(x, () => on.closePanel())
      ph.append(x)
      const wrap = el('div', 'mh-mapwrap')
      const col = el('div', 'mh-mapcol')
      col.append(spec.canvas, el('div', 'sel', esc(spec.selText)), el('div', 'stats', esc(spec.stats)))
      const leg = el('div', 'mh-legend')
      for (const [c, t] of spec.legend) leg.append(el('span', '', `<i style="background:${c}"></i>${esc(t)}`))
      col.append(leg)
      const list = el('div', 'mh-arealist')
      for (const a of spec.areas) {
        const b = el('button', a.done ? 'done' : a.selected ? 'on' : '', `<div class="an">${esc(a.name)} · ${a.squares} sq</div><div class="ab">${esc(a.blurb)}</div>`)
        tap(b, () => spec.onSelect(a.id))
        list.append(b)
      }
      wrap.append(col, list)
      p.append(ph, wrap)
      veil.append(p)
      veil.classList.add('on')
    },
    openSettings(spec) {
      panelName = 'settings'
      veil.innerHTML = ''
      const p = el('div', 'mh-panel settings')
      const ph = el('div', 'ph ol', `${SVG.base}<span>MARS BASE</span>`)
      const x = el('button', 'mh-x', SVG.x)
      tap(x, () => on.closePanel())
      ph.append(x)
      const body = el('div', 'mh-set')
      for (const r of spec.rows) {
        if (r.wide) {
          const b = el('button', `mh-wide ol ${r.cls || ''}`, esc(r.label))
          tap(b, r.onClick)
          body.append(b)
          continue
        }
        const row2 = el('div', 'r', `<span>${esc(r.label)}</span>`)
        const b = el('button', `mh-tog ol ${r.cls || ''}`, esc(r.value))
        tap(b, r.onClick)
        row2.append(b)
        body.append(row2)
      }
      p.append(ph, body)
      veil.append(p)
      veil.classList.add('on')
    },
  }
}

export const HUD_SVG = SVG
