/**
 * Local credentials file written by `read-worthy-login`, so the MCP client config needs
 * no token and no env at all: `{ "command": "read-worthy-mcp-server" }` is enough.
 *
 * Location: READ_WORTHY_CREDENTIALS_FILE, or ~/.config/read-worthy/mcp-credentials.json.
 * Written with mode 0600 (owner read/write only). It holds a Cognito REFRESH
 * token (never a password), revocable from Cognito and valid for 365 days.
 * Environment variables always win over the file.
 */

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface SavedCredentials {
  apiUrl: string;
  clientId: string;
  refreshToken: string;
  region?: string;
  /** Cognito Hosted UI domain, kept so re-login needs no arguments. */
  cognitoDomain?: string;
}

export function credentialsPath(source: NodeJS.ProcessEnv = process.env): string {
  const custom = source.READ_WORTHY_CREDENTIALS_FILE?.trim();
  return custom || join(homedir(), '.config', 'read-worthy', 'mcp-credentials.json');
}

/** Read the saved credentials, or undefined when the file is absent or invalid. */
export function readSavedCredentials(
  source: NodeJS.ProcessEnv = process.env
): SavedCredentials | undefined {
  try {
    const parsed = JSON.parse(readFileSync(credentialsPath(source), 'utf8')) as SavedCredentials;
    if (parsed.apiUrl && parsed.clientId && parsed.refreshToken) return parsed;
  } catch {
    // No file yet, or unreadable: fall back to the environment only.
  }
  return undefined;
}

export function writeSavedCredentials(
  creds: SavedCredentials,
  source: NodeJS.ProcessEnv = process.env
): string {
  const file = credentialsPath(source);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(creds, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600); // also tighten a pre-existing file
  return file;
}

/** Saved credentials as env-style keys, for merging under the real environment. */
export function savedAsEnv(saved: SavedCredentials | undefined): NodeJS.ProcessEnv {
  if (!saved) return {};
  return {
    READ_WORTHY_API_URL: saved.apiUrl,
    READ_WORTHY_COGNITO_CLIENT_ID: saved.clientId,
    READ_WORTHY_REFRESH_TOKEN: saved.refreshToken,
    ...(saved.region ? { READ_WORTHY_COGNITO_REGION: saved.region } : {}),
  };
}
