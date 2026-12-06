#!/usr/bin/env node
/**
 * Read Worthy MCP server (stdio transport).
 *
 * A thin client of the deployed Read Worthy API. On startup it reads
 * its configuration from the environment, resolves a Cognito id token, and
 * exposes three tools over stdio: submit_urls, list_recommendations,
 * explain_document.
 *
 * Env (see src/config.ts): READ_WORTHY_API_URL + (READ_WORTHY_REFRESH_TOKEN | READ_WORTHY_ID_TOKEN |
 * READ_WORTHY_EMAIL+READ_WORTHY_PASSWORD) + READ_WORTHY_COGNITO_CLIENT_ID. With no env, it reads the
 * credentials file `read-worthy-login` saved (see src/credentials.ts).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig, ConfigError } from './config.js';
import { readSavedCredentials, savedAsEnv } from './credentials.js';
import { createTokenProvider } from './auth.js';
import { KizApiClient } from './api.js';
import { registerTools } from './tools.js';

async function main(): Promise<void> {
  const config = loadConfig({ ...savedAsEnv(readSavedCredentials()), ...process.env });

  // Resolve a token provider up front so misconfiguration fails fast and
  // loudly, before any tool call. In password mode it mints the first token
  // now and can renew on demand; in id-token mode it holds the supplied token.
  const tokens = await createTokenProvider(config);

  const client = new KizApiClient({
    baseUrl: config.apiUrl,
    getIdToken: () => tokens.get(),
    renewToken: () => tokens.renew(),
  });

  const server = new McpServer({
    name: 'read-worthy',
    version: '1.1.0',
  });

  registerTools(server, client);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // stderr only — stdout is the MCP channel.
  process.stderr.write('read-worthy MCP server ready on stdio\n');
}

main().catch((err: unknown) => {
  const message =
    err instanceof ConfigError ? err.message : err instanceof Error ? err.stack : String(err);
  process.stderr.write(`Failed to start read-worthy MCP server:\n${message}\n`);
  process.exit(1);
});
