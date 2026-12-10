/** Tests for the remote (Streamable HTTP) MCP Lambda. No network: Cognito and the API are stubbed. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createHandler, type RemoteEvent } from '../src/remote.js';

const DOMAIN = 'api.example.com';
const TOKEN = 'header.payload.signature-long-enough';

interface Call {
  url: string;
  init?: RequestInit;
}

function setup(respond: (call: Call) => Response = () => new Response('{}', { status: 200 })) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return respond(call);
  }) as unknown as typeof fetch;
  const handler = createHandler({
    fetchImpl,
    mcpClientId: 'mcp-client',
    hostedUiDomain: 'auth.example.com',
  });
  return { handler, calls };
}

const event = (over: Partial<RemoteEvent>): RemoteEvent => ({
  httpMethod: 'GET',
  path: '/',
  headers: {},
  requestContext: { domainName: DOMAIN },
  ...over,
});

const rpc = (method: string, params: unknown = {}, id = 1) =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params });

const mcpPost = (body: string, token: string | null = TOKEN): RemoteEvent =>
  event({
    httpMethod: 'POST',
    path: '/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body,
  });

test('metadata points MCP clients at this origin and advertises PKCE', async () => {
  const { handler } = setup();
  const resource = JSON.parse(
    (await handler(event({ path: '/.well-known/oauth-protected-resource/mcp' }))).body
  );
  assert.equal(resource.resource, `https://${DOMAIN}/mcp`);
  assert.deepEqual(resource.authorization_servers, [`https://${DOMAIN}`]);

  const server = JSON.parse(
    (await handler(event({ path: '/.well-known/oauth-authorization-server' }))).body
  );
  assert.equal(server.authorization_endpoint, `https://${DOMAIN}/oauth/authorize`);
  assert.equal(server.token_endpoint, `https://${DOMAIN}/oauth/token`);
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
});

test('/mcp without a token answers 401 with the discovery challenge', async () => {
  const { handler } = setup();
  const res = await handler(mcpPost(rpc('tools/list'), null));
  assert.equal(res.statusCode, 401);
  assert.match(
    res.headers['WWW-Authenticate'],
    /resource_metadata="https:\/\/api\.example\.com\/\.well-known\/oauth-protected-resource"/
  );
});

test('/mcp lists the ten tools for a signed-in caller', async () => {
  const { handler } = setup();
  const res = await handler(mcpPost(rpc('tools/list')));
  assert.equal(res.statusCode, 200);
  const tools = JSON.parse(res.body).result.tools.map((t: { name: string }) => t.name);
  assert.equal(tools.length, 10);
  assert.ok(tools.includes('get_contextual_recommendations'));
});

test('tools declare whether they only read, so clients can skip confirmation', async () => {
  const { handler } = setup();
  const res = await handler(mcpPost(rpc('tools/list')));
  const byName = Object.fromEntries(
    JSON.parse(res.body).result.tools.map(
      (t: { name: string; annotations: { readOnlyHint: boolean } }) => [t.name, t.annotations]
    )
  );
  assert.equal(byName.list_topics.readOnlyHint, true);
  assert.equal(byName.export_markdown.readOnlyHint, true);
  assert.equal(byName.organize_document.readOnlyHint, false);
  assert.equal(byName.submit_urls.readOnlyHint, false);
  assert.equal(byName.get_contextual_recommendations.readOnlyHint, false);
});

test('a tool call reaches the API with the caller token', async () => {
  const { handler, calls } = setup(
    () =>
      new Response(
        JSON.stringify({
          groups: [
            {
              name: 'MCP',
              aliases: [],
              documentIds: ['a', 'b'],
              counts: { READ: 1, SKIM: 1, SKIP: 0 },
              minutesLeft: 5,
            },
          ],
        }),
        { status: 200 }
      )
  );
  const res = await handler(mcpPost(rpc('tools/call', { name: 'list_topics', arguments: {} })));
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].url, `https://${DOMAIN}/topics`);
  assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`);
  assert.match(JSON.parse(res.body).result.content[0].text, /MCP/);
});

test('non-POST requests to /mcp are refused (stateless server)', async () => {
  const { handler } = setup();
  const res = await handler(event({ path: '/mcp', headers: { Authorization: `Bearer ${TOKEN}` } }));
  assert.equal(res.statusCode, 405);
});

test('registration hands every client the one public Cognito client', async () => {
  const { handler } = setup();
  const res = await handler(
    event({
      httpMethod: 'POST',
      path: '/oauth/register',
      body: JSON.stringify({
        client_name: 'ChatGPT',
        redirect_uris: ['https://chatgpt.com/connector/oauth/abc', 'http://localhost:6274/cb'],
      }),
    })
  );
  assert.equal(res.statusCode, 201);
  const body = JSON.parse(res.body);
  assert.equal(body.client_id, 'mcp-client');
  assert.equal(body.client_secret, undefined);
  assert.equal(body.token_endpoint_auth_method, 'none');
});

test('authorization server metadata advertises the registration endpoint', async () => {
  const { handler } = setup();
  const res = await handler(event({ path: '/.well-known/oauth-authorization-server' }));
  assert.equal(JSON.parse(res.body).registration_endpoint, `https://${DOMAIN}/oauth/register`);
});

test('registration rejects redirect URIs that are neither HTTPS nor loopback', async () => {
  const { handler } = setup();
  for (const uri of ['http://evil.example.com/cb', 'javascript:alert(1)', 'not a url']) {
    const res = await handler(
      event({
        httpMethod: 'POST',
        path: '/oauth/register',
        body: JSON.stringify({ redirect_uris: [uri] }),
      })
    );
    assert.equal(res.statusCode, 400, uri);
  }
});

const AUTHORIZE_QUERY = {
  client_id: 'mcp-client',
  response_type: 'code',
  redirect_uri: 'https://chatgpt.com/connector/oauth/abc',
  resource: `https://${DOMAIN}/mcp`,
  code_challenge: 'x',
  code_challenge_method: 'S256',
  state: 'client-state',
};

test('authorize goes to the Hosted UI through our own callback, without `resource`', async () => {
  const { handler } = setup();
  const res = await handler(
    event({ path: '/oauth/authorize', queryStringParameters: AUTHORIZE_QUERY })
  );
  assert.equal(res.statusCode, 302);
  const target = new URL(res.headers.Location);
  assert.equal(target.origin + target.pathname, 'https://auth.example.com/oauth2/authorize');
  assert.equal(target.searchParams.has('resource'), false);
  assert.equal(target.searchParams.get('scope'), 'openid email profile');
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(target.searchParams.get('redirect_uri'), `https://${DOMAIN}/oauth/callback`);
});

test('callback returns the code and the client state to the registered redirect', async () => {
  const { handler } = setup();
  const authorize = await handler(
    event({ path: '/oauth/authorize', queryStringParameters: AUTHORIZE_QUERY })
  );
  const wrapped = new URL(authorize.headers.Location).searchParams.get('state')!;

  const res = await handler(
    event({ path: '/oauth/callback', queryStringParameters: { code: 'c1', state: wrapped } })
  );
  assert.equal(res.statusCode, 302);
  const back = new URL(res.headers.Location);
  assert.equal(back.origin + back.pathname, 'https://chatgpt.com/connector/oauth/abc');
  assert.equal(back.searchParams.get('code'), 'c1');
  assert.equal(back.searchParams.get('state'), 'client-state');
});

test('callback refuses a forged state that points at an unsafe redirect', async () => {
  const { handler } = setup();
  const forged = Buffer.from(JSON.stringify({ r: 'http://evil.example.com/', s: 'x' })).toString(
    'base64url'
  );
  const res = await handler(
    event({ path: '/oauth/callback', queryStringParameters: { code: 'c1', state: forged } })
  );
  assert.equal(res.statusCode, 400);
});

test('authorize refuses another client or an unsafe redirect_uri', async () => {
  const { handler } = setup();
  const otherClient = await handler(
    event({
      path: '/oauth/authorize',
      queryStringParameters: { ...AUTHORIZE_QUERY, client_id: 'web-client' },
    })
  );
  assert.equal(otherClient.statusCode, 400);
  const badRedirect = await handler(
    event({
      path: '/oauth/authorize',
      queryStringParameters: { ...AUTHORIZE_QUERY, redirect_uri: 'http://evil.example.com/' },
    })
  );
  assert.equal(badRedirect.statusCode, 400);
});

test('token forwards to Cognito without `resource` and returns the ID token as access token', async () => {
  const { handler, calls } = setup(
    () =>
      new Response(
        JSON.stringify({
          id_token: 'id.jwt.value',
          access_token: 'cognito-access',
          refresh_token: 'refresh-1',
          expires_in: 3600,
        }),
        { status: 200 }
      )
  );
  const res = await handler(
    event({
      httpMethod: 'POST',
      path: '/oauth/token',
      body: 'grant_type=authorization_code&client_id=mcp-client&code=abc&code_verifier=v&redirect_uri=https%3A%2F%2Fchatgpt.com%2Fcb&resource=https%3A%2F%2Fx',
    })
  );
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].url, 'https://auth.example.com/oauth2/token');
  const sent = calls[0].init?.body as URLSearchParams;
  assert.equal(sent.has('resource'), false);
  assert.equal(sent.get('code_verifier'), 'v');
  assert.equal(sent.get('redirect_uri'), `https://${DOMAIN}/oauth/callback`);
  const body = JSON.parse(res.body);
  assert.equal(body.access_token, 'id.jwt.value');
  assert.equal(body.refresh_token, 'refresh-1');
  assert.equal(body.token_type, 'Bearer');
});

test('token passes a Cognito error through', async () => {
  const { handler } = setup(
    () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
  );
  const res = await handler(
    event({
      httpMethod: 'POST',
      path: '/oauth/token',
      body: 'grant_type=authorization_code&client_id=mcp-client&code=bad',
    })
  );
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).error, 'invalid_grant');
});
