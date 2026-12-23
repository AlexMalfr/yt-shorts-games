import { registerGame } from '../sdk/registry';
import { garden } from './garden';
import { quiz } from './quiz';
import { maze } from './maze';
import './controls.css';

export function registerAllGames(): void {
  registerGame('garden', garden);
  registerGame('quiz', quiz);
  registerGame('maze', maze);
  registerGame('maze_shared', maze);
}
