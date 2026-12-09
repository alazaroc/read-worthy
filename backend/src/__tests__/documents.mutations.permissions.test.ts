import type { APIGatewayProxyEvent } from 'aws-lambda';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { DAILY_IMPORT_LIMIT_USER, type KnowledgeDocument } from '@app/shared';

const send = jest.fn();
jest.mock('../lib/dynamo.js', () => ({ ddb: { send: (...args: unknown[]) => send(...args) } }));

const verifyToken = jest.fn();
jest.mock('../lib/auth.js', () => ({ verifyToken: (...args: unknown[]) => verifyToken(...args) }));

import { handler } from '../handlers/documents.js';

const OWNER = 'owner-1';
const OTHER = 'owner-2';
const FROZEN_NOW = new Date('2025-03-10T12:00:00.000Z');
const USAGE_KEY = `USAGE#${OWNER}#2025-03-10`;
const COUNTS_KEY = `COUNTS#${OWNER}`;

const store = new Map<string, Record<string, unknown>>();
let queryItems: KnowledgeDocument[] = [];
let usageCount = 0;

function makeDoc(overrides: Partial<KnowledgeDocument> = {}): KnowledgeDocument {
  return {
    documentId: 'doc-1',
    ownerId: OWNER,
    batchId: 'b',
    rawUrl: 'https://example.com/a',
    canonicalUrl: 'https://example.com/a',
    status: 'completed',
    metadata: { title: 'T', sourceDomain: 'example.com' },
    recommendationState: 'READ',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  } as KnowledgeDocument;
}

function installDdb(): void {
  send.mockImplementation((cmd: unknown): Promise<unknown> => {
    if (cmd instanceof GetCommand) {
      const key = (cmd.input.Key as { documentId: string }).documentId;
      if (key === USAGE_KEY) return Promise.resolve({ Item: { count: usageCount } });
      return Promise.resolve({ Item: store.get(key) });
    }
    if (cmd instanceof QueryCommand) return Promise.resolve({ Items: queryItems });
    if (cmd instanceof UpdateCommand) return Promise.resolve({ Attributes: { updated: true } });
    return Promise.resolve({});
  });
}

function request(
  method: string,
  opts: { documentId?: string; body?: unknown; resource?: string } = {}
): APIGatewayProxyEvent {
  return {
    httpMethod: method,
    headers: { Authorization: 'Bearer t' },
    resource: opts.resource,
    pathParameters: opts.documentId ? { documentId: opts.documentId } : null,
    queryStringParameters: null,
    body: opts.body === undefined ? null : JSON.stringify(opts.body),
  } as unknown as APIGatewayProxyEvent;
}

const authAs = (sub: string, role: 'ADMIN' | 'USER' = 'USER') =>
  verifyToken.mockResolvedValue({ sub, email: 'u@test.dev', role });

const commands = () => send.mock.calls.map(([cmd]) => cmd as { input: Record<string, unknown> });
const writes = (): Array<{ input: Record<string, unknown> }> =>
  commands().filter(
    (c) => c instanceof UpdateCommand || c instanceof DeleteCommand || c instanceof PutCommand
  );
const writesTo = (key: string) =>
  writes().filter((c) => (c.input.Key as { documentId?: string } | undefined)?.documentId === key);

beforeEach(() => {
  jest.useFakeTimers({
    now: FROZEN_NOW,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  jest.clearAllMocks();
  store.clear();
  queryItems = [];
  usageCount = 0;
  installDdb();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('documents handler — PATCH permissions', () => {
  it('returns 401 and writes nothing without a valid token', async () => {
    verifyToken.mockResolvedValue(null);

    const res = await handler(request('PATCH', { documentId: 'doc-1', body: { starred: true } }));

    expect(res.statusCode).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['owned by another user', makeDoc({ ownerId: OTHER })],
  ])('returns 404 and writes nothing for a document that is %s', async (_label, doc) => {
    authAs(OWNER);
    if (doc) store.set(doc.documentId, doc as unknown as Record<string, unknown>);

    const res = await handler(request('PATCH', { documentId: 'doc-1', body: { starred: true } }));

    expect(res.statusCode).toBe(404);
    expect(writes()).toHaveLength(0);
  });

  it('returns 400 and writes nothing for an invalid body', async () => {
    authAs(OWNER);
    store.set('doc-1', makeDoc() as unknown as Record<string, unknown>);

    const res = await handler(
      request('PATCH', { documentId: 'doc-1', body: { userFeedback: 'sideways' } })
    );

    expect(res.statusCode).toBe(400);
    expect(writes()).toHaveLength(0);
  });

  it('updates the owner document on the right key without touching the counters', async () => {
    authAs(OWNER);
    store.set('doc-1', makeDoc() as unknown as Record<string, unknown>);

    const res = await handler(
      request('PATCH', { documentId: 'doc-1', body: { starred: true, archived: true } })
    );

    expect(res.statusCode).toBe(200);
    const updates = writes();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toBeInstanceOf(UpdateCommand);
    expect(updates[0].input.Key).toEqual({ documentId: 'doc-1' });
    expect(updates[0].input.ExpressionAttributeValues).toMatchObject({
      ':starred': true,
      ':archived': true,
    });
    expect(writesTo(COUNTS_KEY)).toHaveLength(0);
  });
});

describe('documents handler — DELETE permissions and counters', () => {
  it('returns 401 and writes nothing without a valid token', async () => {
    verifyToken.mockResolvedValue(null);

    const res = await handler(request('DELETE', { documentId: 'doc-1' }));

    expect(res.statusCode).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['owned by another user', makeDoc({ ownerId: OTHER })],
  ])('returns 404 and deletes nothing for a document that is %s', async (_label, doc) => {
    authAs(OWNER);
    if (doc) store.set(doc.documentId, doc as unknown as Record<string, unknown>);

    const res = await handler(request('DELETE', { documentId: 'doc-1' }));

    expect(res.statusCode).toBe(404);
    expect(writes()).toHaveLength(0);
  });

  it('deletes an owned document and decrements total and its own state only', async () => {
    authAs(OWNER);
    store.set(
      'doc-1',
      makeDoc({ recommendationState: 'SKIM' }) as unknown as Record<string, unknown>
    );

    const res = await handler(request('DELETE', { documentId: 'doc-1' }));

    expect(res.statusCode).toBe(204);
    const deletes = commands().filter((c) => c instanceof DeleteCommand);
    expect(deletes).toHaveLength(1);
    expect(deletes[0].input.Key).toEqual({ documentId: 'doc-1' });

    const counterWrites = writesTo(COUNTS_KEY);
    expect(counterWrites).toHaveLength(1);
    const { ExpressionAttributeNames: names, ExpressionAttributeValues: values } = counterWrites[0]
      .input as {
      ExpressionAttributeNames: Record<string, string>;
      ExpressionAttributeValues: Record<string, number>;
    };
    expect(names).toEqual({ '#total': 'total', '#state': 'SKIM' });
    expect(values[':neg1']).toBe(-1);
  });

  it('decrements only failed for a degraded document that never got a state', async () => {
    authAs(OWNER);
    store.set(
      'doc-1',
      makeDoc({
        recommendationState: undefined,
        degraded: true,
        status: 'failed',
      }) as unknown as Record<string, unknown>
    );

    const res = await handler(request('DELETE', { documentId: 'doc-1' }));

    expect(res.statusCode).toBe(204);
    const counterWrites = writesTo(COUNTS_KEY);
    expect(counterWrites).toHaveLength(1);
    expect(counterWrites[0].input.ExpressionAttributeNames).toEqual({ '#failed': 'failed' });
  });
});

describe('documents handler — reanalyze-all daily quota', () => {
  const reanalyzeAll = () =>
    handler(request('POST', { resource: '/documents/reanalyze-all', body: { scope: 'all' } }));
  const candidates = () => [
    makeDoc({ documentId: 'd1' }),
    makeDoc({ documentId: 'd2' }),
    makeDoc({ documentId: 'd3' }),
  ];

  it('queues only what is left of the daily limit for a USER', async () => {
    authAs(OWNER);
    queryItems = candidates();
    usageCount = DAILY_IMPORT_LIMIT_USER - 1;

    const res = await reanalyzeAll();

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body) as { pending: number; blocked: string[]; remaining: number };
    expect(body.pending).toBe(1);
    expect(body.blocked).toHaveLength(2);
    expect(body.remaining).toBe(0);
    // Only the first candidate is reset to pending; the blocked ones are untouched.
    expect(writesTo('d1').length).toBeGreaterThan(0);
    expect(writesTo('d2')).toHaveLength(0);
    expect(writesTo('d3')).toHaveLength(0);
    expect(writesTo(USAGE_KEY)).toHaveLength(1);
  });

  it('queues nothing and writes nothing when a USER is already at the limit', async () => {
    authAs(OWNER);
    queryItems = candidates();
    usageCount = DAILY_IMPORT_LIMIT_USER;

    const res = await reanalyzeAll();

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ pending: 0, remaining: 0 });
    expect(writes()).toHaveLength(0);
  });

  it('does not apply the limit to an ADMIN and does not consume quota', async () => {
    authAs(OWNER, 'ADMIN');
    queryItems = candidates();
    usageCount = DAILY_IMPORT_LIMIT_USER;

    const res = await reanalyzeAll();

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body) as { pending: number; blocked: string[] };
    expect(body.pending).toBe(3);
    expect(body.blocked).toHaveLength(0);
    expect(writesTo(USAGE_KEY)).toHaveLength(0);
    expect(
      commands().some(
        (c) =>
          c instanceof GetCommand &&
          (c.input.Key as { documentId: string }).documentId === USAGE_KEY
      )
    ).toBe(false);
  });
});
