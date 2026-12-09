import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Clock, Download, ExternalLink, ListChecks, RefreshCw, Trash2 } from 'lucide-react';
import { sliceSession } from '@app/shared';
import {
  deletePlan,
  fetchGoalMarkdown,
  fetchPlan,
  refreshPlan,
  setPlanProgress,
  type PlanResponse,
} from '../../lib/plans';

const SESSION_OPTIONS = [15, 30, 60] as const;
const LEVEL_TONE = {
  intro: 'bg-sky-100 text-sky-800',
  core: 'bg-indigo-100 text-indigo-800',
  advanced: 'bg-purple-100 text-purple-800',
} as const;

export default function ReadingPlanPage() {
  const { planId = '' } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<PlanResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchPlan(planId));
    } catch (err) {
      setError((err as Error).message || 'Could not load this plan.');
    }
  }, [planId]);

  useEffect(() => {
    void load();
  }, [load]);

  const done = useMemo(() => new Set(data?.plan.done ?? []), [data]);
  const sessionIds = useMemo(
    () =>
      data && session
        ? new Set(sliceSession(data.plan.items, done, session).map((i) => i.documentId))
        : null,
    [data, done, session]
  );

  const toggle = async (documentId: string, value: boolean) => {
    if (!data) return;
    const previous = data;
    const nextDone = value
      ? [...data.plan.done, documentId]
      : data.plan.done.filter((id) => id !== documentId);
    setData({ ...data, plan: { ...data.plan, done: nextDone } });
    try {
      await setPlanProgress(planId, documentId, value);
    } catch (err) {
      setData(previous);
      setError((err as Error).message || 'Could not save your progress.');
    }
  };

  const refresh = async () => {
    setBusy(true);
    try {
      setData(await refreshPlan(planId));
    } catch (err) {
      setError((err as Error).message || 'Could not update the plan.');
    } finally {
      setBusy(false);
    }
  };

  const exportMarkdown = async () => {
    if (!data) return;
    setBusy(true);
    try {
      const { files } = await fetchGoalMarkdown(data.plan.goalId);
      // One file for the browser: each note under its vault path as a heading comment.
      const content = files.map((f) => `<!-- ${f.path} -->\n${f.content}`).join('\n\n');
      const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${data.plan.goalText.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError((err as Error).message || 'Could not export.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Delete this reading plan? Your links are not affected.')) return;
    await deletePlan(planId);
    navigate('/app');
  };

  if (error && !data)
    return <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (!data) return <div className="h-40 animate-pulse rounded-xl bg-gray-100" aria-busy="true" />;

  const { plan, stale } = data;
  const doneCount = plan.items.filter((i) => done.has(i.documentId)).length;
  const remaining = plan.items
    .filter((i) => !done.has(i.documentId))
    .reduce((sum, i) => sum + (i.minutes ?? 5), 0);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">
          <ListChecks className="h-5 w-5 text-indigo-600" /> Reading plan: {plan.goalText}
        </h1>
        <p className="text-sm text-gray-500">
          {doneCount} of {plan.items.length} done · about {remaining} min left. Only your saved
          links are used; the order is inferred from difficulty and relevance, not from an official
          syllabus.
        </p>
      </div>

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {stale && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span>Your library or goal changed since this plan was made.</span>
          <button
            type="button"
            disabled={busy || data.goalDeleted}
            onClick={() => void refresh()}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded bg-amber-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" /> Update plan
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-500">I have</span>
        {SESSION_OPTIONS.map((minutes) => (
          <button
            key={minutes}
            type="button"
            aria-pressed={session === minutes}
            onClick={() => setSession(session === minutes ? null : minutes)}
            className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium ${
              session === minutes
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-gray-300 bg-white text-gray-700'
            }`}
          >
            {minutes} min
          </button>
        ))}
      </div>

      {plan.items.length === 0 ? (
        <p className="text-sm text-gray-600">No saved link matches this goal yet.</p>
      ) : (
        <ol className="space-y-2">
          {plan.items.map((item) => {
            const isDone = done.has(item.documentId);
            const dim = sessionIds ? !sessionIds.has(item.documentId) : false;
            return (
              <li
                key={item.documentId}
                className={`rounded-lg border bg-white p-3 ${sessionIds?.has(item.documentId) ? 'border-indigo-400' : 'border-gray-200'} ${dim || isDone ? 'opacity-60' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={isDone}
                    onChange={(event) => void toggle(item.documentId, event.target.checked)}
                    aria-label={`Mark "${item.title}" as done`}
                    className="mt-1 h-4 w-4 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-gray-400">{item.position}</span>
                      <Link
                        to={`/app/library/${item.documentId}`}
                        className={`font-semibold text-gray-900 hover:text-indigo-700 ${isDone ? 'line-through' : ''}`}
                      >
                        {item.title}
                      </Link>
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded px-1.5 py-0.5 font-medium ${LEVEL_TONE[item.level]}`}
                      >
                        {item.level}
                      </span>
                      <span className="font-medium text-gray-600">
                        {item.action === 'READ' ? 'Read' : 'Skim'}
                      </span>
                      {item.minutes !== null && (
                        <span className="inline-flex items-center gap-0.5 text-gray-400">
                          <Clock className="h-3 w-3" /> {item.minutes} min
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-sm text-gray-600">{item.reason}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Open link"
                    onClick={() => window.open(item.url, '_blank', 'noopener,noreferrer')}
                    className="shrink-0 cursor-pointer rounded p-1.5 text-gray-500 hover:bg-gray-100"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {plan.gaps.length > 0 && (
        <section className="rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
          <h2 className="font-semibold text-gray-900">What seems to be missing (inferred)</h2>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {plan.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </section>
      )}

      {plan.leftOut.length > 0 && (
        <details className="rounded-lg border border-gray-200 bg-white p-3 text-sm">
          <summary className="cursor-pointer font-medium text-gray-900">
            Left out ({plan.leftOut.length})
          </summary>
          <ul className="mt-2 space-y-1.5">
            {plan.leftOut.map((item) => (
              <li key={item.documentId}>
                <Link
                  to={`/app/library/${item.documentId}`}
                  className="font-medium text-gray-800 hover:text-indigo-700"
                >
                  {item.title}
                </Link>
                <span className="block text-xs text-gray-500">{item.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {(plan.excluded.archived > 0 || plan.excluded.knownOrRead > 0) && (
        <p className="text-xs text-gray-500">
          Not included on purpose: {plan.excluded.knownOrRead} already read or known,{' '}
          {plan.excluded.archived} archived.
        </p>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={() => void exportMarkdown()}
        className="mr-4 inline-flex cursor-pointer items-center gap-1 text-xs text-gray-600 hover:underline"
      >
        <Download className="h-3.5 w-3.5" /> Export Markdown
      </button>
      <button
        type="button"
        onClick={() => void remove()}
        className="inline-flex cursor-pointer items-center gap-1 text-xs text-red-600 hover:underline"
      >
        <Trash2 className="h-3.5 w-3.5" /> Delete plan
      </button>
    </div>
  );
}
