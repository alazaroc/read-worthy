#!/usr/bin/env node
/**
 * `read-worthy-login` — one-time sign-in that saves a Cognito REFRESH token for the
 * MCP server, so no password or token ever goes in the MCP config.
 *
 * Default: opens your browser on the Cognito Hosted UI (email/password or Google),
 * receives the result on a localhost callback (OAuth code + PKCE) and saves the
 * refresh token, client id, API URL and Hosted UI domain to a local credentials
 * file (mode 0600, see credentials.ts). After the first run, repeating it needs
 * no arguments: the values are read back from that file.
 *
 *   read-worthy-login             # browser sign-in
 *   read-worthy-login --password  # email + password in the terminal (no browser, e.g. over SSH)
 *
 * First run needs READ_WORTHY_API_URL, READ_WORTHY_COGNITO_CLIENT_ID and
 * READ_WORTHY_COGNITO_DOMAIN (`make mcp-login` reads them from SSM). Optional:
 * READ_WORTHY_COGNITO_REGION (default eu-south-2), READ_WORTHY_EMAIL (--password only).
 */

import { createInterface } from 'node:readline';
import { stdin, stdout, stderr, env, exit } from 'node:process';
import { readSavedCredentials, writeSavedCredentials } from './credentials.js';
import {
  buildAuthorizeUrl,
  createPkce,
  exchangeCode,
  openBrowser,
  waitForAuthorizationCode,
} from './oauth-login.js';
import { randomBytes } from 'node:crypto';
import {
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
} from '@aws-sdk/client-cognito-identity-provider';

function fail(message: string): never {
  stderr.write(`read-worthy-login: ${message}\n`);
  exit(1);
}

/** Prompt for a line on stdout, reading the answer from stdin. */
function ask(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/** Prompt for a secret WITHOUT echoing it to the terminal. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    stdout.write(question);
    const onData = (char: Buffer) => {
      const s = char.toString('utf8');
      // Enter / return ends input.
      if (s === '\n' || s === '\r' || s === '\u0004') {
        stdin.setRawMode?.(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        resolve(buffer);
        return;
      }
      // Ctrl-C aborts.
      if (s === '\u0003') {
        stdout.write('\n');
        exit(130);
      }
      // Backspace.
      if (s === '\u007f' || s === '\b') {
        buffer = buffer.slice(0, -1);
        return;
      }
      buffer += s;
    };
    let buffer = '';
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

/** Email + password sign-in (USER_PASSWORD_AUTH) → refresh token. */
async function tokenFromPassword(
  client: CognitoIdentityProviderClient,
  clientId: string
): Promise<string> {
  const email = env.READ_WORTHY_EMAIL?.trim() || (await ask('Email: '));
  if (!email) fail('An email is required.');
  const password = await askHidden('Password (hidden): ');
  if (!password) fail('A password is required.');

  let response;
  try {
    response = await client.send(
      new InitiateAuthCommand({
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: clientId,
        AuthParameters: { USERNAME: email, PASSWORD: password },
      })
    );
  } catch (err) {
    fail(
      `Cognito sign-in failed: ${err instanceof Error ? err.message : String(err)}. ` +
        'If you sign in with Google, run `read-worthy-login` without --password.'
    );
  }

  const refreshToken = response.AuthenticationResult?.RefreshToken;
  if (!refreshToken) {
    const challenge = response.ChallengeName ? ` (challenge: ${response.ChallengeName})` : '';
    fail(
      `Cognito returned no refresh token${challenge}. The account may need a password change ` +
        'or MFA; complete it in the app first, then run read-worthy-login again.'
    );
  }
  return refreshToken;
}

/** Browser sign-in (OAuth code + PKCE on the Cognito Hosted UI) → refresh token. */
async function tokenFromBrowser(domain: string, clientId: string): Promise<string> {
  const { verifier, challenge } = createPkce();
  const state = randomBytes(16).toString('base64url');
  const url = buildAuthorizeUrl({ domain, clientId, state, challenge });

  const codePromise = waitForAuthorizationCode(state, () => {
    stderr.write(`Opening your browser to sign in. If it does not open, visit:\n\n${url}\n\n`);
    openBrowser(url);
  });
  const code = await codePromise;
  return exchangeCode({ domain, clientId, code, verifier });
}

async function main(): Promise<void> {
  const saved = readSavedCredentials();
  const clientId = env.READ_WORTHY_COGNITO_CLIENT_ID?.trim() || saved?.clientId;
  const apiUrl = env.READ_WORTHY_API_URL?.trim() || saved?.apiUrl;
  const domain = env.READ_WORTHY_COGNITO_DOMAIN?.trim() || saved?.cognitoDomain;
  const region =
    env.READ_WORTHY_COGNITO_REGION?.trim() ||
    saved?.region ||
    env.AWS_REGION?.trim() ||
    'eu-south-2';
  const usePassword = process.argv.includes('--password');

  if (!clientId || !apiUrl || (!usePassword && !domain)) {
    fail(
      'First run needs READ_WORTHY_API_URL, READ_WORTHY_COGNITO_CLIENT_ID and ' +
        'READ_WORTHY_COGNITO_DOMAIN. `make mcp-login` reads them from SSM for you.'
    );
  }

  const refreshToken = usePassword
    ? await tokenFromPassword(new CognitoIdentityProviderClient({ region }), clientId)
    : await tokenFromBrowser(domain!, clientId);

  const file = writeSavedCredentials({
    apiUrl,
    clientId,
    refreshToken,
    region,
    ...(domain ? { cognitoDomain: domain } : {}),
  });
  stderr.write(
    `\n✅ Signed in. Saved the refresh token to ${file} (owner-only permissions).\n` +
      'Your MCP client config needs no env. The token lasts 365 days: run read-worthy-login again ' +
      'to renew it, or delete the file to revoke local access.\n'
  );
}

main().catch((err: unknown) => {
  fail(err instanceof Error ? err.message : String(err));
});
