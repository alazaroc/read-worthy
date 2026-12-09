import type { APIGatewayProxyEvent } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE_NAMES, recommendForGoal, type GoalDocument } from '@app/shared';

const send = jest.fn();
jest.mock('../lib/dynamo.js', () => ({ ddb: { send: (...a: unknown[]) => send(...a) } }));
jest.mock('../lib/auth.js', () => ({ verifyToken: async () => ({ sub: 'owner-1' }) }));
const expand = jest.fn();
jest.mock('../lib/bedrock.js', () => ({ bedrockExpandGoal: (...a: unknown[]) => expand(...a) }));

import { handler } from '../handlers/focus.js';

function doc(id: string, over: Partial<GoalDocument> = {}): GoalDocument {
  return {
    documentId: id,
    canonicalUrl: `https://example.com/${id}`,
    status: 'completed',
    metadata: { title: id },
    extraction: {
      topics: [],
      concepts: [],
      claims: [],
      difficulty: 'INTERMEDIATE',
      summary: '',
    },
    scores: { relevance: 10, novelty: 80, redundancy: 10, freshness: 50, mkv: 20 },
    recommendationState: 'SKIP',
    ...over,
  };
}

const anthropicDoc = doc('anthropic-cert', {
  metadata: { title: 'Claude Certified Architect exam guide' },
  extraction: {
    topics: ['Anthropic', 'Certification'],
    concepts: ['claude'],
    claims: [],
    difficulty: 'INTRO',
    summary: '',
  },
});
const wellArchDoc = doc('waf', {
  metadata: { title: 'AWS Well-Architected reliability pillar' },
  extraction: {
    topics: ['AWS', 'Well-Architected'],
    concepts: [],
    claims: [],
    difficulty: 'INTERMEDIATE',
    summary: '',
  },
});

describe('recommendForGoal', () => {
  it('turns a globally SKIP document into a contextual READ and explains why', () => {
    const { items } = recommendForGoal([anthropicDoc], {
      text: 'Anthropic certifications',
      keywords: [],
    });
    expect(anthropicDoc.recommendationState).toBe('SKIP');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      globalState: 'SKIP',
      contextualState: 'READ',
      change: 'promoted',
    });
    expect(items[0].reason).toMatch(/anthropic/i);
  });

  it('produces different recommendations when the goal changes', () => {
    const docs = [anthropicDoc, wellArchDoc];
    const a = recommendForGoal(docs, { text: 'Anthropic certifications', keywords: [] });
    const b = recommendForGoal(docs, { text: 'AWS Well-Architected', keywords: [] });
    expect(a.items.map((i) => i.documentId)).toEqual(['anthropic-cert']);
    expect(b.items.map((i) => i.documentId)).toEqual(['waf']);
  });

  it('uses expanded keywords to match different wording', () => {
    const withoutKw = recommendForGoal([anthropicDoc], { text: 'Claude exam', keywords: [] });
    const withKw = recommendForGoal([anthropicDoc], {
      text: 'Claude exam',
      keywords: ['certification', 'anthropic'],
    });
    expect(withKw.items[0].goalRelevance).toBeGreaterThan(withoutKw.items[0].goalRelevance);
  });

  it('does not let one generic expanded keyword create a match on its own', () => {
    const generic = doc('generic', {
      extraction: {
        topics: ['Architecture'],
        concepts: [],
        claims: [],
        difficulty: 'INTERMEDIATE',
        summary: '',
      },
    });
    const goal = { text: 'AWS Well-Architected', keywords: ['architecture', 'reliability'] };
    expect(recommendForGoal([generic], goal).items).toHaveLength(0);
    // Two agreeing keywords make it a partial match, never a full one: the goal words are missing.
    const agreeing = doc('agree', {
      extraction: {
        topics: ['Architecture', 'Reliability'],
        concepts: [],
        claims: [],
        difficulty: 'INTERMEDIATE',
        summary: '',
      },
    });
    const result = recommendForGoal([agreeing], goal);
    expect(result.items).toHaveLength(0);
    expect(result.partial).toHaveLength(1);
  });

  it('says which words of the goal a promoted document does not cover', () => {
    const half = doc('half', {
      extraction: {
        topics: ['Agentic AI'],
        concepts: [],
        claims: [],
        difficulty: 'INTERMEDIATE',
        summary: '',
      },
    });
    const result = recommendForGoal([half], { text: 'Agentic DevOps', keywords: [] });
    expect(result.items).toHaveLength(0);
    const [item] = result.partial;
    expect(item.missingTerms).toEqual(['devops']);
    expect(item.reason).toMatch(/Partial match: not covered devops/);
    const [full] = recommendForGoal([anthropicDoc], { text: 'Anthropic', keywords: [] }).items;
    expect(full.missingTerms).toEqual([]);
  });

  it('needs every word of a short goal and half of a long one', () => {
    const only = (topics: string[]) =>
      doc('t', {
        extraction: { topics, concepts: [], claims: [], difficulty: 'INTERMEDIATE', summary: '' },
      });
    const short = { text: 'Obsidian and MCP', keywords: ['obsidian plugins', 'note-taking'] };
    expect(recommendForGoal([only(['Obsidian', 'MCP'])], short).items).toHaveLength(1);
    // One of two words, even with agreeing keywords, is a partial match.
    const half = recommendForGoal([only(['Obsidian', 'Obsidian Plugins', 'Note-taking'])], short);
    expect(half.items).toHaveLength(0);
    expect(half.partial).toHaveLength(1);

    const long = { text: 'Second Brain and Universal AI Memory', keywords: [] };
    expect(recommendForGoal([only(['Second Brain', 'Memory'])], long).items).toHaveLength(1);
    expect(recommendForGoal([only(['Second'])], long).items).toHaveLength(0);
  });

  it('caps a partial match at SKIM and keeps it out of the main list', () => {
    const strong = doc('p', {
      extraction: {
        topics: ['Agentic AI'],
        concepts: [],
        claims: [],
        difficulty: 'INTRO',
        summary: '',
      },
      scores: { relevance: 90, novelty: 100, redundancy: 0, freshness: 50, mkv: 90 },
      recommendationState: 'READ',
    });
    const { items, partial } = recommendForGoal([strong], { text: 'Agentic DevOps', keywords: [] });
    expect(items).toHaveLength(0);
    expect(partial[0].contextualState).not.toBe('READ');
  });

  it('never resurfaces archived, known/read or failed documents', () => {
    const base = { text: 'Anthropic certifications', keywords: [] };
    const r = recommendForGoal(
      [
        { ...anthropicDoc, documentId: 'a', archived: true },
        { ...anthropicDoc, documentId: 'k', knowledgeSignal: 'known' },
        { ...anthropicDoc, documentId: 'd', degraded: true },
      ],
      base
    );
    expect(r.items).toHaveLength(0);
    expect(r.excluded).toMatchObject({ archived: 1, knownOrRead: 1, notAnalyzed: 1 });
  });

  it('caps a mostly-known document at SKIM and respects "less like this"', () => {
    const redundant = {
      ...anthropicDoc,
      scores: { relevance: 10, novelty: 5, redundancy: 95, freshness: 50, mkv: 5 },
    };
    const goal = { text: 'Anthropic certifications', keywords: [] };
    expect(recommendForGoal([redundant], goal).items[0].contextualState).not.toBe('READ');

    const base = recommendForGoal([anthropicDoc], goal).items[0].contextualPriority;
    const less = recommendForGoal([{ ...anthropicDoc, contentPreference: 'less' }], goal).items[0];
    expect(less.contextualPriority).toBeLessThan(base);
  });
});

describe('focus handler', () => {
  const writes: Array<{ table: string; item: Record<string, unknown> }> = [];
  let stored: Record<string, unknown> | undefined;

  const req = (
    method: string,
    resource: string,
    body?: unknown,
    extra: Partial<APIGatewayProxyEvent> = {}
  ) =>
    ({
      httpMethod: method,
      resource,
      path: resource,
      headers: { Authorization: 'Bearer t' },
      pathParameters: null,
      queryStringParameters: null,
      body: body === undefined ? null : JSON.stringify(body),
      ...extra,
    }) as unknown as APIGatewayProxyEvent;

  beforeEach(() => {
    writes.length = 0;
    stored = undefined;
    send.mockReset();
    expand.mockReset().mockResolvedValue(['anthropic']);
    send.mockImplementation((cmd: unknown) => {
      if (cmd instanceof GetCommand) return Promise.resolve({ Item: stored });
      if (cmd instanceof PutCommand) {
        stored = cmd.input.Item as Record<string, unknown>;
        writes.push({ table: cmd.input.TableName as string, item: stored });
        return Promise.resolve({});
      }
      if (cmd instanceof QueryCommand) {
        return Promise.resolve({
          Items: [
            { ...anthropicDoc, ownerId: 'owner-1' },
            { documentId: 'COUNTS#owner-1', ownerId: 'owner-1' },
          ],
        });
      }
      return Promise.resolve({});
    });
  });

  it('creates a goal, makes it active, and never writes to the profile table', async () => {
    const res = await handler(
      req('POST', '/focus/goals', { text: '  Anthropic   certifications ' })
    );
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.goal.text).toBe('Anthropic certifications');
    expect(body.goal.keywords).toEqual(['anthropic']);
    expect(body.activeGoalId).toBe(body.goal.goalId);
    expect(writes.every((w) => w.table === TABLE_NAMES.USERS)).toBe(true);
    expect(writes[0].item.userId).toBe('FOCUS#owner-1');
  });

  it('still creates the goal when keyword expansion fails', async () => {
    expand.mockRejectedValue(new Error('throttled'));
    const res = await handler(req('POST', '/focus/goals', { text: 'MCP' }));
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body).goal.keywords).toEqual([]);
  });

  it('serves contextual recommendations for the active goal and ignores the COUNTS item', async () => {
    await handler(req('POST', '/focus/goals', { text: 'Anthropic certifications' }));
    const res = await handler(req('GET', '/focus/recommendations'));
    const body = JSON.parse(res.body);
    expect(res.statusCode).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].contextualState).toBe('READ');
  });

  it('switches back to general recommendations and rejects unknown goals', async () => {
    await handler(req('POST', '/focus/goals', { text: 'MCP' }));
    const off = await handler(req('PUT', '/focus/active', { goalId: null }));
    expect(JSON.parse(off.body).activeGoalId).toBeNull();
    const bad = await handler(req('PUT', '/focus/active', { goalId: 'nope' }));
    expect(bad.statusCode).toBe(404);
    expect((await handler(req('GET', '/focus/recommendations'))).statusCode).toBe(400);
  });
});
