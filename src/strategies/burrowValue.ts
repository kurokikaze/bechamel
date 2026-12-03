import type { State } from 'moonlands/dist/esm/index.js';
import type CardInGame from 'moonlands/dist/esm/classes/CardInGame.js';
import * as C from 'moonlands/dist/esm/const.js';

const HORIZON = 3;
const DISCOUNT = 0.75;

function attackWindows(state: State, creature: CardInGame, controller: number): number {
  const effects = state.state.continuousEffects.filter(effect => effect.staticAbilities?.some(ability =>
    ability.property === C.PROPERTY_STATUS && ability.subProperty === C.STATUS_BURROWED &&
    ability.selector === C.SELECTOR_ID && ability.selectorParameter === creature.id));
  if (!effects.length) return HORIZON; // Native/permanent Burrowed status.
  const remaining = Math.max(...effects.map(effect => effect.expiration.type === C.EXPIRATION_ANY_TURNS
    ? effect.expiration.turns : Infinity));
  // ANY_TURNS expires at the *start* of each turn. X=1 on our PRS step
  // therefore does not protect the opponent's next attack step.
  const first = state.state.activePlayer === controller ? 1 : (state.state.step ?? 0) <= 2 ? 0 : 2;
  let windows = 0;
  for (let offset = first; offset < remaining && windows < HORIZON; offset += 2) windows++;
  return windows;
}

function takeAttacks(energies: number[], packets: number[], shield: number): number {
  let lost = 0, budget = shield;
  for (const packet of packets) {
    const target = energies.findIndex(energy => energy > 0);
    if (target === -1) break;
    const damage = Math.min(energies[target], packet, target === 0 ? budget : Infinity);
    energies[target] -= damage; lost += damage;
    if (target === 0) budget -= damage;
  }
  return lost;
}

/** Discounted energy saved during at most three enemy attack phases.
 * A coarse forecast: existing attackers repeat; enemy development, powers,
 * removal and combat retaliation are deliberately not predicted here.
 * Concrete combat in the search still uses the engine's exact rules.
 */
export function burrowValue(state: State, perspective: number): number {
  const creatures = state.getZone(C.ZONE_TYPE_IN_PLAY).cards.filter(card => card.card.type === C.TYPE_CREATURE && card.data.energy > 0);
  let value = 0;
  for (const controller of state.players) {
    const own = creatures.filter(card => state.modifyByStaticAbilities(card, C.PROPERTY_CONTROLLER) === controller);
    const enemies = creatures.filter(card => state.modifyByStaticAbilities(card, C.PROPERTY_CONTROLLER) !== controller &&
      state.modifyByStaticAbilities(card, C.PROPERTY_ABLE_TO_ATTACK));
    if (!enemies.length) continue;
    const packets = (current: boolean) => enemies.flatMap(card => {
      const count = Math.min(4, Math.max(0, state.modifyByStaticAbilities(card, C.PROPERTY_ATTACKS_PER_TURN) - (current ? card.data.attacked : 0)));
      return Array(count).fill(card.data.energy) as number[];
    }).sort((a, b) => b - a);
    let best = 0;
    for (const creature of own) {
      if (!state.modifyByStaticAbilities(creature, C.PROPERTY_STATUS, C.STATUS_BURROWED) ||
        !state.modifyByStaticAbilities(creature, C.PROPERTY_CAN_BE_ATTACKED)) continue;
      const windows = attackWindows(state, creature, controller);
      const baseline = [creature.data.energy, ...own.filter(card => card !== creature).map(card => card.data.energy),
        state.getZone(C.ZONE_TYPE_ACTIVE_MAGI, controller).card?.data.energy ?? 0];
      const protectedEnergy = [...baseline];
      const magi = state.getZone(C.ZONE_TYPE_ACTIVE_MAGI, controller).card;
      const energize = magi ? state.modifyByStaticAbilities(magi, C.PROPERTY_ENERGIZE) : 0;
      let saved = 0;
      const currentAttack = state.state.activePlayer !== controller && (state.state.step ?? 0) <= 2;
      for (let window = 0; window < windows; window++) {
        // Between enemy turns the Magi banks another energize. This reserve
        // is exactly what a surviving wall lets its controller accumulate.
        if (window > 0) {
          baseline[baseline.length - 1] += energize;
          protectedEnergy[protectedEnergy.length - 1] += energize;
        }
        const incoming = packets(currentAttack && window === 0);
        const budget = currentAttack && window === 0 ? Math.max(0, 2 - creature.data.energyLostThisTurn) : 2;
        saved += (takeAttacks(baseline, incoming, Infinity) - takeAttacks(protectedEnergy, incoming, budget)) * DISCOUNT ** (window + 1);
      }
      // Other defenders let the opponent avoid this wall. Do not assign the
      // same incoming attacks to several Burrowed creatures at full value.
      const canAttack = state.modifyByStaticAbilities(creature, C.PROPERTY_ABLE_TO_ATTACK);
      const lostOffense = canAttack ? 0 : 0.15 * Math.min(creature.data.energy, enemies.reduce((sum, card) => sum + card.data.energy, 0)) * Math.min(windows, 2);
      best = Math.max(best, saved / Math.max(1, own.length) - lostOffense);
    }
    value += controller === perspective ? best : -best;
  }
  return value;
}
