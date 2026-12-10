/** Tests for the browser sign-in helpers of `read-worthy-login` (no external network). */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LOGIN_REDIRECT_URI,
  buildAuthorizeUrl,
  createPkce,
  exchangeCode,
  waitForAuthorizationCode,
} from '../src/oauth-login.js';

// RFC 7636 appendix B test vector.
test('PKCE challenge is the S256 of the verifier', () => {
  const { challenge } = createPkce('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  assert.equal(challenge, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('generated verifiers are unique and URL-safe', () => {
  const a = createPkce();
  const b = createPkce();
  assert.notEqual(a.verifier, b.verifier);
  assert.match(a.verifier, /^[A-Za-z0-9_-]{43}$/);
});

test('authorize URL carries PKCE, state and the loopback redirect', () => {
  const url = new URL(
    buildAuthorizeUrl({ domain: 'auth.example.com', clientId: 'c1', state: 's1', challenge: 'ch' })
  );
  assert.equal(url.origin + url.pathname, 'https://auth.example.com/oauth2/authorize');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('client_id'), 'c1');
  assert.equal(url.searchParams.get('redirect_uri'), LOGIN_REDIRECT_URI);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('state'), 's1');
});

test('exchangeCode posts the verifier and returns the refresh token', async () => {
  let sent: URLSearchParams | undefined;
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    sent = init.body as URLSearchParams;
    return new Response(JSON.stringify({ refresh_token: 'r1', id_token: 'i1' }), { status: 200 });
  }) as unknown as typeof fetch;
  const token = await exchangeCode(
    { domain: 'auth.example.com', clientId: 'c1', code: 'abc', verifier: 'v1' },
    fakeFetch
  );
  assert.equal(token, 'r1');
  assert.equal(sent?.get('grant_type'), 'authorization_code');
  assert.equal(sent?.get('code_verifier'), 'v1');
  assert.equal(sent?.get('redirect_uri'), LOGIN_REDIRECT_URI);
});

test('exchangeCode reports the Cognito error', async () => {
  const fakeFetch = (async () =>
    new Response(JSON.stringify({ error: 'invalid_grant' }), {
      status: 400,
    })) as unknown as typeof fetch;
  await assert.rejects(
    exchangeCode({ domain: 'd', clientId: 'c', code: 'x', verifier: 'v' }, fakeFetch),
    /invalid_grant/
  );
});

const TEST_PORT = 53699;

async function callback(query: string): Promise<number> {
  const res = await fetch(`http://127.0.0.1:${TEST_PORT}/callback?${query}`);
  return res.status;
}

test('loopback server resolves the code when the state matches', async () => {
  let ready!: () => void;
  const listening = new Promise<void>((r) => (ready = r));
  const code = waitForAuthorizationCode('good', ready, 5000, TEST_PORT);
  await listening;
  assert.equal(await callback('code=the-code&state=good'), 200);
  assert.equal(await code, 'the-code');
});

test('loopback server rejects a mismatched state', async () => {
  let ready!: () => void;
  const listening = new Promise<void>((r) => (ready = r));
  const code = waitForAuthorizationCode('good', ready, 5000, TEST_PORT);
  const rejected = assert.rejects(code, /state/);
  await listening;
  assert.equal(await callback('code=the-code&state=evil'), 400);
  await rejected;
});

test('loopback server times out when nobody signs in', async () => {
  await assert.rejects(
    waitForAuthorizationCode('s', () => undefined, 100, TEST_PORT),
    /Timed out/
  );
});
