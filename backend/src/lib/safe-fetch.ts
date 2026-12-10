import { lookup } from 'node:dns/promises';
import { isBlockedHostname, isPublicIpAddress } from '@app/shared';

/** Thrown when a URL points somewhere a user-supplied link must never reach. */
export class BlockedUrlError extends Error {
  constructor(reason: string) {
    super(`That URL is not allowed: ${reason}.`);
    this.name = 'BlockedUrlError';
  }
}

const MAX_REDIRECTS = 5;
const ALLOWED_PORTS = new Set(['', '80', '443']);
const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

/**
 * Accept only http(s) URLs on the default ports whose host resolves exclusively
 * to public addresses. Throws {@link BlockedUrlError} otherwise.
 */
export async function assertPublicHttpUrl(raw: string | URL): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError('it is not a valid address');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError('only http and https are accepted');
  }
  if (!ALLOWED_PORTS.has(url.port)) throw new BlockedUrlError('custom ports are not accepted');
  if (url.username || url.password)
    throw new BlockedUrlError('credentials in the URL are not accepted');

  const host = hostnameOf(url);
  if (isBlockedHostname(host)) throw new BlockedUrlError('internal host names are not accepted');

  if (IPV4_LITERAL.test(host) || host.includes(':')) {
    if (!isPublicIpAddress(host)) throw new BlockedUrlError('private addresses are not accepted');
    return url;
  }
  const addresses = await lookup(host, { all: true });
  if (addresses.length === 0 || !addresses.every((a) => isPublicIpAddress(a.address))) {
    throw new BlockedUrlError('the host resolves to a private address');
  }
  return url;
}

/**
 * `fetch` for URLs a user controls. Checks the destination and every redirect
 * hop (redirects are followed by hand), and drops the Authorization header when
 * a redirect leaves the original origin. DNS is resolved once for the check and
 * again by `fetch`, so a host that changes its answer between the two is not
 * covered; the Lambda has no VPC or instance-metadata endpoint to reach anyway.
 */
export async function safeFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let url = await assertPublicHttpUrl(input);
  let headers = new Headers(init.headers);
  for (let hop = 0; ; hop++) {
    const res = await fetch(url, { ...init, headers, redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return res;
    if (hop >= MAX_REDIRECTS) throw new BlockedUrlError('too many redirects');
    const next = await assertPublicHttpUrl(new URL(location, url));
    if (next.origin !== url.origin) {
      headers = new Headers(headers);
      headers.delete('authorization');
    }
    url = next;
  }
}
