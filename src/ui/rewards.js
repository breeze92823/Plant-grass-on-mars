import './rewards.css'
import { keepClock, onRoom, sendMessage, serverNow } from '../net.js'
import { sfx } from '../audio.js'
import { adsAvailable, rewardedAd } from '../bloxity.js'
import * as analytics from '../analytics.js'

// Station Rewards and the leaderboards (backend WorldRoom): the gift button in the lobby
// HUD's corner (no leaderboard button of our own: Boxity's toolbar has one), and its panel with three tabs: Daily (7-day calendar), Wheel (free spins) and
// Leaders (Level, money, playtime). The server decides everything and sends the dollar amounts;
// the money waits there and is paid into the wallet on the next landing. Only shown online.

const ICON_GIFT = '<svg viewBox="0 0 24 24"><path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13"/><path d="M12 7c-2-5-8-4-5 0zM12 7c2-5 8-4 5 0z"/></svg>'
const ICON_X = '<svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19" stroke="#1d1e2a" stroke-width="7" stroke-linecap="round"/><path d="M5 5l14 14M19 5L5 19" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/></svg>'

const WEDGE_COLORS = ['#f0862e', '#3f8be2', '#2fb38a', '#7d4fd8', '#e2563f', '#f2b632']
const BOARDS = [
  { id: 'level', name: 'Level' },
  { id: 'money', name: 'Money' },
  { id: 'playtime', name: 'Playtime' },
]
const TABS = [
  { id: 'daily', name: 'Daily' },
  { id: 'wheel', name: 'Wheel' },
  { id: 'top', name: 'Leaders' },
]
const SPIN_MS = 3200

const money = (n) => `$${Math.round(n || 0).toLocaleString('en-US')}`
function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}
function score(board, v) {
  if (board === 'money') return money(v)
  if (board === 'level') return `LV ${v}`
  return v >= 3600 ? `${Math.floor(v / 3600)}h ${Math.floor(v / 60) % 60}m` : `${Math.floor(v / 60)}m`
}

function el(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}
// Taps on the panel must not reach the world (pointer lock, touch look).
function tap(btn, fn) {
  btn.addEventListener('pointerdown', (e) => e.stopPropagation())
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    fn()
  })
}

export function createRewards(hud) {
  let view = null // the server's `rewards`
  let board = null // the server's `leaderboard`
  let online = false
  let isOpen = false
  let tab = 'daily'
  let boardTab = 'level'
  let busy = false // a claim or spin is on its way
  let spinning = null // { timer, result, view }
  let turn = 0 // the wheel's rotation, degrees
  let askedAt = 0

  // --- Buttons and panel -------------------------------------------------------------
  const giftBtn = hud.addButton(ICON_GIFT, 'Station rewards', () => open(tab))

  const wrap = el('div', 'rw-wrap')
  const panel = el('div', 'rw')
  panel.setAttribute('role', 'dialog')
  const head = el('div', 'rw-head')
  const title = el('h2', 'ol', 'Station Rewards')
  const x = el('button', 'x-btn')
  x.innerHTML = ICON_X
  x.setAttribute('aria-label', 'Close')
  tap(x, () => close())
  head.append(title, x)

  const tabBar = el('div', 'rw-tabs')
  const tabBtns = TABS.map((t) => {
    const b = el('button', 'rw-tab', t.name)
    tap(b, () => show(t.id))
    tabBar.append(b)
    return b
  })
  const body = el('div', 'rw-body')
  const foot = el('p', 'rw-foot')

  // Daily
  const dailyPane = el('div', 'rw-pane')
  const days = el('div', 'rw-days')
  const dayBtns = Array.from({ length: 7 }, (_, i) => {
    const b = el('button', 'rw-day')
    b.append(el('small', '', `Day ${i + 1}`), el('b'), el('span'))
    tap(b, () => claim(i))
    days.append(b)
    return b
  })
  const dailyNext = el('p', 'rw-next')
  dailyPane.append(days, dailyNext)

  // Wheel
  const wheelPane = el('div', 'rw-pane rw-wheel-pane')
  const dial = el('div', 'rw-dial')
  const wheel = el('div', 'rw-wheel')
  dial.append(wheel, el('i', 'rw-pointer'))
  const spinBtn = el('button', 'rw-spin')
  tap(spinBtn, () => spin())
  const spinNext = el('p', 'rw-next')
  // A rewarded ad for one more spin (only inside Boxity, where ads run).
  const adBtn = el('button', 'rw-ad', 'Watch an ad: +1 spin')
  tap(adBtn, async () => {
    if (busy || spinning) return
    busy = true
    render()
    const r = await rewardedAd('extra-spin')
    if (r.status === 'completed') {
      analytics.ad('show', 'rewarded', 'extra-spin')
      analytics.ad('rewarded', 'rewarded', 'extra-spin')
    } else if (r.status !== 'disabled') analytics.ad('failed', 'rewarded', 'extra-spin', r.status === 'error' ? 'error' : 'nofill')
    // The server checks the token with Boxity before it counts.
    if (r.status === 'completed' && r.rewardToken && sendMessage('adSpin', { rewardToken: r.rewardToken })) return
    busy = false
    hud.toast('No ad right now: try again later', '#ff9f5a')
    render()
  })
  wheelPane.append(dial, spinBtn, adBtn, spinNext)

  // Leaders
  const topPane = el('div', 'rw-pane')
  const boardBar = el('div', 'rw-boards')
  const boardBtns = BOARDS.map((bd) => {
    const b = el('button', 'rw-board', bd.name)
    tap(b, () => {
      boardTab = bd.id
      sfx.click()
      render()
    })
    boardBar.append(b)
    return b
  })
  const rows = el('ol', 'rw-rows')
  const rank = el('p', 'rw-next')
  topPane.append(boardBar, rows, rank)

  body.append(dailyPane, wheelPane, topPane)
  panel.append(head, tabBar, body, foot)
  wrap.append(panel)
  wrap.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
    if (e.target === wrap) close()
  })
  hud.mount(wrap)
  hud.onHide(() => close())

  // --- Actions -----------------------------------------------------------------------
  const ask = () => {
    askedAt = Date.now()
    sendMessage('rewards')
  }
  function open(next) {
    if (!online) return
    isOpen = true
    wrap.classList.add('on')
    if (document.pointerLockElement) document.exitPointerLock?.()
    sfx.open()
    ask() // the amounts follow our Level, which may have changed on Mars
    show(next, true)
  }
  function close() {
    if (!isOpen) return
    isOpen = false
    wrap.classList.remove('on')
    finishSpin()
    sfx.close()
  }
  function show(next, quiet = false) {
    tab = next
    if (!quiet) sfx.click()
    render()
  }
  function claim(i) {
    const d = view?.daily
    if (!d || busy || i >= d.unlocked || d.claimed.includes(i)) return
    busy = !!sendMessage('claimDaily', { day: i }) || busy
  }
  function spin() {
    if (busy || spinning || !(view?.spins?.left > 0)) return
    busy = true
    sfx.click()
    sendMessage('spin')
    render()
  }

  // The wheel turns to the prize the server rolled; the new totals show once it stops.
  function spinTo(result) {
    const wedges = view?.spins?.wedges ?? []
    const i = wedges.findIndex((w) => w.id === result.id)
    if (i < 0) return
    const slice = 360 / wedges.length
    const rest = (360 - (i + 0.5) * slice + 360) % 360 // the angle that puts wedge i under the pointer
    turn += 360 * 5 + ((rest - (turn % 360) + 360) % 360)
    wheel.style.transform = `rotate(${turn}deg)`
    sfx.whoosh()
    spinning = { timer: setTimeout(finishSpin, SPIN_MS + 100), result, view: null }
    render()
  }
  function finishSpin() {
    if (!spinning) return
    const s = spinning
    clearTimeout(s.timer)
    spinning = null
    if (s.view) view = s.view
    sfx.coin(1)
    hud.toast(`You won ${money(s.result.money)}! Paid when you land`, '#ffcf3a')
    render()
  }

  // --- Drawing ------------------------------------------------------------------------
  function render() {
    const d = view?.daily
    const s = view?.spins
    const now = serverNow()
    const claimable = !!d && d.claimed.length < d.unlocked
    giftBtn.classList.toggle('dot', claimable || (s?.left ?? 0) > 0)
    if (!isOpen) return

    title.textContent = tab === 'top' ? 'Leaderboards' : 'Station Rewards'
    TABS.forEach((t, i) => tabBtns[i].classList.toggle('on', t.id === tab))
    dailyPane.hidden = tab !== 'daily'
    wheelPane.hidden = tab !== 'wheel'
    topPane.hidden = tab !== 'top'

    foot.hidden = tab === 'top'
    foot.textContent = view?.error
      ? 'Rewards are unavailable right now. Try again in a moment.'
      : view?.gift > 0
        ? `${money(view.gift)} waiting: paid into your wallet when you land on Mars`
        : 'Rewards are paid into your wallet when you next land on Mars'

    dayBtns.forEach((b, i) => {
      const claimed = !!d?.claimed.includes(i)
      const ready = !!d && i < d.unlocked && !claimed
      b.className = `rw-day${claimed ? ' claimed' : ready ? ' ready' : ''}`
      b.disabled = !ready
      b.children[1].textContent = d ? money(d.money[i]) : '...'
      b.children[2].textContent = claimed ? 'Claimed' : ready ? 'Claim' : 'Locked'
    })
    dailyNext.textContent = d ? `Next day unlocks in ${clock(d.nextAt - now)}` : ''

    const wedges = s?.wedges ?? []
    if (wedges.length && wheel.dataset.key !== JSON.stringify(wedges)) {
      wheel.dataset.key = JSON.stringify(wedges)
      const slice = 360 / wedges.length
      wheel.style.background = `conic-gradient(${wedges.map((w, i) => `${WEDGE_COLORS[i % WEDGE_COLORS.length]} ${i * slice}deg ${(i + 1) * slice}deg`).join(', ')})`
      wheel.textContent = ''
      wedges.forEach((w, i) => {
        const label = el('div', 'rw-wedge')
        label.style.transform = `rotate(${(i + 0.5) * slice}deg)`
        const chance = el('small', '', `${w.chance}%`)
        label.append(el('b', 'ol-thin', money(w.money)), chance)
        wheel.append(label)
      })
    }
    const left = s?.left ?? 0
    adBtn.hidden = !adsAvailable()
    adBtn.disabled = busy || !!spinning
    spinBtn.disabled = busy || !!spinning || left < 1
    spinBtn.textContent = spinning ? 'Spinning...' : left > 0 ? `SPIN (${left})` : 'No spins left'
    spinNext.textContent = !s ? '' : left >= s.cap ? 'Free spins are full' : `Next free spin in ${clock(s.nextAt - now)}`

    BOARDS.forEach((bd, i) => boardBtns[i].classList.toggle('on', bd.id === boardTab))
    const list = board?.boards?.[boardTab] ?? []
    rows.textContent = ''
    if (!list.length) rows.append(el('li', 'empty', 'No scores yet: signed-in players appear here'))
    list.forEach((r, i) => {
      const li = el('li')
      li.append(el('span', 'n', `#${i + 1}`), el('span', 'who', r.name), el('b', '', score(boardTab, r.value)))
      rows.append(li)
    })
    const mine = board?.ranks?.[boardTab]
    rank.textContent = mine ? `Your rank: #${mine}` : 'You are not ranked yet'
  }

  // Countdowns tick while open; a day or a free spin coming due is fetched from the server.
  setInterval(() => {
    if (!online || !view?.daily) return
    const now = serverNow()
    const due = now >= view.daily.nextAt || (view.spins.left < view.spins.cap && now >= view.spins.nextAt)
    if (due && Date.now() - askedAt > 5000) ask()
    if (isOpen && tab !== 'top') render()
  }, 1000)

  // --- The server ----------------------------------------------------------------------
  function setOnline(on) {
    online = on
    giftBtn.hidden = !on
    hud.layout()
    if (!on) {
      close()
      view = board = null
      busy = false
    }
  }
  setOnline(false)

  onRoom((room) => {
    setOnline(!!room)
    if (!room) return
    busy = false
    room.onMessage('rewards', (m) => {
      keepClock(m)
      busy = false
      if (spinning) spinning.view = m // shown when the wheel stops
      else view = m
      render()
    })
    room.onMessage('leaderboard', (m) => {
      board = m
      render()
    })
    room.onMessage('dailyResult', (m) => {
      if (m?.ok) {
        analytics.design('rewards:daily:claim', (Number(m.day) || 0) + 1) // calendar day 1-7
        sfx.coin(1)
        hud.toast(`Daily reward: ${money(m.money)}! Paid when you land`, '#5ee0a6')
      } else {
        sfx.deny()
        if (m?.reason === 'save') hud.toast("Couldn't save that: try again", '#ff9f5a')
      }
    })
    room.onMessage('adResult', (m) => {
      busy = false
      analytics.design(`rewards:adspin:${m?.ok ? 'ok' : 'refused'}`)
      if (m?.ok) hud.toast('One more spin for you!', '#5ee0a6')
      else hud.toast("That ad couldn't be checked", '#ff9f5a')
    })
    room.onMessage('spinResult', (m) => {
      if (m?.ok) analytics.design('rewards:spin', Number(m.money) || undefined)
      if (m?.ok) spinTo(m)
      else {
        sfx.deny()
        if (m?.reason === 'save') hud.toast("Couldn't save that: try again", '#ff9f5a')
      }
    })
    ask()
  })

  return {
    open,
    close,
    get isOpen() {
      return isOpen
    },
  }
}
