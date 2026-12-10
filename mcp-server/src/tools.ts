/**
 * The Read Worthy MCP tools.
 *
 * Each tool is a thin wrapper over a single deployed API endpoint — this server
 * never scores or classifies anything itself. Input is validated with zod; the
 * schemas and handlers are exported so a unit test can assert the contract and
 * exercise the handlers against a mocked client (no network).
 */

import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DocumentPatch, KizApiClient, KnowledgeDocument } from './api.js';

export const RECOMMENDATION_STATES = ['READ', 'SKIM', 'SKIP'] as const;

const RECOMMENDATION_LABEL: Record<(typeof RECOMMENDATION_STATES)[number], string> = {
  READ: 'Read',
  SKIM: 'Skim',
  SKIP: 'Skip',
};

// ── Input schemas (also the source of truth for the tool contract) ───────────

export const submitUrlsInput = {
  urls: z
    .array(z.string().url('Each entry must be a valid URL'))
    .min(1, 'Provide at least one URL')
    .max(500, 'At most 500 URLs per submission'),
} as const;

export const listRecommendationsInput = {
  state: z
    .enum(RECOMMENDATION_STATES)
    .optional()
    .describe('Only documents with this recommendation. Omit for all.'),
  includeArchived: z
    .boolean()
    .optional()
    .describe('Also return archived documents (default false).'),
  cursor: z
    .string()
    .optional()
    .describe('The nextCursor of a previous call, to fetch the next page.'),
} as const;

const label = z.string().trim().min(1).max(40);

export const organizeDocumentInput = {
  documentId: z.string().min(1, 'documentId is required'),
  archived: z
    .boolean()
    .optional()
    .describe('true archives (hidden from the library, reversible), false unarchives.'),
  favorite: z
    .boolean()
    .optional()
    .describe('true adds to Favorites, false removes it. Preferred over `starred`.'),
  starred: z
    .boolean()
    .optional()
    .describe('Deprecated alias for `favorite`; kept for backwards compatibility.'),
  contentPreference: z
    .enum(['more', 'less'])
    .nullable()
    .optional()
    .describe('Explicit ranking preference for future recommendations; null clears it.'),
  knowledgeSignal: z
    .enum(['read', 'known'])
    .nullable()
    .optional()
    .describe(
      'Explicit acquired knowledge: "read" = already read, "known" = I know this. Feeds MKV novelty; null clears it.'
    ),
  addLabels: z.array(label).max(10).optional().describe('Labels to add; existing ones are kept.'),
  removeLabels: z.array(label).max(10).optional().describe('Labels to remove.'),
} as const;

export const explainDocumentInput = {
  documentId: z.string().min(1, 'documentId is required'),
} as const;

export const listTopicsInput = {
  query: z
    .string()
    .trim()
    .max(60)
    .optional()
    .describe('Only topics whose name contains this text.'),
} as const;

export const setCurrentFocusInput = {
  goal: z
    .string()
    .trim()
    .min(2)
    .max(200)
    .nullable()
    .describe(
      'What the user wants to learn now, e.g. "Anthropic certifications". null returns to general recommendations.'
    ),
} as const;

export const contextualRecommendationsInput = {
  goal: z
    .string()
    .trim()
    .min(2)
    .max(200)
    .optional()
    .describe(
      'Learning goal. Omit to use the active one. A new goal text becomes the active goal.'
    ),
  includeArchived: z
    .boolean()
    .optional()
    .describe('Also list archived links, flagged, for reference. They are never promoted.'),
} as const;

export const createReadingPlanInput = {
  goal: z
    .string()
    .trim()
    .min(2)
    .max(200)
    .optional()
    .describe('Learning goal to plan for. Omit to use the active goal.'),
} as const;

export const getReadingPlanInput = {
  planId: z
    .string()
    .min(1)
    .optional()
    .describe('Plan id. Omit for the most recently updated plan.'),
} as const;

export const exportMarkdownInput = {
  goal: z
    .string()
    .trim()
    .min(2)
    .max(200)
    .optional()
    .describe(
      'Export the links relevant to this goal (plus its reading plan index). Omit for all.'
    ),
  topic: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .optional()
    .describe('Export one topic instead of a goal.'),
  includeArchived: z.boolean().optional().describe('Also export archived links, flagged.'),
} as const;

export const exportMarkdownSchema = z.object(exportMarkdownInput);
export const listTopicsSchema = z.object(listTopicsInput);
export const setCurrentFocusSchema = z.object(setCurrentFocusInput);
export const contextualRecommendationsSchema = z.object(contextualRecommendationsInput);
export const createReadingPlanSchema = z.object(createReadingPlanInput);
export const getReadingPlanSchema = z.object(getReadingPlanInput);

export const submitUrlsSchema = z.object(submitUrlsInput);
export const listRecommendationsSchema = z.object(listRecommendationsInput);
export const explainDocumentSchema = z.object(explainDocumentInput);
export const organizeDocumentSchema = z
  .object(organizeDocumentInput)
  .refine(
    (v) =>
      v.archived !== undefined ||
      v.favorite !== undefined ||
      v.starred !== undefined ||
      v.contentPreference !== undefined ||
      v.knowledgeSignal !== undefined ||
      (v.addLabels?.length ?? 0) > 0 ||
      (v.removeLabels?.length ?? 0) > 0,
    { message: 'Nothing to change: pass a field to update' }
  );

/** A text-only MCP tool result. */
export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

function text(obj: unknown): ToolResult {
  return {
    content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }],
  };
}

/** One compact line summarizing a document for `list_recommendations`. */
function summarizeDocument(doc: KnowledgeDocument): Record<string, unknown> {
  const title = doc.metadata?.title ?? doc.canonicalUrl ?? doc.rawUrl;
  return {
    documentId: doc.documentId,
    state: doc.recommendationState ?? null,
    priority: doc.scores?.mkv ?? null,
    mkv: doc.scores?.mkv ?? null,
    title,
    url: doc.canonicalUrl ?? doc.rawUrl,
    status: doc.status,
    summary: doc.extraction?.summary ?? null,
    topics: doc.extraction?.topics ?? [],
    starred: Boolean(doc.starred),
    favorite: Boolean(doc.starred),
    archived: Boolean(doc.archived),
    labels: doc.userLabels ?? [],
    contentPreference: doc.contentPreference ?? null,
    knowledgeSignal: doc.knowledgeSignal ?? null,
    verdictAccuracy: doc.userFeedback ?? null,
    readingMinutes: doc.readingMinutes ?? null,
    addedAt: doc.createdAt ?? null,
  };
}

const isRealDocument = (doc: KnowledgeDocument) => !doc.documentId.includes('#');

// ── Handlers (pure wrappers over the API client) ─────────────────────────────

export async function handleSubmitUrls(
  client: KizApiClient,
  args: z.infer<typeof submitUrlsSchema>
): Promise<ToolResult> {
  const result = await client.submitUrls(args.urls);
  return text({
    batchId: result.batchId,
    total: result.total,
    pending: result.pending,
    duplicates: result.duplicates ?? 0,
    blocked: result.blocked ?? [],
    rejected: result.rejected ?? [],
  });
}

export async function handleListRecommendations(
  client: KizApiClient,
  args: z.infer<typeof listRecommendationsSchema>
): Promise<ToolResult> {
  const library = await client.listDocuments(args.state, args.cursor);
  const documents = (library.documents ?? [])
    .filter(isRealDocument)
    .filter((d) => args.includeArchived || !d.archived);
  return text({
    counts: library.counts,
    documents: documents.map(summarizeDocument),
    nextCursor: library.nextCursor ?? null,
  });
}

export async function handleExplainDocument(
  client: KizApiClient,
  args: z.infer<typeof explainDocumentSchema>
): Promise<ToolResult> {
  const doc = await client.getDocument(args.documentId);
  return text({
    documentId: doc.documentId,
    state: doc.recommendationState ?? null,
    verdict: doc.recommendationState ? RECOMMENDATION_LABEL[doc.recommendationState] : null,
    scores: doc.scores ?? null,
    explanation: doc.explanationUnavailable
      ? 'Explanation unavailable for this document.'
      : (doc.explanation ?? null),
    title: doc.metadata?.title ?? null,
    url: doc.canonicalUrl ?? doc.rawUrl,
    status: doc.status,
  });
}

export async function handleListTopics(
  client: KizApiClient,
  args: z.infer<typeof listTopicsSchema>
): Promise<ToolResult> {
  const { groups } = await client.listTopics();
  const q = args.query?.toLowerCase();
  return text(
    groups
      .filter((g) => !q || [g.name, ...g.aliases].some((n) => n.toLowerCase().includes(q)))
      .map((g) => ({
        topic: g.name,
        alsoKnownAs: g.aliases,
        links: g.documentIds.length,
        read: g.counts.READ,
        skim: g.counts.SKIM,
        skip: g.counts.SKIP,
        minutesLeftToRead: g.pendingMinutes,
      }))
  );
}

/** Make `goal` the active goal (creating it if new) or clear it with null. */
async function resolveGoal(client: KizApiClient, goal?: string | null) {
  if (goal) {
    const state = await client.createGoal(goal);
    return state.goal ?? state.goals.find((g) => g.goalId === state.activeGoalId);
  }
  const state = await client.getFocus();
  return state.goals.find((g) => g.goalId === state.activeGoalId);
}

export async function handleSetCurrentFocus(
  client: KizApiClient,
  args: z.infer<typeof setCurrentFocusSchema>
): Promise<ToolResult> {
  if (args.goal === null) {
    await client.setActiveGoal(null);
    return text({
      activeGoal: null,
      note: 'Back to general recommendations. Your profile is unchanged.',
    });
  }
  const goal = await resolveGoal(client, args.goal);
  return text({ activeGoal: goal?.text ?? null, note: 'Your Knowledge Profile is unchanged.' });
}

export async function handleContextualRecommendations(
  client: KizApiClient,
  args: z.infer<typeof contextualRecommendationsSchema>
): Promise<ToolResult> {
  const goal = await resolveGoal(client, args.goal);
  if (!goal) return text('No active goal. Pass a goal or call set_current_focus first.');
  const result = await client.getContextualRecommendations(goal.goalId, args.includeArchived);
  const summarize = (i: (typeof result.items)[number]) => ({
    documentId: i.documentId,
    title: i.title,
    url: i.url,
    recommendationForGoal: i.contextualState,
    generalRecommendation: i.globalState,
    change: i.change,
    why: i.reason,
    minutes: i.minutes,
    archived: Boolean(i.archived),
  });
  return text({
    goal: goal.text,
    excluded: result.excluded,
    documents: result.items.map(summarize),
    partialMatches: (result.partial ?? []).map(summarize),
  });
}

export async function handleCreateReadingPlan(
  client: KizApiClient,
  args: z.infer<typeof createReadingPlanSchema>
): Promise<ToolResult> {
  const goal = await resolveGoal(client, args.goal);
  if (!goal) return text('No active goal. Pass a goal or call set_current_focus first.');
  const { plan } = await client.createPlan(goal.goalId);
  return text(plan);
}

export async function handleGetReadingPlan(
  client: KizApiClient,
  args: z.infer<typeof getReadingPlanSchema>
): Promise<ToolResult> {
  let planId = args.planId;
  if (!planId) {
    const { plans } = await client.listPlans();
    planId = [...plans].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.planId;
  }
  if (!planId) return text('No reading plans yet. Use create_reading_plan.');
  const { plan, stale } = await client.getPlan(planId);
  return text({ ...plan, stale });
}

export async function handleExportMarkdown(
  client: KizApiClient,
  args: z.infer<typeof exportMarkdownSchema>
): Promise<ToolResult> {
  const goal = args.goal ? await resolveGoal(client, args.goal) : undefined;
  const { files } = await client.exportMarkdown({
    goalId: goal?.goalId,
    topic: args.topic,
    includeArchived: args.includeArchived,
  });
  return text({
    note: 'Markdown notes ready to save into an Obsidian vault or Basic Memory. Read-only export.',
    files,
  });
}

/** Merge label additions/removals into the current set (the API replaces it whole). */
export function mergeLabels(
  current: string[],
  add: string[] = [],
  remove: string[] = []
): string[] {
  const removed = new Set(remove.map((l) => l.toLowerCase()));
  const out: string[] = [];
  for (const l of [...current, ...add]) {
    if (removed.has(l.toLowerCase())) continue;
    if (!out.some((o) => o.toLowerCase() === l.toLowerCase())) out.push(l);
  }
  return out;
}

export async function handleOrganizeDocument(
  client: KizApiClient,
  args: z.infer<typeof organizeDocumentSchema>
): Promise<ToolResult> {
  const patch: DocumentPatch = {};
  if (args.archived !== undefined) patch.archived = args.archived;
  if (args.favorite !== undefined) patch.starred = args.favorite;
  else if (args.starred !== undefined) patch.starred = args.starred;
  if (args.contentPreference !== undefined) patch.contentPreference = args.contentPreference;
  if (args.knowledgeSignal !== undefined) patch.knowledgeSignal = args.knowledgeSignal;
  if (args.addLabels?.length || args.removeLabels?.length) {
    const current = await client.getDocument(args.documentId);
    patch.userLabels = mergeLabels(current.userLabels ?? [], args.addLabels, args.removeLabels);
  }
  const doc = await client.updateDocument(args.documentId, patch);
  return text(summarizeDocument(doc));
}

/** Static metadata for every tool — reused by the server and by tests. */
export const TOOL_DEFINITIONS = [
  {
    name: 'submit_urls',
    title: 'Submit URLs to Read Worthy',
    description:
      "Send one or more URLs to the user's Read Worthy for analysis. " +
      'Maps to POST /imports. Returns the created batch summary (batchId, pending, ' +
      'total, duplicates, blocked, rejected). Analysis is asynchronous.',
    inputSchema: submitUrlsInput,
    schema: submitUrlsSchema,
    handler: handleSubmitUrls,
  },
  {
    name: 'list_recommendations',
    title: 'List Read Worthy recommendations',
    description:
      'List one page (up to 100) of documents with their recommendation state ' +
      '(READ/SKIM/SKIP, shown as Read/Skim/Skip), Priority score, title/url, a short summary, ' +
      'topics, favorite/archived flags, knowledge signal, content preference and labels. ' +
      'Archived documents are left out unless includeArchived is true. When nextCursor is not ' +
      'null, call again with it to get the rest. Maps to GET /documents.',
    inputSchema: listRecommendationsInput,
    schema: listRecommendationsSchema,
    handler: handleListRecommendations,
  },
  {
    name: 'explain_document',
    title: 'Explain a Read Worthy document',
    description:
      'Fetch the full recommendation for one document: the written LLM explanation, ' +
      'the scores, and the state. Maps to GET /documents/{documentId}.',
    inputSchema: explainDocumentInput,
    schema: explainDocumentSchema,
    handler: handleExplainDocument,
  },
  {
    name: 'organize_document',
    title: 'Archive, favorite or label a Read Worthy document',
    description:
      'Change how one document is organized: archive or unarchive it (reversible, never ' +
      'deletes), add/remove it from Favorites, set an explicit content preference ' +
      '(more/less like this) or acquired-knowledge signal (read/known), and add or remove ' +
      'labels. Verdict-accuracy feedback is separate and is not a ranking signal. Before ' +
      'archiving several documents, show the user the list and get their confirmation: a ' +
      'SKIP verdict alone is not a reason to archive. Maps to PATCH /documents/{documentId}. ' +
      'Returns the updated document.',
    inputSchema: organizeDocumentInput,
    schema: organizeDocumentSchema,
    handler: handleOrganizeDocument,
  },
  {
    name: 'list_topics',
    title: 'List Read Worthy topics',
    description:
      'List the topics detected across the library with link counts per recommendation ' +
      '(Read/Skim/Skip) and estimated minutes left to read. Maps to GET /topics.',
    inputSchema: listTopicsInput,
    schema: listTopicsSchema,
    handler: handleListTopics,
  },
  {
    name: 'set_current_focus',
    title: 'Set the current learning goal',
    description:
      'Set what the user wants to learn now (a temporary goal), or null to go back to general ' +
      'recommendations. It never edits the permanent Knowledge Profile. Maps to POST /focus/goals and PUT /focus/active.',
    inputSchema: setCurrentFocusInput,
    schema: setCurrentFocusSchema,
    handler: handleSetCurrentFocus,
  },
  {
    name: 'get_contextual_recommendations',
    title: 'Recommendations for the current goal',
    description:
      'Re-rank the saved links for a learning goal: includes links that are Skip in the general ' +
      'ranking but matter for this goal, with the reason. Links that cover only part of a goal with several words are listed apart as partialMatches. Archived and already-read/known links are ' +
      'left out (archived ones are listed, flagged, with includeArchived). Maps to GET /focus/recommendations.',
    inputSchema: contextualRecommendationsInput,
    schema: contextualRecommendationsSchema,
    handler: handleContextualRecommendations,
  },
  {
    name: 'create_reading_plan',
    title: 'Create a reading plan',
    description:
      "Build and save an ordered reading plan for a goal from the user's own saved links: " +
      'introductory before advanced, redundant links left out, inferred gaps, minutes per item. ' +
      'No official syllabus is assumed. Maps to POST /plans.',
    inputSchema: createReadingPlanInput,
    schema: createReadingPlanSchema,
    handler: handleCreateReadingPlan,
  },
  {
    name: 'get_reading_plan',
    title: 'Get a reading plan',
    description:
      'Fetch a saved reading plan with progress and whether it is stale (library or goal changed). ' +
      'Omit planId for the latest. Maps to GET /plans/{planId}.',
    inputSchema: getReadingPlanInput,
    schema: getReadingPlanSchema,
    handler: handleGetReadingPlan,
  },
  {
    name: 'export_markdown',
    title: 'Export links as Markdown notes',
    description:
      'Export saved links as Markdown notes with frontmatter (source, topics, labels, difficulty, ' +
      'recommendation, goals, knowledge state) plus summary, concepts and the written reason, for ' +
      'Obsidian or Basic Memory. Optionally for one goal or topic. Archived links are skipped unless ' +
      'includeArchived. Maps to GET /export/markdown.',
    inputSchema: exportMarkdownInput,
    schema: exportMarkdownSchema,
    handler: handleExportMarkdown,
  },
] as const;

export type ToolName = (typeof TOOL_DEFINITIONS)[number]['name'];

/**
 * Tools that only read. Clients such as ChatGPT ask for confirmation on any tool not marked
 * read-only. `get_contextual_recommendations` is left out on purpose: giving it a new goal
 * makes that goal the active one.
 */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'list_recommendations',
  'explain_document',
  'list_topics',
  'get_reading_plan',
  'export_markdown',
]);

/** Wrap a handler so any thrown error becomes a readable MCP tool error. */
function safe<A>(fn: (client: KizApiClient, args: A) => Promise<ToolResult>, client: KizApiClient) {
  return async (args: A): Promise<ToolResult> => {
    try {
      return await fn(client, args);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
    }
  };
}

/** Register all the tools on an McpServer bound to the given API client. */
export function registerTools(server: McpServer, client: KizApiClient): void {
  for (const def of TOOL_DEFINITIONS) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.inputSchema,
        annotations: {
          readOnlyHint: READ_ONLY_TOOLS.has(def.name),
          // Nothing deletes: archiving and labels are reversible.
          destructiveHint: false,
          // Only submit_urls reaches outside the user's own data (the backend fetches the pages).
          openWorldHint: def.name === 'submit_urls',
        },
      },
      // The SDK validates args against inputSchema before calling us; the cast
      // keeps the shared handler signatures while satisfying each tool's shape.
      safe(def.handler as never, client) as never
    );
  }
}
