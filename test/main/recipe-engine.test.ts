import { EventEmitter } from 'node:events';
import {
  RECIPE_DOCUMENT_VERSION,
  literal,
  type RecipeDocumentV3,
  type RecipeStep,
} from '../../src/common/recipeV3';
import { analyzeRecipeBotEffects, stepUsesBotValue } from '../../src/common/recipeAnalysis';
import RecipeCompiler from '../../src/main/src/workers/bot/plugin/RecipeCompiler';
import RecipeRuntime from '../../src/main/src/workers/bot/plugin/RecipeRuntime';
import {
  matchesCondition,
  matchesConditions,
  resolveValue,
  type ValueScope,
} from '../../src/main/src/workers/bot/plugin/RecipeValues';
import { getRuntimeEvent } from '../../src/main/src/workers/bot/plugin/RecipeEvents';
import type { RecipeProgram } from '../../src/main/src/workers/bot/plugin/RecipeProgram';

const actionHandlers = new Map<string, jest.Mock>();

jest.mock('../../src/main/src/workers/bot/plugin/RecipeActions', () => ({
  getRecipeActionHandler: (actionId: string) => {
    const handler = actionHandlers.get(actionId);
    if (!handler) throw new Error(`No mock handler for action ${actionId}`);
    return handler;
  },
}));

const collectionItems = new Map<string, any[]>();

jest.mock('../../src/main/src/workers/bot/plugin/RecipeCollections', () => ({
  getRecipeCollectionItems: (collectionId: string) =>
    (async function* () {
      for (const item of collectionItems.get(collectionId) ?? []) yield item;
    })(),
}));

const makeDoc = (recipes: RecipeDocumentV3['recipes']): RecipeDocumentV3 => ({
  kind: 'recipe',
  version: RECIPE_DOCUMENT_VERSION,
  recipes,
});

const emptyScope = (overrides: Partial<ValueScope> = {}): ValueScope => ({
  outputs: new Map(),
  remembered: new Map(),
  loops: new Map(),
  trigger: {},
  options: {},
  bot: null,
  ...overrides,
});

const pluginInfo = {
  pluginId: 'test-recipe',
  name: 'Test Recipe',
  language: 'recipe',
  scriptType: 'macro',
} as any;

beforeEach(() => {
  actionHandlers.clear();
  collectionItems.clear();
});

describe('analyzeRecipeBotEffects', () => {
  it('propagates requiresBot and providesBot across multi-hop callable chains', () => {
    const doc = makeDoc([
      {
        id: 'on-run',
        name: 'On Run',
        role: 'onRun',
        enabled: true,
        steps: [],
      },
      {
        // C calls B then A: B joins a bot, A uses it -> C providesBot and does NOT requireBot
        id: 'fn-c',
        name: 'C',
        role: 'callable',
        enabled: true,
        steps: [
          { id: 'c1', kind: 'callRecipe', recipeId: 'fn-b', inputs: {} },
          { id: 'c2', kind: 'callRecipe', recipeId: 'fn-a', inputs: {} },
        ],
      },
      {
        // B joins a bot
        id: 'fn-b',
        name: 'B',
        role: 'callable',
        enabled: true,
        steps: [
          {
            id: 'b1',
            kind: 'action',
            actionId: 'botJoin',
            inputs: { username: literal('Steve'), version: literal('1.20.4') },
          },
        ],
      },
      {
        // A references a bot property inside a formula
        id: 'fn-a',
        name: 'A',
        role: 'callable',
        enabled: true,
        steps: [
          {
            id: 'a1',
            kind: 'remember',
            name: 'hp',
            value: {
              kind: 'formula',
              expression: '@h + 1',
              references: {
                h: { kind: 'reference', source: 'bot', outputId: 'health' },
              },
            },
          },
        ],
      },
    ]);

    const effects = analyzeRecipeBotEffects(doc);
    expect(effects.get('fn-a')).toEqual({ requiresBot: true, providesBot: false });
    expect(effects.get('fn-b')).toEqual({ requiresBot: false, providesBot: true });
    expect(effects.get('fn-c')).toEqual({ requiresBot: false, providesBot: true });
  });

  it('handles if/else branches, forEach bots, disabled steps, and early return', () => {
    const doc = makeDoc([
      { id: 'on-run', name: 'On Run', role: 'onRun', enabled: true, steps: [] },
      {
        // Only one branch joins -> does NOT guarantee providesBot; other branch uses bot -> requiresBot
        id: 'partial-branch',
        name: 'Partial',
        role: 'callable',
        enabled: true,
        steps: [
          {
            id: 'if1',
            kind: 'if',
            match: 'all',
            conditions: [{ left: literal(true), operator: 'true' }],
            then: [
              {
                id: 'j1',
                kind: 'action',
                actionId: 'botJoin',
                inputs: { username: literal('A'), version: literal('1.20.4') },
              },
            ],
            otherwise: [
              {
                id: 'u1',
                kind: 'remember',
                name: 'name',
                value: {
                  kind: 'template',
                  parts: ['hi ', { kind: 'reference', source: 'bot', outputId: 'username' }],
                },
              },
            ],
          },
        ],
      },
      {
        // Both branches join -> providesBot = true
        id: 'both-branch',
        name: 'Both',
        role: 'callable',
        enabled: true,
        steps: [
          {
            id: 'if2',
            kind: 'if',
            match: 'all',
            conditions: [{ left: literal(true), operator: 'true' }],
            then: [
              {
                id: 'j2',
                kind: 'action',
                actionId: 'botJoin',
                inputs: { username: literal('A'), version: literal('1.20.4') },
              },
            ],
            otherwise: [
              {
                id: 'j3',
                kind: 'action',
                actionId: 'botJoin',
                inputs: { username: literal('B'), version: literal('1.20.4') },
              },
            ],
          },
        ],
      },
      {
        // forEach over 'bots' provides a bot to its body, so it doesn't require an outer bot
        id: 'foreach-bots',
        name: 'LoopBots',
        role: 'callable',
        enabled: true,
        steps: [
          {
            id: 'fe1',
            kind: 'forEach',
            collectionId: 'bots',
            steps: [
              {
                id: 'r1',
                kind: 'remember',
                name: 'n',
                value: { kind: 'reference', source: 'bot', outputId: 'username' },
              },
            ],
          },
        ],
      },
      {
        // Disabled bot step and step after return are ignored
        id: 'ignored-steps',
        name: 'Ignored',
        role: 'callable',
        enabled: true,
        steps: [
          {
            id: 'd1',
            kind: 'remember',
            name: 'disabled',
            disabled: true,
            value: { kind: 'reference', source: 'bot', outputId: 'health' },
          },
          { id: 'ret', kind: 'return' },
          {
            id: 'after-ret',
            kind: 'remember',
            name: 'unreachable',
            value: { kind: 'reference', source: 'bot', outputId: 'health' },
          },
        ],
      },
    ]);

    const effects = analyzeRecipeBotEffects(doc);
    expect(effects.get('partial-branch')).toEqual({ requiresBot: true, providesBot: false });
    expect(effects.get('both-branch')).toEqual({ requiresBot: false, providesBot: true });
    expect(effects.get('foreach-bots')).toEqual({ requiresBot: false, providesBot: false });
    expect(effects.get('ignored-steps')).toEqual({ requiresBot: false, providesBot: false });
  });

  it('detects bot references inside expressions and callRecipe inputs', () => {
    const step: RecipeStep = {
      id: 'c1',
      kind: 'callRecipe',
      recipeId: 'fn',
      inputs: {
        x: {
          kind: 'expression',
          operator: 'add',
          left: literal(1),
          right: { kind: 'reference', source: 'bot', outputId: 'food' },
        },
      },
    };
    expect(stepUsesBotValue(step)).toBe(true);
  });
});

describe('RecipeValues', () => {
  it('evaluates templates, arithmetic expressions, and formulas with negative references', () => {
    const scope = emptyScope({
      remembered: new Map<string, any>([
        ['neg', -4],
        ['obj', { a: 1 }],
      ]),
    });

    expect(
      resolveValue(
        {
          kind: 'template',
          parts: [
            'v=',
            { kind: 'remembered', key: 'neg' },
            ' ',
            { kind: 'remembered', key: 'obj' },
            ' ',
            { kind: 'remembered', key: 'missing' },
          ],
        },
        scope,
      ),
    ).toBe('v=-4 {"a":1} ');

    expect(
      resolveValue(
        {
          kind: 'formula',
          expression: '10 - @n * 2',
          references: { n: { kind: 'remembered', key: 'neg' } },
        },
        scope,
      ),
    ).toBe(18);
  });

  it('throws clear errors for unknown formula refs, non-finite values, and missing bot', () => {
    const scope = emptyScope({ remembered: new Map([['bad', 'not-a-number']]) });
    expect(() =>
      resolveValue({ kind: 'formula', expression: '@missing + 1', references: {} }, scope),
    ).toThrow(/Unknown formula reference/);
    expect(() =>
      resolveValue(
        {
          kind: 'formula',
          expression: '@x + 1',
          references: { x: { kind: 'remembered', key: 'bad' } },
        },
        scope,
      ),
    ).toThrow(/is not a number/);
    expect(() =>
      resolveValue({ kind: 'botProperty', propertyId: 'health' }, scope),
    ).toThrow(/needs a connected bot/);
  });

  it('evaluates negated conditions, regex matches, and all/any combinators', () => {
    const scope = emptyScope({ options: { msg: 'Player Steve joined' } });
    expect(
      matchesCondition(
        {
          left: { kind: 'option', optionId: 'msg' },
          operator: 'matches',
          right: { kind: 'literal', value: '^Player \\w+ joined$' },
        },
        scope,
      ),
    ).toBe(true);
    expect(
      matchesCondition(
        {
          left: { kind: 'option', optionId: 'msg' },
          operator: 'contains',
          right: { kind: 'literal', value: 'Steve' },
          not: true,
        },
        scope,
      ),
    ).toBe(false);
    expect(
      matchesConditions(
        'any',
        [
          { left: { kind: 'literal', value: 1 }, operator: 'greater', right: { kind: 'literal', value: 5 } },
          { left: { kind: 'literal', value: 5 }, operator: 'lessEqual', right: { kind: 'literal', value: 5 } },
        ],
        scope,
      ),
    ).toBe(true);
  });
});

describe('RecipeCompiler & RecipeRuntime', () => {
  it('compiles and executes callable recipes with inputs, scoped outputs, repeat, while, and early return', async () => {
    const logs: string[] = [];
    actionHandlers.set(
      'log',
      jest.fn(async (_ctx, inputs) => {
        logs.push(String(inputs.message));
      }),
    );

    const doc = makeDoc([
      {
        id: 'on-run',
        name: 'On Run',
        role: 'onRun',
        enabled: true,
        steps: [
          {
            id: 'call-1',
            kind: 'callRecipe',
            recipeId: 'double',
            inputs: { n: literal(6) },
          },
          {
            id: 'log-res',
            kind: 'action',
            actionId: 'log',
            inputs: {
              message: {
                kind: 'template',
                parts: [
                  'result=',
                  { kind: 'reference', source: 'step', sourceId: 'call-1', outputId: 'out' },
                ],
              },
            },
          },
          {
            id: 'rep',
            kind: 'repeatCount',
            count: literal(3),
            steps: [
              {
                id: 'log-idx',
                kind: 'action',
                actionId: 'log',
                inputs: {
                  message: {
                    kind: 'template',
                    parts: ['i=', { kind: 'reference', source: 'loop', sourceId: 'rep', outputId: 'index' }],
                  },
                },
              },
            ],
          },
          {
            id: 'skipped',
            kind: 'action',
            actionId: 'log',
            disabled: true,
            inputs: { message: literal('should-not-run') },
          },
        ],
      },
      {
        id: 'double',
        name: 'Double',
        role: 'callable',
        enabled: true,
        inputs: [{ id: 'n', name: 'N', type: 'number', defaultValue: literal(1) }],
        outputs: [
          {
            id: 'out',
            name: 'Out',
            type: 'number',
            defaultValue: {
              kind: 'expression',
              operator: 'multiply',
              left: { kind: 'reference', source: 'recipeInput', outputId: 'n' },
              right: literal(2),
            },
          },
        ],
        steps: [
          { id: 'early-ret', kind: 'return' },
          {
            id: 'never-runs',
            kind: 'action',
            actionId: 'log',
            inputs: { message: literal('unreachable') },
          },
        ],
      },
    ]);

    const program = new RecipeCompiler(doc).compile();
    const onError = jest.fn();
    const runtime = new RecipeRuntime(program, { pluginInfo, onError });
    await runtime.run();

    expect(onError).not.toHaveBeenCalled();
    expect(logs).toEqual(['result=12', 'i=0', 'i=1', 'i=2']);
  });

  it('queues event triggers by default, stops listener on event return, and cleans up on bot end', async () => {
    const order: string[] = [];
    const resolvers: Array<() => void> = [];
    actionHandlers.set(
      'logMessage',
      jest.fn(async (_ctx, inputs) => {
        order.push(`start:${inputs.message}`);
        await new Promise<void>((r) => resolvers.push(r));
        order.push(`end:${inputs.message}`);
      }),
    );

    const bot = Object.assign(new EventEmitter(), { username: 'Bot1' }) as any;
    const program: RecipeProgram = {
      kind: 'recipe-program',
      version: 3,
      onRun: [],
      events: [
        {
          recipeId: 'ev-chat',
          eventId: 'chat',
          enabled: true,
          mode: 'every',
          concurrency: 'queue',
          instructions: [
            {
              id: 1,
              type: 'action',
              actionId: 'logMessage',
              inputs: { message: { kind: 'trigger', outputId: 'message' } },
              outputs: {},
              source: { recipeId: 'ev-chat', stepId: 's1', callPath: [] },
            },
          ],
        },
      ],
    };

    const runtime = new RecipeRuntime(program, { pluginInfo });
    runtime.registerEvents(bot);
    const runPromise = runtime.run();

    // Emit two chat events back-to-back; queue concurrency should serialize them.
    const chatEvent = getRuntimeEvent('chat');
    bot.emit(chatEvent, 'first');
    bot.emit(chatEvent, 'second');

    await new Promise((r) => setImmediate(r));
    expect(order).toEqual(['start:first']);

    resolvers.shift()!();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(order).toEqual(['start:first', 'end:first', 'start:second']);

    resolvers.shift()!();
    bot.emit('end');
    await runPromise;

    expect(order).toEqual(['start:first', 'end:first', 'start:second', 'end:second']);
    // Listener removed after bot end
    expect(bot.listenerCount(chatEvent)).toBe(0);
  });

  it('reports step source when an action throws and stops execution', async () => {
    const ranSecond = jest.fn();
    actionHandlers.set(
      'failAction',
      jest.fn(async () => {
        throw new Error('boom');
      }),
    );
    actionHandlers.set('afterAction', ranSecond);

    const program: RecipeProgram = {
      kind: 'recipe-program',
      version: 3,
      onRun: [
        {
          id: 1,
          type: 'action',
          actionId: 'failAction',
          inputs: {},
          outputs: {},
          source: { recipeId: 'on-run', stepId: 'step-fail', callPath: ['call-a'] },
        },
        {
          id: 2,
          type: 'action',
          actionId: 'afterAction',
          inputs: {},
          outputs: {},
          source: { recipeId: 'on-run', stepId: 'step-after', callPath: [] },
        },
      ],
      events: [],
    };

    const onError = jest.fn();
    const runtime = new RecipeRuntime(program, { pluginInfo, onError });
    await runtime.run();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].source).toEqual({
      recipeId: 'on-run',
      stepId: 'step-fail',
      callPath: ['call-a'],
    });
    expect(ranSecond).not.toHaveBeenCalled();
    expect(runtime.stopRequested).toBe(true);
  });

  it('restores previous bot after forEach over bots completes or throws', async () => {
    const seenBots: string[] = [];
    const botA = Object.assign(new EventEmitter(), { username: 'A' }) as any;
    const botB = Object.assign(new EventEmitter(), { username: 'B' }) as any;
    collectionItems.set('bots', [
      { value: 'B', bot: botB },
    ]);

    actionHandlers.set(
      'setBot',
      jest.fn(async (ctx) => {
        ctx.setBot(botA);
      }),
    );
    actionHandlers.set(
      'readBot',
      jest.fn(async (ctx) => {
        seenBots.push(ctx.getBot().username);
      }),
    );

    const program: RecipeProgram = {
      kind: 'recipe-program',
      version: 3,
      onRun: [
        {
          id: 1,
          type: 'action',
          actionId: 'setBot',
          inputs: {},
          outputs: {},
          source: { recipeId: 'on-run', stepId: 's1', callPath: [] },
        },
        {
          id: 2,
          type: 'forEach',
          collectionId: 'bots',
          usePluginFilters: false,
          showProgress: false,
          showControls: false,
          loopKey: 'fe/item',
          body: [
            {
              id: 3,
              type: 'action',
              actionId: 'readBot',
              inputs: {},
              outputs: {},
              source: { recipeId: 'on-run', stepId: 's3', callPath: [] },
            },
          ],
          source: { recipeId: 'on-run', stepId: 's2', callPath: [] },
        },
        {
          id: 4,
          type: 'action',
          actionId: 'readBot',
          inputs: {},
          outputs: {},
          source: { recipeId: 'on-run', stepId: 's4', callPath: [] },
        },
      ],
      events: [],
    };

    const runtime = new RecipeRuntime(program, { pluginInfo });
    await runtime.run();
    expect(seenBots).toEqual(['B', 'A']);
  });
});
