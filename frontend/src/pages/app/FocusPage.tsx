import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Compass, Sparkles, Star } from 'lucide-react';
import {
  FAVORITES_LABEL,
  RECOMMENDATION_LABEL,
  summarizeAttention,
  type ContextualItem,
  type FocusState,
  type KnowledgeDocument,
} from '@app/shared';
import { useAuth } from '../../context/AuthContext';
import DocumentRow from '../../components/DocumentRow';
import FocusGoalBar from '../../components/FocusGoalBar';
import { fetchAllDocuments } from '../../lib/documents';
import { useDocumentActions } from '../../lib/useDocumentActions';
import {
  createGoal,
  deleteGoal,
  editGoal,
  fetchFocus,
  fetchGoalRecommendations,
  setActiveGoal,
  type GoalRecommendations,
} from '../../lib/focus';
import { createPlan } from '../../lib/plans';

const NO_FOCUS: FocusState = { goals: [], activeGoalId: null };
const MAX_ALSO_WORTH_A_LOOK = 4;
const MAX_PARTIAL_MATCHES = 8;

interface RankedDocument {
  doc: KnowledgeDocument;
  contextual?: ContextualItem;
}

function byPriority(a: KnowledgeDocument, b: KnowledgeDocument): number {
  return (b.scores?.mkv ?? -1) - (a.scores?.mkv ?? -1);
}

function contextualProp(item?: ContextualItem) {
  return item && { state: item.contextualState, reason: item.reason, change: item.change };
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

  const navigate = useNavigate();
  const actions = useDocumentActions(setDocuments, load);

  const [focus, setFocus] = useState<FocusState>(NO_FOCUS);
  const [focusBusy, setFocusBusy] = useState(false);
  const [focusError, setFocusError] = useState('');
  const [focusUnavailable, setFocusUnavailable] = useState(false);
  const [goalRecs, setGoalRecs] = useState<GoalRecommendations | null>(null);

  useEffect(() => {
    // The focus is optional: if it cannot be read, For you works as before.
    fetchFocus()
      .then(setFocus)
      .catch(() => {
        // Typically a server that does not have the focus API yet.
        setFocus(NO_FOCUS);
        setFocusUnavailable(true);
      });
  }, []);

  useEffect(() => {
    if (!focus.activeGoalId) {
      setGoalRecs(null);
      return;
    }
    let cancelled = false;
    fetchGoalRecommendations(focus.activeGoalId)
      .then((recs) => !cancelled && setGoalRecs(recs))
      .catch((err: Error) => {
        if (cancelled) return;
        setGoalRecs(null);
        setFocusError(err.message || 'Could not load recommendations for this goal.');
      });
    return () => {
      cancelled = true;
    };
  }, [focus.activeGoalId, focus.goals]);

  const runFocus = async (action: () => Promise<FocusState | void>) => {
    setFocusBusy(true);
    setFocusError('');
    try {
      const next = await action();
      setFocus(next ?? (await fetchFocus()));
    } catch (err) {
      setFocusError((err as Error).message || 'Could not update your focus.');
    } finally {
      setFocusBusy(false);
    }
  };

  const activeGoal = focus.goals.find((goal) => goal.goalId === focus.activeGoalId) ?? null;
  const goalLoading = Boolean(activeGoal) && !goalRecs;

  const candidates: RankedDocument[] = useMemo(() => {
    if (activeGoal && goalRecs) {
      const byId = new Map(documents.map((doc) => [doc.documentId, doc]));
      return goalRecs.items
        .filter((item) => item.contextualState !== 'SKIP')
        .flatMap((item) => {
          const doc = byId.get(item.documentId);
          return doc && !doc.archived && !doc.knowledgeSignal ? [{ doc, contextual: item }] : [];
        });
    }
    return documents
      .filter(
        (doc) =>
          !doc.archived &&
          !doc.degraded &&
          !doc.knowledgeSignal &&
          (doc.recommendationState === 'READ' || doc.recommendationState === 'SKIM')
      )
      .sort(byPriority)
      .map((doc) => ({ doc }));
  }, [documents, activeGoal, goalRecs]);

  const [topEntry, ...rest] = candidates;
  const top = topEntry?.doc;
  const alsoWorthALook = rest.slice(0, MAX_ALSO_WORTH_A_LOOK);
  const partialMatches: RankedDocument[] = useMemo(() => {
    if (!activeGoal || !goalRecs) return [];
    const byId = new Map(documents.map((doc) => [doc.documentId, doc]));
    return (goalRecs.partial ?? [])
      .filter((item) => item.contextualState !== 'SKIP')
      .flatMap((item) => {
        const doc = byId.get(item.documentId);
        return doc && !doc.archived && !doc.knowledgeSignal ? [{ doc, contextual: item }] : [];
      })
      .slice(0, MAX_PARTIAL_MATCHES);
  }, [documents, activeGoal, goalRecs]);
  const promotedCount = goalRecs?.items.filter((item) => item.change === 'promoted').length ?? 0;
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
          to="/app/topics"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-800"
        >
          <Compass className="h-4 w-4" /> Explore topics
        </Link>
        <Link
          to="/app/favorites"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 hover:text-amber-800"
        >
          <Star className="h-4 w-4" /> {FAVORITES_LABEL}
          {favoriteCount > 0 ? ` (${favoriteCount})` : ''}
        </Link>
      </div>

      <FocusGoalBar
        focus={focus}
        busy={focusBusy}
        unavailable={focusUnavailable}
        error={focusError}
        onCreate={(text) => runFocus(() => createGoal(text))}
        onSelect={(goalId) => runFocus(() => setActiveGoal(goalId))}
        onEdit={(goalId, text) => runFocus(() => editGoal(goalId, text))}
        onPlan={(goalId) =>
          runFocus(async () => {
            const { plan } = await createPlan(goalId);
            navigate(`/app/plans/${plan.planId}`);
          })
        }
        onDelete={(goalId) => runFocus(() => deleteGoal(goalId).then(() => undefined))}
      />

      {goalLoading && <div className="h-32 animate-pulse rounded-xl bg-gray-100" />}

      {!goalLoading && top ? (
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
              {
                RECOMMENDATION_LABEL[
                  topEntry.contextual?.contextualState ?? top.recommendationState ?? 'READ'
                ]
              }
              {activeGoal ? ' for your goal' : ''}
            </span>
          </div>
          <DocumentRow
            doc={top}
            contextual={contextualProp(topEntry.contextual)}
            busy={actions.busyId === top.documentId}
            fullText
            onToggleFavorite={() => void actions.toggleFavorite(top)}
            onToggleArchive={() => void actions.toggleArchive(top)}
            onKnowledge={(signal) => void actions.toggleKnowledge(top, signal)}
            onReanalyze={() => void actions.reanalyze(top)}
            onDelete={() => void actions.remove(top)}
          />
        </section>
      ) : goalLoading ? null : activeGoal ? (
        <div className="rounded-xl border border-gray-200 bg-white p-6 text-center">
          <h2 className="text-base font-semibold text-gray-900">
            Nothing in your library matches &ldquo;{activeGoal.text}&rdquo; yet
          </h2>
          <p className="mt-1 text-sm text-gray-600">
            Add links about it, or try different words. Archived and already-known links are never
            brought back for a goal.
          </p>
          <Link to="/app/add" className="mt-3 inline-block text-sm font-medium text-indigo-600">
            Add links
          </Link>
        </div>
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
            {alsoWorthALook.map(({ doc, contextual }) => (
              <li key={doc.documentId}>
                <DocumentRow
                  doc={doc}
                  contextual={contextualProp(contextual)}
                  busy={actions.busyId === doc.documentId}
                  onToggleFavorite={() => void actions.toggleFavorite(doc)}
                  onToggleArchive={() => void actions.toggleArchive(doc)}
                  onKnowledge={(signal) => void actions.toggleKnowledge(doc, signal)}
                  onReanalyze={() => void actions.reanalyze(doc)}
                  onDelete={() => void actions.remove(doc)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {partialMatches.length > 0 && (
        <details className="rounded-lg border border-gray-200 bg-white p-3">
          <summary className="cursor-pointer text-sm font-medium text-gray-800">
            Partial matches ({partialMatches.length})
            <span className="ml-1 font-normal text-gray-500">
              cover only part of &ldquo;{activeGoal?.text}&rdquo;
            </span>
          </summary>
          <ul className="mt-3 space-y-2">
            {partialMatches.map(({ doc, contextual }) => (
              <li key={doc.documentId}>
                <DocumentRow
                  doc={doc}
                  contextual={contextualProp(contextual)}
                  busy={actions.busyId === doc.documentId}
                  onToggleFavorite={() => void actions.toggleFavorite(doc)}
                  onToggleArchive={() => void actions.toggleArchive(doc)}
                  onKnowledge={(signal) => void actions.toggleKnowledge(doc, signal)}
                  onReanalyze={() => void actions.reanalyze(doc)}
                  onDelete={() => void actions.remove(doc)}
                />
              </li>
            ))}
          </ul>
        </details>
      )}

      {activeGoal && promotedCount > 0 && (
        <p className="text-xs text-gray-500">
          {promotedCount} link{promotedCount === 1 ? ' was' : 's were'} ranked lower in your general
          ranking but matter for this goal. Nothing in your profile or general scores changed.
        </p>
      )}

      <details className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">
        <summary className="cursor-pointer font-medium text-gray-900">
          How does For you work?
        </summary>
        <div className="mt-2 space-y-2">
          <p>
            <strong>General ranking.</strong> Each link is scored against your profile: how much it
            matches your interests, how much of it is new to you, and how much you already know. The
            result is shown as high, medium or low priority.
          </p>
          <p>
            <strong>Your current goal.</strong> When you set what you want to learn now, links are
            re-ranked for that goal only. A link you would normally skip can become worth reading
            because it covers exactly what you are studying, and the card says why.
          </p>
          <p>
            Archived links and links you marked as read or known are never brought back. Opening a
            link does not count as reading it.
          </p>
        </div>
      </details>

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
