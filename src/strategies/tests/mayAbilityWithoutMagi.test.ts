import { jest } from '@jest/globals';
import { State } from 'moonlands/dist/esm/index.js';
import CardInGame from 'moonlands/dist/esm/classes/CardInGame.js';
import { byName } from 'moonlands/dist/esm/cards.js';
import * as C from 'moonlands/dist/esm/const.js';
import convertClientCommands from 'duel-protocol/commands';
import { createZones } from '../simulationUtils.js';
import { SimulationStrategy } from '../SimulationStrategy.js';
import { ReconSimulationStrategy } from '../ReconSimulationStrategy.js';
import { BotSession } from '../../BotSession.js';

const cases = [SimulationStrategy, ReconSimulationStrategy].flatMap(Strategy => [1, 2].map(player => [Strategy, player] as const));
const card = (name: string, owner: number, energy = 0) => new CardInGame(byName(name)!, owner).addEnergy(energy);

function welliskPrompt(player: number, withStradus = false) {
  const opponent = player === 1 ? 2 : 1;
  const wellisk = card('Wellisk', player, 4), incoming = card('Giant Parmalag', opponent);
  const game = new State({ zones: createZones(1, 2, [wellisk]), activePlayer: opponent, step: 3 } as any);
  game.setPlayers(1, 2);
  game.getZone(C.ZONE_TYPE_MAGI_PILE, player).add([card('Adis', player)]);
  if (withStradus) game.getZone(C.ZONE_TYPE_ACTIVE_MAGI, player).add([card('Stradus', player, 10)]);
  game.getZone(C.ZONE_TYPE_ACTIVE_MAGI, opponent).add([card('Poad', opponent, 20)]);
  game.getZone(C.ZONE_TYPE_HAND, opponent).add([incoming]);
  game.update({ type: C.ACTION_PLAY, player: opponent, payload: { card: incoming, player: opponent }, forcePriority: false });
  expect(game.state.promptType).toBe(C.PROMPT_TYPE_MAY_ABILITY);
  expect(game.state.promptPlayer).toBe(player);
  expect(game.state.promptGeneratedBy).toBe(wellisk.id);
  return game;
}

describe('optional reactions while the controller has no active Magi (triage run 4102)', () => {
  beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => {}); jest.spyOn(console, 'dir').mockImplementation(() => {}); });
  afterEach(() => jest.restoreAllMocks());

  it.each(cases)('%p player %i resolves Wellisk Dream Barrier between Magi', (Strategy, player) => {
    const game = welliskPrompt(player);
    const session = new BotSession(new Strategy());
    const action = session.handleMessage({ type: 'special/setup', playerId: player, state: structuredClone(game.serializeData(player)) as any });
    expect(session.gameState?.getMyMagi()).toBeUndefined();
    expect(action).toMatchObject({ type: C.ACTION_RESOLVE_PROMPT, useEffect: false, player });
    if (action?.type !== C.ACTION_RESOLVE_PROMPT) throw new Error('Expected prompt resolution');
    game.update(convertClientCommands(action, game)!);
    expect(game.state.prompt).toBe(false);
    expect(game.getZone(C.ZONE_TYPE_IN_PLAY).cards.some(card => card.card.name === 'Giant Parmalag' && card.data.energy === 5)).toBe(true);
  });

  it.each(cases)('%p player %i does not mistake Wellisk for Stradus Backlash', (Strategy, player) => {
    const game = welliskPrompt(player, true);
    const session = new BotSession(new Strategy());
    expect(session.handleMessage({ type: 'special/setup', playerId: player, state: structuredClone(game.serializeData(player)) as any }))
      .toMatchObject({ type: C.ACTION_RESOLVE_PROMPT, useEffect: false, player });
  });

  it.each(cases)('%p player %i still accepts the active Stradus own reaction', (Strategy, player) => {
    const opponent = player === 1 ? 2 : 1;
    const defender = card('Arbolit', player, 3), attacker = card('Balamant', opponent, 4);
    const game = new State({ zones: createZones(1, 2, [defender, attacker]), activePlayer: opponent, step: 2 } as any);
    game.setPlayers(1, 2);
    game.getZone(C.ZONE_TYPE_ACTIVE_MAGI, player).add([card('Stradus', player, 10)]);
    game.getZone(C.ZONE_TYPE_ACTIVE_MAGI, opponent).add([card('Poad', opponent, 10)]);
    game.update({ type: C.ACTION_ATTACK, source: attacker, target: defender } as any);
    expect(game.state.promptType).toBe(C.PROMPT_TYPE_MAY_ABILITY);
    const session = new BotSession(new Strategy());
    const action = session.handleMessage({ type: 'special/setup', playerId: player, state: structuredClone(game.serializeData(player)) as any });
    expect(action).toMatchObject({ type: C.ACTION_RESOLVE_PROMPT, useEffect: true, player });
    if (action?.type !== C.ACTION_RESOLVE_PROMPT) throw new Error('Expected prompt resolution');
    game.update(convertClientCommands(action, game)!);
    expect(game.state.prompt).toBe(false);
  });
});
