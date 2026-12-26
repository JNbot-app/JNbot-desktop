import type { AltWithData } from '../../main/src/types';
import {
  addAltsToTag,
  applyAltUpdates,
  changeAltOrder,
  deleteAlt,
  saveAlt,
  setTagAlts,
} from './settingReducers';
import { useSettingsStore } from './store';

const alt = (username: string, UID?: string | null): AltWithData => ({
  username,
  UID,
  data: { premium: false, password: 'pw', gkits: {}, ranks: {} },
});

const profileAction = jest.fn();
const ipcAction = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  window.messenger = { profileAction } as any;
  window.ipcRenderer = { action: ipcAction } as any;
  useSettingsStore.setState({
    selectedProfileId: 1,
    alts: [alt('Old', 'uid-old'), alt('Other', null), alt('Third', 'uid-3')],
    sharedAlts: [
      { username: 'Old', UID: 'uid-old' },
      { username: 'Other', UID: null },
      { username: 'Third', UID: 'uid-3' },
      { username: 'Elsewhere', UID: 'uid-x' },
    ],
    settings: {
      ...useSettingsStore.getState().settings,
      altTags: [{ id: 't', name: 'Tag', alts: ['Old', 'Third'] }],
    } as any,
  });
});

const state = () => useSettingsStore.getState();
const usernames = () => state().alts.map((a) => a.username);

describe('alt reducers', () => {
  it('renames an alt without leaking its UID to other alts', () => {
    saveAlt({ alt: alt('New'), originalUsername: 'Old' });

    expect(state().sharedAlts).toEqual([
      { username: 'New', UID: 'uid-old' },
      { username: 'Other', UID: null },
      { username: 'Third', UID: 'uid-3' },
      { username: 'Elsewhere', UID: 'uid-x' },
    ]);
    expect(state().settings.altTags![0].alts).toEqual(['New', 'Third']);
    expect(profileAction).toHaveBeenCalledWith(1, 'ALT_UPDATE', {
      alts: expect.any(Array),
      rename: { from: 'Old', to: 'New' },
    });
  });

  it('ignores a rename of an alt that no longer exists', () => {
    saveAlt({ alt: alt('New'), originalUsername: 'Gone' });
    expect(usernames()).toEqual(['Old', 'Other', 'Third']);
    expect(profileAction).not.toHaveBeenCalled();
  });

  it('adds a new alt with its shared identity and refuses case-insensitive duplicates', () => {
    saveAlt({ alt: alt('elsewhere') });
    saveAlt({ alt: alt('OTHER') });

    expect(usernames()).toEqual(['Old', 'Other', 'Third', 'Elsewhere']);
    expect(state().alts[3].UID).toBe('uid-x');
    expect(ipcAction).toHaveBeenCalledTimes(1);
  });

  it('reorders alts and keeps other-profile identities after them', () => {
    changeAltOrder({ source: 2, destination: 0 });
    expect(usernames()).toEqual(['Third', 'Old', 'Other']);
    expect(state().sharedAlts.map((a) => a.username)).toEqual(['Third', 'Old', 'Other', 'Elsewhere']);
  });

  it('ignores a reorder from an out-of-range index', () => {
    changeAltOrder({ source: 5, destination: 0 });
    expect(usernames()).toEqual(['Old', 'Other', 'Third']);
  });

  it('deletes an alt from the profile and its tags but keeps the shared identity', () => {
    deleteAlt('Old');
    expect(usernames()).toEqual(['Other', 'Third']);
    expect(state().settings.altTags![0].alts).toEqual(['Third']);
    expect(state().sharedAlts.some((a) => a.username === 'Old')).toBe(true);
  });

  it('applies partial alt updates, additions and removals', () => {
    applyAltUpdates({
      Old: { ranks: { skyblock: 'VIP' }, gkits: { skyblock: ['Hero'] } },
      Third: null,
      Fresh: { password: 'secret', ranks: { prison: 'MVP', skyblock: null } },
      NoPassword: { ranks: {} },
    } as any);

    expect(usernames()).toEqual(['Old', 'Other', 'Fresh']);
    expect(state().alts[0].data).toMatchObject({ ranks: { skyblock: 'VIP' }, gkits: { skyblock: ['Hero'] } });
    // Passwords go to the backend once and are not kept here.
    const sent: AltWithData[] = profileAction.mock.calls[0][2].alts;
    expect(sent[2].data).toEqual({ premium: false, password: 'secret', gkits: {}, ranks: { prison: 'MVP' } });
    expect(state().alts[2].data).toEqual({ premium: false, gkits: {}, ranks: { prison: 'MVP' } });
    expect(state().settings.altData?.Fresh).not.toHaveProperty('password');
    expect(state().settings.altTags![0].alts).toEqual(['Old']);

    applyAltUpdates({ Old: { ranks: { skyblock: null } } } as any);
    expect(state().alts[0].data.ranks).toEqual({});
  });

  it('keeps tag alt lists free of duplicates', () => {
    addAltsToTag({ tagId: 't', usernames: ['Other', 'Old', 'Other'] });
    expect(state().settings.altTags![0].alts).toEqual(['Old', 'Third', 'Other']);
    setTagAlts({ tagId: 't', alts: ['A', 'A', 'B'] });
    expect(state().settings.altTags![0].alts).toEqual(['A', 'B']);
  });
});
