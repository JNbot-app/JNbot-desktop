import ActiveIps, { parseHostEntry, profileHosts } from '../../src/main/src/functions/minecraft/ActiveIps';

test.each([
  ['play.example.net', { host: 'play.example.net', port: 25565 }],
  ['play.example.net:25570', { host: 'play.example.net', port: 25570 }],
  ['[::1]:25571', { host: '::1', port: 25571 }],
  ['[::1]', { host: '::1', port: 25565 }],
  ['2001:db8::1', { host: '2001:db8::1', port: 25565 }],
  ['host:nope', { host: 'host', port: 25565 }],
])('parseHostEntry(%s)', (entry, expected) => {
  expect(parseHostEntry(entry, 25565)).toEqual(expected);
});

test('profileHosts trims and de-duplicates', () => {
  expect(profileHosts({ defaultIp: ' a ', ips: ['b', 'a', '', ' b'] } as any)).toEqual(['a', 'b']);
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

  it('skips pinging when auto ping is off', async () => {
    const { activeIps, ping } = ips({ defaultIp: 'a', ips: ['b'] }, false);
    await expect(activeIps.probe('p')).resolves.toEqual(['a', 'b']);
    expect(ping).not.toHaveBeenCalled();
  });

  it('returns nothing for an unknown profile', async () => {
    await expect(ips({}).activeIps.probe('missing')).resolves.toEqual([]);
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
