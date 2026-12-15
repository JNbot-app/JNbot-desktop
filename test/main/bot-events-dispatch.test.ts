import BotEvents from '../../src/main/src/functions/BotEvents';

describe('BotEvents.handle', () => {
  const handlers = Object.getOwnPropertyNames(BotEvents.prototype).filter((name) =>
    /^[A-Z]/.test(name),
  );

  it('reaches every worker event handler, including names with digits', () => {
    expect(handlers).toContain('V4GUARD_VERIFY');
    for (const event of handlers) {
      const events = new BotEvents({} as any);
      const spy = jest.spyOn(events as any, event).mockReturnValue('ok');
      expect(events.handle(event, undefined)).toBe('ok');
      spy.mockRestore();
    }
  });

  it('opens the v4guard link in the browser', () => {
    const handleV4Guard = jest.fn();
    const events = new BotEvents({ scriptHandler: { windowHandler: { handleV4Guard } } } as any);
    const data = { url: 'https://v4g.to/abc', username: 'alt' };
    events.handle('V4GUARD_VERIFY', data);
    expect(handleV4Guard).toHaveBeenCalledWith(data);
  });

  it('rejects names that are not handlers', () => {
    const events = new BotEvents({} as any);
    expect(() => events.handle('constructor', undefined)).toThrow('Unknown worker event');
    expect(() => events.handle('publish', undefined)).toThrow('Unknown worker event');
  });
});
