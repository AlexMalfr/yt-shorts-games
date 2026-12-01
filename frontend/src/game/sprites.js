// Vector sprites drawn in a 100x100 design space centred on (0, 0), feet at y = 44.
// Callers position and scale them with drawPlant / drawZombie / drawShot.

const TAU = Math.PI * 2

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

function circle(ctx, x, y, r) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
}

function shadow(ctx, w) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)'
  ctx.beginPath()
  ctx.ellipse(0, 44, w, 6, 0, 0, TAU)
  ctx.fill()
}

/** Two cartoon eyes looking toward `look` (+1 right, -1 left). */
function eyes(ctx, x, y, r, gap, look = 1) {
  for (const dx of [-gap, gap]) {
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'
    ctx.lineWidth = 2
    circle(ctx, x + dx, y, r)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#111827'
    circle(ctx, x + dx + look * r * 0.35, y + r * 0.1, r * 0.5)
    ctx.fill()
  }
}

// --------------------------------------------------------------------------
// Plants
// --------------------------------------------------------------------------
function cactus(ctx, t, p) {
  shadow(ctx, 24)
  ctx.translate(0, 44)
  ctx.rotate(Math.sin(t * 2 + p.seed) * 0.04)
  ctx.translate(0, -44)
  ctx.lineWidth = 4
  ctx.strokeStyle = '#14532d'
  ctx.fillStyle = '#4ade80'
  rr(ctx, -37, -22, 14, 32, 7)
  ctx.fill()
  ctx.stroke()
  rr(ctx, -30, 0, 16, 10, 4)
  ctx.fill()
  ctx.stroke()
  rr(ctx, 8, -7, 30, 15, 7) // spine cannon
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#22c55e'
  rr(ctx, -17, -38, 34, 82, 17)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = 'rgba(255,255,255,0.2)'
  rr(ctx, -11, -31, 7, 58, 4)
  ctx.fill()
  ctx.strokeStyle = '#ecfccb'
  ctx.lineWidth = 2.5
  for (const [x, y] of [[-17, -10], [17, -22], [-17, 22], [17, 18], [-37, -12]]) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.sign(x) * 6, y - 4)
    ctx.stroke()
  }
  ctx.fillStyle = '#14532d'
  ctx.beginPath()
  ctx.ellipse(37, 0.5, 3.5, 5, 0, 0, TAU)
  ctx.fill()
  ctx.fillStyle = '#f472b6'
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU
    circle(ctx, Math.cos(a) * 5, -40 + Math.sin(a) * 5, 4.2)
    ctx.fill()
  }
  ctx.fillStyle = '#fde047'
  circle(ctx, 0, -40, 3)
  ctx.fill()
  eyes(ctx, 0, -16, 6, 7)
}

function menthe(ctx, t, p) {
  shadow(ctx, 28)
  ctx.translate(0, 6)
  const sway = Math.sin(t * 1.6 + p.seed) * 0.06
  for (let i = 0; i < 7; i++) {
    ctx.save()
    ctx.rotate((i / 7) * TAU + sway)
    ctx.fillStyle = i % 2 ? '#2dd4bf' : '#14b8a6'
    ctx.strokeStyle = '#115e59'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.ellipse(0, -24, 12, 21, 0, 0, TAU)
    ctx.fill()
    ctx.stroke()
    ctx.strokeStyle = 'rgba(204,251,241,0.7)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(0, -8)
    ctx.lineTo(0, -38)
    ctx.stroke()
    ctx.restore()
  }
  ctx.fillStyle = '#99f6e4'
  ctx.strokeStyle = '#115e59'
  ctx.lineWidth = 3
  circle(ctx, 0, 0, 20)
  ctx.fill()
  ctx.stroke()
  eyes(ctx, 0, -4, 5.5, 7)
  ctx.fillStyle = '#134e4a'
  ctx.beginPath()
  ctx.ellipse(15, 8, 4, 5, 0, 0, TAU)
  ctx.fill()
  // frost sparkles orbiting
  ctx.strokeStyle = '#e0f2fe'
  ctx.lineWidth = 2.5
  for (let k = 0; k < 3; k++) {
    const a = t * 1.4 + (k * TAU) / 3
    const x = Math.cos(a) * 40
    const y = Math.sin(a) * 34
    ctx.beginPath()
    ctx.moveTo(x - 4, y)
    ctx.lineTo(x + 4, y)
    ctx.moveTo(x, y - 4)
    ctx.lineTo(x, y + 4)
    ctx.stroke()
  }
}

function tronc(ctx, t, p) {
  shadow(ctx, 34)
  ctx.lineWidth = 4
  ctx.strokeStyle = '#451a03'
  ctx.fillStyle = '#92400e'
  rr(ctx, -30, -26, 60, 70, 10)
  ctx.fill()
  ctx.stroke()
  ctx.strokeStyle = '#78350f'
  ctx.lineWidth = 3
  for (const x of [-18, -6, 8, 20]) {
    ctx.beginPath()
    ctx.moveTo(x, -14)
    ctx.bezierCurveTo(x + 3, 0, x - 3, 18, x + 1, 38)
    ctx.stroke()
  }
  ctx.fillStyle = '#d6a46b'
  ctx.strokeStyle = '#451a03'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.ellipse(0, -26, 30, 10, 0, 0, TAU)
  ctx.fill()
  ctx.stroke()
  ctx.strokeStyle = '#a16207'
  ctx.lineWidth = 2
  for (const r of [19, 10]) {
    ctx.beginPath()
    ctx.ellipse(0, -26, r, r / 3, 0, 0, TAU)
    ctx.stroke()
  }
  eyes(ctx, 0, 2, 6.5, 11)
  ctx.strokeStyle = '#2b1102'
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.moveTo(-18, -10)
  ctx.lineTo(-5, -6)
  ctx.moveTo(18, -10)
  ctx.lineTo(5, -6)
  ctx.stroke()
  if (p.hp < 0.66) {
    ctx.strokeStyle = '#1c0a00'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(-26, 14)
    ctx.lineTo(-16, 20)
    ctx.lineTo(-20, 30)
    if (p.hp < 0.33) {
      ctx.moveTo(26, -14)
      ctx.lineTo(14, 6)
      ctx.lineTo(22, 16)
    }
    ctx.stroke()
  }
}

function ronce(ctx, t, p) {
  ctx.globalAlpha *= 0.55 + 0.45 * p.hp
  ctx.lineCap = 'round'
  for (let k = 0; k < 3; k++) {
    const y0 = 22 + k * 8
    ctx.beginPath()
    for (let x = -46; x <= 46; x += 4) {
      const y = y0 + Math.sin(x * 0.15 + k * 2 + t * 0.8) * 5
      if (x === -46) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = '#14532d'
    ctx.lineWidth = 7
    ctx.stroke()
    ctx.strokeStyle = '#16a34a'
    ctx.lineWidth = 3
    ctx.stroke()
  }
  ctx.fillStyle = '#d9f99d'
  for (const x of [-38, -22, -6, 10, 26, 40]) {
    const y = 20 + Math.sin(x * 0.15 + t * 0.8) * 5
    ctx.beginPath()
    ctx.moveTo(x - 4, y)
    ctx.lineTo(x, y - 11)
    ctx.lineTo(x + 4, y)
    ctx.fill()
  }
  ctx.fillStyle = '#e11d48'
  for (const [x, y] of [[-30, 14], [4, 12], [32, 16]]) {
    circle(ctx, x, y, 4.5)
    ctx.fill()
  }
}

function pollen(ctx, t, p) {
  shadow(ctx, 20)
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#15803d'
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.moveTo(0, 44)
  ctx.quadraticCurveTo(-7, 20, 0, -6)
  ctx.stroke()
  ctx.fillStyle = '#22c55e'
  for (const [x, y, r] of [[-12, 24, -0.5], [11, 31, 0.5]]) {
    ctx.beginPath()
    ctx.ellipse(x, y, 12, 6, r, 0, TAU)
    ctx.fill()
  }
  ctx.save()
  ctx.translate(0, -16)
  if (p.charge > 0.8) {
    ctx.shadowColor = '#fde047'
    ctx.shadowBlur = 30 * ((p.charge - 0.8) / 0.2)
  }
  ctx.rotate(t * 0.5 + p.seed)
  ctx.fillStyle = '#fde047'
  ctx.strokeStyle = '#ca8a04'
  ctx.lineWidth = 2
  for (let i = 0; i < 10; i++) {
    ctx.rotate(TAU / 10)
    ctx.beginPath()
    ctx.ellipse(0, -21, 7, 12, 0, 0, TAU)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
  ctx.fillStyle = '#f97316'
  ctx.strokeStyle = '#9a3412'
  ctx.lineWidth = 3
  circle(ctx, 0, -16, 13)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#431407'
  circle(ctx, -4.5, -19, 2.2)
  ctx.fill()
  circle(ctx, 4.5, -19, 2.2)
  ctx.fill()
  ctx.strokeStyle = '#431407'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(0, -15, 5, 0.2, Math.PI - 0.2)
  ctx.stroke()
}

function piment(ctx, t, p) {
  const c = p.charge
  shadow(ctx, 16)
  ctx.translate(Math.sin(t * 70 + p.seed) * c * 4, Math.cos(t * 55) * c * 2)
  ctx.translate(0, 44)
  ctx.scale(1 + c * 0.25, 1 + c * 0.25)
  ctx.translate(0, -44)
  const body = new Path2D(
    'M -6 -26 C 20 -30 24 10 6 40 C 0 47 -9 42 -7 31 C -20 6 -22 -18 -6 -26 Z',
  )
  ctx.fillStyle = '#ef4444'
  ctx.strokeStyle = '#7f1d1d'
  ctx.lineWidth = 4
  ctx.fill(body)
  ctx.stroke(body)
  ctx.fillStyle = 'rgba(255,255,255,0.3)'
  ctx.beginPath()
  ctx.ellipse(-8, -6, 3.5, 12, 0.15, 0, TAU)
  ctx.fill()
  ctx.strokeStyle = '#15803d'
  ctx.lineWidth = 6
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(-2, -27)
  ctx.quadraticCurveTo(0, -40, 10, -42)
  ctx.stroke()
  eyes(ctx, 2, -8, 5, 6)
  ctx.strokeStyle = '#450a0a'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(-11, -17)
  ctx.lineTo(-2, -13)
  ctx.moveTo(15, -17)
  ctx.lineTo(6, -13)
  ctx.stroke()
  if (c > 0.6 && Math.floor(t * 14) % 2) {
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    ctx.fill(body)
  }
}

const PLANTS = { cactus, menthe, tronc, ronce, pollen, piment }

// --------------------------------------------------------------------------
// Zombies (facing left, toward the garden)
// --------------------------------------------------------------------------
const ZSTYLE = {
  zombie: { skin: '#a3c585', dark: '#4d6b38', shirt: '#4b6584', pants: '#3d3d4e', speed: 6 },
  coureur: { skin: '#b6d18f', dark: '#56763b', shirt: '#f97316', pants: '#1f2937', speed: 13, lean: -0.14, band: '#dc2626' },
  brute: { skin: '#8fae76', dark: '#3f5c2c', shirt: '#6d28d9', pants: '#2e1065', speed: 4, scale: 1.18, wide: true, helmet: true },
  ressort: { skin: '#a7c98a', dark: '#4d6b38', shirt: '#0d9488', pants: '#334155', speed: 7, spring: true, beanie: '#22c55e' },
}

function drawZombieBody(ctx, key, t, z) {
  const st = ZSTYLE[key]
  const phase = t * st.speed + z.seed
  const walking = z.state === 0
  const eating = z.state === 1
  shadow(ctx, st.wide ? 32 : 24)

  ctx.translate(0, -z.lift)
  const scale = st.scale ?? 1
  ctx.translate(0, 44 * (1 - scale))
  ctx.scale(scale, scale)
  if (st.lean) ctx.rotate(st.lean)
  const bob = walking ? -Math.abs(Math.sin(phase)) * 3 : 0
  const w = st.wide ? 25 : 16

  // legs
  ctx.lineCap = 'round'
  if (st.spring) {
    const squash = z.state === 2 ? 1.25 : 1 + Math.sin(phase * 2) * 0.12
    ctx.strokeStyle = '#cbd5e1'
    ctx.lineWidth = 4
    ctx.beginPath()
    const top = 22
    const len = 22 * squash
    for (let i = 0; i <= 6; i++) {
      const y = top + (len * i) / 6
      ctx.lineTo(i % 2 ? 9 : -9, Math.min(48, y))
    }
    ctx.stroke()
    ctx.fillStyle = '#475569'
    rr(ctx, -12, 40, 24, 6, 3)
    ctx.fill()
  } else {
    const swing = walking ? Math.sin(phase) * 0.45 : 0
    for (const [dx, dir] of [[-7, 1], [7, -1]]) {
      ctx.save()
      ctx.translate(dx, 20)
      ctx.rotate(swing * dir)
      ctx.fillStyle = st.pants
      rr(ctx, -5, 0, 10, 22, 4)
      ctx.fill()
      ctx.fillStyle = '#1f2937'
      rr(ctx, -9, 18, 14, 6, 3)
      ctx.fill()
      ctx.restore()
    }
  }

  // torso
  ctx.fillStyle = st.shirt
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'
  ctx.lineWidth = 3.5
  rr(ctx, -w, -14 + bob, w * 2, 38, 8)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = 'rgba(0,0,0,0.25)' // torn hem
  ctx.beginPath()
  ctx.moveTo(-w + 2, 22 + bob)
  for (let x = -w + 2; x <= w - 2; x += 6) ctx.lineTo(x + 3, 16 + bob + ((x / 6) % 2) * 3)
  ctx.lineTo(w - 2, 22 + bob)
  ctx.fill()
  if (key === 'zombie') {
    ctx.fillStyle = '#b91c1c'
    ctx.beginPath()
    ctx.moveTo(-3, -12 + bob)
    ctx.lineTo(3, -12 + bob)
    ctx.lineTo(1, 6 + bob)
    ctx.lineTo(-3, 9 + bob)
    ctx.fill()
  }

  // arms reaching for the garden
  const armSwing = eating ? Math.sin(phase * 2.5) * 0.35 : Math.sin(phase) * 0.12
  for (const [dy, off] of [[-6, 0], [2, 0.5]]) {
    ctx.save()
    ctx.translate(-w + 6, dy + bob)
    ctx.rotate(armSwing * (off ? -1 : 1) - 0.05)
    ctx.fillStyle = st.skin
    ctx.strokeStyle = st.dark
    ctx.lineWidth = 3
    rr(ctx, -30, -5, 30, 10, 5)
    ctx.fill()
    ctx.stroke()
    circle(ctx, -32, 0, st.wide ? 9 : 6.5)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  // head
  const hr = st.wide ? 14 : 17
  const hx = -3
  const hy = (st.wide ? -27 : -30) + bob + (eating ? Math.sin(phase * 2.5) * 3 : 0)
  ctx.fillStyle = st.skin
  ctx.strokeStyle = st.dark
  ctx.lineWidth = 3.5
  circle(ctx, hx, hy, hr)
  ctx.fill()
  ctx.stroke()
  ctx.strokeStyle = st.dark // stitches
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(hx + 6, hy + 3)
  ctx.lineTo(hx + 12, hy + 8)
  for (let i = 0; i < 3; i++) {
    const x = hx + 7 + i * 2
    const y = hy + 4 + i * 1.7
    ctx.moveTo(x - 2, y + 2)
    ctx.lineTo(x + 2, y - 2)
  }
  ctx.stroke()
  // eyes: one big, one small
  ctx.fillStyle = '#fefce8'
  circle(ctx, hx - 7, hy - 3, hr * 0.33)
  ctx.fill()
  circle(ctx, hx + 4, hy - 4, hr * 0.22)
  ctx.fill()
  ctx.fillStyle = '#b91c1c'
  circle(ctx, hx - 8.5, hy - 2.5, hr * 0.15)
  ctx.fill()
  ctx.fillStyle = '#1f2937'
  circle(ctx, hx + 3, hy - 3.5, hr * 0.1)
  ctx.fill()
  // mouth
  ctx.fillStyle = '#3b0a0a'
  if (eating) {
    ctx.beginPath()
    ctx.ellipse(hx - 7, hy + 8, 5, 3 + Math.abs(Math.sin(phase * 2.5)) * 3, 0, 0, TAU)
    ctx.fill()
  } else {
    rr(ctx, hx - 12, hy + 6, 12, 4, 2)
    ctx.fill()
    ctx.fillStyle = '#fefce8'
    ctx.fillRect(hx - 10, hy + 6, 2.5, 2.5)
    ctx.fillRect(hx - 5, hy + 6, 2.5, 2.5)
  }
  // headwear
  if (st.band) {
    ctx.fillStyle = st.band
    rr(ctx, hx - hr, hy - 12, hr * 2, 6, 3)
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(hx + hr - 2, hy - 10)
    ctx.lineTo(hx + hr + 10, hy - 14 + Math.sin(phase) * 3)
    ctx.lineTo(hx + hr + 8, hy - 7)
    ctx.fill()
  }
  if (st.helmet) {
    ctx.fillStyle = '#9ca3af'
    ctx.strokeStyle = '#374151'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(hx, hy - 2, hr + 3, Math.PI, TAU)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#d1d5db'
    rr(ctx, hx - 3, hy - hr - 8, 6, 8, 2)
    ctx.fill()
  }
  if (st.beanie) {
    ctx.fillStyle = st.beanie
    ctx.beginPath()
    ctx.arc(hx, hy - 5, hr, Math.PI, TAU)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#fde047'
    circle(ctx, hx, hy - hr - 6, 5)
    ctx.fill()
  }
}

// --------------------------------------------------------------------------
// Public API (pixel space)
// --------------------------------------------------------------------------
export function drawPlant(ctx, key, x, y, size, t, props) {
  const fn = PLANTS[key]
  if (!fn) return
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 100, size / 100)
  if (props.age > 0.85) ctx.globalAlpha = Math.max(0.35, 1 - (props.age - 0.85) * 4)
  fn(ctx, t, props)
  ctx.restore()
}

export function drawZombie(ctx, key, x, y, size, t, props) {
  if (!ZSTYLE[key]) return
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 100, size / 100)
  drawZombieBody(ctx, key, t, props)
  ctx.restore()
}

export function drawShot(ctx, key, x, y, size) {
  const r = Math.max(2.5, size * 0.07)
  ctx.save()
  if (key === 'menthe') {
    ctx.fillStyle = 'rgba(186,230,253,0.35)'
    circle(ctx, x - r * 1.6, y, r * 1.2)
    ctx.fill()
    ctx.fillStyle = '#e0f2fe'
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = Math.max(1, r * 0.35)
    circle(ctx, x, y, r * 1.15)
    ctx.fill()
    ctx.stroke()
  } else {
    ctx.fillStyle = 'rgba(217,249,157,0.35)'
    ctx.beginPath()
    ctx.ellipse(x - r * 2.2, y, r * 2.2, r * 0.6, 0, 0, TAU)
    ctx.fill()
    ctx.fillStyle = '#ecfccb'
    ctx.strokeStyle = '#3f6212'
    ctx.lineWidth = Math.max(1, r * 0.3)
    ctx.beginPath()
    ctx.moveTo(x + r * 1.6, y)
    ctx.lineTo(x - r, y - r * 0.6)
    ctx.lineTo(x - r, y + r * 0.6)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}
