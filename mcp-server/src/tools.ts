/**
 * The four Read Worthy MCP tools.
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
] as const;

export type ToolName = (typeof TOOL_DEFINITIONS)[number]['name'];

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
      },
      // The SDK validates args against inputSchema before calling us; the cast
      // keeps the shared handler signatures while satisfying each tool's shape.
      safe(def.handler as never, client) as never
    );
  }
}
