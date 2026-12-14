import type { JNdataDataSection } from '../../types';
import type Settings_ from '../Settings';
import pingServer from './pingServer';

/** Per-host ping timeout. */
const PING_TIMEOUT = 5000;

/** Splits `host`, `host:port`, `[ipv6]` or `[ipv6]:port`; a bare IPv6 address has no port. */
export function parseHostEntry(entry: string, defaultPort: number) {
  const bracketed = entry.match(/^\[([^\]]+)](?::(\d+))?$/);
  const separator = entry.indexOf(':') === entry.lastIndexOf(':') ? entry.lastIndexOf(':') : -1;
  const host = bracketed?.[1] ?? (separator > 0 ? entry.slice(0, separator) : entry);
  const portPart = bracketed?.[2] ?? (separator > 0 ? entry.slice(separator + 1) : '');
  return { host, port: (portPart && parseInt(portPart, 10)) || defaultPort };
}

/** Trimmed, de-duplicated default IP and proxy IPs of a profile. */
export function profileHosts(section: Pick<JNdataDataSection, 'defaultIp' | 'ips'>): string[] {
  const hosts = [section.defaultIp, ...(section.ips ?? [])].map((ip) => ip?.trim());
  return [...new Set(hosts.filter((ip): ip is string => !!ip))];
}

type Ping = (host: string, port: number, timeout: number) => Promise<unknown>;

/** Finds which of a profile's server addresses answer, for IP rotation. */
export default class ActiveIps {
  private readonly refreshes = new Map<number, Promise<string[]>>();

  constructor(
    private readonly settings: Pick<Settings_, 'JNdata' | 'getProfileAppSettings'>,
    private readonly ping: Ping = pingServer,
  ) {}

  /**
   * Pings every address of the profile in parallel and returns the entries
   * that answer, unchanged (an inline port stays). The default IP is always
   * kept: some servers accept bots without answering status pings.
   */
  async probe(profileKey: string): Promise<string[]> {
    const section = this.settings.JNdata?.data?.[profileKey];
    if (!section) return [];
    const hosts = profileHosts(section);
    if (this.settings.getProfileAppSettings(profileKey).auto_ping_servers === false) return hosts;

    const defaultPort = section.defaultPort || 25565;
    const answered = await Promise.all(
      hosts.map(async (entry) => {
        const { host, port } = parseHostEntry(entry, defaultPort);
        try {
          await this.ping(host, port, PING_TIMEOUT);
          return entry;
        } catch {
          return undefined;
        }
      }),
    );
    const active = answered.filter((ip): ip is string => !!ip);
    const defaultIp = section.defaultIp?.trim();
    if (defaultIp && !active.includes(defaultIp)) active.unshift(defaultIp);
    return active;
  }

  /** Probes a runtime's profile and stores the result; concurrent calls share one probe. */
  refresh(runtime: { profileId: number; profileKey: string; workingIps: string[] }): Promise<string[]> {
    const running = this.refreshes.get(runtime.profileId);
    if (running) return running;
    const refresh = this.probe(runtime.profileKey)
      .then((ips) => (runtime.workingIps = ips))
      .finally(() => this.refreshes.delete(runtime.profileId));
    this.refreshes.set(runtime.profileId, refresh);
    return refresh;
  }
}
