import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import { URL } from 'url';

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2 << 20; // 2 MiB
const MAX_REQUEST_BYTES = 64 * 1024;

export interface FetchRequest {
  url: string;
  method?: string;
  headers?: Record<string, unknown>;
  body?: string;
}

export interface FetchResult {
  ok: boolean;
  status: number;
  url: string;
  headers: Record<string, string>;
  body: string;
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);

// Extensions talk to public APIs only. Blocking these keeps them away from
// the user's router, local services and JNbot's own remote-access server.
const PRIVATE_V4: [number, number][] = [
  [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8],
  [0xa9fe0000, 16], [0xac100000, 12], [0xc0a80000, 16], [0xe0000000, 3],
];

function isPrivateV4(address: string) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !(part >= 0 && part <= 255))) return true;
  const value = ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
  return PRIVATE_V4.some(([base, bits]) => value >>> (32 - bits) === base >>> (32 - bits));
}

export function isPrivate(address: string) {
  const ip = address.toLowerCase();
  if (net.isIPv4(ip)) return isPrivateV4(ip);
  const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([\da-f]{1,4}):([\da-f]{1,4}))$/.exec(ip);
  if (mapped) {
    if (mapped[1]) return isPrivateV4(mapped[1]);
    const high = parseInt(mapped[2], 16);
    const low = parseInt(mapped[3], 16);
    return isPrivateV4([high >> 8, high & 255, low >> 8, low & 255].join('.'));
  }
  return ip === '::' || ip === '::1' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || ip.startsWith('ff');
}

// Node asks for every address (`all: true`) when it races IPv4/IPv6.
const publicLookup = ((hostname: string, options: dns.LookupOptions, callback: (...args: unknown[]) => void) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(({ address }) => isPrivate(address)))
      return callback(new Error(`${hostname} is a private address.`));
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}) as unknown as net.LookupFunction;

/** `example.com` matches that host; `*.example.com` also matches its subdomains. */
export function isAllowedHost(hostname: string, allowed: readonly string[]) {
  const host = hostname.toLowerCase();
  return allowed.some((raw) => {
    const pattern = raw.trim().toLowerCase();
    if (!pattern) return false;
    if (pattern.startsWith('*.')) {
      const base = pattern.slice(2);
      return host === base || host.endsWith(`.${base}`);
    }
    return host === pattern;
  });
}

/**
 * `raw` normalized, when it is an http(s) URL on one of `allowed`'s hosts.
 * Pass the result on, never `raw`, so other URL parsers cannot read another host.
 */
export function allowedUrl(raw: string, allowed: readonly string[]) {
  try {
    const url = new URL(raw);
    return (url.protocol === 'https:' || url.protocol === 'http:') && isAllowedHost(url.hostname, allowed) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The only network access an extension has. Redirects are not followed, so a
 * response can never bounce the request to a site outside `allowedHosts`.
 */
export function secureFetch(
  request: FetchRequest,
  allowedHosts: readonly string[],
): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      reject(new Error(`Invalid URL: ${request.url}`));
      return;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      reject(new Error('Only http and https URLs can be fetched.'));
      return;
    }
    if (!isAllowedHost(url.hostname, allowedHosts)) {
      reject(
        new Error(
          `${url.hostname} is not one of this extension's allowed sites. Add it under "Allowed sites" in the plugin settings.`,
        ),
      );
      return;
    }
    // IP literals skip `lookup`, so check them here.
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(literal) && isPrivate(literal)) {
      reject(new Error(`${url.hostname} is a private address.`));
      return;
    }
    const method = String(request.method ?? 'GET').toUpperCase();
    if (!METHODS.has(method)) {
      reject(new Error(`Unsupported method ${method}.`));
      return;
    }
    if (request.body && request.body.length > MAX_REQUEST_BYTES) {
      reject(new Error('The request body is larger than 64 KB.'));
      return;
    }
    const headers: Record<string, string> = { 'user-agent': 'JNbot-extension/1.0' };
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      if (typeof value === 'string' && /^[\w-]+$/.test(name)) headers[name.toLowerCase()] = value;
    }

    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(
      url,
      { method, headers, timeout: TIMEOUT_MS, lookup: publicLookup },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_BYTES) res.destroy(new Error('The response is larger than 2 MB.'));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          const responseHeaders: Record<string, string> = {};
          for (const [name, value] of Object.entries(res.headers)) {
            if (value !== undefined) responseHeaders[name] = Array.isArray(value) ? value.join(', ') : value;
          }
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            url: url.href,
            headers: responseHeaders,
            body: Buffer.concat(chunks as unknown as Uint8Array[]).toString('utf8'),
          });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('The request timed out.')));
    req.on('error', reject);
    if (request.body) req.write(request.body);
    req.end();
  });
}
