import { jest } from '@jest/globals';
import { State } from 'moonlands/dist/esm/index.js';
import CardInGame from 'moonlands/dist/esm/classes/CardInGame.js';
import { byName } from 'moonlands/dist/esm/cards.js';
import * as C from 'moonlands/dist/esm/const.js';
import { createZones, createState, getStateScore } from '../simulationUtils.js';
import { GameState } from '../../GameState.js';
import { DirectActionExtractor } from '../DirectActionExtractor.js';
import { ActionExtractor } from '../ActionExtractor.js';
import { HashBuilder } from '../HashBuilder.js';
import { burrowValue } from '../burrowValue.js';
import { SimulationStrategy } from '../SimulationStrategy.js';
import { ReconSimulationStrategy } from '../ReconSimulationStrategy.js';
import convertClientCommands, { convertServerCommand } from 'duel-protocol/commands';

function setup(player = 1, energy = 12) {
  const opponent = player === 1 ? 2 : 1;
  const card = (name: string, owner: number, energy = 0) => new CardInGame(byName(name)!, owner).addEnergy(energy);
  const body = card('Ormagon', player, 8), enemy = card('Balamant', opponent, 8), spell = card('Burrow', player);
  const game = new State({ zones: createZones(1, 2, [body, enemy]), activePlayer: player, step: 1 } as any);
  game.setPlayers(1, 2);
  game.getZone(C.ZONE_TYPE_ACTIVE_MAGI, player).add([card('Fossik', player, energy)]);
  game.getZone(C.ZONE_TYPE_ACTIVE_MAGI, opponent).add([card('Yaki', opponent, 12)]);
  game.getZone(C.ZONE_TYPE_HAND, player).add([spell]);
  const view = () => { const state = new GameState(structuredClone(game.serializeData(player)) as any); state.setPlayerId(player); return state; };
  const cast = (x = 2) => {
    game.update({ type: C.ACTION_PLAY, player, payload: { card: spell, player }, forcePriority: false });
    expect(game.state.promptType).toBe(C.PROMPT_TYPE_NUMBER);
    game.update({ type: C.ACTION_RESOLVE_PROMPT, player, number: x });
    game.update({ type: C.ACTION_RESOLVE_PROMPT, player, target: body });
    expect(game.state.prompt).toBe(false);
  };
  return { game, view, cast, player, opponent, body, enemy, spell, card };
}

describe('Burrow search, evaluation and reconstructed combat', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'dir').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('enumerates a legal X+1 spell, including the sole number when minimum equals maximum', () => {
    const { game, spell } = setup(1, 2);
    const direct = DirectActionExtractor.extractActions(game, 1, 2);
    expect(direct).toContainEqual(expect.objectContaining({ type: 'PLAY', cardId: spell.id }));
    const clone = ActionExtractor.extractActions(game, 1, 2, [], '', new HashBuilder());
    expect(clone.some(entry => entry.action.type === C.ACTION_PLAY && 'payload' in entry.action && entry.action.payload.card.id === spell.id)).toBe(true);
    DirectActionExtractor.applyAction(game, direct.find(action => action.type === 'PLAY' && action.cardId === spell.id)!, 1, 2);
    expect(game.state.promptParams).toMatchObject({ min: 1, max: 1 });
    expect(DirectActionExtractor.extractActions(game, 1, 2)).toContainEqual(expect.objectContaining({ type: 'NUMBER', number: 1 }));
    expect(ActionExtractor.extractActions(game, 1, 2, [], '', new HashBuilder()).map(entry => (entry.action as any).number)).toEqual([1]);
    const poor = setup(1, 1);
    expect(DirectActionExtractor.extractActions(poor.game, 1, 2).some(action => action.type === 'PLAY' && action.cardId === poor.spell.id)).toBe(false);
  });

  it('forecasts the energy surplus without Goggles, discounts duration, and values enemy shields negatively', () => {
    const { game, cast, body } = setup();
    const before = getStateScore(game, 1, 2);
    cast(2);
    expect(game.modifyByStaticAbilities(body, C.PROPERTY_ABLE_TO_ATTACK)).toBe(false);
    expect(burrowValue(game, 1)).toBeGreaterThan(3);
    expect(getStateScore(game, 1, 2)).toBeGreaterThan(before);
    expect(burrowValue(game, 2)).toBeLessThan(0);
    const effect = game.state.continuousEffects[0];
    effect.expiration = { type: C.EXPIRATION_ANY_TURNS, turns: 1 };
    expect(burrowValue(game, 1)).toBe(0);
    effect.expiration = { type: C.EXPIRATION_ANY_TURNS, turns: 2 };
    const short = burrowValue(game, 1);
    effect.expiration = { type: C.EXPIRATION_ANY_TURNS, turns: 4 };
    expect(burrowValue(game, 1)).toBeGreaterThan(short);
    game.getZone(C.ZONE_TYPE_IN_PLAY).removeById(game.getZone(C.ZONE_TYPE_IN_PLAY).cards.find(card => card.owner === 2)!.id);
    expect(burrowValue(game, 1)).toBe(0);
  });

  it.each([1, 2])('player %i simulation preserves Burrow, current damage budget and exact attack outcomes', player => {
    const { game, view, cast, opponent, body, enemy, card } = setup(player);
    cast(4);
    const second = card('Balamant', opponent, 8);
    game.getZone(C.ZONE_TYPE_IN_PLAY).add([second]);
    game.state.activePlayer = opponent; game.state.controllingPlayer = opponent; game.state.step = 2;
    const fresh = createState(view(), player, opponent);
    fresh.update({ type: C.ACTION_ATTACK, source: fresh.getZone(C.ZONE_TYPE_IN_PLAY).byId(enemy.id)!, target: fresh.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)! } as any);
    expect(fresh.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)?.data.energy).toBe(6);
    expect(fresh.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)?.data.energyLostThisTurn).toBe(2);
    game.update({ type: C.ACTION_ATTACK, source: enemy, target: body } as any);
    expect(body.data.energy).toBe(6);
    expect(body.data.energyLostThisTurn).toBe(2);
    const state = view();
    const sim = createState(state, player, opponent);
    const target = sim.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)!;
    expect(target.data.energyLostThisTurn).toBe(2);
    expect(sim.modifyByStaticAbilities(target, C.PROPERTY_STATUS, C.STATUS_BURROWED)).toBe(true);
    expect(sim.state.continuousEffects).not.toBe(state.state.continuousEffects);
    const hash = new HashBuilder(), before = hash.makeHash(sim);
    const frame = sim.beginSearchFrame();
    sim.update({ type: C.ACTION_ATTACK, source: sim.getZone(C.ZONE_TYPE_IN_PLAY).byId(second.id)!, target } as any);
    expect(target.data.energy).toBe(6); // Two energy was already lost this turn.
    expect(sim.getZone(C.ZONE_TYPE_IN_PLAY).byId(second.id)?.data.energy).toBe(2);
    sim.rollback(frame);
    expect(hash.makeHash(sim)).toBe(before);
    const cloned = sim.clone();
    cloned.update({ type: C.ACTION_ATTACK, source: cloned.getZone(C.ZONE_TYPE_IN_PLAY).byId(second.id)!, target: cloned.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)! } as any);
    game.update({ type: C.ACTION_ATTACK, source: second, target: body } as any);
    expect(cloned.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)?.data).toEqual(body.data);
    expect(cloned.getZone(C.ZONE_TYPE_IN_PLAY).byId(second.id)?.data).toEqual(second.data);
    sim.state.continuousEffects[0].expiration = { type: C.EXPIRATION_ANY_TURNS, turns: 99 };
    expect(state.state.continuousEffects[0].expiration.turns).toBe(4);
  });

  it('hashes distinguish status, duration and remaining per-turn damage budget', () => {
    const { game, cast, body } = setup();
    cast(2);
    const hash = new HashBuilder();
    const a = hash.makeHash(game);
    body.data.energyLostThisTurn = 1;
    expect(hash.makeHash(game)).not.toBe(a);
    body.data.energyLostThisTurn = 0;
    game.state.continuousEffects[0].expiration = { type: C.EXPIRATION_ANY_TURNS, turns: 4 };
    expect(hash.makeHash(game)).not.toBe(a);
  });

  it('does not turn a temporary computed status into permanent Burrowed during reconstruction', () => {
    const { game, cast, view, body } = setup();
    cast(2);
    const sim = createState(view(), 1, 2);
    const target = sim.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)!;
    for (const player of [2, 1]) {
      const action = { type: C.ACTION_EFFECT, effectType: C.EFFECT_TYPE_START_TURN, player, generatedBy: `turn-${player}` } as const;
      game.update(action); sim.update(action);
      expect(Boolean(sim.modifyByStaticAbilities(target, C.PROPERTY_STATUS, C.STATUS_BURROWED)))
        .toBe(Boolean(game.modifyByStaticAbilities(body, C.PROPERTY_STATUS, C.STATUS_BURROWED)));
    }
    expect(Boolean(sim.modifyByStaticAbilities(target, C.PROPERTY_STATUS, C.STATUS_BURROWED))).toBe(false);
  });

  it('preserves Digging Goggles attack permission and removes the forecasted offense penalty', () => {
    const { game, cast, body, card, view } = setup();
    cast(2);
    const without = burrowValue(game, 1);
    game.getZone(C.ZONE_TYPE_IN_PLAY).add([card('Digging Goggles', 1)]);
    game.selectorEngine.clearStaticAbilitiesCache(); // Fixture adds directly, outside normal engine zone mutations.
    expect(burrowValue(game, 1)).toBeGreaterThan(without);
    const sim = createState(view(), 1, 2);
    expect(sim.modifyByStaticAbilities(sim.getZone(C.ZONE_TYPE_IN_PLAY).byId(body.id)!, C.PROPERTY_ABLE_TO_ATTACK)).toBe(true);
  });

  it.each([SimulationStrategy, ReconSimulationStrategy])('%p actually casts and resolves Burrow in a threatened-wall position', Strategy => {
    const { game, view, body, spell } = setup();
    const state = view();
    const bot = new Strategy(); bot.setup(state, 1);
    game.setOnAction(action => { const command = convertServerCommand(action, game, 1); if (command) state.update(command); });
    const reply = bot.requestAction();
    expect(reply).toMatchObject({ type: C.ACTION_PLAY, payload: { card: { id: spell.id } } });
    game.update(convertClientCommands(reply as any, game)!);
    for (let count = 0; game.state.prompt && count < 4; count++) {
      const resolution = bot.requestAction();
      expect(resolution.type).toBe(C.ACTION_RESOLVE_PROMPT);
      game.update(convertClientCommands(resolution as any, game)!);
    }
    expect(game.state.prompt).toBe(false);
    expect(game.modifyByStaticAbilities(body, C.PROPERTY_STATUS, C.STATUS_BURROWED)).toBe(true);
  });
});
