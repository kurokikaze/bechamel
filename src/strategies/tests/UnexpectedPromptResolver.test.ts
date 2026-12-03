import UnexpectedPromptResolver from '../UnexpectedPromptResolver.js'
import { SimulationStrategy } from '../SimulationStrategy.js'
import {
  PROMPT_TYPE_SINGLE_CREATURE,
  PROMPT_TYPE_SINGLE_CREATURE_OR_MAGI,
  PROMPT_TYPE_CHOOSE_N_CARDS_FROM_ZONE,
  PROMPT_TYPE_NUMBER,
  PROMPT_TYPE_PAYMENT_SOURCE,
  PROMPT_TYPE_ANY_CREATURE_EXCEPT_SOURCE,
  PROMPT_TYPE_DISTRIBUTE_DAMAGE_ON_CREATURES,
  PROMPT_TYPE_DISTRIBUTE_ENERGY_ON_CREATURES,
  RESTRICTION_OWN_CREATURE,
} from 'moonlands/dist/esm/const.js'

describe('UnexpectedPromptResolver', () => {
  const resolver = new UnexpectedPromptResolver()

  function makeState(opts: any) {
    return {
      getPromptType: () => opts.promptType,
      state: {
        promptParams: opts.promptParams || {},
        promptAvailableCards: opts.promptAvailableCards || [],
        promptGeneratedBy: opts.promptGeneratedBy,
        zones: opts.zones || {},
      },
      getMyCreaturesInPlay: () => opts.myCreatures || [],
      getEnemyCreaturesInPlay: () => opts.enemyCreatures || [],
      getCardsForFilteredPrompt: () => opts.filtered || [],
      getPaymentSourceCards: () => opts.payment || [],
      getMyMagi: () => opts.myMagi,
      playerId: opts.playerId || 1,
    }
  }

  test.each([1, 2])('distributes Thunderquake damage with no own creatures for player %i', playerId => {
    const state = makeState({ playerId, promptType: PROMPT_TYPE_DISTRIBUTE_DAMAGE_ON_CREATURES,
      promptParams: { amount: 1 }, enemyCreatures: [{ id: 'enemy-ayebaw', data: { energy: 1, controller: playerId === 1 ? 2 : 1 } }] }) as any;
    expect(resolver.resolvePrompt(state)).toMatchObject({ type: 'actions/resolve_prompt', damageOnCreatures: { 'enemy-ayebaw': 1 }, player: playerId });
  });

  test.each([PROMPT_TYPE_DISTRIBUTE_DAMAGE_ON_CREATURES, PROMPT_TYPE_DISTRIBUTE_ENERGY_ON_CREATURES])('only zero distribution can resolve without creatures: %s', promptType => {
    expect(resolver.resolvePrompt(makeState({ promptType, promptParams: { amount: 0 } }) as any))
      .toMatchObject({ damageOnCreatures: {}, energyOnCreatures: {} });
    expect(() => resolver.resolvePrompt(makeState({ promptType, promptParams: { amount: 1 } }) as any))
      .toThrow(/no supported legal reply/);
  });

  test('prefers enemy creatures for damage and own creatures for energy, respecting restrictions', () => {
    const options = { promptType: PROMPT_TYPE_DISTRIBUTE_DAMAGE_ON_CREATURES, promptParams: { amount: 3 },
      myCreatures: [{ id: 'own', card: { type: 'types/creature' }, data: { energy: 4, controller: 1 } }],
      enemyCreatures: [{ id: 'enemy', card: { type: 'types/creature' }, data: { energy: 4, controller: 2 } }] };
    expect(resolver.resolvePrompt(makeState(options) as any)).toMatchObject({ damageOnCreatures: { enemy: 3 } });
    expect(resolver.resolvePrompt(makeState({ ...options, promptType: PROMPT_TYPE_DISTRIBUTE_ENERGY_ON_CREATURES }) as any))
      .toMatchObject({ energyOnCreatures: { own: 3 } });
    expect(resolver.resolvePrompt(makeState({ ...options, promptParams: { amount: 3, restrictions: [{ type: RESTRICTION_OWN_CREATURE }] } }) as any))
      .toMatchObject({ damageOnCreatures: { own: 3 } });
    expect(() => resolver.resolvePrompt(makeState({ ...options, myCreatures: [],
      promptParams: { amount: 3, restrictions: [{ type: RESTRICTION_OWN_CREATURE }] } }) as any)).toThrow(/no supported legal reply/);
  });

  test('chooses lowest-energy creature for single creature prompt', () => {
    const state = makeState({
      promptType: PROMPT_TYPE_SINGLE_CREATURE,
      promptParams: {},
      myCreatures: [
        { id: 'a', data: { energy: 3 } },
        { id: 'b', data: { energy: 1 } },
        { id: 'c', data: { energy: 2 } },
      ],
    }) as any

    const action: any = resolver.resolvePrompt(state)
    expect(action.type).toBe('actions/resolve_prompt')
    expect(action.target).toBe('b')
  })

  test('chooses a card target for creature or Magi prompt', () => {
    const state = makeState({
      promptType: PROMPT_TYPE_SINGLE_CREATURE_OR_MAGI,
      myCreatures: [{ id: 'creature', data: { energy: 3 } }],
      myMagi: { id: 'my-magi', data: { energy: 5 } },
      zones: { opponentActiveMagi: [{ id: 'enemy-magi', data: { energy: 1 } }] },
    }) as any

    const action: any = resolver.resolvePrompt(state)
    expect(action.target).toBe('enemy-magi')
    expect(action).not.toHaveProperty('number')
  })

  test('chooses specified number of cards from zone', () => {
    const state = makeState({
      promptType: PROMPT_TYPE_CHOOSE_N_CARDS_FROM_ZONE,
      promptParams: { cards: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }], numberOfCards: 2, zone: 'zones/hand', zoneOwner: 1 },
    }) as any

    const action: any = resolver.resolvePrompt(state)
    expect(action.type).toBe('actions/resolve_prompt')
    expect(action.cards).toEqual(['c1', 'c2'])
    expect(action.zone).toBe('zones/hand')
  })

  test('chooses min number for number prompt', () => {
    const state = makeState({
      promptType: PROMPT_TYPE_NUMBER,
      promptParams: { min: 2, max: 5 },
    }) as any

    const action: any = resolver.resolvePrompt(state)
    expect(action.type).toBe('actions/resolve_prompt')
    expect(action.number).toBe(2)
  })

  test('resolves rearrangement with an empty energy map when there are no creatures', () => {
    const state = makeState({
      promptType: 'prompt/rearrange_energy_on_creatures',
      promptGeneratedBy: 'spell-id',
    }) as any

    const action: any = resolver.resolvePrompt(state)
    expect(action.type).toBe('actions/resolve_prompt')
    expect(action.energyOnCreatures).toEqual({})
    expect(action.generatedBy).toBe('spell-id')
    expect(action).not.toHaveProperty('number')
  })

  test('chooses first payment source', () => {
    const state = makeState({
      promptType: PROMPT_TYPE_PAYMENT_SOURCE,
      payment: ['p1', 'p2'],
    }) as any

    const action: any = resolver.resolvePrompt(state)
    expect(action.type).toBe('actions/resolve_prompt')
    expect(action.target).toBe('p1')
  })

  test('strategy falls back to unexpected-prompt resolver when there is no queued resolve action', () => {
    const strategy = new SimulationStrategy()
    const confusingPromptState = {
      getPromptType: () => PROMPT_TYPE_SINGLE_CREATURE,
      getStep: () => 1,
      getOpponentId: () => 2,
      playerPriority: () => false,
      isInMyPromptState: () => true,
      isInPromptState: () => true,
      waitingForCardSelection: () => false,
      waitingForPaymentSourceSelection: () => false,
      getStartingCards: () => [],
      getPaymentSourceCards: () => [],
      getCardsForFilteredPrompt: () => [],
      state: {
        prompt: true,
        promptPlayer: 1,
        promptType: PROMPT_TYPE_SINGLE_CREATURE,
        promptParams: {},
        promptAvailableCards: [],
        promptGeneratedBy: 'boom',
        zones: { playerHand: [] },
      },
      getMyCreaturesInPlay: () => [
        { id: 'me-first', data: { energy: 9 }, card: { name: 'Alpha' } },
        { id: 'me-second', data: { energy: 2 }, card: { name: 'Beta' } },
      ],
      getEnemyCreaturesInPlay: () => [],
      getMyMagi: () => ({ id: 'magi', card: 'Adis', data: { energy: 5 } }),
      getMyRelicsInPlay: () => [],
      getPlayableCards: () => [],
    } as any

    strategy.setup(confusingPromptState, 1)
    const action = (strategy as any).requestAction()
    expect(action.type).toBe('actions/resolve_prompt')
    expect(action.target).toBe('me-second')
  })

  test('any creature except source picks lowest-energy non-source', () => {
    const state = makeState({
      promptType: PROMPT_TYPE_ANY_CREATURE_EXCEPT_SOURCE,
      promptParams: { source: { id: 'x' } },
      myCreatures: [ { id: 'x', data: { energy: 5 } }, { id: 'm1', data: { energy: 2 } } ],
      enemyCreatures: [ { id: 'e1', data: { energy: 3 } } ],
    }) as any

    const action: any = resolver.resolvePrompt(state)
    expect(action.type).toBe('actions/resolve_prompt')
    // lowest energy among m1(2) and e1(3) is m1
    expect(action.target).toBe('m1')
  })
})
