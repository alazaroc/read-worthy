/**
 * No-network contract + handler tests for the Read Worthy MCP server.
 *
 * Runs with `node --test` against the compiled output (see package.json `test`).
 * It:
 *   1. asserts the three tool names and their input schemas (contract guard),
 *   2. validates each tool's input schema accepts/rejects the right shapes,
 *   3. exercises each handler against a KizApiClient whose `fetchImpl` is a
 *      stub — so no real HTTP happens.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig, ConfigError } from '../src/config.js';
import { KizApiClient, type FetchLike } from '../src/api.js';
import {
  TOOL_DEFINITIONS,
  submitUrlsSchema,
  listRecommendationsSchema,
  explainDocumentSchema,
  handleSubmitUrls,
  handleListRecommendations,
  handleExplainDocument,
  handleContextualRecommendations,
  handleSetCurrentFocus,
} from '../src/tools.js';

// A fetch stub that records the last call and returns a canned JSON response.
function stubFetch(
  status: number,
  jsonBody: unknown
): { fetch: FetchLike; calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(jsonBody),
    } as Response;
  }) as unknown as FetchLike;
  return { fetch: fetchImpl, calls };
}

function clientWith(fetchImpl: FetchLike): KizApiClient {
  return new KizApiClient({
    baseUrl: 'https://example.test',
    getIdToken: () => 'test-id-token',
    fetchImpl,
  });
}

// ── 1. Contract: three tools with the expected names + schemas ───────────────

test('exposes exactly the expected tools', () => {
  const names = TOOL_DEFINITIONS.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'create_reading_plan',
    'explain_document',
    'export_markdown',
    'get_contextual_recommendations',
    'get_reading_plan',
    'list_recommendations',
    'list_topics',
    'organize_document',
    'set_current_focus',
    'submit_urls',
  ]);
});

test('every tool has a non-empty description and a zod input schema', () => {
  for (const def of TOOL_DEFINITIONS) {
    assert.ok(def.description.length > 10, `${def.name} needs a description`);
    assert.ok(def.inputSchema && typeof def.inputSchema === 'object', `${def.name} inputSchema`);
    assert.equal(typeof def.handler, 'function', `${def.name} handler`);
    // schema parses an object
    assert.equal(typeof def.schema.safeParse, 'function');
  }
});

// ── 2. Input schema validation ───────────────────────────────────────────────

test('submit_urls schema accepts valid URLs and rejects bad input', () => {
  assert.equal(submitUrlsSchema.safeParse({ urls: ['https://a.test'] }).success, true);
  assert.equal(submitUrlsSchema.safeParse({ urls: [] }).success, false); // min 1
  assert.equal(submitUrlsSchema.safeParse({ urls: ['not a url'] }).success, false);
  assert.equal(submitUrlsSchema.safeParse({}).success, false);
});

test('list_recommendations schema allows optional state only from the enum', () => {
  assert.equal(listRecommendationsSchema.safeParse({}).success, true);
  assert.equal(listRecommendationsSchema.safeParse({ state: 'READ' }).success, true);
  assert.equal(listRecommendationsSchema.safeParse({ state: 'NOPE' }).success, false);
});

test('explain_document schema requires a non-empty documentId', () => {
  assert.equal(explainDocumentSchema.safeParse({ documentId: 'abc' }).success, true);
  assert.equal(explainDocumentSchema.safeParse({ documentId: '' }).success, false);
  assert.equal(explainDocumentSchema.safeParse({}).success, false);
});

// ── 3. Handlers against a mocked client (no network) ─────────────────────────

test('handleSubmitUrls POSTs to /imports with newline-joined urls', async () => {
  const { fetch, calls } = stubFetch(201, {
    batchId: 'b1',
    total: 2,
    pending: 2,
    rejected: [],
    duplicates: 0,
    blocked: [],
  });
  const res = await handleSubmitUrls(clientWith(fetch), {
    urls: ['https://a.test', 'https://b.test'],
  });
  // request shape
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.test/imports');
  assert.equal(calls[0].init?.method, 'POST');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    urls: 'https://a.test\nhttps://b.test',
  });
  // auth header forwarded with the Bearer prefix (API Gateway JWT authorizer requires it)
  const headers = calls[0].init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Bearer test-id-token');
  // result
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.batchId, 'b1');
  assert.equal(parsed.pending, 2);
});

test('handleListRecommendations GETs /documents and summarizes docs', async () => {
  const { fetch, calls } = stubFetch(200, {
    counts: { READ: 1, SKIM: 0, SKIP: 0, total: 1 },
    documents: [
      {
        documentId: 'd1',
        rawUrl: 'https://a.test',
        canonicalUrl: 'https://a.test/',
        status: 'completed',
        recommendationState: 'READ',
        scores: { relevance: 80, novelty: 70, redundancy: 10, freshness: 60, mkv: 72 },
        metadata: { title: 'Great article' },
      },
    ],
  });
  const res = await handleListRecommendations(clientWith(fetch), { state: 'READ' });
  assert.equal(calls[0].url, 'https://example.test/documents?state=READ');
  assert.equal(calls[0].init?.method, 'GET');
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.documents[0].documentId, 'd1');
  assert.equal(parsed.documents[0].mkv, 72);
  assert.equal(parsed.documents[0].state, 'READ');
  assert.equal(parsed.documents[0].title, 'Great article');
});

test('handleListRecommendations without state omits the query param', async () => {
  const { fetch, calls } = stubFetch(200, { counts: { total: 0 }, documents: [] });
  await handleListRecommendations(clientWith(fetch), {});
  assert.equal(calls[0].url, 'https://example.test/documents');
});

test('handleExplainDocument GETs /documents/{id} and returns explanation + scores', async () => {
  const { fetch, calls } = stubFetch(200, {
    documentId: 'd1',
    rawUrl: 'https://a.test',
    canonicalUrl: 'https://a.test/',
    status: 'completed',
    recommendationState: 'SKIM',
    scores: { relevance: 50, novelty: 40, redundancy: 30, freshness: 20, mkv: 41 },
    explanation: 'Mostly things you already know; skim the last section.',
    metadata: { title: 'Known topic' },
  });
  const res = await handleExplainDocument(clientWith(fetch), { documentId: 'd1' });
  assert.equal(calls[0].url, 'https://example.test/documents/d1');
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.state, 'SKIM');
  assert.equal(parsed.scores.mkv, 41);
  assert.match(parsed.explanation, /skim the last section/);
});

test('a non-2xx API response throws an ApiError carrying the status', async () => {
  const { fetch } = stubFetch(401, { message: 'Unauthorized' });
  await assert.rejects(
    () => handleExplainDocument(clientWith(fetch), { documentId: 'd1' }),
    (err) => {
      assert.equal(err instanceof Error, true);
      assert.match(String((err as Error).message), /401/);
      return true;
    }
  );
});

// ── 3b. Token auto-renewal on 401 ────────────────────────────────────────────

// A fetch stub that returns 401 for the first N calls, then the success body.
function stubFetchExpiring(
  failures: number,
  jsonBody: unknown
): { fetch: FetchLike; calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const n = calls.length;
    calls.push({ url: String(url), init });
    const expired = n < failures;
    return {
      ok: !expired,
      status: expired ? 401 : 200,
      text: async () => (expired ? 'token expired' : JSON.stringify(jsonBody)),
    } as Response;
  }) as unknown as FetchLike;
  return { fetch: fetchImpl, calls };
}

test('a 401 triggers one token renewal and a retry (password mode)', async () => {
  const { fetch, calls } = stubFetchExpiring(1, {
    documentId: 'd1',
    rawUrl: 'https://a.test',
    canonicalUrl: 'https://a.test/',
    status: 'completed',
    recommendationState: 'READ',
  });
  let renewed = 0;
  let token = 'stale-token';
  const client = new KizApiClient({
    baseUrl: 'https://example.test',
    getIdToken: () => token,
    renewToken: async () => {
      renewed += 1;
      token = 'fresh-token';
      return { renewed: true, renewable: true };
    },
    fetchImpl: fetch,
  });

  const res = await handleExplainDocument(client, { documentId: 'd1' });
  assert.equal(renewed, 1, 'should renew exactly once');
  assert.equal(calls.length, 2, 'should retry once after renewing');
  // The retry carried the FRESH token, not the stale one.
  const retryHeaders = calls[1].init?.headers as Record<string, string>;
  assert.equal(retryHeaders.Authorization, 'Bearer fresh-token');
  assert.equal(JSON.parse(res.content[0].text).documentId, 'd1');
});

test('a 401 that cannot be renewed (id-token mode) does NOT retry and errors clearly', async () => {
  const { fetch, calls } = stubFetchExpiring(2, {});
  let renewAttempts = 0;
  const client = new KizApiClient({
    baseUrl: 'https://example.test',
    getIdToken: () => 'static-token',
    renewToken: async () => {
      renewAttempts += 1;
      return { renewed: false, renewable: false };
    },
    fetchImpl: fetch,
  });

  await assert.rejects(
    () => handleListRecommendations(client, {}),
    (err) => {
      assert.match(String((err as Error).message), /401/);
      assert.match(String((err as Error).message), /READ_WORTHY_EMAIL\/READ_WORTHY_PASSWORD/);
      return true;
    }
  );
  assert.equal(renewAttempts, 1, 'asks once whether renewal is possible');
  assert.equal(calls.length, 1, 'no retry when the token is not renewable');
});

// ── 4. Config resolution (pure, env-driven) ──────────────────────────────────

test('loadConfig requires READ_WORTHY_API_URL', () => {
  assert.throws(() => loadConfig({}), ConfigError);
});

test('loadConfig accepts id-token mode', () => {
  const cfg = loadConfig({ READ_WORTHY_API_URL: 'https://api.test', READ_WORTHY_ID_TOKEN: 'tok' });
  assert.equal(cfg.auth.kind, 'id-token');
  assert.equal(cfg.apiUrl, 'https://api.test');
});

test('loadConfig accepts refresh-token mode with a client id', () => {
  const cfg = loadConfig({
    READ_WORTHY_API_URL: 'https://api.test',
    READ_WORTHY_REFRESH_TOKEN: 'refresh-abc',
    READ_WORTHY_COGNITO_CLIENT_ID: 'client123',
  });
  assert.equal(cfg.auth.kind, 'refresh-token');
  assert.equal(cfg.auth.kind === 'refresh-token' && cfg.auth.refreshToken, 'refresh-abc');
});

test('loadConfig rejects refresh-token mode without a client id', () => {
  assert.throws(
    () =>
      loadConfig({
        READ_WORTHY_API_URL: 'https://api.test',
        READ_WORTHY_REFRESH_TOKEN: 'refresh-abc',
      }),
    ConfigError
  );
});

test('loadConfig prefers refresh-token over id-token and password', () => {
  const cfg = loadConfig({
    READ_WORTHY_API_URL: 'https://api.test',
    READ_WORTHY_REFRESH_TOKEN: 'refresh-abc',
    READ_WORTHY_COGNITO_CLIENT_ID: 'client123',
    READ_WORTHY_ID_TOKEN: 'tok',
    READ_WORTHY_EMAIL: 'u@test',
    READ_WORTHY_PASSWORD: 'pw',
  });
  assert.equal(cfg.auth.kind, 'refresh-token');
});

test('loadConfig accepts password mode with a client id', () => {
  const cfg = loadConfig({
    READ_WORTHY_API_URL: 'https://api.test/',
    READ_WORTHY_EMAIL: 'u@test',
    READ_WORTHY_PASSWORD: 'pw',
    READ_WORTHY_COGNITO_CLIENT_ID: 'client123',
  });
  assert.equal(cfg.auth.kind, 'password');
  assert.equal(cfg.apiUrl, 'https://api.test'); // trailing slash stripped
});

test('loadConfig rejects password mode without a client id', () => {
  assert.throws(
    () =>
      loadConfig({
        READ_WORTHY_API_URL: 'https://api.test',
        READ_WORTHY_EMAIL: 'u@test',
        READ_WORTHY_PASSWORD: 'pw',
      }),
    ConfigError
  );
});

test('loadConfig rejects when no auth is provided', () => {
  assert.throws(() => loadConfig({ READ_WORTHY_API_URL: 'https://api.test' }), ConfigError);
});

// ── Focus, topics and plans reuse the backend; the MCP only maps calls ───────

test('get_contextual_recommendations creates the goal, then asks the backend to rank for it', async () => {
  const calls: Array<{ method?: string; url: string }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: init?.method, url: String(url) });
    const u = String(url);
    const body = u.endsWith('/focus/goals')
      ? { goals: [], activeGoalId: 'g1', goal: { goalId: 'g1', text: 'Anthropic' } }
      : {
          goal: { goalId: 'g1', text: 'Anthropic' },
          excluded: { archived: 1 },
          items: [
            {
              documentId: 'd1',
              title: 'Exam guide',
              url: 'https://e.com',
              minutes: 8,
              globalState: 'SKIP',
              contextualState: 'READ',
              change: 'promoted',
              reason: 'Matches this goal.',
            },
          ],
        };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
  }) as unknown as FetchLike;

  const result = await handleContextualRecommendations(clientWith(fetchImpl), {
    goal: 'Anthropic',
    includeArchived: true,
  });
  const parsed = JSON.parse(result.content[0].text);
  assert.equal(parsed.documents[0].recommendationForGoal, 'READ');
  assert.equal(parsed.documents[0].generalRecommendation, 'SKIP');
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url.replace('https://example.test', '')}`),
    ['POST /focus/goals', 'GET /focus/recommendations?goalId=g1&includeArchived=true']
  );
});

test('set_current_focus with null returns to general recommendations', async () => {
  const { fetch, calls } = stubFetch(200, { goals: [], activeGoalId: null });
  const result = await handleSetCurrentFocus(clientWith(fetch), { goal: null });
  assert.equal(JSON.parse(result.content[0].text).activeGoal, null);
  assert.equal(calls[0].init?.method, 'PUT');
  assert.equal(calls[0].init?.body, JSON.stringify({ goalId: null }));
});
