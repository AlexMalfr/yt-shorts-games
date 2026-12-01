import { BOARD, COLORS, FONT, FOOTER, H, HEADER, PLATFORM_COLORS, W } from './layout'
import { drawPlant, drawShot, drawZombie } from './sprites'

const MAX_PARTICLES = 700
const ZOMBIE_TINT = { zombie: '#a3c585', coureur: '#f97316', brute: '#8b5cf6', ressort: '#14b8a6' }
const JUMP_TIME = 0.7

const fmt = (n) => Math.round(n).toLocaleString('fr-FR')
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

function mmss(sec) {
  const s = Math.max(0, Math.ceil(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function text(ctx, str, x, y, { size = 24, weight = 700, color = COLORS.text, align = 'left', baseline = 'middle' } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = baseline
  ctx.fillText(str, x, y)
}

function pill(ctx, x, y, w, h, fill) {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, h / 2)
  ctx.fill()
}

export class Renderer {
  constructor(ctx) {
    this.ctx = ctx
    this.catalog = null
    this.online = false
    this.displayLanes = 6
    this.particles = []
    this.floaters = []
    this.labels = []
    this.feed = []
    this.flashes = []
    this.banner = null
    this.shakeUntil = 0
    this.shakePower = 0
    this.hitFlash = new Map()
    this.jumpStart = new Map()
    this.lastHp = new Map()
    this.now = 0
  }

  // ---------------------------------------------------------------- setup
  setCatalog(catalog) {
    this.catalog = catalog
    this.plantKeys = catalog.plants.map((p) => p.key)
    this.zombieKeys = catalog.zombies.map((z) => z.key)
  }

  setOnline(online) {
    this.online = online
  }

  get cols() {
    return this.catalog?.cols ?? 9
  }

  laneH() {
    return BOARD.h / this.displayLanes
  }

  colW() {
    return BOARD.w / (this.cols + 1)
  }

  ly(lane) {
    return BOARD.y + (lane + 0.5) * this.laneH()
  }

  lx(x) {
    return BOARD.x + x * this.colW()
  }

  spriteSize() {
    return Math.min(this.laneH() * (this.laneH() < 60 ? 1.15 : 0.92), this.colW() * 0.95)
  }

  // ---------------------------------------------------------- server data
  onSnapshot(snap) {
    const now = this.now
    const seen = new Set()
    for (const z of snap.zombies) {
      const [id, , , , hp, state] = z
      seen.add(id)
      const prev = this.lastHp.get(id)
      if (prev !== undefined && hp < prev - 0.001) this.hitFlash.set(id, now + 0.12)
      this.lastHp.set(id, hp)
      if (state === 2 && !this.jumpStart.has(id)) this.jumpStart.set(id, now)
      if (state !== 2) this.jumpStart.delete(id)
    }
    for (const id of this.lastHp.keys()) {
      if (!seen.has(id)) {
        this.lastHp.delete(id)
        this.hitFlash.delete(id)
        this.jumpStart.delete(id)
      }
    }
  }

  onEvents(events) {
    const now = this.now
    for (const e of events) {
      switch (e.k) {
        case 'cmd':
          this.feed.unshift({ ...e, at: now })
          if (this.feed.length > 5) this.feed.length = 5
          if (e.ok && !e.bot) this.addLabel(e, now)
          break
        case 'kill':
          this.burst(e.lane, e.x, ZOMBIE_TINT[this.zombieKeys?.[e.type]] ?? '#a3c585', 16, 1)
          this.floater(e.lane, e.x, `+${fmt(e.pts)}`, COLORS.plant)
          break
        case 'eaten':
          this.burst(e.lane, e.col + 0.5, '#22c55e', 12, 0.8)
          this.floater(e.lane, e.col + 0.5, `+${fmt(e.pts)}`, COLORS.zombie)
          break
        case 'breach':
          this.flashes.push({ lane: e.lane, color: '244,63,94', until: now + 0.9, dur: 0.9 })
          this.floater(e.lane, 0.6, `+${fmt(e.pts)}`, COLORS.danger, 1.3)
          this.shake(0.25, 6)
          break
        case 'boom':
          this.flashes.push({ lane: e.lane, color: '251,146,60', until: now + 0.5, dur: 0.5, span: 1 })
          this.burst(e.lane, e.col + 0.5, '#fb923c', 34, 2.2)
          this.burst(e.lane, e.col + 0.5, '#fde047', 18, 1.6)
          this.shake(0.35, 10)
          break
        case 'hit':
          this.burst(e.lane, e.x, this.plantKeys?.[e.kind] === 'menthe' ? '#bae6fd' : '#ecfccb', 4, 0.5)
          break
        case 'sap':
          this.floater(e.lane, e.col + 0.5, `+${e.amount}`, COLORS.gold, 0.8)
          break
        case 'wither':
          this.burst(e.lane, e.col + 0.5, '#a16207', 8, 0.6)
          break
        case 'jump':
          this.burst(e.lane, e.x, '#d6d3d1', 6, 0.5)
          break
        case 'wave':
          this.banner = { kind: 'wave', start: now, until: now + 2.6 }
          break
        case 'round_end':
          this.banner = { kind: 'round', start: now, until: now + 6.5, ...e }
          break
        default:
          break
      }
    }
  }

  // -------------------------------------------------------------- effects
  addLabel(e, now) {
    const parts = e.text.split(' ')
    const lane = Number(parts[1]) - 1
    const x = e.team === 'plants' ? Number(parts[2]) - 0.5 : this.cols + 0.5
    this.labels.push({ lane, x, user: e.user, platform: e.platform, start: now, until: now + 2.4 })
    if (this.labels.length > 40) this.labels.shift()
  }

  burst(lane, x, color, count, power = 1) {
    const s = this.spriteSize()
    for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
      const a = Math.random() * Math.PI * 2
      const v = (40 + Math.random() * 160) * power * clamp(s / 60, 0.5, 1.6)
      const life = 0.35 + Math.random() * 0.45
      this.particles.push({
        lane, x, dx: 0, dy: 0,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60 * power,
        life, max: life, color, size: (2 + Math.random() * 4) * clamp(s / 60, 0.6, 1.8),
      })
    }
  }

  floater(lane, x, label, color, scale = 1) {
    this.floaters.push({ lane, x, label, color, scale, t: 0, max: 1.1 })
    if (this.floaters.length > 60) this.floaters.shift()
  }

  shake(duration, power) {
    this.shakeUntil = Math.max(this.shakeUntil, this.now + duration)
    this.shakePower = Math.max(power, this.now < this.shakeUntil ? this.shakePower : 0)
  }

  // ---------------------------------------------------------------- frame
  frame(view, now, dt) {
    this.now = now
    const ctx = this.ctx
    ctx.fillStyle = COLORS.bg
    ctx.fillRect(0, 0, W, H)
    if (!view || !this.catalog) {
      this.drawWaiting()
      return
    }
    const snap = view.latest
    this.displayLanes += (snap.lanes - this.displayLanes) * Math.min(1, dt * 3.5)
    if (Math.abs(snap.lanes - this.displayLanes) < 0.005) this.displayLanes = snap.lanes

    ctx.save()
    if (now < this.shakeUntil) {
      const k = (this.shakeUntil - now) * 4
      ctx.translate((Math.random() - 0.5) * this.shakePower * k, (Math.random() - 0.5) * this.shakePower * k)
    }
    this.drawBoard(view, now)
    this.updateEffects(dt)
    this.drawEffects(now)
    ctx.restore()

    this.drawHeader(snap, now)
    this.drawFooter(snap, now)
    this.drawBanner(now)
    if (!this.online) this.drawOffline()
  }

  // ---------------------------------------------------------------- board
  drawBoard(view, now) {
    const ctx = this.ctx
    const cols = this.cols
    const lh = this.laneH()
    const cw = this.colW()
    const lanes = Math.ceil(this.displayLanes - 0.001)

    ctx.save()
    ctx.beginPath()
    ctx.roundRect(0, BOARD.y, W, BOARD.h, 0)
    ctx.clip()

    // lawn + street
    for (let lane = 0; lane < lanes; lane++) {
      const y = BOARD.y + lane * lh
      const palette = lane % 2 ? COLORS.lawnAlt : COLORS.lawn
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = palette[c % 2]
        ctx.fillRect(this.lx(c), y, cw + 0.5, lh + 0.5)
      }
      ctx.fillStyle = COLORS.road[lane % 2]
      ctx.fillRect(this.lx(cols), y, cw + 1, lh + 0.5)
    }
    // street edge + subtle lane separators
    const g = ctx.createLinearGradient(this.lx(cols) - 18, 0, this.lx(cols) + 6, 0)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(1, 'rgba(0,0,0,0.35)')
    ctx.fillStyle = g
    ctx.fillRect(this.lx(cols) - 18, BOARD.y, 24, BOARD.h)
    if (lh > 14) {
      ctx.fillStyle = 'rgba(0,0,0,0.10)'
      for (let lane = 1; lane < lanes; lane++) ctx.fillRect(BOARD.x, BOARD.y + lane * lh - 1, BOARD.w, 2)
    }

    // lane flashes (breach, explosions)
    this.flashes = this.flashes.filter((f) => f.until > now)
    for (const f of this.flashes) {
      const k = (f.until - now) / f.dur
      const span = f.span ?? 0
      ctx.fillStyle = `rgba(${f.color},${0.45 * k})`
      ctx.fillRect(BOARD.x, BOARD.y + (f.lane - span) * lh, BOARD.w, lh * (1 + span * 2))
    }

    // the garden's fence (left gutter) with lane numbers
    ctx.fillStyle = '#2a1d14'
    ctx.fillRect(0, BOARD.y, BOARD.x, BOARD.h)
    ctx.fillStyle = '#6b4f35'
    for (let y = BOARD.y; y < BOARD.y + BOARD.h; y += 22) {
      ctx.beginPath()
      ctx.moveTo(BOARD.x - 14, y + 20)
      ctx.lineTo(BOARD.x - 14, y + 6)
      ctx.lineTo(BOARD.x - 8, y)
      ctx.lineTo(BOARD.x - 2, y + 6)
      ctx.lineTo(BOARD.x - 2, y + 20)
      ctx.fill()
    }
    const numSize = clamp(lh * 0.5, 12, 34)
    for (let lane = 0; lane < lanes; lane++) {
      const y = this.ly(lane)
      const pw = numSize * 1.75
      pill(ctx, 30 - pw / 2, y - numSize * 0.62, pw, numSize * 1.24, 'rgba(10,15,29,0.85)')
      text(ctx, String(lane + 1), 30, y + 1, { size: numSize, weight: 800, align: 'center' })
    }

    this.drawEntities(view, now)
    ctx.restore()

    // column numbers above the board
    ctx.fillStyle = COLORS.panel
    ctx.fillRect(0, BOARD.y - 26, W, 26)
    for (let c = 0; c < cols; c++) {
      text(ctx, String(c + 1), this.lx(c + 0.5), BOARD.y - 13, { size: 20, weight: 800, color: COLORS.muted, align: 'center' })
    }
    text(ctx, 'RUE', this.lx(cols + 0.5), BOARD.y - 13, { size: 15, weight: 800, color: '#6b5d80', align: 'center' })
  }

  drawEntities(view, now) {
    const ctx = this.ctx
    const { a, b, alpha } = view
    const s = this.spriteSize()
    const lh = this.laneH()
    const lanes = b.lanes

    // plants
    for (const [id, type, lane, col, hp, charge, age] of b.plants) {
      if (lane >= lanes) continue
      const key = this.plantKeys[type]
      const x = this.lx(col + 0.5)
      const y = this.ly(lane)
      drawPlant(ctx, key, x, y, s, now, { seed: id % 7, hp, charge, age })
      if (hp < 0.999 && key !== 'piment' && s > 22) this.hpBar(x, y - s * 0.52, s * 0.5, hp, COLORS.plant)
    }

    // zombies, interpolated
    const prev = a === b ? null : indexById(a, 'zombies')
    const zombies = [...b.zombies].sort((p, q) => p[2] - q[2] || q[3] - p[3])
    for (const [id, type, lane, x, hp, state, slowed] of zombies) {
      if (lane >= lanes) continue
      const key = this.zombieKeys[type]
      const before = prev?.get(id)
      const ix = before ? before[3] + (x - before[3]) * alpha : x
      const px = this.lx(ix)
      const py = this.ly(lane)
      let lift = 0
      if (state === 2) {
        const p = clamp((now - (this.jumpStart.get(id) ?? now)) / JUMP_TIME, 0, 1)
        lift = Math.sin(p * Math.PI) * 55
      }
      const flash = (this.hitFlash.get(id) ?? 0) > now
      if (slowed) {
        ctx.fillStyle = 'rgba(125,211,252,0.28)'
        ctx.beginPath()
        ctx.ellipse(px, py, s * 0.36, s * 0.48, 0, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.save()
      if (flash) ctx.filter = 'brightness(1.8)'
      drawZombie(ctx, key, px, py, s, now, { seed: id % 11, state, lift })
      ctx.restore()
      if (hp < 0.999 && s > 22) this.hpBar(px, py - s * 0.58 - (lift * s) / 100, s * 0.5, hp, COLORS.danger)
    }

    // projectiles, interpolated
    const prevShots = a === b ? null : indexById(a, 'shots')
    for (const [id, kind, lane, x] of b.shots) {
      if (lane >= lanes) continue
      const before = prevShots?.get(id)
      const ix = before ? before[3] + (x - before[3]) * alpha : x
      drawShot(ctx, this.plantKeys[kind], this.lx(ix), this.ly(lane) - lh * 0.08, s)
    }
  }

  hpBar(x, y, w, ratio, color) {
    const ctx = this.ctx
    const h = Math.max(3, w * 0.1)
    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    ctx.beginPath()
    ctx.roundRect(x - w / 2 - 1, y - 1, w + 2, h + 2, h)
    ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x - w / 2, y, w * clamp(ratio, 0, 1), h, h)
    ctx.fill()
  }

  // -------------------------------------------------------------- effects
  updateEffects(dt) {
    for (const p of this.particles) {
      p.life -= dt
      p.dx += p.vx * dt
      p.dy += p.vy * dt
      p.vy += 420 * dt
      p.vx *= 0.98
    }
    this.particles = this.particles.filter((p) => p.life > 0)
    for (const f of this.floaters) f.t += dt
    this.floaters = this.floaters.filter((f) => f.t < f.max)
    this.labels = this.labels.filter((l) => l.until > this.now)
  }

  drawEffects(now) {
    const ctx = this.ctx
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1)
      ctx.fillStyle = p.color
      ctx.fillRect(this.lx(p.x) + p.dx - p.size / 2, this.ly(p.lane) + p.dy - p.size / 2, p.size, p.size)
    }
    ctx.globalAlpha = 1

    const s = this.spriteSize()
    for (const f of this.floaters) {
      const k = f.t / f.max
      ctx.globalAlpha = 1 - k * k
      const size = clamp(s * 0.42, 18, 44) * f.scale
      const x = this.lx(f.x)
      const y = this.ly(f.lane) - s * 0.3 - k * 50
      ctx.font = `900 ${size}px ${FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineWidth = size * 0.18
      ctx.strokeStyle = 'rgba(0,0,0,0.75)'
      ctx.strokeText(f.label, x, y)
      ctx.fillStyle = f.color
      ctx.fillText(f.label, x, y)
    }
    ctx.globalAlpha = 1

    // who just played what
    for (const l of this.labels) {
      const t = now - l.start
      const fade = Math.min(1, (l.until - now) / 0.4, t / 0.15)
      ctx.globalAlpha = clamp(fade, 0, 1)
      const size = clamp(this.laneH() * 0.42, 15, 26)
      ctx.font = `800 ${size}px ${FONT}`
      const label = l.user
      const w = ctx.measureText(label).width + size * 1.4
      const x = clamp(this.lx(l.x) - w / 2, BOARD.x + 4, W - w - 6)
      const y = this.ly(l.lane) - this.spriteSize() * 0.55 - size * 1.2 - t * 8
      pill(ctx, x, y, w, size * 1.35, 'rgba(10,15,29,0.88)')
      ctx.fillStyle = PLATFORM_COLORS[l.platform] ?? PLATFORM_COLORS.web
      ctx.beginPath()
      ctx.arc(x + size * 0.6, y + size * 0.675, size * 0.24, 0, Math.PI * 2)
      ctx.fill()
      text(ctx, label, x + size * 1.0, y + size * 0.7, { size, weight: 800 })
    }
    ctx.globalAlpha = 1
  }

  // --------------------------------------------------------------- header
  drawHeader(snap, now) {
    const ctx = this.ctx
    const g = ctx.createLinearGradient(0, 0, 0, HEADER.h)
    g.addColorStop(0, '#0d1529')
    g.addColorStop(1, COLORS.panel)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, HEADER.h)

    // title
    ctx.font = `900 52px ${FONT}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    let x = 36
    for (const [str, color] of [['POTAGER', COLORS.plant], [' vs ', COLORS.muted], ['HORDE', COLORS.zombie]]) {
      ctx.fillStyle = color
      ctx.fillText(str, x, 58)
      x += ctx.measureText(str).width
    }
    // round + timer
    const r = snap.round
    text(ctx, `MANCHE ${r.n}`, W - 36, 40, { size: 22, weight: 800, color: COLORS.muted, align: 'right' })
    const urgent = r.remaining <= 30
    text(ctx, mmss(r.remaining), W - 36, 78, {
      size: 44, weight: 900, align: 'right',
      color: urgent && Math.floor(now * 2) % 2 ? COLORS.danger : COLORS.text,
    })

    // tug of war
    const bx = 36
    const bw = W - 72
    const by = 108
    const bh = 56
    const total = r.plants + r.zombies
    const share = total > 0 ? r.plants / total : 0.5
    this.share = this.share === undefined ? share : this.share + (share - this.share) * 0.08
    const split = bx + bw * clamp(this.share, 0.1, 0.9)
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(bx, by, bw, bh, bh / 2)
    ctx.clip()
    let grad = ctx.createLinearGradient(bx, 0, split, 0)
    grad.addColorStop(0, COLORS.plantDeep)
    grad.addColorStop(1, COLORS.plant)
    ctx.fillStyle = grad
    ctx.fillRect(bx, by, split - bx, bh)
    grad = ctx.createLinearGradient(split, 0, bx + bw, 0)
    grad.addColorStop(0, COLORS.zombie)
    grad.addColorStop(1, COLORS.zombieDeep)
    ctx.fillStyle = grad
    ctx.fillRect(split, by, bx + bw - split, bh)
    ctx.fillStyle = 'rgba(255,255,255,0.18)'
    ctx.fillRect(bx, by, bw, bh * 0.4)
    ctx.restore()
    ctx.fillStyle = '#fff'
    ctx.shadowColor = '#fff'
    ctx.shadowBlur = 16
    ctx.fillRect(split - 2.5, by - 6, 5, bh + 12)
    ctx.shadowBlur = 0
    text(ctx, fmt(r.plants), bx + 26, by + bh / 2 + 1, { size: 34, weight: 900, color: '#052e16' })
    text(ctx, fmt(r.zombies), bx + bw - 26, by + bh / 2 + 1, { size: 34, weight: 900, color: '#1e0b3d', align: 'right' })

    // energy bars
    const ey = 190
    this.energyBar(36, ey, 330, 'SÈVE', snap.energy.plants, COLORS.plant, COLORS.plantDeep)
    this.energyBar(W - 36 - 330, ey, 330, 'CHAIR', snap.energy.zombies, COLORS.zombie, COLORS.zombieDeep)

    // centre stats
    const cx = W / 2
    text(ctx, `${snap.wins.plants}`, cx - 30, ey + 6, { size: 34, weight: 900, color: COLORS.plant, align: 'right' })
    text(ctx, '–', cx, ey + 6, { size: 30, weight: 900, color: COLORS.muted, align: 'center' })
    text(ctx, `${snap.wins.zombies}`, cx + 30, ey + 6, { size: 34, weight: 900, color: COLORS.zombie, align: 'left' })
    text(ctx, 'VICTOIRES', cx, ey + 36, { size: 14, weight: 800, color: COLORS.muted, align: 'center' })
    const wave = snap.nextWave
    const waveColor = wave < 6 && Math.floor(now * 3) % 2 ? COLORS.zombie : COLORS.muted
    text(ctx, `${snap.players} joueur${snap.players > 1 ? 's' : ''}`, 420, ey + 34, { size: 17, weight: 700, color: COLORS.muted, align: 'center' })
    text(ctx, `vague ${mmss(wave)}`, W - 420, ey + 34, { size: 17, weight: 700, color: waveColor, align: 'center' })
  }

  energyBar(x, y, w, label, [value, cap], color, deep) {
    const ctx = this.ctx
    text(ctx, label, x, y - 8, { size: 15, weight: 800, color: COLORS.muted })
    text(ctx, `${fmt(value)} / ${fmt(cap)}`, x + w, y - 8, { size: 15, weight: 700, color: COLORS.muted, align: 'right' })
    pill(ctx, x, y + 4, w, 20, 'rgba(255,255,255,0.07)')
    const ratio = clamp(value / cap, 0, 1)
    if (ratio > 0.02) {
      const g = ctx.createLinearGradient(x, 0, x + w, 0)
      g.addColorStop(0, deep)
      g.addColorStop(1, color)
      pill(ctx, x, y + 4, Math.max(20, w * ratio), 20, g)
    }
    // tick marks for common costs
    ctx.fillStyle = 'rgba(10,15,29,0.5)'
    for (const cost of [50, 100]) {
      const tx = x + w * (cost / cap)
      if (tx < x + w - 4) ctx.fillRect(tx - 1, y + 6, 2, 16)
    }
  }

  // --------------------------------------------------------------- footer
  drawFooter(snap, now) {
    const ctx = this.ctx
    const top = FOOTER.y
    ctx.fillStyle = COLORS.panel
    ctx.fillRect(0, top - 14, W, H - top + 14)
    ctx.fillStyle = COLORS.line
    ctx.fillRect(0, top - 14, W, 2)

    // how to play
    text(ctx, 'ÉCRIS DANS LE CHAT', 36, top + 18, { size: 18, weight: 900, color: COLORS.gold })
    this.example(250, top + 18, 'cactus 5 2', '→ plante ligne 5, case 2', COLORS.plant)
    this.example(650, top + 18, 'brute 8', '→ zombie ligne 8', COLORS.zombie)

    // unit cards
    const plants = this.catalog.plants
    const cw = (W - 72 - 10 * (plants.length - 1)) / plants.length
    plants.forEach((p, i) => this.card(36 + i * (cw + 10), top + 46, cw, 112, p, 'plant', now))
    const zombies = this.catalog.zombies
    const zw = (W - 72 - 10 * (zombies.length - 1)) / zombies.length
    zombies.forEach((z, i) => this.card(36 + i * (zw + 10), top + 168, zw, 84, z, 'zombie', now))

    // feed + round leaders
    const fy = top + 266
    text(ctx, 'DERNIÈRES COMMANDES', 36, fy, { size: 14, weight: 800, color: COLORS.muted })
    this.feed.forEach((f, i) => {
      const y = fy + 26 + i * 25
      const age = now - f.at
      ctx.globalAlpha = clamp(1.2 - age / 12, 0.35, 1) * (f.bot ? 0.6 : 1)
      ctx.fillStyle = PLATFORM_COLORS[f.bot ? 'bot' : f.platform] ?? PLATFORM_COLORS.web
      ctx.beginPath()
      ctx.arc(42, y, 5, 0, Math.PI * 2)
      ctx.fill()
      text(ctx, f.user.slice(0, 16), 56, y, { size: 19, weight: 800 })
      const teamColor = f.team === 'zombies' ? COLORS.zombie : f.team === 'plants' ? COLORS.plant : COLORS.muted
      text(ctx, f.text, 250, y, { size: 19, weight: 700, color: teamColor })
      if (!f.ok) text(ctx, f.msg, 400, y, { size: 16, weight: 700, color: COLORS.danger })
      ctx.globalAlpha = 1
    })

    const lx = 640
    text(ctx, 'TOP DE LA MANCHE', lx, fy, { size: 14, weight: 800, color: COLORS.muted })
    if (!snap.top.length) {
      text(ctx, 'Personne… à toi de jouer !', lx, fy + 26, { size: 18, weight: 700, color: COLORS.muted })
    }
    snap.top.slice(0, 5).forEach((p, i) => {
      const y = fy + 26 + i * 25
      text(ctx, `${i + 1}.`, lx, y, { size: 18, weight: 900, color: i === 0 ? COLORS.gold : COLORS.muted })
      ctx.fillStyle = PLATFORM_COLORS[p.platform] ?? PLATFORM_COLORS.web
      ctx.beginPath()
      ctx.arc(lx + 34, y, 5, 0, Math.PI * 2)
      ctx.fill()
      text(ctx, p.name.slice(0, 14), lx + 46, y, { size: 19, weight: 800 })
      text(ctx, fmt(p.plants + p.zombies), W - 36, y, { size: 19, weight: 900, color: COLORS.gold, align: 'right' })
    })
  }

  example(x, y, cmd, label, color) {
    const ctx = this.ctx
    ctx.font = `800 20px ${FONT}`
    const w = ctx.measureText(cmd).width + 22
    pill(ctx, x, y - 16, w, 32, 'rgba(255,255,255,0.08)')
    text(ctx, cmd, x + 11, y + 1, { size: 20, weight: 800, color })
    text(ctx, label, x + w + 10, y + 1, { size: 17, weight: 600, color: COLORS.muted })
  }

  card(x, y, w, h, unit, kind, now) {
    const ctx = this.ctx
    const color = kind === 'plant' ? COLORS.plant : COLORS.zombie
    ctx.fillStyle = COLORS.panelHi
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, 14)
    ctx.fill()
    ctx.strokeStyle = kind === 'plant' ? 'rgba(74,222,128,0.25)' : 'rgba(179,140,255,0.25)'
    ctx.lineWidth = 2
    ctx.stroke()
    if (kind === 'plant') {
      drawPlant(ctx, unit.key, x + w / 2, y + 38, 58, now, { seed: 1, hp: 1, charge: 0, age: 0 })
      text(ctx, unit.key, x + w / 2, y + 82, { size: 21, weight: 900, color, align: 'center' })
      text(ctx, `${unit.cost}`, x + w / 2, y + 102, { size: 15, weight: 800, color: COLORS.muted, align: 'center' })
    } else {
      drawZombie(ctx, unit.key, x + 42, y + h / 2 + 2, 66, now, { seed: 3, state: 0, lift: 0 })
      text(ctx, unit.key, x + 82, y + 28, { size: 22, weight: 900, color })
      text(ctx, unit.description, x + 82, y + 52, { size: 14, weight: 600, color: COLORS.muted })
      text(ctx, `${unit.cost}`, x + w - 14, y + 28, { size: 15, weight: 800, color: COLORS.muted, align: 'right' })
    }
  }

  // -------------------------------------------------------------- banners
  drawBanner(now) {
    const b = this.banner
    if (!b || now > b.until) return
    const ctx = this.ctx
    const t = now - b.start
    const out = Math.min(1, (b.until - now) / 0.4)
    const appear = Math.min(1, t / 0.25)
    ctx.save()
    ctx.globalAlpha = Math.min(appear, out)
    const cy = BOARD.y + BOARD.h / 2

    if (b.kind === 'wave') {
      const g = ctx.createLinearGradient(0, cy - 90, 0, cy + 90)
      g.addColorStop(0, 'rgba(76,29,149,0)')
      g.addColorStop(0.5, 'rgba(76,29,149,0.85)')
      g.addColorStop(1, 'rgba(76,29,149,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, cy - 90, W, 180)
      const slide = (1 - appear) * 200
      ctx.shadowColor = COLORS.zombie
      ctx.shadowBlur = 30
      text(ctx, 'LA HORDE ARRIVE !', W / 2 + slide, cy - 8, { size: 76, weight: 900, align: 'center' })
      ctx.shadowBlur = 0
      text(ctx, '+ chair pour les zombies', W / 2 + slide, cy + 50, { size: 26, weight: 700, color: '#ddd6fe', align: 'center' })
    } else {
      ctx.fillStyle = 'rgba(5,8,16,0.72)'
      ctx.fillRect(0, BOARD.y, W, BOARD.h)
      const win = b.winner
      const color = win === 'plants' ? COLORS.plant : win === 'zombies' ? COLORS.zombie : COLORS.gold
      const title = win === 'plants' ? 'LE POTAGER GAGNE' : win === 'zombies' ? 'LA HORDE GAGNE' : 'ÉGALITÉ'
      const scale = 0.8 + 0.2 * Math.min(1, t / 0.3)
      ctx.translate(W / 2, cy - 140)
      ctx.scale(scale, scale)
      text(ctx, `FIN DE LA MANCHE ${b.n}`, 0, -70, { size: 30, weight: 800, color: COLORS.muted, align: 'center' })
      ctx.shadowColor = color
      ctx.shadowBlur = 40
      text(ctx, title, 0, 0, { size: 84, weight: 900, color, align: 'center' })
      ctx.shadowBlur = 0
      text(ctx, `${fmt(b.plants)}  –  ${fmt(b.zombies)}`, 0, 84, { size: 48, weight: 900, align: 'center' })
      if (b.top?.length) {
        text(ctx, 'MEILLEURS JOUEURS', 0, 170, { size: 22, weight: 800, color: COLORS.muted, align: 'center' })
        b.top.forEach((p, i) => {
          text(ctx, `${['🥇', '🥈', '🥉'][i]} ${p.name} · ${fmt(p.plants + p.zombies)}`, 0, 216 + i * 44, {
            size: 32, weight: 800, align: 'center',
          })
        })
      }
    }
    ctx.restore()
  }

  drawWaiting() {
    text(this.ctx, 'Connexion au jardin…', W / 2, H / 2, { size: 44, weight: 800, color: COLORS.muted, align: 'center' })
  }

  drawOffline() {
    const ctx = this.ctx
    pill(ctx, W / 2 - 220, BOARD.y + 20, 440, 56, 'rgba(244,63,94,0.92)')
    text(ctx, 'Serveur déconnecté…', W / 2, BOARD.y + 49, { size: 26, weight: 800, align: 'center' })
  }
}

function indexById(snap, field) {
  const cacheKey = `_${field}ById`
  if (!snap[cacheKey]) snap[cacheKey] = new Map(snap[field].map((e) => [e[0], e]))
  return snap[cacheKey]
}
