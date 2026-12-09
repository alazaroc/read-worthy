import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  MAX_GOAL_KEYWORDS,
  MAX_LEARNING_GOALS,
  TABLE_NAMES,
  activeGoalSchema,
  goalTextSchema,
  recommendForGoal,
  type FocusState,
  type GoalDocument,
  type LearningGoal,
} from '@app/shared';
import { ddb } from '../lib/dynamo.js';
import { authenticate, parseBody } from '../lib/handler-utils.js';
import { bedrockExpandGoal } from '../lib/bedrock.js';
import { badRequest, created, noContent, notFound, ok, serverError } from '../lib/response.js';
import { newId, now } from '../lib/ids.js';

/**
 * Current focus (learning goals) + contextual recommendations.
 *
 * - GET    /focus                  → { goals, activeGoalId }
 * - POST   /focus/goals            → create (or reuse) a goal and make it active
 * - PATCH  /focus/goals/{goalId}   → edit the goal text
 * - DELETE /focus/goals/{goalId}
 * - PUT    /focus/active           → { goalId | null } switch goal / back to general
 * - GET    /focus/recommendations  → contextual ranking for ?goalId= (default: active)
 *
 * Goals live in ONE item of the users table (`userId = FOCUS#<sub>`), never in
 * the profile: switching goals does not touch the permanent Knowledge Profile or
 * any stored document score. Bedrock is called once per created/edited goal to
 * expand keywords (best effort); recommendations are deterministic.
 */

const focusKey = (ownerId: string) => `FOCUS#${ownerId}`;

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const method = event.httpMethod;
    const path = (event.resource ?? event.path ?? '').replace(/\/$/, '');
    const goalId = event.pathParameters?.goalId;

    if (method === 'GET' && path.endsWith('/focus/recommendations')) return await recommend(event);
    if (method === 'PUT' && path.endsWith('/focus/active')) return await setActive(event);
    if (method === 'POST' && path.endsWith('/focus/goals')) return await createGoal(event);
    if (method === 'PATCH' && goalId) return await editGoal(event, goalId);
    if (method === 'DELETE' && goalId) return await deleteGoal(event, goalId);
    if (method === 'GET' && path.endsWith('/focus')) return await getFocus(event);

    return badRequest('Unrecognized route');
  } catch (err) {
    return serverError(err);
  }
};

async function loadState(ownerId: string): Promise<FocusState> {
  const r = await ddb.send(
    new GetCommand({ TableName: TABLE_NAMES.USERS, Key: { userId: focusKey(ownerId) } })
  );
  const item = r.Item as Partial<FocusState> | undefined;
  return { goals: item?.goals ?? [], activeGoalId: item?.activeGoalId ?? null };
}

async function saveState(ownerId: string, state: FocusState): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: TABLE_NAMES.USERS,
      Item: { userId: focusKey(ownerId), ...state, updatedAt: now() },
    })
  );
}

async function expandKeywords(text: string): Promise<string[]> {
  try {
    const keywords = await bedrockExpandGoal(text);
    return [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))].slice(
      0,
      MAX_GOAL_KEYWORDS
    );
  } catch (err) {
    console.warn(JSON.stringify({ stage: 'expand-goal-failed', error: String(err) }));
    return []; // the matcher still works from the goal's own words
  }
}

async function getFocus(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  return ok(await loadState(auth.ctx.sub));
}

async function createGoal(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const body = parseBody(event, goalTextSchema);
  if ('error' in body) return body.error;

  const ownerId = auth.ctx.sub;
  const state = await loadState(ownerId);
  const text = body.data.text;
  const timestamp = now();

  const existing = state.goals.find((g) => g.text.toLowerCase() === text.toLowerCase());
  if (existing) {
    existing.lastUsedAt = timestamp;
    state.activeGoalId = existing.goalId;
    await saveState(ownerId, state);
    return ok({ ...state, goal: existing });
  }
  if (state.goals.length >= MAX_LEARNING_GOALS) {
    return badRequest(`You can keep up to ${MAX_LEARNING_GOALS} goals. Delete one first.`);
  }

  const goal: LearningGoal = {
    goalId: newId(),
    text,
    keywords: await expandKeywords(text),
    createdAt: timestamp,
    updatedAt: timestamp,
    lastUsedAt: timestamp,
  };
  state.goals.push(goal);
  state.activeGoalId = goal.goalId;
  await saveState(ownerId, state);
  return created({ ...state, goal });
}

async function editGoal(
  event: APIGatewayProxyEvent,
  goalId: string
): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const body = parseBody(event, goalTextSchema);
  if ('error' in body) return body.error;

  const state = await loadState(auth.ctx.sub);
  const goal = state.goals.find((g) => g.goalId === goalId);
  if (!goal) return notFound('Goal');

  if (goal.text !== body.data.text) {
    goal.text = body.data.text;
    goal.keywords = await expandKeywords(goal.text);
    goal.updatedAt = now();
  }
  await saveState(auth.ctx.sub, state);
  return ok({ ...state, goal });
}

async function deleteGoal(
  event: APIGatewayProxyEvent,
  goalId: string
): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const state = await loadState(auth.ctx.sub);
  if (!state.goals.some((g) => g.goalId === goalId)) return notFound('Goal');

  state.goals = state.goals.filter((g) => g.goalId !== goalId);
  if (state.activeGoalId === goalId) state.activeGoalId = null;
  await saveState(auth.ctx.sub, state);
  return noContent();
}

async function setActive(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const body = parseBody(event, activeGoalSchema);
  if ('error' in body) return body.error;

  const state = await loadState(auth.ctx.sub);
  const goal = state.goals.find((g) => g.goalId === body.data.goalId);
  if (body.data.goalId !== null && !goal) return notFound('Goal');

  state.activeGoalId = body.data.goalId;
  if (goal) goal.lastUsedAt = now();
  await saveState(auth.ctx.sub, state);
  return ok(state);
}

async function loadOwnerDocuments(ownerId: string): Promise<GoalDocument[]> {
  const docs: GoalDocument[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: TABLE_NAMES.DOCUMENTS,
        IndexName: 'byOwner',
        KeyConditionExpression: 'ownerId = :o',
        ExpressionAttributeValues: { ':o': ownerId },
        ExclusiveStartKey: startKey,
      })
    );
    for (const item of (page.Items ?? []) as GoalDocument[]) {
      // Skip the COUNTS#/USAGE#/DEFERRED# aggregates that share the table.
      if (/^(COUNTS|USAGE|DEFERRED|FOCUS)#/.test(item.documentId)) continue;
      docs.push(item);
    }
    startKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey);
  return docs;
}

async function recommend(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const auth = await authenticate(event);
  if ('error' in auth) return auth.error;
  const ownerId = auth.ctx.sub;

  const state = await loadState(ownerId);
  const wanted = event.queryStringParameters?.goalId ?? state.activeGoalId;
  if (!wanted) return badRequest('No active goal');
  const goal = state.goals.find((g) => g.goalId === wanted);
  if (!goal) return notFound('Goal');

  const result = recommendForGoal(await loadOwnerDocuments(ownerId), goal);
  return ok({ goal, ...result });
}
