import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Sparkles, Star } from 'lucide-react';
import {
  FAVORITES_LABEL,
  RECOMMENDATION_LABEL,
  summarizeAttention,
  type KnowledgeDocument,
} from '@app/shared';
import { useAuth } from '../../context/AuthContext';
import DocumentRow from '../../components/DocumentRow';
import { fetchAllDocuments } from '../../lib/documents';
import { useDocumentActions } from '../../lib/useDocumentActions';

function byPriority(a: KnowledgeDocument, b: KnowledgeDocument): number {
  return (b.scores?.mkv ?? -1) - (a.scores?.mkv ?? -1);
}

export default function FocusPage() {
  useAuth();
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const result = await fetchAllDocuments();
      setDocuments(result.documents);
    } catch (err) {
      setLoadError((err as Error).message || 'Failed to load your recommendations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const actions = useDocumentActions(setDocuments, load);

  const candidates = useMemo(
    () =>
      documents
        .filter(
          (doc) =>
            !doc.archived &&
            !doc.degraded &&
            !doc.knowledgeSignal &&
            (doc.recommendationState === 'READ' || doc.recommendationState === 'SKIM')
        )
        .sort(byPriority),
    [documents]
  );

  const [top, ...rest] = candidates;
  const alsoWorthALook = rest.slice(0, 4);
  const attention = useMemo(() => {
    const active = documents.filter((doc) => !doc.archived && !doc.degraded);
    return summarizeAttention({
      READ: active.filter((doc) => doc.recommendationState === 'READ').length,
      SKIM: active.filter((doc) => doc.recommendationState === 'SKIM').length,
      SKIP: active.filter((doc) => doc.recommendationState === 'SKIP').length,
      total: active.length,
    });
  }, [documents]);
  const favoriteCount = documents.filter((doc) => doc.starred && !doc.archived).length;

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading your recommendations">
        <div className="h-8 w-2/3 animate-pulse rounded bg-gray-100" />
        <div className="h-56 animate-pulse rounded-xl bg-gray-100" />
        <div className="h-28 animate-pulse rounded-xl bg-gray-100" />
      </div>
    );
  }

  if (loadError || actions.error) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4">
        <p className="text-sm text-red-700">{loadError || actions.error}</p>
        <button
          onClick={() => void load()}
          className="mt-3 rounded bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
        >
          Retry
        </button>
      </div>
    );
  }

  if (documents.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center">
        <Sparkles className="mx-auto h-8 w-8 text-indigo-500" />
        <h1 className="mt-3 text-lg font-semibold text-gray-900">What deserves your attention?</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-gray-500">
          Paste the links piling up in your tabs. Read Worthy will separate the few worth your time
          from the rest.
        </p>
        <Link
          to="/app/add"
          className="mt-4 inline-flex items-center gap-2 rounded bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          Add your first links <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">What deserves your attention</h1>
          <p className="text-sm text-gray-500">
            Start with one recommendation. Everything else can wait.
          </p>
        </div>
        <Link
          to="/app/favorites"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 hover:text-amber-800"
        >
          <Star className="h-4 w-4" /> {FAVORITES_LABEL}
          {favoriteCount > 0 ? ` (${favoriteCount})` : ''}
        </Link>
      </div>

      {top ? (
        <section aria-labelledby="start-here">
          <div className="mb-2 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-600" />
            <h2
              id="start-here"
              className="text-sm font-semibold uppercase tracking-wide text-indigo-700"
            >
              Start here
            </h2>
            <span className="text-xs text-gray-400">
              {RECOMMENDATION_LABEL[top.recommendationState ?? 'READ']} · Priority{' '}
              {top.scores?.mkv ?? '—'}
            </span>
          </div>
          <DocumentRow
            doc={top}
            busy={actions.busyId === top.documentId}
            fullText
            onToggleFavorite={() => void actions.toggleFavorite(top)}
            onToggleArchive={() => void actions.toggleArchive(top)}
            onReanalyze={() => void actions.reanalyze(top)}
            onDelete={() => void actions.remove(top)}
          />
        </section>
      ) : (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
          <h2 className="mt-2 text-base font-semibold text-emerald-900">
            Nothing needs your attention right now
          </h2>
          <p className="mt-1 text-sm text-emerald-800">
            You have no pending Read or Skim recommendations. Your library is still available if you
            want to review or re-analyze something.
          </p>
        </div>
      )}

      {alsoWorthALook.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-900">Also worth a look</h2>
          <ul className="space-y-2">
            {alsoWorthALook.map((doc) => (
              <li key={doc.documentId}>
                <DocumentRow
                  doc={doc}
                  busy={actions.busyId === doc.documentId}
                  onToggleFavorite={() => void actions.toggleFavorite(doc)}
                  onToggleArchive={() => void actions.toggleArchive(doc)}
                  onReanalyze={() => void actions.reanalyze(doc)}
                  onDelete={() => void actions.remove(doc)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {attention.total > 0 && (
        <section className="rounded-lg border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-gray-900">Filtered out, not hidden</h2>
          <p className="mt-1 text-sm text-gray-600">
            {attention.skip} link{attention.skip === 1 ? '' : 's'} to skip and {attention.skim} to
            skim. You do not need to review them to finish this triage.
          </p>
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <Link
              to="/app/library?state=SKIP"
              className="font-medium text-indigo-600 hover:underline"
            >
              Review skipped links
            </Link>
            <Link to="/app/library" className="font-medium text-gray-600 hover:underline">
              Open full library
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}

export { FocusPage };
