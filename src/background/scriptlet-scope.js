const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i;

const pattern = (host) => (IPV4.test(host) ? `*://${host}/*` : `*://*.${host}/*`);

// Where a scriptlet may run. domains is null for every site. Returns null for nowhere.
export function scriptletScope(domains, allowlist, invertAllowlist) {
  const hosts = allowlist.filter((h) => HOST.test(h));
  if (!invertAllowlist) {
    return {
      matches: domains === null ? ["<all_urls>"] : domains.map(pattern),
      excludeMatches: hosts.map(pattern),
    };
  }
  const listed = domains === null ? hosts : hosts.filter((h) => domains.some((d) => h === d || h.endsWith(`.${d}`)));
  return listed.length ? { matches: listed.map(pattern), excludeMatches: [] } : null;
}
