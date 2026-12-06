/** Tests for the local credentials file written by `read-worthy-login` (no network). */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '../src/config.js';
import { readSavedCredentials, savedAsEnv, writeSavedCredentials } from '../src/credentials.js';

function tempEnv(): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), 'rw-mcp-'));
  return { READ_WORTHY_CREDENTIALS_FILE: join(dir, 'nested', 'creds.json') };
}

const CREDS = { apiUrl: 'https://api.test', clientId: 'client-1', refreshToken: 'refresh-1' };

test('writes the credentials owner-only and reads them back', () => {
  const env = tempEnv();
  const file = writeSavedCredentials(CREDS, env);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readSavedCredentials(env), CREDS);
});

test('returns undefined for a missing or incomplete file', () => {
  const env = tempEnv();
  assert.equal(readSavedCredentials(env), undefined);
  writeSavedCredentials(CREDS, env);
  writeFileSync(env.READ_WORTHY_CREDENTIALS_FILE!, '{"apiUrl":"https://api.test"}');
  assert.equal(readSavedCredentials(env), undefined);
});

test('saved credentials alone are a valid refresh-token config', () => {
  const cfg = loadConfig(savedAsEnv(CREDS));
  assert.equal(cfg.apiUrl, 'https://api.test');
  assert.equal(cfg.auth.kind, 'refresh-token');
});

test('environment variables override the saved file', () => {
  const cfg = loadConfig({ ...savedAsEnv(CREDS), READ_WORTHY_API_URL: 'https://other.test' });
  assert.equal(cfg.apiUrl, 'https://other.test');
});
