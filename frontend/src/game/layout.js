// The stream screen is a fixed 1080x1920 (9:16) canvas, scaled by CSS.
export const W = 1080
export const H = 1920

export const HEADER = { h: 250 }
// 9 plantable columns + 1 "street" column on the right where zombies emerge
export const BOARD = { x: 74, y: 276, w: 1000, h: 1236 }
export const FOOTER = { y: 1526 }

export const FONT = '"Inter", "Segoe UI", system-ui, sans-serif'

export const COLORS = {
  bg: '#0a0f1d',
  panel: '#111a2f',
  panelHi: '#16223d',
  line: 'rgba(255,255,255,0.08)',
  text: '#f1f5f9',
  muted: '#8b9bb4',
  plant: '#4ade80',
  plantDeep: '#16a34a',
  zombie: '#b38cff',
  zombieDeep: '#7c3aed',
  gold: '#facc15',
  danger: '#f43f5e',
  lawn: ['#3f8f3a', '#4b9d44'],
  lawnAlt: ['#3a8636', '#46943f'],
  road: ['#3a3346', '#332d3e'],
}

export const PLATFORM_COLORS = {
  youtube: '#ef4444',
  tiktok: '#22d3ee',
  twitch: '#a855f7',
  web: '#64748b',
  bot: '#475569',
}
