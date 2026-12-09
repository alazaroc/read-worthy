import type { APIGatewayProxyEvent } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { topicKey } from '@app/shared';

const send = jest.fn();
jest.mock('../lib/dynamo.js', () => ({ ddb: { send: (...a: unknown[]) => send(...a) } }));
jest.mock('../lib/auth.js', () => ({ verifyToken: async () => ({ sub: 'owner-1' }) }));
const organize = jest.fn();
jest.mock('../lib/bedrock.js', () => ({
  bedrockOrganizeTopics: (...a: unknown[]) => organize(...a),
}));

import { handler } from '../handlers/topics.js';

const docWith = (id: string, topics: string[], over: Record<string, unknown> = {}) => ({
  documentId: id,
  ownerId: 'owner-1',
  status: 'completed',
  recommendationState: 'READ',
  extraction: { topics, concepts: [], claims: [], difficulty: 'INTRO', summary: '' },
  ...over,
});

const req = (method: string, resource: string, body?: unknown) =>
  ({
    httpMethod: method,
    resource,
    path: resource,
    headers: { Authorization: 'Bearer t' },
    pathParameters: null,
    queryStringParameters: null,
    body: body === undefined ? null : JSON.stringify(body),
  }) as unknown as APIGatewayProxyEvent;

describe('topics handler', () => {
  const writes: Array<Record<string, unknown>> = [];
  beforeEach(() => {
    writes.length = 0;
    organize.mockReset();
    send.mockReset().mockImplementation((cmd: unknown) => {
      if (cmd instanceof QueryCommand) {
        return Promise.resolve({
          Items: [
            docWith('a', ['Kubernetes', 'Obsidian']),
            docWith('b', ['Kubernetes', 'DevOps']),
            docWith('c', ['Archived only'], { archived: true }),
            { documentId: 'COUNTS#owner-1', ownerId: 'owner-1' },
          ],
        });
      }
      if (cmd instanceof GetCommand) return Promise.resolve({ Item: undefined });
      if (cmd instanceof PutCommand) writes.push(cmd.input.Item as Record<string, unknown>);
      return Promise.resolve({});
    });
  });

  it('proposes themes from the active topics only and does not save anything', async () => {
    organize.mockResolvedValue({
      Kubernetes: 'Cloud and DevOps',
      DevOps: 'Cloud and DevOps',
      Obsidian: 'Notes',
    });
    const res = await handler(req('POST', '/topics/organize'));
    const body = JSON.parse(res.body);

    expect(organize).toHaveBeenCalledWith([
      { name: 'Kubernetes', count: 2 },
      { name: 'Obsidian', count: 1 },
      { name: 'DevOps', count: 1 },
    ]);
    expect(body.aliases[topicKey('Kubernetes')]).toBe('Cloud and DevOps');
    expect(body.themes[0]).toEqual({ name: 'Cloud and DevOps', topics: ['Kubernetes', 'DevOps'] });
    expect(writes).toHaveLength(0);
  });

  it('saves merges keyed by topic key and ignores identity merges', async () => {
    const res = await handler(
      req('PUT', '/topics/aliases', {
        aliases: { 'Well-Architected': 'AWS', Kubernetes: 'kubernetes' },
      })
    );
    expect(JSON.parse(res.body).aliases).toEqual({ [topicKey('Well-Architected')]: 'AWS' });
    expect(writes[0].userId).toBe('TOPICS#owner-1');
  });
});
