import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  MAX_READING_PLANS,
  TABLE_NAMES,
  buildPlan,
  planCreateSchema,
  planProgressSchema,
  type FocusState,
  type KnowledgeDocument,
  type ReadingPlan,
} from '@app/shared';
import { ddb } from '../lib/dynamo.js';
import { authenticate, parseBody } from '../lib/handler-utils.js';
import { loadOwnerDocuments } from '../lib/owner-documents.js';
import { badRequest, created, noContent, notFound, ok, serverError } from '../lib/response.js';
import { newId, now } from '../lib/ids.js';

/**
 * Reading plans: what to read for a learning goal, in what order.
 *
 * - GET    /plans                       → saved plans (summaries)
 * - POST   /plans   { goalId }          → build and save a plan for a goal
 * - GET    /plans/{planId}              → plan + progress + `stale` flag
 * - POST   /plans/{planId}/refresh      → rebuild from the current library, keeping progress
 * - PUT    /plans/{planId}/progress     → tick/untick a document
 * - DELETE /plans/{planId}
 *
 * Deterministic and metadata-only (no Bedrock): the plan is rebuilt for free
 * whenever documents or the goal change, so "reusing results" means nothing is
 * paid twice. Plans live in one users-table item (`PLANS#<sub>`).
 */

const plansKey = (ownerId: string) => `PLANS#${ownerId}`;

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const method = event.httpMethod;
    const path = (event.resource ?? event.path ?? '').replace(/\/$/, '');
    const planId = event.pathParameters?.planId;

    if (method === 'GET' && path.endsWith('/plans')) return await list(event);
    if (method === 'POST' && path.endsWith('/plans')) return await create(event);
    if (planId && method === 'GET') return await get(event, planId);
    if (planId && method === 'POST' && path.endsWith('/refresh'))
      return await refresh(event, planId);
    if (planId && method === 'PUT' && path.endsWith('/progress'))
      return await progress(event, planId);
    if (planId && method === 'DELETE') return await remove(event, planId);
    return badRequest('Unrecognized route');
  } catch (err) {
    return serverError(err);
  }
};

async function loadPlans(ownerId: string): Promise<ReadingPlan[]> {
  const r = await ddb.send(
    new GetCommand({ TableName: TABLE_NAMES.USERS, Key: { userId: plansKey(ownerId) } })
  );
  return (r.Item as { plans?: ReadingPlan[] } | undefined)?.plans ?? [];
}

async function savePlans(ownerId: string, plans: ReadingPlan[]): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: TABLE_NAMES.USERS,
      Item: { userId: plansKey(ownerId), plans, updatedAt: now() },
    })
  );
}

async function loadGoal(ownerId: string, goalId: string) {
  const r = await ddb.send(
    new GetCommand({ TableName: TABLE_NAMES.USERS, Key: { userId: `FOCUS#${ownerId}` } })
  );
  const state = r.Item as Partial<FocusState> | undefined;
  return state?.goals?.find((g) => g.goalId === goalId);
}

/** Documents the user finished (read/known) count as done in every plan. */
function withProgress(plan: ReadingPlan, docs: KnowledgeDocument[]): ReadingPlan {
  const finished = new Set(docs.filter((d) => d.knowledgeSignal).map((d) => d.documentId));
  return { ...plan, done: [...new Set([...plan.done, ...finished])] };
}

async function list(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const plans = await loadPlans(auth.ctx.sub);
  return ok({
    plans: plans.map((p) => ({
      planId: p.planId,
      goalId: p.goalId,
      goalText: p.goalText,
      total: p.items.length,
      done: p.items.filter((i) => p.done.includes(i.documentId)).length,
      totalMinutes: p.totalMinutes,
      updatedAt: p.updatedAt,
    })),
  });
}

async function create(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const body = parseBody(event, planCreateSchema);
  if ('error' in body) return body.error;
  const ownerId = auth.ctx.sub;

  const goal = await loadGoal(ownerId, body.data.goalId);
  if (!goal) return notFound('Goal');

  const plans = await loadPlans(ownerId);
  const existing = plans.find((p) => p.goalId === goal.goalId);
  const docs = await loadOwnerDocuments(ownerId);
  const timestamp = now();
  const plan: ReadingPlan = {
    ...buildPlan(docs, goal),
    planId: existing?.planId ?? newId(),
    goalId: goal.goalId,
    goalText: goal.text,
    done: existing?.done ?? [],
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };

  if (!existing && plans.length >= MAX_READING_PLANS) {
    return badRequest(`You can keep up to ${MAX_READING_PLANS} plans. Delete one first.`);
  }
  await savePlans(ownerId, [...plans.filter((p) => p.planId !== plan.planId), plan]);
  return existing
    ? ok({ plan: withProgress(plan, docs), stale: false })
    : created({ plan: withProgress(plan, docs), stale: false });
}

async function get(event: APIGatewayProxyEvent, planId: string): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const ownerId = auth.ctx.sub;

  const plan = (await loadPlans(ownerId)).find((p) => p.planId === planId);
  if (!plan) return notFound('Plan');
  const goal = await loadGoal(ownerId, plan.goalId);
  const docs = await loadOwnerDocuments(ownerId);

  // Stale when the goal, its keywords or the matching documents changed.
  const fresh = goal ? buildPlan(docs, goal) : undefined;
  const stale = !goal || fresh?.fingerprint !== plan.fingerprint;
  return ok({ plan: withProgress(plan, docs), stale, goalDeleted: !goal });
}

async function refresh(
  event: APIGatewayProxyEvent,
  planId: string
): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const ownerId = auth.ctx.sub;

  const plans = await loadPlans(ownerId);
  const current = plans.find((p) => p.planId === planId);
  if (!current) return notFound('Plan');
  const goal = await loadGoal(ownerId, current.goalId);
  if (!goal) return badRequest('The goal of this plan was deleted');

  const docs = await loadOwnerDocuments(ownerId);
  const plan: ReadingPlan = {
    ...current,
    ...buildPlan(docs, goal),
    goalText: goal.text,
    updatedAt: now(),
  };
  await savePlans(
    ownerId,
    plans.map((p) => (p.planId === planId ? plan : p))
  );
  return ok({ plan: withProgress(plan, docs), stale: false });
}

async function progress(
  event: APIGatewayProxyEvent,
  planId: string
): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const body = parseBody(event, planProgressSchema);
  if ('error' in body) return body.error;
  const ownerId = auth.ctx.sub;

  const plans = await loadPlans(ownerId);
  const plan = plans.find((p) => p.planId === planId);
  if (!plan) return notFound('Plan');
  // Only documents of this plan can be ticked: no arbitrary ids in the item.
  if (!plan.items.some((i) => i.documentId === body.data.documentId)) {
    return badRequest('That document is not part of this plan');
  }

  const done = new Set(plan.done);
  if (body.data.done) done.add(body.data.documentId);
  else done.delete(body.data.documentId);
  plan.done = [...done];
  plan.updatedAt = now();
  await savePlans(ownerId, plans);
  return ok({ done: plan.done });
}

async function remove(event: APIGatewayProxyEvent, planId: string): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const plans = await loadPlans(auth.ctx.sub);
  if (!plans.some((p) => p.planId === planId)) return notFound('Plan');
  await savePlans(
    auth.ctx.sub,
    plans.filter((p) => p.planId !== planId)
  );
  return noContent();
}
