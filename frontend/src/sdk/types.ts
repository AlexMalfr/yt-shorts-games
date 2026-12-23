import type { ComponentType } from 'react';

export const STAGE_SIZE = 1080;

export type Phase = 'INTERMISSION' | 'PLAYING' | 'TIEBREAKER' | 'RESULTS';
export type Platform = 'youtube' | 'tiktok' | 'twitch' | 'web' | 'bot';
export type TeamId = 'team_a' | 'team_b';
export type GameMode = 'team' | 'solo';

export interface CommandMeta {
  name: string;
  aliases: string[];
  prefix: string;
  pattern: string | null;
  team: TeamId | null;
  cooldown_sec: number;
  description: string;
  usage: string;
}

export interface PlayerSummary {
  avatar_seed?: string | null;
  player_key: string;
  platform: Platform;
  username: string;
  avatar_url: string | null;
  team: TeamId | null;
}

export interface TeamSnapshot {
  id: TeamId;
  name: string;
  color_hex: string;
  rule: string | null;
  count: number;
  members_preview: PlayerSummary[];
}

export interface TeamsPayload {
  strategy: 'LIST' | 'ALPHA_SPLIT';
  team_a: TeamSnapshot;
  team_b: TeamSnapshot;
}

export interface FeedItem {
  seq: number;
  is_command: boolean;
  is_join: boolean;
  avatar_seed?: string | null;
  username: string;
  avatar_url: string | null;
  platform: Platform;
  text: string;
}

export interface GamePayload<TGameState = Record<string, unknown>> {
  id: string;
  name: string;
  mode: GameMode;
  commands: CommandMeta[];
  state: TGameState;
}

export interface MeState<TPlayerState = Record<string, unknown>> {
  player_key: string;
  username: string;
  team: TeamId | null;
  pawn_id?: string | null;
  avatar_seed?: string | null;
  score_in_match: number;
  global_score: number;
  cooldowns_ms: Record<string, number>;
  game_state: TPlayerState | null;
}

export interface StateUpdatePayload<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  type: 'state_update';
  server_ts: number;
  phase: Phase;
  time_left: number;
  active_players_count: number;
  game: GamePayload<TGameState> | null;
  teams: TeamsPayload | null;
  recent_feed: FeedItem[];
  sfx_events: string[];
  toasts?: Array<Record<string, unknown>> | undefined;
  intermission?: Record<string, unknown> | null | undefined;
  tiebreaker?: Record<string, unknown> | null | undefined;
  results?: Record<string, unknown> | null | undefined;
  me?: MeState<TPlayerState> | undefined;
}

export interface ActionFeedbackPayload {
  type: 'action_feedback';
  accepted: boolean;
  reason: string | null;
  sfx_id: string | null;
  command: string | null;
}

export interface GameRenderFrame<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  state: TGameState;
  teams: TeamsPayload | null;
  commands: CommandMeta[];
  timeLeft: number;
  phase: Phase;
  isStreamView: boolean;
  me?: MeState<TPlayerState> | undefined;
  nowSec: number;
  dt: number;
}

export interface GameCanvasRenderer<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  onState?(frame: Omit<GameRenderFrame<TGameState, TPlayerState>, 'dt'>): void;
  render(ctx: CanvasRenderingContext2D, frame: GameRenderFrame<TGameState, TPlayerState>): void;
  onPointerDown?(
    x: number,
    y: number,
    frame: GameRenderFrame<TGameState, TPlayerState>,
    onCommand: (rawCommand: string) => void,
  ): void;
  dispose?(): void;
}

export interface GameControlsProps<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  state: TGameState;
  teams: TeamsPayload | null;
  commands: CommandMeta[];
  timeLeft: number;
  phase: Phase;
  me?: MeState<TPlayerState> | undefined;
  onCommand: (rawCommand: string) => void;
}

export interface GameClientDefinition<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  /** Short, unprefixed inputs shown above the board on stream. */
  chatKeys?: ReadonlyArray<{ key: string; color?: string; arrow?: { dx: number; dy: number } }>;
  credits?: {
    source: string;
    url: string;
    author: string;
    license: string;
    licenseUrl: string;
  };
  createRenderer: () => GameCanvasRenderer<TGameState, TPlayerState>;
  /** Native hit areas positioned over the square, available only to web players. */
  BoardControls?: ComponentType<GameControlsProps<TGameState, TPlayerState>> | undefined;
  Controls?: ComponentType<GameControlsProps<TGameState, TPlayerState>> | undefined;
}
