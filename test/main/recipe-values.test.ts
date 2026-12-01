import {
  matchesCondition,
  matchesConditions,
  resolveValue,
  type ValueScope,
} from '../../src/main/src/workers/bot/plugin/RecipeValues';
import type { RuntimeValue } from '../../src/main/src/workers/bot/plugin/RecipeProgram';

const scope = (patch: Partial<ValueScope> = {}): ValueScope => ({
  outputs: new Map<string, any>([['count', 4], ['empty', null], ['item', { name: 'diamond' }]]),
  remembered: new Map([['coins', '10']]),
  loops: new Map([['alt', { username: 'Steve' }]]),
  trigger: { message: 'hello world' },
  options: { amount: 3 },
  bot: null,
  ...patch,
});

const lit = (value: any): RuntimeValue => ({ kind: 'literal', value });
const out = (key: string): RuntimeValue => ({ kind: 'output', key });

describe('recipe values', () => {
  it('renders templates, stringifying objects and dropping null and undefined', () => {
    const value: RuntimeValue = {
      kind: 'template',
      parts: ['n=', out('count'), ' e=', out('empty'), ' m=', out('missing'), ' i=', out('item'), ' ', { kind: 'loop', key: 'alt', property: 'username' }],
    };
    expect(resolveValue(value, scope())).toBe('n=4 e= m= i={"name":"diamond"} Steve');
  });

  it('coerces numeric strings in arithmetic', () => {
    const add: RuntimeValue = { kind: 'expression', operator: 'add', left: { kind: 'remembered', key: 'coins' }, right: { kind: 'option', optionId: 'amount' } };
    const rem: RuntimeValue = { kind: 'expression', operator: 'remainder', left: lit(7), right: lit(3) };
    expect(resolveValue(add, scope())).toBe(13);
    expect(resolveValue(rem, scope())).toBe(1);
  });

  it('evaluates formulas with @references', () => {
    const value: RuntimeValue = {
      kind: 'formula',
      expression: '@count * 2 + @amount',
      references: { count: out('count'), amount: { kind: 'option', optionId: 'amount' } },
    };
    expect(resolveValue(value, scope())).toBe(11);
    expect(resolveValue({ ...value, expression: '@count - 2 * @count' }, scope())).toBe(-4);
  });

  it('rejects formulas with unknown or non-numeric references', () => {
    const base = { kind: 'formula' as const, references: { item: out('item') } };
    expect(() => resolveValue({ ...base, expression: '@nope + 1' }, scope())).toThrow('Unknown formula reference: @nope');
    expect(() => resolveValue({ ...base, expression: '@item + 1' }, scope())).toThrow('@item is not a number');
  });

  it('reads loop items safely when the loop is not running', () => {
    expect(resolveValue({ kind: 'loop', key: 'nope', property: 'username' }, scope())).toBeUndefined();
  });

  it('needs a bot for bot properties and rejects unknown ones', () => {
    expect(() => resolveValue({ kind: 'botProperty', propertyId: 'health' }, scope())).toThrow('connected bot');
    const bot = { health: 20, entity: undefined } as any;
    expect(resolveValue({ kind: 'botProperty', propertyId: 'health' }, scope({ bot }))).toBe(20);
    expect(resolveValue({ kind: 'botProperty', propertyId: 'positionX' }, scope({ bot }))).toBeUndefined();
    expect(() => resolveValue({ kind: 'botProperty', propertyId: 'mana' }, scope({ bot }))).toThrow('Unknown bot property');
  });

  it('compares conditions with the right coercion', () => {
    const s = scope();
    const check = (left: RuntimeValue, operator: any, right?: RuntimeValue, not?: boolean) =>
      matchesCondition({ left, operator, right, not }, s);

    expect(check(out('count'), 'greater', lit('3'))).toBe(true);
    expect(check(lit('10'), 'lessEqual', lit(9))).toBe(false);
    expect(check({ kind: 'trigger', outputId: 'message' }, 'contains', lit('world'))).toBe(true);
    expect(check({ kind: 'trigger', outputId: 'message' }, 'matches', lit('^hel+o'))).toBe(true);
    expect(check(out('empty'), 'false')).toBe(true);
    expect(check(out('count'), 'equal', lit(4), true)).toBe(false);
  });

  it('combines conditions with all and any', () => {
    const yes = { left: lit(true), operator: 'true' as const };
    const no = { left: lit(false), operator: 'true' as const };
    expect(matchesConditions('all', [yes, no], scope())).toBe(false);
    expect(matchesConditions('any', [no, yes], scope())).toBe(true);
    expect(matchesConditions('all', [], scope())).toBe(true);
    expect(matchesConditions('any', [], scope())).toBe(false);
  });
});
