import type { GameCatalog, GameSnapshot, SnapshotSample } from '../types/game'

export class Renderer {
  constructor(ctx: CanvasRenderingContext2D)
  setCatalog(catalog: GameCatalog): void
  setOnline(online: boolean): void
  onSnapshot(snap: GameSnapshot): void
  onEvents(events: readonly unknown[]): void
  frame(view: SnapshotSample | null, nowSec: number, dt: number): void
}
