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
  it('keeps every alt in order without options', () => {
    expect(names(filterAlts(all, {}))).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('treats null options from saved settings as unset', () => {
    expect(
      names(
        filterAlts(all, {
          altRange: null,
          ignoreAlts: null,
          withTags: null,
          withoutTags: null,
        }),
      ),
    ).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('selects explicit alts case-insensitively and skips every other filter', () => {
    expect(names(filterAlts(all, { alts: 'b', ignoreAlts: ['B'] }))).toEqual(['B']);
    expect(names(filterAlts(all, { alts: ['e', 'A'], altRange: ['C', null] }))).toEqual(['A', 'E']);
  });

  it('orders by tag pick order, dedupes across tags and ignores unknown alts and tags', () => {
    expect(names(filterAlts(all, { withTags: ['t1', 'nope', 't2'] }))).toEqual(['D', 'B', 'A']);
  });

  it('applies the alt range inclusively on the tag-ordered list', () => {
    expect(names(filterAlts(all, { altRange: ['B', 'D'] }))).toEqual(['B', 'C', 'D']);
    expect(names(filterAlts(all, { withTags: ['t1', 't2'], altRange: ['B', 'A'] }))).toEqual(['B', 'A']);
  });

  it('ignores a missing range start and warns about a missing range end', () => {
    expect(names(filterAlts(all, { altRange: ['ghost', 'B'] }))).toEqual(['A', 'B']);
    expect(names(filterAlts(all, { altRange: ['D', 'ghost'] }))).toEqual(['D', 'E']);
    expect((global as any).log).toHaveBeenCalledWith('ghost not found to end with', 'warning');
  });

  it('filters ranks per gamemode, case-insensitively', () => {
    expect(names(filterAlts(all, { gamemode: 'SkyBlock', withRanks: true }))).toEqual(['A', 'B']);
    expect(names(filterAlts(all, { gamemode: 'skyblock', withRanks: ['mvp'] }))).toEqual(['B']);
  });

  it('only keeps alts with gkits for the gamemode, ignoring empty lists', () => {
    expect(names(filterAlts(all, { gamemode: 'skyblock', withGkits: true }))).toEqual(['A']);
    expect(names(filterAlts(all, { gamemode: 'prison', withGkits: ['hero'] }))).toEqual(['D']);
  });

  it('skips rank and gkit filters without a gamemode', () => {
    expect(filterAlts(all, { withRanks: true, withGkits: true })).toHaveLength(5);
  });

  it('excludes alts of tags given by id or name', () => {
    expect(names(filterAlts(all, { withoutTags: ['Farm'] }))).toEqual(['C', 'D', 'E']);
    expect(names(filterAlts(all, { withoutTags: ['t1'] }))).toEqual(['A', 'C', 'E']);
  });

  it('drops ignored alts and applies the custom filter last', () => {
    expect(
      names(
        filterAlts(all, {
          ignoreAlts: ['A'],
          altFilter: (a) => a.username !== 'E',
        }),
      ),
    ).toEqual(['B', 'C', 'D']);
  });

  it('does not mutate the input list', () => {
    const input = [...all];
    filterAlts(input, { altRange: ['B', 'C'], ignoreAlts: ['B'] });
    expect(names(input)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });
});
