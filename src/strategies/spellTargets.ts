import type { State } from 'moonlands/dist/esm/index.js';
import type CardInGame from 'moonlands/dist/esm/classes/CardInGame.js';
import * as C from 'moonlands/dist/esm/const.js';

/** Cheap candidate guard, including when connected to an older engine that
 * does not yet reject mandatory distributions on an empty battlefield.
 */
export function hasDistributionTarget(state: State, spell: CardInGame): boolean {
  if (state.getZone(C.ZONE_TYPE_IN_PLAY).cards.some(card => card.card.type === C.TYPE_CREATURE)) return true;
  return !(spell.card.data.effects ?? []).some(action => action.type === C.ACTION_ENTER_PROMPT &&
    (action.promptType === C.PROMPT_TYPE_DISTRIBUTE_DAMAGE_ON_CREATURES || action.promptType === C.PROMPT_TYPE_DISTRIBUTE_ENERGY_ON_CREATURES) &&
    action.promptParams.amount !== 0);
}
