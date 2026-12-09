import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE_NAMES, groupTopics, topicAliasesSchema, topicKey } from '@app/shared';
import { ddb } from '../lib/dynamo.js';
import { authenticate, parseBody } from '../lib/handler-utils.js';
import { loadOwnerDocuments } from '../lib/owner-documents.js';
import { badRequest, ok, serverError } from '../lib/response.js';
import { now } from '../lib/ids.js';

/**
 * Explore topics.
 *
 * - GET /topics          → topic groups (counts per state, pending minutes) + merges
 * - PUT /topics/aliases  → replace the user's topic merges (alias → canonical name)
 *
 * Deterministic: never calls Bedrock. Merges live in the users table
 * (`TOPICS#<sub>`); they only change how topics are GROUPED, never the stored
 * extraction or any score.
 */

const aliasKey = (ownerId: string) => `TOPICS#${ownerId}`;

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const path = (event.resource ?? event.path ?? '').replace(/\/$/, '');
    if (event.httpMethod === 'GET' && path.endsWith('/topics')) return await list(event);
    if (event.httpMethod === 'PUT' && path.endsWith('/topics/aliases')) return await save(event);
    return badRequest('Unrecognized route');
  } catch (err) {
    return serverError(err);
  }
};

async function loadAliases(ownerId: string): Promise<Record<string, string>> {
  const r = await ddb.send(
    new GetCommand({ TableName: TABLE_NAMES.USERS, Key: { userId: aliasKey(ownerId) } })
  );
  return (r.Item as { aliases?: Record<string, string> } | undefined)?.aliases ?? {};
}

async function list(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const ownerId = auth.ctx.sub;
  const [docs, aliases] = await Promise.all([loadOwnerDocuments(ownerId), loadAliases(ownerId)]);
  return ok({ groups: groupTopics(docs, aliases), aliases });
}

async function save(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const body = parseBody(event, topicAliasesSchema);
  if ('error' in body) return body.error;

  // Normalize keys so lookups match topicKey(); drop identity merges.
  const aliases: Record<string, string> = {};
  for (const [from, to] of Object.entries(body.data.aliases)) {
    const key = topicKey(from);
    if (key !== topicKey(to)) aliases[key] = to;
  }
  await ddb.send(
    new PutCommand({
      TableName: TABLE_NAMES.USERS,
      Item: { userId: aliasKey(auth.ctx.sub), aliases, updatedAt: now() },
    })
  );
  return ok({ aliases });
}
