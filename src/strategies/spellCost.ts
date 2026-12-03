import type { State } from 'moonlands/dist/esm/index.js';
import type CardInGame from 'moonlands/dist/esm/classes/CardInGame.js';

/** Includes the engine's X offsets, region tax and static cost modifiers. */
export function canPayForSpell(state: State, card: CardInGame, energy: number): boolean {
  const cost = state.calculateTotalCost(card);
  return typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 && cost <= energy;
}
