#!/usr/bin/env node
/**
 * `read-worthy-login` — one-time interactive sign-in that mints a Cognito REFRESH token
 * for the MCP server, so you never put your password in the MCP config.
 *
 * It asks for your email and password ONCE (the password is read without echo),
 * performs a single Cognito `USER_PASSWORD_AUTH` exchange, and prints the
 * refresh token. When READ_WORTHY_API_URL is set it also SAVES the refresh token, client
 * id and API URL to a local credentials file (mode 0600, see credentials.ts), so
 * the MCP client config needs no env at all. The password is never stored and
 * never leaves this process.
 *
 * Usage:
 *   READ_WORTHY_COGNITO_CLIENT_ID=<app-client-id> \
 *   READ_WORTHY_API_URL=https://<api-id>.execute-api.<region>.amazonaws.com \
 *   node mcp-server/dist/login.js [--from-browser]
 *
 * --from-browser: for Google sign-in (no app password). Instead of a password
 * it asks you to paste the refresh token of your signed-in browser session (a
 * one-line console snippet copies it) and verifies it with Cognito.
 *
 * Optional env: READ_WORTHY_COGNITO_REGION (default eu-south-2), READ_WORTHY_EMAIL (skips the
 * email prompt).
 */

import { createInterface } from 'node:readline';
import { stdin, stdout, stderr, env, exit } from 'node:process';
import { writeSavedCredentials } from './credentials.js';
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
        'If you sign in with Google, run `read-worthy-login --from-browser` instead.'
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

// One line for the browser console on the app's page: copies the refresh token
// of the current web session to the clipboard (Chrome/Edge/Brave `copy()`).
const BROWSER_SNIPPET =
  "copy(Object.entries(localStorage).find(([k]) => k.endsWith('.refreshToken'))[1])";

/**
 * Google (or any) web sign-in → reuse the refresh token of the app's browser
 * session. Works for accounts with no app password. Verified with Cognito
 * (REFRESH_TOKEN_AUTH) before it is saved, so a bad paste fails here.
 */
async function tokenFromBrowser(
  client: CognitoIdentityProviderClient,
  clientId: string
): Promise<string> {
  stderr.write(
    '\n1. Open the app signed in (e.g. https://read.playingaws.com/app).\n' +
      '2. Open the developer tools console (Cmd+Option+J / Ctrl+Shift+J) and run:\n\n' +
      `   ${BROWSER_SNIPPET}\n\n` +
      '   The console prints "undefined": that is normal, the token is now in your clipboard.\n' +
      '3. Paste it here (it is not shown) and press Enter.\n\n'
  );
  const refreshToken = (await askHidden('Refresh token (hidden): ')).replace(/^"|"$/g, '');
  if (!refreshToken) fail('A refresh token is required.');

  try {
    const r = await client.send(
      new InitiateAuthCommand({
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        ClientId: clientId,
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      })
    );
    if (!r.AuthenticationResult?.IdToken) fail('Cognito did not accept that token.');
  } catch (err) {
    fail(
      `Cognito rejected the token: ${err instanceof Error ? err.message : String(err)}. ` +
        'Copy it again from a page where you are signed in.'
    );
  }
  return refreshToken;
}

async function main(): Promise<void> {
  const clientId = env.READ_WORTHY_COGNITO_CLIENT_ID?.trim();
  if (!clientId) {
    fail(
      'READ_WORTHY_COGNITO_CLIENT_ID is required (the Cognito app client id, from SSM ' +
        '`<prefix>/user-pool-client-id` or the auth-stack output UserPoolClientId).'
    );
  }
  const region = env.READ_WORTHY_COGNITO_REGION?.trim() || env.AWS_REGION?.trim() || 'eu-south-2';
  const apiUrl = env.READ_WORTHY_API_URL?.trim();

  const client = new CognitoIdentityProviderClient({ region });
  const fromBrowser = process.argv.includes('--from-browser');
  const refreshToken = fromBrowser
    ? await tokenFromBrowser(client, clientId)
    : await tokenFromPassword(client, clientId);

  stderr.write(
    fromBrowser
      ? '\n✅ Token verified with Cognito.\n'
      : '\n✅ Signed in. Your password was NOT stored.\n'
  );

  if (apiUrl) {
    const file = writeSavedCredentials({ apiUrl, clientId, refreshToken, region });
    stderr.write(
      `\nSaved the refresh token to ${file} (owner-only permissions).\n` +
        'Your MCP client config now needs no env:\n\n' +
        JSON.stringify(
          {
            mcpServers: {
              'read-worthy': {
                command: 'node',
                args: [process.argv[1].replace(/login\.js$/, 'index.js')],
              },
            },
          },
          null,
          2
        ) +
        '\n\nThe token lasts 365 days. Run read-worthy-login again to renew it; delete the file to revoke ' +
        'local access.\n'
    );
    return;
  }

  // No API URL: nothing to save. Print the token for the user to place in
  // READ_WORTHY_REFRESH_TOKEN (raw on stdout for scripting; guidance on stderr).
  stderr.write(
    '\nREAD_WORTHY_API_URL was not set, so nothing was saved. Put this in READ_WORTHY_REFRESH_TOKEN ' +
      '(with READ_WORTHY_COGNITO_CLIENT_ID and READ_WORTHY_API_URL) in your MCP client config:\n\n'
  );
  stdout.write(`${refreshToken}\n`);
}

main().catch((err: unknown) => {
  fail(err instanceof Error ? err.message : String(err));
});
