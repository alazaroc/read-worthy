/** organize_document + the list filters (no network: fetch is a stub). */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { KizApiClient, type FetchLike } from '../src/api.js';
import {
  handleListRecommendations,
  handleOrganizeDocument,
  mergeLabels,
  organizeDocumentSchema,
} from '../src/tools.js';

type Call = { url: string; method?: string; body?: unknown };

/** A fetch stub that answers each call with the next canned body, in order. */
function sequence(...bodies: unknown[]): { client: KizApiClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const body = bodies[calls.length - 1];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
  }) as unknown as FetchLike;
  const client = new KizApiClient({
    baseUrl: 'https://example.test',
    getIdToken: () => 't',
    fetchImpl,
  });
  return { client, calls };
}

const DOC = {
  documentId: 'd1',
  rawUrl: 'https://a.test',
  canonicalUrl: 'https://a.test/',
  status: 'completed',
  userLabels: ['aws', 'Later'],
};

test('organize_document schema rejects a call that changes nothing', () => {
  assert.equal(organizeDocumentSchema.safeParse({ documentId: 'd1' }).success, false);
  assert.equal(
    organizeDocumentSchema.safeParse({ documentId: 'd1', addLabels: [] }).success,
    false
  );
  assert.equal(
    organizeDocumentSchema.safeParse({ documentId: 'd1', archived: true }).success,
    true
  );
});

test('archiving sends only the archived flag and does not read the document first', async () => {
  const { client, calls } = sequence({ ...DOC, archived: true });
  const res = await handleOrganizeDocument(client, { documentId: 'd1', archived: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].url, 'https://example.test/documents/d1');
  assert.deepEqual(calls[0].body, { archived: true });
  assert.equal(JSON.parse(res.content[0].text).archived, true);
});

test('favorite, preference and knowledge signals map to their API fields', async () => {
  const { client, calls } = sequence({
    ...DOC,
    starred: true,
    contentPreference: 'less',
    knowledgeSignal: 'known',
  });
  const res = await handleOrganizeDocument(client, {
    documentId: 'd1',
    favorite: true,
    contentPreference: 'less',
    knowledgeSignal: 'known',
  });
  assert.deepEqual(calls[0].body, {
    starred: true,
    contentPreference: 'less',
    knowledgeSignal: 'known',
  });
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.favorite, true);
  assert.equal(parsed.contentPreference, 'less');
  assert.equal(parsed.knowledgeSignal, 'known');
});

test('labels are merged with the current set instead of replacing it', async () => {
  const { client, calls } = sequence(DOC, { ...DOC, userLabels: ['aws', 'SAA'] });
  await handleOrganizeDocument(client, {
    documentId: 'd1',
    addLabels: ['SAA', 'AWS'],
    removeLabels: ['later'],
  });
  assert.equal(calls[0].method, 'GET');
  assert.deepEqual(calls[1].body, { userLabels: ['aws', 'SAA'] });
});

test('mergeLabels de-duplicates case-insensitively and keeps the first spelling', () => {
  assert.deepEqual(mergeLabels(['AWS'], ['aws', 'ml']), ['AWS', 'ml']);
  assert.deepEqual(mergeLabels(['a', 'b'], [], ['A']), ['b']);
});

test('list_recommendations hides archived docs and sentinels, passes the cursor', async () => {
  const { client, calls } = sequence({
    counts: { total: 2 },
    documents: [
      { ...DOC, extraction: { summary: 'About S3.' } },
      { ...DOC, documentId: 'd2', archived: true },
      { ...DOC, documentId: 'COUNTS#u1' },
    ],
    nextCursor: 'next',
  });
  const res = await handleListRecommendations(client, { state: 'SKIP', cursor: 'abc' });
  assert.equal(calls[0].url, 'https://example.test/documents?state=SKIP&cursor=abc');
  const parsed = JSON.parse(res.content[0].text);
  assert.deepEqual(
    parsed.documents.map((d: { documentId: string }) => d.documentId),
    ['d1']
  );
  assert.equal(parsed.documents[0].summary, 'About S3.');
  assert.equal(parsed.nextCursor, 'next');
});

test('list_recommendations includes archived docs when asked', async () => {
  const { client } = sequence({ counts: {}, documents: [{ ...DOC, archived: true }] });
  const res = await handleListRecommendations(client, { includeArchived: true });
  assert.equal(JSON.parse(res.content[0].text).documents.length, 1);
});
