/**
 * Remote MCP endpoint (Streamable HTTP) for clients that cannot launch a local
 * process, such as ChatGPT. It runs as one Lambda behind the HTTP API.
 *
 * Same ten tools as the stdio server: each call is forwarded to the API with the
 * caller's own token, so the API stays the only place that authorizes and
 * scopes data to the user. The Lambda is stateless (one MCP server per request).
 *
 * Routes (all public; the Authorization header is checked per request):
 *   POST|GET|DELETE /mcp                          MCP over Streamable HTTP (POST only)
 *   GET /.well-known/oauth-protected-resource[/mcp]   RFC 9728 metadata
 *   GET /.well-known/oauth-authorization-server[/mcp] RFC 8414 metadata (this Lambda is the facade)
 *   POST /oauth/register                          dynamic client registration (RFC 7591)
 *   GET /oauth/authorize                          redirect to the Cognito Hosted UI
 *   GET /oauth/callback                           Cognito returns here, then back to the client
 *   POST /oauth/token                             Cognito token endpoint, adapted for MCP clients
 *
 * Why a facade: Cognito has no dynamic client registration, matches redirect URIs
 * exactly, does not advertise PKCE support in its metadata and rejects the
 * `resource` parameter that MCP clients send. So a client only needs this URL:
 * registration returns the one public Cognito client, the redirect to Cognito always
 * uses this Lambda's own callback (the client's redirect URI travels in `state`),
 * and `resource` is dropped. PKCE is untouched: the code is useless without the
 * client's verifier. The facade returns Cognito's ID token as the access token,
 * because that is the token the API's authorizer accepts.
 *
 * Env: MCP_CLIENT_ID (Cognito app client for MCP clients), HOSTED_UI_DOMAIN.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { KizApiClient, type FetchLike } from './api.js';
import { registerTools } from './tools.js';

/** The subset of the API Gateway REST/HTTP (payload v1) event used here. */
export interface RemoteEvent {
  httpMethod: string;
  path: string;
  headers?: Record<string, string | undefined> | null;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: { domainName?: string };
}

export interface RemoteResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface RemoteDeps {
  fetchImpl?: FetchLike;
  mcpClientId?: string;
  hostedUiDomain?: string;
}

const SERVER_INFO = { name: 'read-worthy', version: '1.1.0' };
const SCOPES = ['openid', 'email', 'profile'];
const JSON_HEADERS = { 'Content-Type': 'application/json' };

const json = (statusCode: number, body: unknown, headers: Record<string, string> = {}) => ({
  statusCode,
  headers: { ...JSON_HEADERS, ...headers },
  body: JSON.stringify(body),
});

function header(event: RemoteEvent, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(event.headers ?? {})) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

function bodyText(event: RemoteEvent): string {
  const raw = event.body ?? '';
  return event.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw;
}

/** 401 with the challenge that tells an MCP client where to start the OAuth flow. */
function unauthorized(origin: string, description: string): RemoteResult {
  return json(
    401,
    { error: 'unauthorized', error_description: description },
    {
      'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    }
  );
}

function protectedResourceMetadata(origin: string): RemoteResult {
  return json(200, {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
  });
}

function authorizationServerMetadata(origin: string): RemoteResult {
  return json(200, {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: SCOPES,
  });
}

/** Where Cognito sends the browser back: always this Lambda, so Cognito needs one fixed URI. */
const callbackUri = (origin: string): string => `${origin}/oauth/callback`;

/** Loopback (any port) or HTTPS: the only redirect URIs a client may register or use. */
function isAllowedRedirect(uri: unknown): uri is string {
  if (typeof uri !== 'string') return false;
  try {
    const url = new URL(uri);
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
  } catch {
    return false;
  }
}

/** Dynamic client registration: every client shares the one public (PKCE) Cognito client. */
function register(event: RemoteEvent, deps: RemoteDeps): RemoteResult {
  let metadata: Record<string, unknown> = {};
  try {
    metadata = JSON.parse(bodyText(event) || '{}') as Record<string, unknown>;
  } catch {
    return json(400, { error: 'invalid_client_metadata' });
  }
  const redirectUris = metadata.redirect_uris;
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    !redirectUris.every(isAllowedRedirect)
  ) {
    return json(400, {
      error: 'invalid_redirect_uri',
      error_description: 'redirect_uris must be HTTPS or loopback URLs.',
    });
  }
  return json(201, {
    client_id: deps.mcpClientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: typeof metadata.client_name === 'string' ? metadata.client_name : 'MCP client',
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  });
}

const encodeState = (redirectUri: string, state: string | null): string =>
  Buffer.from(JSON.stringify({ r: redirectUri, s: state })).toString('base64url');

function decodeState(raw: string | null): { r: string; s: string | null } | undefined {
  try {
    const parsed = JSON.parse(Buffer.from(raw ?? '', 'base64url').toString('utf8')) as {
      r?: unknown;
      s?: unknown;
    };
    if (!isAllowedRedirect(parsed.r)) return undefined;
    return { r: parsed.r, s: typeof parsed.s === 'string' ? parsed.s : null };
  } catch {
    return undefined;
  }
}

/** Redirect to the Hosted UI, dropping `resource`, defaulting the scope and routing the return through us. */
function authorize(event: RemoteEvent, deps: RemoteDeps, origin: string): RemoteResult {
  const params = new URLSearchParams(
    Object.entries(event.queryStringParameters ?? {}).filter(
      (entry): entry is [string, string] => entry[1] !== undefined
    )
  );
  if (params.get('client_id') !== deps.mcpClientId) {
    return json(400, { error: 'invalid_client' });
  }
  const clientRedirect = params.get('redirect_uri');
  if (!isAllowedRedirect(clientRedirect)) {
    return json(400, { error: 'invalid_request', error_description: 'Invalid redirect_uri.' });
  }
  params.delete('resource');
  if (!params.get('scope')) params.set('scope', SCOPES.join(' '));
  params.set('state', encodeState(clientRedirect, params.get('state')));
  params.set('redirect_uri', callbackUri(origin));
  return {
    statusCode: 302,
    headers: { Location: `https://${deps.hostedUiDomain}/oauth2/authorize?${params.toString()}` },
    body: '',
  };
}

/** Cognito sent the browser here: pass the code (or error) on to the client's own redirect URI. */
function callback(event: RemoteEvent): RemoteResult {
  const query = event.queryStringParameters ?? {};
  const target = decodeState(query.state ?? null);
  if (!target) return json(400, { error: 'invalid_request', error_description: 'Invalid state.' });

  const back = new URL(target.r);
  for (const key of ['code', 'error', 'error_description']) {
    const value = query[key];
    if (value !== undefined) back.searchParams.set(key, value);
  }
  if (target.s !== null) back.searchParams.set('state', target.s);
  return { statusCode: 302, headers: { Location: back.toString() }, body: '' };
}

/** Forward the token request to Cognito and hand the ID token back as the access token. */
async function token(event: RemoteEvent, deps: RemoteDeps, origin: string): Promise<RemoteResult> {
  const params = new URLSearchParams(bodyText(event));
  if (params.get('client_id') !== deps.mcpClientId) {
    return json(400, { error: 'invalid_client' });
  }
  params.delete('resource');
  // Cognito must see the same redirect_uri it was given at /authorize.
  if (params.has('redirect_uri')) params.set('redirect_uri', callbackUri(origin));

  const upstream = await (deps.fetchImpl ?? fetch)(`https://${deps.hostedUiDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params,
  });
  const result = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
  if (!upstream.ok || typeof result.id_token !== 'string') {
    return json(upstream.ok ? 502 : upstream.status, {
      error: typeof result.error === 'string' ? result.error : 'invalid_request',
    });
  }
  return json(
    200,
    {
      access_token: result.id_token,
      token_type: 'Bearer',
      expires_in: result.expires_in,
      ...(typeof result.refresh_token === 'string' ? { refresh_token: result.refresh_token } : {}),
    },
    { 'Cache-Control': 'no-store' }
  );
}

/** Run one MCP request in a fresh stateless server that calls the API as the caller. */
async function mcp(
  event: RemoteEvent,
  origin: string,
  bearer: string,
  deps: RemoteDeps
): Promise<RemoteResult> {
  const client = new KizApiClient({
    baseUrl: origin,
    getIdToken: () => bearer,
    renewToken: async () => ({ renewed: false, renewable: false }),
    fetchImpl: deps.fetchImpl,
  });
  const server = new McpServer(SERVER_INFO);
  registerTools(server, client);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);

  const method = event.httpMethod.toUpperCase();
  const headers = new Headers();
  for (const [key, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) headers.set(key, value);
  }
  const request = new Request(`${origin}/mcp`, {
    method,
    headers,
    body: method === 'POST' ? bodyText(event) : undefined,
  });

  const response = await transport.handleRequest(request);
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    responseHeaders[key] = value;
  });
  return { statusCode: response.status, headers: responseHeaders, body: await response.text() };
}

export function createHandler(deps: RemoteDeps = {}) {
  return async (event: RemoteEvent): Promise<RemoteResult> => {
    const resolved: RemoteDeps = {
      mcpClientId: process.env.MCP_CLIENT_ID,
      hostedUiDomain: process.env.HOSTED_UI_DOMAIN,
      ...deps,
    };
    const origin = `https://${event.requestContext?.domainName ?? header(event, 'host')}`;
    const path = event.path.replace(/\/+$/, '');
    const method = event.httpMethod.toUpperCase();

    try {
      if (method === 'GET' && path.startsWith('/.well-known/oauth-protected-resource')) {
        return protectedResourceMetadata(origin);
      }
      if (method === 'GET' && path.startsWith('/.well-known/oauth-authorization-server')) {
        return authorizationServerMetadata(origin);
      }
      if (method === 'POST' && path === '/oauth/register') return register(event, resolved);
      if (method === 'GET' && path === '/oauth/authorize') {
        return authorize(event, resolved, origin);
      }
      if (method === 'GET' && path === '/oauth/callback') return callback(event);
      if (method === 'POST' && path === '/oauth/token') {
        return await token(event, resolved, origin);
      }

      if (path === '/mcp') {
        const auth = header(event, 'authorization') ?? '';
        if (!auth.startsWith('Bearer ') || auth.length < 20) {
          return unauthorized(origin, 'Sign in to Read Worthy to use this server.');
        }
        // Stateless server: there is no session to resume or close, and no server-initiated stream.
        if (method !== 'POST') return json(405, { error: 'method_not_allowed' }, { Allow: 'POST' });
        return await mcp(event, origin, auth.slice('Bearer '.length), resolved);
      }
      return json(404, { error: 'not_found' });
    } catch (err) {
      console.error('remote MCP error', err);
      return json(500, { error: 'server_error' });
    }
  };
}

export const handler = createHandler();
