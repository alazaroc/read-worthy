import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  TABLE_NAMES,
  effectiveTopics,
  groupTopics,
  topicAliasesSchema,
  topicKey,
} from '@app/shared';
import { bedrockOrganizeTopics } from '../lib/bedrock.js';
import { ddb } from '../lib/dynamo.js';
import { authenticate, parseBody } from '../lib/handler-utils.js';
import { loadOwnerDocuments } from '../lib/owner-documents.js';
import { badRequest, ok, serverError } from '../lib/response.js';
import { now } from '../lib/ids.js';

/**
 * Explore topics.
 *
 * - GET /topics          → topic groups (counts per state, pending minutes) + merges
 * - POST /topics/organize → PROPOSE broad themes for the many fine-grained topics
 *                            (one Bedrock call, not saved; the user applies it)
 * - PUT /topics/aliases  → replace the user's topic merges (alias → canonical name)
 *
 * Only `organize` calls Bedrock. Merges live in the users table
 * (`TOPICS#<sub>`); they only change how topics are GROUPED, never the stored
 * extraction or any score.
 */

const aliasKey = (ownerId: string) => `TOPICS#${ownerId}`;

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const path = (event.resource ?? event.path ?? '').replace(/\/$/, '');
    if (event.httpMethod === 'GET' && path.endsWith('/topics')) return await list(event);
    if (event.httpMethod === 'POST' && path.endsWith('/topics/organize'))
      return await organize(event);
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

// Bound the single Bedrock call: the most used labels first.
const MAX_TOPICS_TO_ORGANIZE = 300;

async function organize(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const docs = await loadOwnerDocuments(auth.ctx.sub);

  const counts = new Map<string, number>();
  for (const doc of docs) {
    if (doc.archived) continue;
    for (const topic of effectiveTopics(doc)) counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  const topics = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_TOPICS_TO_ORGANIZE)
    .map(([name, count]) => ({ name, count }));
  if (topics.length < 2) return ok({ themes: [], aliases: {} });

  const mapping = await bedrockOrganizeTopics(topics);
  const byTheme = new Map<string, string[]>();
  const aliases: Record<string, string> = {};
  for (const [label, theme] of Object.entries(mapping)) {
    aliases[topicKey(label)] = theme;
    byTheme.set(theme, [...(byTheme.get(theme) ?? []), label]);
  }
  const themes = [...byTheme.entries()]
    .map(([name, labels]) => ({ name, topics: labels }))
    .sort((a, b) => b.topics.length - a.topics.length);
  return ok({ themes, aliases });
}
