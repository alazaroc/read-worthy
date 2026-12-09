/**
 * Thin HTTP client for the deployed Read Worthy API.
 *
 * This client does NOT re-implement any scoring, extraction, or recommendation
 * logic — all of that lives in the deployed backend. It only:
 *   - POST /imports           submit URLs
 *   - GET  /documents         list recommendations (optional ?state=)
 *   - GET  /documents/{id}    fetch one document's full detail
 *   - PATCH /documents/{id}   archive / star / label one document
 *
 * `fetchImpl` is injectable so unit tests can exercise the client without a
 * network (the server passes the global `fetch`).
 */

export type FetchLike = typeof fetch;

/** Minimal shapes mirrored from `@app/shared` (kept local so this server runs standalone). */
export interface Scores {
  relevance: number;
  novelty: number;
  redundancy: number;
  freshness: number;
  mkv: number;
}

export interface KnowledgeDocument {
  documentId: string;
  rawUrl: string;
  canonicalUrl: string;
  status: string;
  recommendationState?: 'READ' | 'SKIM' | 'SKIP';
  scores?: Scores;
  explanation?: string;
  explanationUnavailable?: boolean;
  metadata?: { title?: string; sourceDomain?: string };
  extraction?: { summary?: string; topics?: string[] };
  archived?: boolean;
  starred?: boolean;
  userLabels?: string[];
  userFeedback?: 'up' | 'down';
  contentPreference?: 'more' | 'less';
  knowledgeSignal?: 'read' | 'known';
  readingMinutes?: number;
  createdAt?: string;
  [key: string]: unknown;
}

/** Fields PATCH /documents/{id} accepts (userLabels replaces the whole set). */
export interface DocumentPatch {
  archived?: boolean;
  starred?: boolean;
  userLabels?: string[];
  userFeedback?: 'up' | 'down' | null;
  contentPreference?: 'more' | 'less' | null;
  knowledgeSignal?: 'read' | 'known' | null;
}

export interface ImportResult {
  batchId: string;
  total: number;
  pending: number;
  rejected: Array<{ line: string; reason: string }>;
  blocked?: string[];
  duplicates?: number;
  [key: string]: unknown;
}

export interface LibraryResponse {
  documents: KnowledgeDocument[];
  counts: Record<string, number>;
  nextCursor?: string;
}

/** Shapes of the focus / topics / plans endpoints (kept local; see backend handlers). */
export interface LearningGoal {
  goalId: string;
  text: string;
  keywords: string[];
  lastUsedAt: string;
}
export interface FocusState {
  goals: LearningGoal[];
  activeGoalId: string | null;
  goal?: LearningGoal;
}
export interface ContextualItem {
  documentId: string;
  title: string;
  url: string;
  minutes: number | null;
  archived?: boolean;
  globalState: 'READ' | 'SKIM' | 'SKIP';
  globalPriority: number;
  contextualState: 'READ' | 'SKIM' | 'SKIP';
  contextualPriority: number;
  change: 'promoted' | 'demoted' | 'same';
  reason: string;
}
export interface GoalRecommendations {
  goal: LearningGoal;
  items: ContextualItem[];
  /** Links that cover only part of the goal. */
  partial?: ContextualItem[];
  excluded: Record<string, number>;
}
export interface TopicGroup {
  name: string;
  aliases: string[];
  documentIds: string[];
  counts: Record<'READ' | 'SKIM' | 'SKIP', number>;
  pending: number;
  pendingMinutes: number | null;
}
export interface PlanResponse {
  plan: {
    planId: string;
    goalId: string;
    goalText: string;
    items: unknown[];
    leftOut: unknown[];
    gaps: string[];
    done: string[];
    totalMinutes: number;
  };
  stale: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(status: number, body: string) {
    super(`API request failed (${status}): ${truncate(body, 500)}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export interface KizApiClientOptions {
  baseUrl: string;
  /** A function returning the current Cognito id token (sent as `Authorization`). */
  getIdToken: () => string;
  /**
   * Optional: obtain a FRESH id token when the current one is rejected (401).
   * Returns whether a renewal was actually possible. When omitted, or when it
   * reports `renewable: false`, a 401 is surfaced as an {@link ApiError} with a
   * readable hint instead of being retried.
   */
  renewToken?: () => Promise<{ renewed: boolean; renewable: boolean }>;
  fetchImpl?: FetchLike;
}

export class KizApiClient {
  private readonly baseUrl: string;
  private readonly getIdToken: () => string;
  private readonly renewToken?: () => Promise<{ renewed: boolean; renewable: boolean }>;
  private readonly fetchImpl: FetchLike;

  constructor(opts: KizApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.getIdToken = opts.getIdToken;
    this.renewToken = opts.renewToken;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** POST /imports — submit newline-joined URLs for analysis. */
  async submitUrls(urls: string[]): Promise<ImportResult> {
    const body = JSON.stringify({ urls: urls.join('\n') });
    return this.request<ImportResult>('POST', '/imports', body);
  }

  /** GET /documents[?state=&cursor=] — one page of the caller's documents. */
  async listDocuments(state?: 'READ' | 'SKIM' | 'SKIP', cursor?: string): Promise<LibraryResponse> {
    const params = new URLSearchParams();
    if (state) params.set('state', state);
    if (cursor) params.set('cursor', cursor);
    const qs = params.toString();
    return this.request<LibraryResponse>('GET', qs ? `/documents?${qs}` : '/documents');
  }

  /** PATCH /documents/{documentId} — archive, star or relabel one document. */
  async updateDocument(documentId: string, patch: DocumentPatch): Promise<KnowledgeDocument> {
    return this.request<KnowledgeDocument>(
      'PATCH',
      `/documents/${encodeURIComponent(documentId)}`,
      JSON.stringify(patch)
    );
  }

  /** GET /documents/{documentId} — fetch one document's full detail. */
  async getDocument(documentId: string): Promise<KnowledgeDocument> {
    return this.request<KnowledgeDocument>('GET', `/documents/${encodeURIComponent(documentId)}`);
  }

  /** GET /topics — topic groups with counts per recommendation. */
  async listTopics(): Promise<{ groups: TopicGroup[] }> {
    return this.request('GET', '/topics');
  }

  /** GET /focus — the user's learning goals and the active one. */
  async getFocus(): Promise<FocusState> {
    return this.request('GET', '/focus');
  }

  /** POST /focus/goals — create (or reuse) a goal and make it active. */
  async createGoal(text: string): Promise<FocusState> {
    return this.request('POST', '/focus/goals', JSON.stringify({ text }));
  }

  /** PUT /focus/active — switch goal, or null to return to general recommendations. */
  async setActiveGoal(goalId: string | null): Promise<FocusState> {
    return this.request('PUT', '/focus/active', JSON.stringify({ goalId }));
  }

  /** GET /focus/recommendations — contextual ranking for a goal. */
  async getContextualRecommendations(
    goalId: string,
    includeArchived = false
  ): Promise<GoalRecommendations> {
    const qs = `goalId=${encodeURIComponent(goalId)}${includeArchived ? '&includeArchived=true' : ''}`;
    return this.request('GET', `/focus/recommendations?${qs}`);
  }

  /** POST /plans — build and save a reading plan for a goal. */
  async createPlan(goalId: string): Promise<PlanResponse> {
    return this.request('POST', '/plans', JSON.stringify({ goalId }));
  }

  /** GET /export/markdown — notes (one per document, plus a plan index for a goal). */
  async exportMarkdown(options: {
    goalId?: string;
    topic?: string;
    includeArchived?: boolean;
  }): Promise<{ files: Array<{ path: string; content: string }> }> {
    const params = new URLSearchParams();
    if (options.goalId) params.set('goalId', options.goalId);
    if (options.topic) params.set('topic', options.topic);
    if (options.includeArchived) params.set('includeArchived', 'true');
    const qs = params.toString();
    return this.request('GET', qs ? `/export/markdown?${qs}` : '/export/markdown');
  }

  /** GET /plans/{planId}. */
  async getPlan(planId: string): Promise<PlanResponse> {
    return this.request('GET', `/plans/${encodeURIComponent(planId)}`);
  }

  /** GET /plans — saved plans (summaries). */
  async listPlans(): Promise<{
    plans: Array<{ planId: string; goalText: string; updatedAt: string }>;
  }> {
    return this.request('GET', '/plans');
  }

  private async request<T>(method: string, path: string, body?: string): Promise<T> {
    // First attempt with the current token. On a 401 (expired/invalid token),
    // renew ONCE and retry — this is what keeps a long-running MCP session
    // alive past the Cognito id-token's ~1h lifetime without a restart.
    let res = await this.send(method, path, body);

    if (res.status === 401 && this.renewToken) {
      const { renewable } = await this.renewToken();
      if (renewable) {
        res = await this.send(method, path, body);
      }
    }

    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401) {
        throw new ApiError(
          res.status,
          `${text}\nAuthentication failed. The Cognito id token is expired or invalid` +
            (this.renewToken
              ? ' and could not be renewed (id-token mode cannot refresh — use READ_WORTHY_EMAIL/READ_WORTHY_PASSWORD so the server can re-mint tokens).'
              : '. Provide fresh credentials (READ_WORTHY_EMAIL/READ_WORTHY_PASSWORD) so the server can renew automatically.')
        );
      }
      throw new ApiError(res.status, text);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** One raw HTTP attempt with the current token attached. */
  private async send(method: string, path: string, body?: string): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.getIdToken()}`,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return this.fetchImpl(`${this.baseUrl}${path}`, { method, headers, body });
  }
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
