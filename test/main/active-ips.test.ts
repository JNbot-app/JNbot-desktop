import ActiveIps, { parseHostEntry } from '../../src/main/src/functions/minecraft/ActiveIps';

test('parseHostEntry handles IPv6 brackets, bare IPv6, and invalid ports', () => {
  expect(parseHostEntry('[::1]:25571', 25565)).toEqual({ host: '::1', port: 25571 });
  expect(parseHostEntry('[::1]', 25565)).toEqual({ host: '::1', port: 25565 });
  expect(parseHostEntry('2001:db8::1', 25565)).toEqual({ host: '2001:db8::1', port: 25565 });
  expect(parseHostEntry('host:nope', 25565)).toEqual({ host: 'host', port: 25565 });
});

const ips = (section: object, autoPing = true, up = ['b']) => {
  const ping = jest.fn(async (host: string) => {
    if (!up.includes(host)) throw new Error('down');
  });
  const settings = {
    JNdata: { data: { p: section } },
    getProfileAppSettings: () => ({ auto_ping_servers: autoPing }),
  };
  return { ping, activeIps: new ActiveIps(settings as any, ping) };
};

describe('ActiveIps', () => {
  it('keeps answering hosts, plus the default IP first', async () => {
    const { activeIps } = ips({ defaultIp: 'a', ips: ['b:25570', 'c'] }, true, ['b']);
    await expect(activeIps.probe('p')).resolves.toEqual(['a', 'b:25570']);
  });

  it('shares one probe between concurrent refreshes and stores the result', async () => {
    const { activeIps, ping } = ips({ ips: ['b'] });
    const runtime = { profileId: 1, profileKey: 'p', workingIps: [] as string[] };
    const [first, second] = await Promise.all([activeIps.refresh(runtime), activeIps.refresh(runtime)]);
    expect(first).toEqual(['b']);
    expect(second).toBe(first);
    expect(runtime.workingIps).toEqual(['b']);
    expect(ping).toHaveBeenCalledTimes(1);

    await activeIps.refresh(runtime);
    expect(ping).toHaveBeenCalledTimes(2);
  });
});
