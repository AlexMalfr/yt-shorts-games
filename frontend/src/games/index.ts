import { registerGame } from '../sdk/registry';
import { quickGuessClient } from './quickGuess';
import { tugOfWarClient } from './tugOfWar';

export function registerAllGames(): void {
  registerGame('tug_of_war', tugOfWarClient);
  registerGame('quick_guess', quickGuessClient);
}
