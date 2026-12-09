import type { APIGatewayProxyEvent } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  buildPlan,
  groupTopics,
  sliceSession,
  topicKey,
  type Difficulty,
  type GoalDocument,
} from '@app/shared';

const send = jest.fn();
jest.mock('../lib/dynamo.js', () => ({ ddb: { send: (...a: unknown[]) => send(...a) } }));
jest.mock('../lib/auth.js', () => ({ verifyToken: async () => ({ sub: 'owner-1' }) }));

import { handler as plansHandler } from '../handlers/plans.js';

function doc(
  id: string,
  title: string,
  difficulty: Difficulty,
  topics: string[],
  concepts: string[] = [],
  over: Partial<GoalDocument> = {}
): GoalDocument {
  return {
    documentId: id,
    canonicalUrl: `https://example.com/${id}`,
    status: 'completed',
    metadata: { title },
    extraction: { topics, concepts, claims: [], difficulty, summary: '' },
    scores: { relevance: 40, novelty: 80, redundancy: 10, freshness: 50, mkv: 50 },
    recommendationState: 'SKIM',
    readingMinutes: 10,
    ...over,
  };
}

const goal = { text: 'Anthropic certifications', keywords: [] as string[] };
const library = [
  doc(
    'adv',
    'Advanced Anthropic certification prep',
    'ADVANCED',
    ['Anthropic', 'Certification'],
    ['a', 'b', 'c', 'd']
  ),
  doc(
    'intro',
    'Anthropic certification overview',
    'INTRO',
    ['Anthropic', 'Certification'],
    ['e', 'f', 'g', 'h']
  ),
  doc(
    'twin',
    'Anthropic certification overview (copy)',
    'INTRO',
    ['Anthropic', 'Certification'],
    ['e', 'f', 'g', 'h']
  ),
  doc('other', 'Gardening tips', 'INTRO', ['Gardening']),
];

describe('groupTopics', () => {
  it('merges spellings automatically and applies the user merges', () => {
    expect(topicKey('Well-Architected')).toBe(topicKey('well architected'));
    const docs = [
      doc('1', 'a', 'INTRO', ['Well-Architected', 'AWS']),
      doc('2', 'b', 'INTRO', ['well architected']),
      doc('3', 'c', 'INTRO', ['Claude'], [], { recommendationState: 'SKIP' }),
      doc('4', 'd', 'INTRO', ['Anthropic'], [], { archived: true }),
    ];
    const groups = groupTopics(docs, { [topicKey('Claude')]: 'Anthropic' });
    const wa = groups.find((g) => g.name.toLowerCase().includes('well'))!;
    expect(wa.documentIds).toHaveLength(2);
    expect(wa.pendingMinutes).toBe(20);
    const anthropic = groups.find((g) => g.name === 'Anthropic')!;
    expect(anthropic.counts.SKIP).toBe(1);
    expect(anthropic.archived).toBe(1);
  });

  it('uses the user-corrected topics instead of the AI ones', () => {
    const groups = groupTopics([doc('1', 'a', 'INTRO', ['Wrong'], [], { userTopics: ['Right'] })]);
    expect(groups.map((g) => g.name)).toEqual(['Right']);
  });
});

describe('buildPlan', () => {
  const plan = buildPlan(library, goal);

  it('orders introductory before advanced and uses only real documents', () => {
    expect(plan.items.map((i) => i.documentId)).toEqual(['intro', 'adv']);
    expect(plan.items[0].reason).toMatch(/Start here/);
    expect(plan.items[0].reason).toMatch(/before the advanced/);
    const ids = new Set(library.map((d) => d.documentId));
    expect(plan.items.every((i) => ids.has(i.documentId))).toBe(true);
  });

  it('leaves out redundant and unrelated documents and says why', () => {
    expect(plan.leftOut).toEqual([
      expect.objectContaining({ documentId: 'twin', kind: 'redundant' }),
    ]);
    expect(plan.items.some((i) => i.documentId === 'other')).toBe(false);
  });

  it('reports gaps as inferences, without inventing a syllabus', () => {
    expect(plan.gaps.join(' ')).toMatch(/Only 2 saved links match/);
    const noIntro = buildPlan(
      [
        library[0],
        doc('x', 'Anthropic certification deep dive', 'EXPERT', ['Anthropic'], ['p', 'q', 'r']),
      ],
      goal
    );
    expect(noIntro.gaps.join(' ')).toMatch(/No introductory material/);
  });

  it('changes its fingerprint when the library changes', () => {
    const other = buildPlan(
      library.filter((d) => d.documentId !== 'adv'),
      goal
    );
    expect(other.fingerprint).not.toBe(plan.fingerprint);
    expect(buildPlan(library, goal).fingerprint).toBe(plan.fingerprint);
  });

  it('never plans archived or known documents', () => {
    const p = buildPlan(
      [
        { ...library[1], archived: true },
        { ...library[0], knowledgeSignal: 'known' },
      ],
      goal
    );
    expect(p.items).toHaveLength(0);
    expect(p.excluded).toEqual({ archived: 1, knownOrRead: 1 });
  });

  it('fits a session to the available minutes and skips finished items', () => {
    const items = plan.items;
    expect(sliceSession(items, new Set(), 15)).toHaveLength(1);
    expect(sliceSession(items, new Set(), 30).map((i) => i.documentId)).toEqual(['intro', 'adv']);
    expect(sliceSession(items, new Set(['intro']), 15).map((i) => i.documentId)).toEqual(['adv']);
  });
});

describe('plans handler', () => {
  let store: Record<string, Record<string, unknown>> = {};
  const req = (method: string, resource: string, body?: unknown, planId?: string) =>
    ({
      httpMethod: method,
      resource,
      path: resource,
      headers: { Authorization: 'Bearer t' },
      pathParameters: planId ? { planId } : null,
      queryStringParameters: null,
      body: body === undefined ? null : JSON.stringify(body),
    }) as unknown as APIGatewayProxyEvent;

  beforeEach(() => {
    store = {
      'FOCUS#owner-1': {
        goals: [
          {
            goalId: 'g1',
            text: goal.text,
            keywords: [],
            createdAt: '',
            updatedAt: '',
            lastUsedAt: '',
          },
        ],
        activeGoalId: 'g1',
      },
    };
    send.mockReset().mockImplementation((cmd: unknown) => {
      if (cmd instanceof GetCommand)
        return Promise.resolve({ Item: store[(cmd.input.Key as { userId: string }).userId] });
      if (cmd instanceof PutCommand) {
        const item = cmd.input.Item as { userId: string };
        store[item.userId] = item;
        return Promise.resolve({});
      }
      if (cmd instanceof QueryCommand) {
        return Promise.resolve({ Items: library.map((d) => ({ ...d, ownerId: 'owner-1' })) });
      }
      return Promise.resolve({});
    });
  });

  it('creates, tracks progress, detects staleness and refreshes keeping progress', async () => {
    const created = JSON.parse((await plansHandler(req('POST', '/plans', { goalId: 'g1' }))).body);
    const planId = created.plan.planId as string;
    expect(created.plan.items).toHaveLength(2);

    const bad = await plansHandler(
      req('PUT', '/plans/{planId}/progress', { documentId: 'zzz', done: true }, planId)
    );
    expect(bad.statusCode).toBe(400);
    await plansHandler(
      req('PUT', '/plans/{planId}/progress', { documentId: 'intro', done: true }, planId)
    );

    // A new matching document appears: the saved plan becomes stale.
    library.push(
      doc(
        'new',
        'Anthropic certification practice exam',
        'INTERMEDIATE',
        ['Anthropic'],
        ['v', 'w', 'x', 'y']
      )
    );
    const stale = JSON.parse(
      (await plansHandler(req('GET', '/plans/{planId}', undefined, planId))).body
    );
    expect(stale.stale).toBe(true);
    expect(stale.plan.done).toEqual(['intro']);

    const refreshed = JSON.parse(
      (await plansHandler(req('POST', '/plans/{planId}/refresh', undefined, planId))).body
    );
    expect(refreshed.plan.items).toHaveLength(3);
    expect(refreshed.plan.done).toEqual(['intro']);
    library.pop();
  });

  it('rejects an unknown goal', async () => {
    expect((await plansHandler(req('POST', '/plans', { goalId: 'nope' }))).statusCode).toBe(404);
  });
});

describe('plan gaps use the goal words', () => {
  it('lists only goal words that no related link mentions', () => {
    const docsWithOnlyOne = [
      doc('x', 'Agentic patterns', 'INTERMEDIATE', ['Agentic AI'], ['a', 'b', 'c'], {
        scores: { relevance: 40, novelty: 80, redundancy: 10, freshness: 50, mkv: 50 },
      }),
    ];
    const plan = buildPlan(docsWithOnlyOne, { text: 'Agentic DevOps', keywords: [] });
    expect(plan.gaps.join(' ')).toMatch(/No saved link mentions: devops/);
    expect(plan.gaps.join(' ')).not.toMatch(/agentic/);
  });
});
