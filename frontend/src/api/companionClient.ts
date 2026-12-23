export type LeaderboardPeriod = 'all' | 'daily' | 'weekly'

export interface LeaderboardEntry {
  rank: number
  id: number
  platform: string
  username: string
  avatar_url: string | null
  avatar_seed: string | null
  total_points: number
  games_played: number
  games_won: number
  last_seen_at: string | null
}

export interface LeaderboardResponse {
  total: number
  items: LeaderboardEntry[]
}

export interface PlayerBadge {
  id: string
  name: string
  description: string
}

export interface PlayerRecentMatch {
  match_id: number
  game_id: string
  mode: string
  winner_label: string
  winner_username: string | null
  team: string | null
  game_score: number
  points_awarded: number
  is_winner: boolean
  unranked: boolean
  ended_at: string
}

export interface PlayerProfile {
  id: number
  platform: string
  platform_user_id: string
  username: string
  avatar_url: string | null
  avatar_seed: string | null
  total_points: number
  games_played: number
  games_won: number
  is_banned: boolean
  created_at: string
  last_seen_at: string
  rank: number | null
  badges: PlayerBadge[]
  recent_matches: PlayerRecentMatch[]
}

export interface MatchSummary {
  id: number
  game_id: string
  mode: string
  winner_label: string
  winner_username: string | null
  had_tiebreaker: boolean
  player_count: number
  unranked: boolean
  started_at: string
  ended_at: string
  summary_json: Record<string, unknown> | null
}

export interface FetchLeaderboardParams {
  period?: LeaderboardPeriod
  limit?: number
  offset?: number
  q?: string
}

export class CompanionApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'CompanionApiError'
    this.status = status
  }
}

function extractErrorDetail(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) {
    return null
  }
  const detail = (payload as Record<string, unknown>)['detail']
  if (typeof detail === 'string' && detail.length > 0) {
    return detail
  }
  return null
}

async function companionGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const init: RequestInit = { method: 'GET' }
  if (signal !== undefined) {
    init.signal = signal
  }

  const response = await fetch(path, init)
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok || payload === null) {
    const fallback = `Erreur serveur (${response.status}).`
    throw new CompanionApiError(extractErrorDetail(payload) ?? fallback, response.status)
  }
  return payload as T
}

export function fetchLeaderboard(
  params: FetchLeaderboardParams = {},
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const query = new URLSearchParams()
  if (params.period !== undefined) {
    query.set('period', params.period)
  }
  if (params.limit !== undefined) {
    query.set('limit', String(params.limit))
  }
  if (params.offset !== undefined) {
    query.set('offset', String(params.offset))
  }
  if (params.q !== undefined && params.q.trim().length > 0) {
    query.set('q', params.q.trim())
  }
  const qs = query.toString()
  const path = qs.length > 0 ? `/api/leaderboard?${qs}` : '/api/leaderboard'
  return companionGet<LeaderboardResponse>(path, signal)
}

export function fetchPlayerProfile(
  playerId: number | string,
  signal?: AbortSignal,
): Promise<PlayerProfile> {
  const encodedId = encodeURIComponent(String(playerId))
  return companionGet<PlayerProfile>(`/api/players/${encodedId}`, signal)
}

export function fetchRecentMatches(
  limit = 20,
  signal?: AbortSignal,
): Promise<MatchSummary[]> {
  const query = new URLSearchParams({ limit: String(limit) })
  return companionGet<MatchSummary[]>(`/api/matches?${query.toString()}`, signal)
}

const PLATFORM_LABELS: Record<string, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  twitch: 'Twitch',
  web: 'Web',
}

const GAME_NAMES: Record<string, string> = {
  garden: 'Potager vs Horde',
  quiz: 'Quiz Flash',
  maze: 'Laby individuel',
  maze_shared: 'Laby partagé',
}

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

const LONG_DATE_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: 'long',
  year: 'numeric',
})

export function formatPlatformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] ?? platform
}

export function formatGameName(gameId: string): string {
  return GAME_NAMES[gameId] ?? gameId
}

export function formatDateTime(iso: string | null): string {
  if (!iso) {
    return '—'
  }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return '—'
  }
  return DATE_TIME_FORMAT.format(date)
}

export function formatLongDate(iso: string | null): string {
  if (!iso) {
    return '—'
  }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return '—'
  }
  return LONG_DATE_FORMAT.format(date)
}

export function computeWinRate(won: number, played: number): number {
  if (played <= 0) {
    return 0
  }
  return Math.round((won / played) * 100)
}

export function formatWinnerLabel(
  winnerLabel: string,
  summaryJson?: Record<string, unknown> | null,
  winnerUsername?: string | null,
): string {
  if (winnerLabel === 'draw') {
    return 'Égalité'
  }
  if (winnerLabel === 'team_a') {
    return 'Équipe A'
  }
  if (winnerLabel === 'team_b') {
    return 'Équipe B'
  }
  if (typeof winnerUsername === 'string' && winnerUsername.length > 0) {
    return winnerUsername
  }
  const summaryWinner = summaryJson?.['winner']
  if (typeof summaryWinner === 'string' && summaryWinner.length > 0) {
    return summaryWinner
  }
  return 'Inconnu'
}
