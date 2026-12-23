export type AdapterPlatform = 'youtube' | 'tiktok'

export type AdapterState = 'stopped' | 'connecting' | 'connected' | 'reconnecting' | 'error'

export interface RotationState {
  registered_games: string[]
  pool: string[]
  queue: string[]
  pool_index: number
  current_game_id: string | null
}

export interface WsClientCounts {
  stream: number
  play: number
}

export interface SimulatorStatus {
  enabled: boolean
  count: number
  rate_per_sec: number
  unranked: boolean
  running: boolean
  emitted_count: number
}

export interface AdapterRuntimeStatus {
  platform: string
  state: AdapterState
  detail: string | null
  error: string | null
  retry_count: number
  config: Record<string, unknown>
  last_event_at: string | null
  updated_at: string
}

export interface AdminStatusResponse {
  human_count: number
  filler_count: number
  phase: string
  time_left: number
  active_players_count: number
  current_game_id: string | null
  target_player_count: number
  rotation: RotationState
  ws_clients: WsClientCounts
  simulator: SimulatorStatus
  adapters: Record<string, AdapterRuntimeStatus>
}

export interface NextGameResponse {
  ok: boolean
  phase: string
  game_id: string | null
}

export interface RotationUpdateRequest {
  pool?: string[]
  queue?: string[]
  target_player_count?: number
}

export interface RotationUpdateResponse extends RotationState {
  target_player_count: number
}

export interface TiebreakerResponse {
  ok: boolean
  phase: string
}

export interface AnnounceResponse {
  ok: boolean
}

export interface ChatSendPlatformResult {
  platform: string
  sent: boolean
  detail: string | null
}

export interface ChatSendResponse {
  ok: boolean
  results: ChatSendPlatformResult[]
}

export interface AdapterConfigRequest {
  enabled: boolean
  video_id?: string
  live_chat_id?: string
  handle?: string
  unique_id?: string
}

export interface SimulatorConfigRequest {
  enabled: boolean
  count: number
  rate_per_sec: number
  unranked: boolean
}

export interface BanStatusResponse {
  platform: string
  platform_user_id: string
  banned: boolean
}

export interface BanEntry {
  platform: string
  platform_user_id: string
  username: string | null
}

export class AdminApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'AdminApiError'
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

async function adminRequest<T>(
  path: string,
  token: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
    body?: unknown
    signal?: AbortSignal | undefined
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    cache: 'no-store',
  }
  if (options.body !== undefined) {
    init.body = JSON.stringify(options.body)
  }
  if (options.signal) {
    init.signal = options.signal
  }

  const response = await fetch(path, init)
  if (response.status === 204 && response.ok) {
    return undefined as T
  }
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok || payload === null) {
    const fallback = `Erreur serveur (${response.status}).`
    throw new AdminApiError(extractErrorDetail(payload) ?? fallback, response.status)
  }
  return payload as T
}

export function fetchAdminStatus(
  token: string,
  signal?: AbortSignal,
): Promise<AdminStatusResponse> {
  return adminRequest<AdminStatusResponse>('/api/admin/status', token, { signal })
}

export function postNextGame(token: string, gameId?: string | null): Promise<NextGameResponse> {
  const body = gameId ? { game_id: gameId } : {}
  return adminRequest<NextGameResponse>('/api/admin/next-game', token, {
    method: 'POST',
    body,
  })
}

export function putRotation(
  token: string,
  body: RotationUpdateRequest,
): Promise<RotationUpdateResponse> {
  return adminRequest<RotationUpdateResponse>('/api/admin/rotation', token, {
    method: 'PUT',
    body,
  })
}

export function postFinishGame(token: string): Promise<NextGameResponse> {
  return adminRequest<NextGameResponse>('/api/admin/finish-game', token, { method: 'POST' })
}

export function postTiebreaker(token: string): Promise<TiebreakerResponse> {
  return adminRequest<TiebreakerResponse>('/api/admin/tiebreaker', token, {
    method: 'POST',
  })
}

export function postAnnounce(token: string, message: string): Promise<AnnounceResponse> {
  return adminRequest<AnnounceResponse>('/api/admin/announce', token, {
    method: 'POST',
    body: { message },
  })
}

export function postPlatformChat(
  token: string,
  message: string,
  platforms?: AdapterPlatform[],
): Promise<ChatSendResponse> {
  const body = platforms && platforms.length > 0 ? { message, platforms } : { message }
  return adminRequest<ChatSendResponse>('/api/admin/chat/send', token, {
    method: 'POST',
    body,
  })
}

export function putAdapterConfig(
  token: string,
  platform: AdapterPlatform,
  body: AdapterConfigRequest,
): Promise<AdapterRuntimeStatus> {
  return adminRequest<AdapterRuntimeStatus>(`/api/admin/adapters/${platform}`, token, {
    method: 'PUT',
    body,
  })
}

export function putSimulatorConfig(
  token: string,
  body: SimulatorConfigRequest,
): Promise<SimulatorStatus> {
  return adminRequest<SimulatorStatus>('/api/admin/simulator', token, {
    method: 'PUT',
    body,
  })
}

export function fetchBans(token: string, signal?: AbortSignal): Promise<BanEntry[]> {
  return adminRequest<BanEntry[]>('/api/admin/bans', token, { signal })
}

export function putBan(
  token: string,
  platform: string,
  platformUserId: string,
): Promise<BanStatusResponse> {
  return adminRequest<BanStatusResponse>(
    `/api/admin/bans/${encodeURIComponent(platform)}/${encodeURIComponent(platformUserId)}`,
    token,
    { method: 'PUT' },
  )
}

export function deleteBan(token: string, platform: string, platformUserId: string): Promise<void> {
  return adminRequest<void>(
    `/api/admin/bans/${encodeURIComponent(platform)}/${encodeURIComponent(platformUserId)}`,
    token,
    { method: 'DELETE' },
  )
}

export interface MuteEntry extends BanEntry {
  expires_at: string
}

export interface ModerationPlayer extends BanEntry {
  id: number | null
  avatar_seed: string | null
  avatar_url: string | null
  total_points: number
}

export function searchPlayers(token: string, query: string, signal: AbortSignal) {
  return adminRequest<ModerationPlayer[]>(
    `/api/admin/players?q=${encodeURIComponent(query)}`,
    token,
    { signal },
  )
}

export function fetchMutes(token: string, signal: AbortSignal) {
  return adminRequest<MuteEntry[]>('/api/admin/mutes', token, { signal })
}

export function setMute(token: string, player: BanEntry, minutes: number | null) {
  const path = `/api/admin/mutes/${encodeURIComponent(player.platform)}/${encodeURIComponent(player.platform_user_id)}`
  return minutes === null
    ? adminRequest<void>(path, token, { method: 'DELETE' })
    : adminRequest<MuteEntry>(path, token, { method: 'PUT', body: { minutes } })
}

export function resetPoints(token: string, id: number) {
  return adminRequest<void>(`/api/admin/players/${id}/reset-points`, token, { method: 'POST' })
}
