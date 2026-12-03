import { jest } from '@jest/globals';
import { State } from 'moonlands/dist/esm/index.js';
import CardInGame from 'moonlands/dist/esm/classes/CardInGame.js';
import { byName } from 'moonlands/dist/esm/cards.js';
import * as C from 'moonlands/dist/esm/const.js';
import { createZones } from '../simulationUtils.js';
import { GameState } from '../../GameState.js';
import { DirectActionExtractor } from '../DirectActionExtractor.js';
import { ActionExtractor } from '../ActionExtractor.js';
import { HashBuilder } from '../HashBuilder.js';
import { SimulationStrategy } from '../SimulationStrategy.js';
import { ReconSimulationStrategy } from '../ReconSimulationStrategy.js';

function fixture(player = 1) {
  const opponent = player === 1 ? 2 : 1;
  const card = (name: string, owner: number, energy = 0) => new CardInGame(byName(name)!, owner).addEnergy(energy);
  const spell = card('Thunderquake', player);
  const state = new State({ zones: createZones(1, 2, [card('Water of Life', player)]), activePlayer: player, step: 1 } as any);
  state.setPlayers(1, 2);
  state.getZone(C.ZONE_TYPE_ACTIVE_MAGI, player).add([card('Magam', player, 18)]);
  state.getZone(C.ZONE_TYPE_ACTIVE_MAGI, opponent).add([card('Adis', opponent, 10)]);
  state.getZone(C.ZONE_TYPE_HAND, player).add([spell]);
  return { state, spell, player, opponent, card };
}

describe('mandatory distribution spell candidates', () => {
  beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => {}); jest.spyOn(console, 'dir').mockImplementation(() => {}); });
  afterEach(() => jest.restoreAllMocks());

  it('both searches reject targetless Thunderquake even with a relic in play, and allow an opponent-only creature', () => {
    const { state, spell, player, opponent, card } = fixture();
    const hasClonePlay = () => ActionExtractor.extractActions(state, player, opponent, [], '', new HashBuilder())
      .some(({ action }) => action.type === C.ACTION_PLAY && 'payload' in action && action.payload.card.id === spell.id);
    const hasDirectPlay = () => DirectActionExtractor.extractActions(state, player, opponent)
      .some(action => action.type === 'PLAY' && action.cardId === spell.id);
    expect(hasClonePlay()).toBe(false); expect(hasDirectPlay()).toBe(false);
    state.getZone(C.ZONE_TYPE_IN_PLAY).add([card('Ayebaw', opponent, 1)]);
    expect(hasClonePlay()).toBe(true); expect(hasDirectPlay()).toBe(true);
  });

  it.each([SimulationStrategy, ReconSimulationStrategy])('%p passes instead of opening an impossible prompt', Strategy => {
    const { state, player } = fixture();
    const view = new GameState(structuredClone(state.serializeData(player)) as any);
    view.setPlayerId(player);
    const bot = new Strategy(); bot.setup(view, player);
    expect(bot.requestAction().type).toBe(C.ACTION_PASS);
  });
});
