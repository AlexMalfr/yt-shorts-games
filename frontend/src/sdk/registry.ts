import type { GameClientDefinition } from './types';

const registry = new Map<string, GameClientDefinition<unknown, unknown>>();

export function registerGame<TState, TPlayerState = Record<string, unknown>>(
  gameId: string,
  definition: GameClientDefinition<TState, TPlayerState>,
): void {
  registry.set(gameId, definition as unknown as GameClientDefinition<unknown, unknown>);
}

export function getGameClient<
  TState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
>(gameId: string): GameClientDefinition<TState, TPlayerState> | null {
  const entry = registry.get(gameId);
  if (!entry) {
    return null;
  }
  return entry as unknown as GameClientDefinition<TState, TPlayerState>;
}

export function hasGameClient(gameId: string): boolean {
  return registry.has(gameId);
}

export function listRegisteredGames(): string[] {
  return Array.from(registry.keys());
}
