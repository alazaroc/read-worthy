/**
 * Browser sign-in for `read-worthy-login`: OAuth 2.0 authorization code + PKCE
 * against the Cognito Hosted UI, with a one-shot loopback redirect on localhost.
 * The Hosted UI offers email/password and Google, so every account type uses
 * the same flow and nothing is copied by hand.
 */

import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';

/** Fixed loopback port. Cognito matches redirect URIs exactly, so it is registered in the auth stack. */
export const LOGIN_CALLBACK_PORT = 53682;
export const LOGIN_REDIRECT_URI = `http://localhost:${LOGIN_CALLBACK_PORT}/callback`;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const SCOPES = 'openid email profile';

export interface Pkce {
  verifier: string;
  challenge: string;
}

const base64Url = (data: Buffer): string => data.toString('base64url');

export function createPkce(verifier: string = base64Url(randomBytes(32))): Pkce {
  return { verifier, challenge: base64Url(createHash('sha256').update(verifier).digest()) };
}

export function buildAuthorizeUrl(params: {
  domain: string;
  clientId: string;
  state: string;
  challenge: string;
}): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: params.clientId,
    redirect_uri: LOGIN_REDIRECT_URI,
    scope: SCOPES,
    state: params.state,
    code_challenge: params.challenge,
    code_challenge_method: 'S256',
  });
  return `https://${params.domain}/oauth2/authorize?${query.toString()}`;
}

/** Exchange the authorization code for tokens and return the refresh token. */
export async function exchangeCode(
  params: { domain: string; clientId: string; code: string; verifier: string },
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const res = await fetchImpl(`https://${params.domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: params.clientId,
      code: params.code,
      redirect_uri: LOGIN_REDIRECT_URI,
      code_verifier: params.verifier,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    refresh_token?: string;
    error?: string;
  };
  if (!res.ok || !body.refresh_token) {
    throw new Error(`Cognito did not issue a token (${body.error ?? `HTTP ${res.status}`}).`);
  }
  return body.refresh_token;
}

const PAGE = (message: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Read Worthy</title>` +
  `<body style="font-family:system-ui;max-width:32rem;margin:4rem auto"><h2>${message}</h2></body>`;

/**
 * Listen once on the loopback port and resolve with the authorization code.
 * Rejects on a wrong `state`, an OAuth error, or after the timeout.
 */
export function waitForAuthorizationCode(
  expectedState: string,
  onListening: () => void,
  timeoutMs: number = LOGIN_TIMEOUT_MS,
  port: number = LOGIN_CALLBACK_PORT
): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://localhost:${port}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error_description') ?? url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const stateOk = url.searchParams.get('state') === expectedState;
      const failure = error ?? (!stateOk ? 'The sign-in state did not match.' : null);

      res.writeHead(failure || !code ? 400 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        PAGE(
          failure || !code
            ? 'Sign-in failed. Go back to the terminal.'
            : 'Signed in. You can close this tab.'
        )
      );
      clearTimeout(timer);
      server.close();
      if (failure) reject(new Error(failure));
      else if (!code) reject(new Error('The sign-in returned no code.'));
      else resolve(code);
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Timed out waiting for the browser sign-in (5 minutes).'));
    }, timeoutMs);
    server.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        new Error(
          err.code === 'EADDRINUSE'
            ? `Port ${port} is in use. Close the other read-worthy-login and try again.`
            : err.message
        )
      );
    });
    server.listen(port, '127.0.0.1', onListening);
  });
}

/** Best-effort: open the URL in the default browser. The caller also prints it. */
export function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url.replace(/&/g, '^&')]]
        : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined);
  child.unref();
}
