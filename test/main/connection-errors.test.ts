import { explainConnectionError } from '../../src/common/connectionErrors';

describe('explainConnectionError', () => {
  it('ignores lines without a known network error code', () => {
    expect(explainConnectionError('Kicked: You are banned', 'desktop')).toBeUndefined();
    // Codes must be whole words, not part of a longer identifier.
    expect(explainConnectionError('MY_ECONNRESET_FLAG', 'desktop')).toBeUndefined();
  });

  it('explains a failure while connecting without blaming the device', () => {
    const result = explainConnectionError(
      'Steve error while connecting: getaddrinfo ENOTFOUND play.example.net',
      'android',
    )!;
    expect(result.code).toBe('ENOTFOUND');
    expect(result.backgroundRelated).toBe(false);
    expect(result.steps[0]).toMatch(/server address/);
  });

  it('adds the platform background tip when an online bot drops', () => {
    const result = explainConnectionError('[Steve error]: read ECONNRESET', 'android')!;
    expect(result.backgroundRelated).toBe(true);
    expect(result.steps[0]).toMatch(/Android/);
    expect(result.summary).toMatch(/restarted|network changed/);
  });

  it('never blames the device for a refused connection', () => {
    const result = explainConnectionError('[Steve error]: connect ECONNREFUSED 1.2.3.4:25565', 'ios')!;
    expect(result.backgroundRelated).toBe(false);
    expect(result.steps.some((s) => /iOS/.test(s))).toBe(false);
  });

  it('maps aliases to their entry but keeps the original code', () => {
    const result = explainConnectionError('[Bot error]: write EPIPE', 'desktop')!;
    expect(result.code).toBe('EPIPE');
    expect(result.title).toMatch(/aborted/);
  });

  it('describes both phases when the phase is unknown', () => {
    const result = explainConnectionError('ETIMEDOUT', 'desktop')!;
    expect(result.summary).toMatch(/Right after joining/);
    expect(result.summary).toMatch(/After being online/);
    expect(result.backgroundRelated).toBe(true);
  });
});
