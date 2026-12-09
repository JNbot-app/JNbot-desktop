import {
  clearSelectedProfileKey,
  getSelectedProfileKey,
  persistSelectedProfileKey,
} from './profileSelection';

describe('profile selection persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('prefers session selection over localStorage and backend fallback', () => {
    expect(getSelectedProfileKey('jartexnetwork')).toBe('jartexnetwork');

    persistSelectedProfileKey('pikanetwork');
    expect(getSelectedProfileKey('jartexnetwork')).toBe('pikanetwork');

    window.localStorage.setItem('selectedProfileKey', 'jartexnetwork');
    window.sessionStorage.setItem('selectedProfileKey', 'pikanetwork');
    expect(getSelectedProfileKey()).toBe('pikanetwork');
  });

  it('keeps a failed profile selection cleared instead of restoring the fallback', () => {
    persistSelectedProfileKey('donutsmp');
    clearSelectedProfileKey();

    expect(getSelectedProfileKey('donutsmp')).toBeNull();

    persistSelectedProfileKey('pikanetwork');
    expect(getSelectedProfileKey('donutsmp')).toBe('pikanetwork');
  });

  it('tries the backend profile again in a new session', () => {
    persistSelectedProfileKey('donutsmp');
    clearSelectedProfileKey();
    window.sessionStorage.clear();

    expect(getSelectedProfileKey('jartexnetwork')).toBe('jartexnetwork');
  });
});
