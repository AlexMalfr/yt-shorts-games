import type { GameCatalog, GameSnapshot, SnapshotSample } from '../types/game'

export interface GameConnectionHandlers {
  onHello?: (catalog: GameCatalog, state: GameSnapshot) => void
  onState?: (snap: GameSnapshot) => void
  onStatus?: (online: boolean) => void
}

export class GameConnection {
  constructor(url: string, handlers: GameConnectionHandlers)
  close(): void
}

export function gameSocketUrl(): string

export class SnapshotBuffer {
  constructor(delay?: number)
  reset(): void
  push(snap: GameSnapshot): void
  sample(nowSec: number): SnapshotSample | null
}
