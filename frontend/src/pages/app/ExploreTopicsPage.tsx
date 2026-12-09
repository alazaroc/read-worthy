import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Clock,
  Compass,
  Merge,
  Pencil,
  Scissors,
  Sparkles,
  Target,
} from 'lucide-react';
import {
  RECOMMENDATION_LABEL,
  topicKey,
  type KnowledgeDocument,
  type TopicGroup,
} from '@app/shared';
import { fetchAllDocuments } from '../../lib/documents';
import { createGoal } from '../../lib/focus';
import { createPlan } from '../../lib/plans';
import {
  fetchTopics,
  proposeTopicThemes,
  saveTopicAliases,
  type TopicProposal,
} from '../../lib/topics';

// With this many topics (or this share of single-link ones) offer to organize them.
const MANY_TOPICS = 25;

const STATE_TONE = {
  READ: 'bg-emerald-100 text-emerald-800',
  SKIM: 'bg-amber-100 text-amber-800',
  SKIP: 'bg-slate-200 text-slate-600',
} as const;

function formatMinutes(minutes: number | null): string {
  if (minutes === null) return '';
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

export default function ExploreTopicsPage() {
  const navigate = useNavigate();
  const [groups, setGroups] = useState<TopicGroup[]>([]);
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [docs, setDocs] = useState<Map<string, KnowledgeDocument>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [proposal, setProposal] = useState<TopicProposal | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [topics, library] = await Promise.all([fetchTopics(), fetchAllDocuments()]);
      setGroups(topics.groups);
      setAliases(topics.aliases);
      setDocs(new Map(library.documents.map((d) => [d.documentId, d])));
    } catch (err) {
      setError((err as Error).message || 'Could not load your topics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? groups.filter((g) => [g.name, ...g.aliases].some((n) => n.toLowerCase().includes(q)))
      : groups;
  }, [groups, search]);

  const { frequent, singles } = useMemo(
    () => ({
      frequent: visible.filter((g) => g.documentIds.length >= 2),
      singles: visible.filter((g) => g.documentIds.length < 2),
    }),
    [visible]
  );
  const crowded =
    groups.length > MANY_TOPICS &&
    groups.filter((g) => g.documentIds.length < 2).length > groups.length / 2;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError((err as Error).message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const merge = () =>
    run(async () => {
      const chosen = groups.filter((g) => selected.has(g.id));
      const name = window.prompt('Name for the merged topic', chosen[0]?.name)?.trim();
      if (!name) return;
      const chosenNames = new Set(chosen.map((g) => g.name));
      const next: Record<string, string> = {};
      for (const [key, target] of Object.entries(aliases)) {
        next[key] = chosenNames.has(target) ? name : target;
      }
      for (const g of chosen)
        for (const spelling of [g.name, ...g.aliases]) next[topicKey(spelling)] = name;
      await saveTopicAliases(next);
      setSelected(new Set());
      await load();
    });

  const rename = (group: TopicGroup) =>
    run(async () => {
      const name = window.prompt('Rename this topic', group.name)?.trim();
      if (!name || name === group.name) return;
      const next: Record<string, string> = {};
      for (const [key, target] of Object.entries(aliases)) {
        next[key] = target === group.name ? name : target;
      }
      for (const spelling of [group.name, ...group.aliases]) next[topicKey(spelling)] = name;
      await saveTopicAliases(next);
      await load();
    });

  const organize = () =>
    run(async () => {
      setProposal(await proposeTopicThemes());
    });

  const applyProposal = () =>
    run(async () => {
      if (!proposal) return;
      // Keep merges the user made by hand for topics the proposal did not place.
      await saveTopicAliases({ ...aliases, ...proposal.aliases });
      setProposal(null);
      await load();
    });

  const split = (group: TopicGroup) =>
    run(async () => {
      const next = Object.fromEntries(
        Object.entries(aliases).filter(([, target]) => target !== group.name)
      );
      await saveTopicAliases(next);
      await load();
    });

  const focusOn = (group: TopicGroup, plan: boolean) =>
    run(async () => {
      const state = await createGoal(group.name);
      if (!plan) return void navigate('/app');
      const goalId = (state as { goal?: { goalId: string } }).goal?.goalId ?? state.activeGoalId;
      if (!goalId) return;
      const { plan: created } = await createPlan(goalId);
      navigate(`/app/plans/${created.planId}`);
    });

  const renderGroup = (group: TopicGroup) => {
    const isOpen = open === group.id;
    const merged = Object.values(aliases).includes(group.name);
    return (
      <li key={group.id} className="rounded-lg border border-gray-200 bg-white p-3">
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={selected.has(group.id)}
            onChange={(event) => {
              const next = new Set(selected);
              if (event.target.checked) next.add(group.id);
              else next.delete(group.id);
              setSelected(next);
            }}
            aria-label={`Select ${group.name}`}
            className="mt-1 h-4 w-4 shrink-0"
          />
          <button
            type="button"
            onClick={() => setOpen(isOpen ? null : group.id)}
            aria-expanded={isOpen}
            className="min-w-0 flex-1 cursor-pointer text-left"
          >
            <span className="flex items-center gap-2">
              <span className="truncate font-semibold text-gray-900">{group.name}</span>
              <span className="text-xs text-gray-400">{group.documentIds.length} links</span>
              <ChevronDown className={`h-4 w-4 text-gray-400 ${isOpen ? 'rotate-180' : ''}`} />
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              {(['READ', 'SKIM', 'SKIP'] as const).map(
                (state) =>
                  group.counts[state] > 0 && (
                    <span
                      key={state}
                      className={`rounded px-1.5 py-0.5 font-medium ${STATE_TONE[state]}`}
                    >
                      {group.counts[state]} {RECOMMENDATION_LABEL[state]}
                    </span>
                  )
              )}
              {group.pendingMinutes !== null && group.pending > 0 && (
                <span className="inline-flex items-center gap-1 text-gray-500">
                  <Clock className="h-3 w-3" /> {formatMinutes(group.pendingMinutes)} left to read
                </span>
              )}
            </span>
            {group.aliases.length > 0 && (
              <span className="mt-1 block truncate text-xs text-gray-400">
                Also: {group.aliases.join(', ')}
              </span>
            )}
          </button>
        </div>

        {isOpen && (
          <div className="mt-3 space-y-3 border-t border-gray-100 pt-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void focusOn(group, false)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              >
                <Target className="h-4 w-4" /> Focus on this
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void focusOn(group, true)}
                className="cursor-pointer rounded-lg border border-indigo-300 px-3 py-1.5 text-sm font-medium text-indigo-700 disabled:opacity-50"
              >
                Make a reading plan
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void rename(group)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"
              >
                <Pencil className="h-4 w-4" /> Rename
              </button>
              {merged && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void split(group)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"
                >
                  <Scissors className="h-4 w-4" /> Undo merge
                </button>
              )}
            </div>
            <ul className="space-y-1">
              {group.documentIds.map((id) => {
                const doc = docs.get(id);
                if (!doc) return null;
                return (
                  <li key={id} className="flex items-center gap-2 text-sm">
                    {doc.recommendationState && (
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[0.65rem] font-bold uppercase ${STATE_TONE[doc.recommendationState]}`}
                      >
                        {RECOMMENDATION_LABEL[doc.recommendationState]}
                      </span>
                    )}
                    <Link
                      to={`/app/library/${id}`}
                      className={`min-w-0 flex-1 truncate hover:text-indigo-700 ${doc.archived ? 'text-gray-400 line-through' : 'text-gray-800'}`}
                    >
                      {doc.metadata?.title || doc.canonicalUrl}
                    </Link>
                    {typeof doc.readingMinutes === 'number' && (
                      <span className="shrink-0 text-xs text-gray-400">
                        {doc.readingMinutes} min
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </li>
    );
  };

  if (loading)
    return <div className="h-40 animate-pulse rounded-xl bg-gray-100" aria-busy="true" />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">
          <Compass className="h-5 w-5 text-indigo-600" /> Explore topics
        </h1>
        <p className="text-sm text-gray-500">
          Topics describe what your links are about (generated by the analysis, and editable per
          link). They are not your personal labels.
        </p>
      </div>

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search topics"
          aria-label="Search topics"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm"
        />
        <button
          type="button"
          disabled={busy || selected.size < 2}
          onClick={() => void merge()}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
        >
          <Merge className="h-4 w-4" /> Merge selected ({selected.size})
        </button>
      </div>

      {proposal && (
        <section className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
            <Sparkles className="h-4 w-4 text-indigo-600" /> Suggested themes
          </h2>
          <p className="text-sm text-gray-600">
            Review them. Applying only changes how topics are grouped here; your links and scores do
            not change, and each theme can be undone or renamed afterwards.
          </p>
          <ul className="space-y-1.5 text-sm">
            {proposal.themes.map((theme) => (
              <li key={theme.name}>
                <span className="font-semibold text-gray-900">{theme.name}</span>{' '}
                <span className="text-gray-500">({theme.topics.length})</span>
                <span className="block truncate text-xs text-gray-500">
                  {theme.topics.slice(0, 8).join(', ')}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void applyProposal()}
              className="cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              Apply themes
            </button>
            <button
              type="button"
              onClick={() => setProposal(null)}
              className="cursor-pointer rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-white"
            >
              Discard
            </button>
          </div>
        </section>
      )}

      {!proposal && crowded && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span>
            You have {groups.length} topics and most cover a single link. Group them into a few
            themes?
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void organize()}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" /> {busy ? 'Working…' : 'Suggest themes'}
          </button>
        </div>
      )}

      {visible.length === 0 ? (
        <p className="text-sm text-gray-500">
          No topics yet.{' '}
          <Link to="/app/add" className="text-indigo-600">
            Add links
          </Link>{' '}
          to see them grouped here.
        </p>
      ) : (
        <>
          <ul className="space-y-2">{frequent.map(renderGroup)}</ul>
          {singles.length > 0 && (
            <details className="rounded-lg border border-gray-200 bg-white p-3">
              <summary className="cursor-pointer text-sm font-medium text-gray-700">
                Topics with a single link ({singles.length})
              </summary>
              <ul className="mt-2 space-y-2">{singles.map(renderGroup)}</ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
