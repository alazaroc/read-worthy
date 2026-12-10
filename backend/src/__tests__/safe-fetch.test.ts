import { isBlockedHostname, isPublicIpAddress } from '@app/shared';

const lookupMock = jest.fn();
jest.mock('node:dns/promises', () => ({ lookup: (...args: unknown[]) => lookupMock(...args) }));

import { BlockedUrlError, assertPublicHttpUrl, safeFetch } from '../lib/safe-fetch.js';

describe('isPublicIpAddress', () => {
  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'accepts public address %s',
    (ip) => expect(isPublicIpAddress(ip)).toBe(true)
  );

  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '2001:db8::1',
    '64:ff9b::7f00:1',
    'not-an-ip',
    '999.1.1.1',
  ])('rejects non-public or invalid address %s', (ip) => expect(isPublicIpAddress(ip)).toBe(false));

  it('treats the edges of 172.16.0.0/12 correctly', () => {
    expect(isPublicIpAddress('172.15.255.255')).toBe(true);
    expect(isPublicIpAddress('172.32.0.1')).toBe(true);
  });
});

describe('isBlockedHostname', () => {
  it.each([
    'localhost',
    'app.localhost',
    'printer.local',
    'db.internal',
    'metadata',
    'host.lan',
    '',
  ])('blocks %p', (host) => expect(isBlockedHostname(host)).toBe(true));
  it.each(['example.com', 'blog.playingaws.com', '127.0.0.1', '[::1]'.slice(1, -1)])(
    'does not decide on %p by name',
    (host) => expect(isBlockedHostname(host)).toBe(false)
  );
});

describe('assertPublicHttpUrl', () => {
  beforeEach(() => lookupMock.mockReset());

  it('accepts an https URL that resolves to public addresses', async () => {
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(assertPublicHttpUrl('https://example.com/post')).resolves.toBeInstanceOf(URL);
  });

  it.each([
    'ftp://example.com/file',
    'file:///etc/passwd',
    'http://localhost/admin',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'https://example.com:8443/',
    'https://user:pass@example.com/',
    'http://intranet/',
    'not a url',
  ])('rejects %s without resolving it', async (url) => {
    await expect(assertPublicHttpUrl(url)).rejects.toBeInstanceOf(BlockedUrlError);
    expect(lookupMock).not.toHaveBeenCalled();
  });

  it('rejects a name that resolves to a private address', async () => {
    lookupMock.mockResolvedValue([{ address: '10.0.0.5', family: 4 }]);
    await expect(assertPublicHttpUrl('https://evil.example.com/')).rejects.toBeInstanceOf(
      BlockedUrlError
    );
  });

  it('rejects when any resolved address is private', async () => {
    lookupMock.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.0.9', family: 4 },
    ]);
    await expect(assertPublicHttpUrl('https://mixed.example.com/')).rejects.toBeInstanceOf(
      BlockedUrlError
    );
  });
});

describe('safeFetch', () => {
  const realFetch = globalThis.fetch;
  const fetchMock = jest.fn();
  beforeEach(() => {
    lookupMock.mockReset();
    fetchMock.mockReset();
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
  });

  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

  it('returns the response of a public URL and never lets fetch follow redirects itself', async () => {
    fetchMock.mockResolvedValue(new Response('ok', { status: 200 }));
    const res = await safeFetch('https://example.com/a');
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual');
  });

  it('follows a redirect to another public host', async () => {
    fetchMock
      .mockResolvedValueOnce(redirect('https://other.example.org/b'))
      .mockResolvedValueOnce(new Response('done', { status: 200 }));
    const res = await safeFetch('https://example.com/a');
    expect(await res.text()).toBe('done');
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://other.example.org/b');
  });

  it('blocks a redirect that points at the metadata address', async () => {
    fetchMock.mockResolvedValueOnce(redirect('http://169.254.169.254/latest/meta-data/'));
    await expect(safeFetch('https://example.com/a')).rejects.toBeInstanceOf(BlockedUrlError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('drops the Authorization header when a redirect leaves the origin', async () => {
    fetchMock
      .mockResolvedValueOnce(redirect('https://elsewhere.example.org/raw'))
      .mockResolvedValueOnce(new Response('x', { status: 200 }));
    await safeFetch('https://example.com/a', { headers: { Authorization: 'Bearer secret' } });
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('authorization')).toBe(
      'Bearer secret'
    );
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('authorization')).toBeNull();
  });

  it('stops after too many redirects', async () => {
    fetchMock.mockImplementation(async () => redirect('https://example.com/loop'));
    await expect(safeFetch('https://example.com/loop')).rejects.toBeInstanceOf(BlockedUrlError);
  });
});
