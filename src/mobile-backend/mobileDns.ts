// nodejs-mobile has no /etc/resolv.conf, so c-ares (dns.resolve*) has no DNS servers and
// falls back to loopback. getaddrinfo (dns.lookup) still uses the system resolver, but SRV
// lookups fail silently, so hosts like `jartex.fun` (SRV only, no A record) end in ENOTFOUND.
// Runs in every bundle (main + worker threads), since each thread has its own resolver.
import dns from 'dns';

const servers = dns.getServers();
if (servers.every((server) => /^(127\.|::1$|\[::1\])/.test(server)))
  dns.setServers(['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '2001:4860:4860::8888']);
