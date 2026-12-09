import type {
  KnowledgeDocument,
  KnowledgeSignal,
  LibraryResponse,
  RecommendationState,
} from '@app/shared';
import { api } from './api';

const MAX_PAGES = 50;

/** Fetch the complete library (or one state/batch) following the API cursor. */
export async function fetchAllDocuments(
  options: { state?: RecommendationState; batch?: string | null } = {}
): Promise<{ documents: KnowledgeDocument[]; counts: LibraryResponse['counts'] | null }> {
  const all: KnowledgeDocument[] = [];
  let cursor: string | undefined;
  let counts: LibraryResponse['counts'] | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams();
    if (options.state) params.set('state', options.state);
    if (options.batch) params.set('batch', options.batch);
    if (cursor) params.set('cursor', cursor);
    const qs = params.toString();
    const res = await api.get<LibraryResponse>(`/documents${qs ? `?${qs}` : ''}`);
    all.push(...res.documents);
    counts = res.counts;
    cursor = res.nextCursor;
    if (!cursor) break;
  }

  return { documents: all, counts };
}

export function patchDocument(
  documentId: string,
  patch: Partial<
    Pick<
      KnowledgeDocument,
      'archived' | 'starred' | 'userFeedback' | 'contentPreference' | 'userLabels'
    >
  > & { knowledgeSignal?: KnowledgeSignal | null; userTopics?: string[] | null }
): Promise<KnowledgeDocument> {
  return api.patch<KnowledgeDocument>(`/documents/${documentId}`, patch);
}

export function deleteDocument(documentId: string): Promise<void> {
  return api.delete(`/documents/${documentId}`);
}

export async function reanalyzeDocument(documentId: string): Promise<void> {
  await api.post(`/documents/${documentId}/reanalyze`, {});
  for (let i = 0; i < 12; i++) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      const fresh = await api.get<KnowledgeDocument>(`/documents/${documentId}`);
      if (fresh.status !== 'pending' && fresh.status !== 'processing') return;
    } catch {
      // Transient read errors are retried by the api client; keep polling.
    }
  }
}
