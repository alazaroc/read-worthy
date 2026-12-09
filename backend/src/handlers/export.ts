import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE_NAMES, exportMarkdown, type FocusState, type ReadingPlan } from '@app/shared';
import { ddb } from '../lib/dynamo.js';
import { authenticate } from '../lib/handler-utils.js';
import { loadOwnerDocuments } from '../lib/owner-documents.js';
import { badRequest, notFound, ok, serverError } from '../lib/response.js';
import { now } from '../lib/ids.js';

/**
 * GET /export/markdown[?goalId=&topic=&includeArchived=true]
 *
 * Read-only, deterministic (no Bedrock). Returns `{ files: [{ path, content }] }`
 * with one note per document plus, for a goal with a saved plan, an index note
 * in plan order. Scoped to the caller's own documents.
 */
export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    if (event.httpMethod !== 'GET') return badRequest('Unrecognized route');
    const auth = await authenticate(event);
    if ('error' in auth) return auth.error;
    const ownerId = auth.ctx.sub;
    const q = event.queryStringParameters ?? {};

    const get = async (userId: string) =>
      (await ddb.send(new GetCommand({ TableName: TABLE_NAMES.USERS, Key: { userId } }))).Item;

    let goal;
    let plan: ReadingPlan | undefined;
    if (q.goalId) {
      const focus = (await get(`FOCUS#${ownerId}`)) as Partial<FocusState> | undefined;
      goal = focus?.goals?.find((g) => g.goalId === q.goalId);
      if (!goal) return notFound('Goal');
      const plans = ((await get(`PLANS#${ownerId}`)) as { plans?: ReadingPlan[] } | undefined)
        ?.plans;
      plan = plans?.find((p) => p.goalId === q.goalId);
    }
    const aliases = (
      (await get(`TOPICS#${ownerId}`)) as { aliases?: Record<string, string> } | undefined
    )?.aliases;

    const files = exportMarkdown(await loadOwnerDocuments(ownerId), {
      goal,
      topic: q.topic,
      aliases,
      plan,
      includeArchived: q.includeArchived === 'true',
      exportedAt: now(),
    });
    return ok({ files });
  } catch (err) {
    return serverError(err);
  }
};
