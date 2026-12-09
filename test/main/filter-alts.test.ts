import filterAlts from '../../src/main/src/workers/bot/utils/filterAlts';
import type { AltWithData } from '../../src/main/src/types';

const alt = (
  username: string,
  data: Partial<AltWithData['data']> = {},
): AltWithData => ({
  username,
  data: { premium: false, password: 'pw', gkits: {}, ranks: {}, ...data },
});

const names = (alts: AltWithData[]) => alts.map((a) => a.username);

const all = [
  alt('A', { ranks: { skyblock: 'VIP' }, gkits: { skyblock: ['Hero'] } }),
  alt('B', { ranks: { skyblock: 'MVP' } }),
  alt('C', { gkits: { skyblock: [] } }),
  alt('D', { ranks: { prison: 'VIP' }, gkits: { prison: ['Hero'] } }),
  alt('E'),
];

beforeEach(() => {
  (global as any).log = jest.fn();
  (global as any).settings = {
    altTags: [
      { id: 't1', name: 'Mains', alts: ['D', 'B', 'missing'] },
      { id: 't2', name: 'Farm', alts: ['B', 'A'] },
    ],
  };
});

describe('filterAlts', () => {
  it('keeps order with empty or null options without mutating input', () => {
    const input = [...all];
    expect(names(filterAlts(input, {}))).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(names(filterAlts(input, { altRange: null, ignoreAlts: null, withTags: null, withoutTags: null }))).toEqual(['A', 'B', 'C', 'D', 'E']);
    filterAlts(input, { altRange: ['B', 'C'], ignoreAlts: ['B'] });
    expect(names(input)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('selects explicit alts case-insensitively and bypasses other filters', () => {
    expect(names(filterAlts(all, { alts: 'b', ignoreAlts: ['B'] }))).toEqual(['B']);
    expect(names(filterAlts(all, { alts: ['e', 'A'], altRange: ['C', null] }))).toEqual(['A', 'E']);
  });

  it('orders by tags with dedupe, applies inclusive altRange, and warns on missing range end', () => {
    expect(names(filterAlts(all, { withTags: ['t1', 'nope', 't2'] }))).toEqual(['D', 'B', 'A']);
    expect(names(filterAlts(all, { withTags: ['t1', 't2'], altRange: ['B', 'A'] }))).toEqual(['B', 'A']);
    expect(names(filterAlts(all, { altRange: ['ghost', 'B'] }))).toEqual(['A', 'B']);
    expect(names(filterAlts(all, { altRange: ['D', 'ghost'] }))).toEqual(['D', 'E']);
    expect((global as any).log).toHaveBeenCalledWith('ghost not found to end with', 'warning');
  });

  it('filters ranks and gkits per gamemode (skipped without gamemode)', () => {
    expect(names(filterAlts(all, { gamemode: 'SkyBlock', withRanks: true }))).toEqual(['A', 'B']);
    expect(names(filterAlts(all, { gamemode: 'skyblock', withRanks: ['mvp'] }))).toEqual(['B']);
    expect(names(filterAlts(all, { gamemode: 'skyblock', withGkits: true }))).toEqual(['A']);
    expect(names(filterAlts(all, { gamemode: 'prison', withGkits: ['hero'] }))).toEqual(['D']);
    expect(filterAlts(all, { withRanks: true, withGkits: true })).toHaveLength(5);
  });

  it('excludes withoutTags (by id or name), ignoreAlts, and custom altFilter', () => {
    expect(names(filterAlts(all, { withoutTags: ['Farm'] }))).toEqual(['C', 'D', 'E']);
    expect(names(filterAlts(all, { withoutTags: ['t1'] }))).toEqual(['A', 'C', 'E']);
    expect(names(filterAlts(all, { ignoreAlts: ['A'], altFilter: (a) => a.username !== 'E' }))).toEqual(['B', 'C', 'D']);
  });
});
