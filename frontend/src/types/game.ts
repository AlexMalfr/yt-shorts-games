export interface CatalogEntry {
  key: string
  cost: number
  description: string
}

export interface GameCatalog {
  plants: readonly CatalogEntry[]
  zombies: readonly CatalogEntry[]
}

export interface GameSnapshot {
  time: number
  lanes: number
  cols: number
  players: number
  bot: number
  events?: readonly unknown[]
}

export interface SnapshotSample {
  a: GameSnapshot
  b: GameSnapshot
  alpha: number
  latest: GameSnapshot
}

export interface CommandResponse {
  ok: boolean
  ignored: boolean
  message: string
}
