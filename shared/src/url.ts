import { sha256Hex } from './sha256.js';

// Tracking/query parameters that carry no addressing meaning and should be
// stripped so the same logical document canonicalizes identically regardless
// of the campaign/referrer noise appended to its URL (Req 2.6, 2.8).
const TRACKING_PARAM_DENYLIST = [
  /^utm_/,
  /^fbclid$/,
  /^gclid$/,
  /^mc_eid$/,
  /^mc_cid$/,
  /^igshid$/,
  /^ref$/,
  /^ref_src$/,
  /^spm$/,
  /^_hsenc$/,
  /^_hsmi$/,
];

// Default ports per scheme — stripped so e.g. https://x:443/ === https://x/.
const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' };

/**
 * Canonicalize a URL into a stable, comparable form.
 *
 * Deterministic and idempotent: lowercases scheme/host, strips default ports,
 * drops the fragment, removes tracking params via a denylist, sorts the
 * remaining params for stable output, normalizes a trailing slash (keeping the
 * root "/"), and prepends `https://` when a scheme is absent (Req 2.5).
 *
 * Throws on syntactically invalid input so callers can record it as rejected
 * (Req 2.4).
 */
export function canonicalizeUrl(raw: string): string {
  let input = raw.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) input = 'https://' + input; // Req 2.5
  const u = new URL(input); // throws → caller records rejected (Req 2.4)

  u.protocol = u.protocol.toLowerCase();
  u.hostname = u.hostname.toLowerCase();
  if (DEFAULT_PORTS[u.protocol] === u.port) u.port = ''; // strip default port
  u.hash = ''; // drop fragment

  // Remove tracking params, keep the rest, sort for stable output.
  const kept = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAM_DENYLIST.some((re) => re.test(k)))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  u.search = '';
  for (const [k, v] of kept) u.searchParams.append(k, v);

  // Normalize the path so repeated runs are stable in a single pass (Req 2.5):
  // collapse consecutive slashes to one, then strip a single trailing slash
  // while preserving the root "/".
  u.pathname = u.pathname.replace(/\/{2,}/g, '/');
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);

  return u.toString();
}

/**
 * Deterministic per-owner document id. Re-importing the same canonical URL for
 * the same owner yields a colliding id, making re-import an idempotent upsert
 * (CP-3, Req 2.8).
 */
export function deriveDocumentId(ownerId: string, canonicalUrl: string): string {
  return sha256Hex(`${ownerId}#${canonicalUrl}`);
}

// ---------------------------------------------------------------------------
// Outbound-fetch guard (SSRF): pure address checks. The backend wrapper
// `safeFetch` resolves DNS and applies them to every hop of a request.
// ---------------------------------------------------------------------------

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.lan',
];

/** [network, prefix length] for IPv4 ranges that are not public unicast. */
const NON_PUBLIC_IPV4: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8], // "this" network
  [0x0a000000, 8], // 10.0.0.0/8 private
  [0x64400000, 10], // 100.64.0.0/10 carrier-grade NAT
  [0x7f000000, 8], // loopback
  [0xa9fe0000, 16], // 169.254.0.0/16 link-local, includes cloud metadata
  [0xac100000, 12], // 172.16.0.0/12 private
  [0xc0000000, 24], // 192.0.0.0/24 IETF protocol assignments
  [0xc0000200, 24], // TEST-NET-1
  [0xc0a80000, 16], // 192.168.0.0/16 private
  [0xc6120000, 15], // 198.18.0.0/15 benchmarking
  [0xc6336400, 24], // TEST-NET-2
  [0xcb007100, 24], // TEST-NET-3
  [0xe0000000, 4], // multicast
  [0xf0000000, 4], // reserved and broadcast
];

function parseIpv4(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function isPublicIpv4(value: number): boolean {
  return !NON_PUBLIC_IPV4.some(([network, bits]) => {
    const size = 2 ** (32 - bits);
    return Math.floor(value / size) === Math.floor(network / size);
  });
}

/** Expand an IPv6 literal into eight 16-bit groups, or null when malformed. */
function parseIpv6(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  const tail = text.lastIndexOf(':');
  if (tail !== -1 && text.slice(tail + 1).includes('.')) {
    const v4 = parseIpv4(text.slice(tail + 1));
    if (v4 === null) return null;
    text = `${text.slice(0, tail + 1)}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part: string) => (part === '' ? [] : part.split(':'));
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (groups.length !== 8) return null;
  const numbers = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return numbers.some(Number.isNaN) ? null : numbers;
}

function isPublicIpv6(groups: number[]): boolean {
  const [a, b, , , , f, g, h] = groups;
  const allZeroUntil = (n: number) => groups.slice(0, n).every((x) => x === 0);
  if (allZeroUntil(7) && (h === 0 || h === 1)) return false; // :: and ::1
  if (allZeroUntil(5) && f === 0xffff) return isPublicIpv4(g * 65536 + h); // ::ffff:a.b.c.d
  if (allZeroUntil(6)) return false; // deprecated IPv4-compatible ::a.b.c.d
  if ((a & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((a & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((a & 0xff00) === 0xff00) return false; // multicast
  if (a === 0x2001 && b === 0x0db8) return false; // documentation
  if (a === 0x0064 && b === 0xff9b) return false; // NAT64 can reach IPv4 internals
  if (a === 0x2002) return false; // 6to4 embeds an IPv4 address
  return true;
}

/** True only for a public unicast IPv4 or IPv6 address. Anything that does not parse is rejected. */
export function isPublicIpAddress(ip: string): boolean {
  const text = ip.trim().replace(/^\[|\]$/g, '');
  const v4 = parseIpv4(text);
  if (v4 !== null) return isPublicIpv4(v4);
  if (!text.includes(':')) return false;
  const v6 = parseIpv6(text);
  return v6 !== null && isPublicIpv6(v6);
}

/** True when a hostname can only name an internal or local machine (no DNS lookup needed to know). */
export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (host === '' || host === 'localhost') return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  const isIpLiteral = parseIpv4(host) !== null || host.includes(':');
  return !isIpLiteral && !host.includes('.'); // single-label names resolve inside private networks
}
