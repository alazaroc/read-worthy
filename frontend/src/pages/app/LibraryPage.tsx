import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Globe,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  RECOMMENDATION_LABEL,
  RECOMMENDATION_STATE,
  summarizeAttention,
  type KnowledgeDocument,
  type KnowledgeSignal,
  type LibraryResponse,
  type RecommendationState,
  type RecommendationTag,
  effectiveTopics,
} from '@app/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import DocumentRow from '../../components/DocumentRow';
import {
  deleteDocument,
  fetchAllDocuments,
  patchDocument,
  reanalyzeDocument,
} from '../../lib/documents';

type Filter = 'ALL' | RecommendationState | 'FAILED';
const FILTERS: Filter[] = ['ALL', ...RECOMMENDATION_STATE, 'FAILED'];
const FULL_TEXT_STORAGE_KEY = 'library.fullText';
const FILTER_KEY = 'library:filters';
const SCROLL_KEY = 'library:scrollY';

function isFilter(value: string | null): value is Filter {
  return (
    value === 'ALL' ||
    value === 'FAILED' ||
    RECOMMENDATION_STATE.includes(value as RecommendationState)
  );
}

function sortByValue(docs: KnowledgeDocument[]): KnowledgeDocument[] {
  return [...docs].sort((a, b) => {
    const aFailed = Boolean(a.degraded);
    const bFailed = Boolean(b.degraded);
    if (aFailed !== bFailed) return aFailed ? 1 : -1;
    const am = typeof a.scores?.mkv === 'number' ? a.scores.mkv : -1;
    const bm = typeof b.scores?.mkv === 'number' ? b.scores.mkv : -1;
    if (bm !== am) return bm - am;
    return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
  });
}

function readFullTextPreference(): boolean {
  try {
    return localStorage.getItem(FULL_TEXT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

const MANY_TOPICS = 30;

export default function LibraryPage() {
  useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const batchFilter = searchParams.get('batch');
  const urlState = searchParams.get('state');

  const [filter, setFilter] = useState<Filter>(isFilter(urlState) ? urlState : 'ALL');
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [counts, setCounts] = useState<LibraryResponse['counts'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [archivedView, setArchivedView] = useState<'active' | 'archived' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState<RecommendationTag | null>(null);
  const [siteFilter, setSiteFilter] = useState<string | null>(null);
  const [topicFilter, setTopicFilter] = useState<string | null>(null);
  const [labelFilter, setLabelFilter] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [fullText, setFullText] = useState(readFullTextPreference);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkNotice, setBulkNotice] = useState('');

  const clearBatchFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('batch');
    setSearchParams(next, { replace: true });
  };

  const changeFilter = (nextFilter: Filter) => {
    setFilter(nextFilter);
    const next = new URLSearchParams(searchParams);
    if (nextFilter === 'ALL' || nextFilter === 'FAILED') next.delete('state');
    else next.set('state', nextFilter);
    setSearchParams(next, { replace: true });
  };

  const load = async (activeFilter: Filter) => {
    setLoading(true);
    setError('');
    try {
      const state = activeFilter === 'ALL' || activeFilter === 'FAILED' ? undefined : activeFilter;
      const result = await fetchAllDocuments({ state, batch: batchFilter });
      setDocuments(result.documents);
      setCounts(result.counts);
    } catch (err) {
      setError((err as Error).message || 'Failed to load your library.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, batchFilter]);

  // Restore scroll and filter context when returning from a document.
  const scrollRestored = useRef(false);
  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = previous;
    };
  }, []);

  useLayoutEffect(() => {
    if (loading || scrollRestored.current) return;
    const saved = sessionStorage.getItem(SCROLL_KEY);
    if (saved === null) return;
    scrollRestored.current = true;
    sessionStorage.removeItem(SCROLL_KEY);
    const y = Number(saved);
    if (Number.isFinite(y) && y > 0) window.scrollTo(0, y);
  }, [loading]);

  const rememberContext = () => {
    sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
    sessionStorage.setItem(
      FILTER_KEY,
      JSON.stringify({
        filter,
        archivedView,
        search,
        tagFilter,
        siteFilter,
        topicFilter,
        labelFilter,
      })
    );
  };

  const filtersRestored = useRef(false);
  useEffect(() => {
    if (filtersRestored.current) return;
    filtersRestored.current = true;
    const saved = sessionStorage.getItem(FILTER_KEY);
    if (!saved) return;
    sessionStorage.removeItem(FILTER_KEY);
    try {
      const value = JSON.parse(saved) as Partial<{
        filter: Filter;
        archivedView: 'active' | 'archived' | 'all';
        search: string;
        tagFilter: RecommendationTag | null;
        siteFilter: string | null;
        topicFilter: string | null;
        labelFilter: string | null;
      }>;
      // An explicit ?state= in the URL wins over the saved context.
      if (!urlState && value.filter) setFilter(value.filter);
      if (value.archivedView) setArchivedView(value.archivedView);
      if (typeof value.search === 'string') setSearch(value.search);
      if ('tagFilter' in value) setTagFilter(value.tagFilter ?? null);
      if ('siteFilter' in value) setSiteFilter(value.siteFilter ?? null);
      if ('topicFilter' in value) setTopicFilter(value.topicFilter ?? null);
      if ('labelFilter' in value) setLabelFilter(value.labelFilter ?? null);
    } catch {
      // Corrupt snapshot: keep defaults.
    }
  }, [urlState]);

  const toggleFullText = () => {
    const next = !fullText;
    setFullText(next);
    localStorage.setItem(FULL_TEXT_STORAGE_KEY, String(next));
  };

  const toggleFavorite = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    try {
      const updated = await patchDocument(doc.documentId, { starred: !doc.starred });
      setDocuments((prev) =>
        prev.map((item) => (item.documentId === doc.documentId ? { ...item, ...updated } : item))
      );
    } catch (err) {
      setError((err as Error).message || 'Failed to update the favorite.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleKnowledge = async (doc: KnowledgeDocument, signal: KnowledgeSignal) => {
    setBusyId(doc.documentId);
    try {
      const next = doc.knowledgeSignal === signal ? null : signal;
      const updated = await patchDocument(doc.documentId, { knowledgeSignal: next });
      setDocuments((prev) =>
        prev.map((item) =>
          item.documentId === doc.documentId
            ? { ...item, ...updated, knowledgeSignal: updated.knowledgeSignal }
            : item
        )
      );
    } catch (err) {
      setError((err as Error).message || 'Failed to update the document.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleArchive = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    try {
      const updated = await patchDocument(doc.documentId, { archived: !doc.archived });
      setDocuments((prev) =>
        prev.map((item) => (item.documentId === doc.documentId ? { ...item, ...updated } : item))
      );
    } catch (err) {
      setError((err as Error).message || 'Failed to update the document.');
    } finally {
      setBusyId(null);
    }
  };

  const reanalyzeDoc = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    try {
      await reanalyzeDocument(doc.documentId);
      await load(filter);
    } catch (err) {
      setError((err as Error).message || 'Failed to re-analyze the document.');
    } finally {
      setBusyId(null);
    }
  };

  const deleteDoc = async (doc: KnowledgeDocument) => {
    const confirmed = window.confirm(
      'This permanently deletes the document. You may re-import it later. Continue?'
    );
    if (!confirmed) return;
    setBusyId(doc.documentId);
    try {
      await deleteDocument(doc.documentId);
      setDocuments((prev) => prev.filter((item) => item.documentId !== doc.documentId));
      setCounts((prev) => {
        if (!prev) return prev;
        const next = { ...prev, total: Math.max(0, prev.total - 1) };
        if (doc.degraded) next.failed = Math.max(0, (prev.failed ?? 0) - 1);
        else if (doc.recommendationState) {
          const state = doc.recommendationState;
          next[state] = Math.max(0, prev[state] - 1);
        }
        return next;
      });
    } catch (err) {
      setError((err as Error).message || 'Failed to delete the document.');
    } finally {
      setBusyId(null);
    }
  };

  const reanalyzeMany = async (scope: 'all' | 'failed') => {
    const count = scope === 'failed' ? (counts?.failed ?? 0) : (counts?.total ?? 0);
    const label = scope === 'failed' ? 'retry all failed links' : 're-evaluate your whole library';
    if (
      !window.confirm(
        `This will ${label} (${count} document${count === 1 ? '' : 's'}) against your current ` +
          'profile. It re-runs the AI analysis and counts toward your daily limit. Continue?'
      )
    ) {
      return;
    }
    setBulkBusy(true);
    setBulkNotice('');
    setError('');
    try {
      const result = await api.post<{ pending: number; total: number; blocked?: string[] }>(
        '/documents/reanalyze-all',
        { scope }
      );
      const blocked = result.blocked?.length ?? 0;
      setBulkNotice(
        `Re-analyzing ${result.pending} document${result.pending === 1 ? '' : 's'}…` +
          (blocked > 0 ? ` ${blocked} were left for tomorrow (daily limit reached).` : '')
      );
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await load(filter);
    } catch (err) {
      setError((err as Error).message || 'Failed to start the re-analysis.');
    } finally {
      setBulkBusy(false);
    }
  };

  const visibleDocs = useMemo(() => {
    let filtered = batchFilter ? documents.filter((doc) => doc.batchId === batchFilter) : documents;
    filtered =
      archivedView === 'active'
        ? filtered.filter((doc) => !doc.archived)
        : archivedView === 'archived'
          ? filtered.filter((doc) => doc.archived)
          : filtered;
    if (filter === 'FAILED') filtered = filtered.filter((doc) => doc.degraded);
    else if (filter !== 'ALL') {
      filtered = filtered.filter((doc) => !doc.degraded);
      if (batchFilter) {
        filtered = filtered.filter((doc) => doc.recommendationState === filter);
      }
    }
    if (siteFilter) {
      filtered = filtered.filter((doc) => (doc.metadata?.sourceDomain ?? '') === siteFilter);
    }
    if (tagFilter) filtered = filtered.filter((doc) => doc.tags?.includes(tagFilter));
    if (topicFilter) {
      filtered = filtered.filter((doc) => effectiveTopics(doc).includes(topicFilter));
    }
    if (labelFilter) {
      filtered = filtered.filter((doc) => doc.userLabels?.includes(labelFilter));
    }
    const query = search.trim().toLowerCase();
    if (query) {
      filtered = filtered.filter((doc) => {
        const haystack = [
          doc.metadata?.title ?? '',
          doc.metadata?.sourceDomain ?? '',
          doc.canonicalUrl ?? '',
          doc.rawUrl ?? '',
          ...(doc.userLabels ?? []),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(query);
      });
    }
    return sortByValue(filtered);
  }, [
    documents,
    archivedView,
    filter,
    search,
    siteFilter,
    topicFilter,
    tagFilter,
    labelFilter,
    batchFilter,
  ]);

  const activeFilterCount =
    (tagFilter ? 1 : 0) + (siteFilter ? 1 : 0) + (topicFilter ? 1 : 0) + (labelFilter ? 1 : 0);

  const presentTopics = useMemo(() => {
    const topicCounts = new Map<string, number>();
    for (const doc of documents) {
      for (const topic of effectiveTopics(doc)) {
        const value = topic.trim();
        if (value) topicCounts.set(value, (topicCounts.get(value) ?? 0) + 1);
      }
    }
    const all = [...topicCounts.entries()].sort((a, b) => b[1] - a[1]);
    // With many topics the single-link ones are noise in a dropdown: Explore topics handles them.
    const shared = all.filter(([, count]) => count >= 2);
    return all.length > MANY_TOPICS && shared.length > 1 ? shared : all;
  }, [documents]);

  const presentLabels = useMemo(() => {
    const labelCounts = new Map<string, number>();
    for (const doc of documents) {
      for (const label of doc.userLabels ?? []) {
        const value = label.trim();
        if (value) labelCounts.set(value, (labelCounts.get(value) ?? 0) + 1);
      }
    }
    return [...labelCounts.entries()].sort((a, b) => b[1] - a[1]);
  }, [documents]);

  const presentTags = useMemo(() => {
    const tags = new Set<RecommendationTag>();
    for (const doc of documents) for (const tag of doc.tags ?? []) tags.add(tag);
    return [...tags];
  }, [documents]);

  const presentSites = useMemo(() => {
    const siteCounts = new Map<string, number>();
    for (const doc of documents) {
      const site = doc.metadata?.sourceDomain?.trim();
      if (site) siteCounts.set(site, (siteCounts.get(site) ?? 0) + 1);
    }
    return [...siteCounts.entries()].sort((a, b) => b[1] - a[1]);
  }, [documents]);

  const failedCount = counts?.failed ?? 0;
  const failedLoaded = useMemo(() => documents.filter((doc) => doc.degraded).length, [documents]);
  const archivedCount = useMemo(() => documents.filter((doc) => doc.archived).length, [documents]);
  const total = counts?.total ?? 0;
  const attention = useMemo(() => {
    const active = documents.filter((doc) => !doc.archived && !doc.degraded);
    return summarizeAttention({
      READ: active.filter((doc) => doc.recommendationState === 'READ').length,
      SKIM: active.filter((doc) => doc.recommendationState === 'SKIM').length,
      SKIP: active.filter((doc) => doc.recommendationState === 'SKIP').length,
      total: active.length,
    });
  }, [documents]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Library</h1>
        <p className="text-sm text-gray-500">All your analyzed documents, most valuable first.</p>
      </div>

      {bulkNotice && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-800">
          {bulkNotice}
        </div>
      )}

      {loading ? (
        <LibrarySkeleton />
      ) : error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-700">{error}</p>
          <button
            onClick={() => void load(filter)}
            className="mt-3 rounded bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      ) : total === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center">
          <p className="text-sm font-medium text-gray-900">No documents yet</p>
          <p className="mt-1 text-sm text-gray-500">
            Once you add content and we analyze it, your library will appear here.
          </p>
          <Link
            to="/app/add"
            className="mt-4 inline-block rounded bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Add content
          </Link>
        </div>
      ) : (
        <>
          {attention.total > 0 && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 px-4 py-2.5 text-sm text-indigo-900">
              <strong>{attention.noFullRead}</strong> of {attention.total} links don&apos;t need a
              full read: {attention.skip} to skip and {attention.skim} to skim.
            </div>
          )}

          {batchFilter && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5">
              <p className="text-sm text-indigo-900">
                Showing only the links from your latest import
                <span className="font-medium"> ({visibleDocs.length})</span>.
              </p>
              <button
                type="button"
                onClick={clearBatchFilter}
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-2.5 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100"
              >
                <X className="h-3.5 w-3.5" /> Show all
              </button>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {FILTERS.map((item) => {
                const label =
                  item === 'ALL'
                    ? 'All'
                    : item === 'FAILED'
                      ? "Couldn't analyze"
                      : RECOMMENDATION_LABEL[item];
                const count =
                  item === 'ALL' ? counts!.total : item === 'FAILED' ? failedCount : counts![item];
                const active = filter === item;
                return (
                  <button
                    key={item}
                    onClick={() => changeFilter(item)}
                    aria-pressed={active}
                    className={`rounded-full px-3 py-1 text-sm font-medium transition ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white text-gray-600 ring-1 ring-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    {label}{' '}
                    <span className={active ? 'text-indigo-100' : 'text-gray-400'}>({count})</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-lg bg-gray-100 p-0.5 text-xs">
                {(['active', 'archived', 'all'] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    onClick={() => setArchivedView(view)}
                    aria-pressed={archivedView === view}
                    className={`rounded-md px-3 py-1 font-medium capitalize transition ${
                      archivedView === view
                        ? 'bg-white text-gray-900 shadow-sm'
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {view === 'archived' && archivedCount > 0
                      ? `Archived (${archivedCount})`
                      : view}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={toggleFullText}
                aria-pressed={fullText}
                className={`ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ring-1 transition ${
                  fullText
                    ? 'bg-indigo-50 text-indigo-700 ring-indigo-200'
                    : 'bg-white text-gray-600 ring-gray-200 hover:bg-gray-50'
                }`}
              >
                {fullText ? (
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                )}
                {fullText ? 'Show less' : 'Show full text'}
              </button>

              <button
                type="button"
                onClick={() => setShowFilters((value) => !value)}
                aria-expanded={showFilters}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ring-1 transition ${
                  showFilters || activeFilterCount > 0
                    ? 'bg-indigo-50 text-indigo-700 ring-indigo-200'
                    : 'bg-white text-gray-600 ring-gray-200 hover:bg-gray-50'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                More filters
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-indigo-600 px-1.5 text-[10px] font-semibold text-white">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {showFilters && (
            <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/60 p-3">
              {presentTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="text-xs font-medium uppercase tracking-wide text-gray-400"
                    title="Freshness/redundancy signals — a separate dimension from Read / Skim / Skip."
                  >
                    Signals
                  </span>
                  {presentTags.map((tag) => {
                    const active = tagFilter === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setTagFilter(active ? null : tag)}
                        aria-pressed={active}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 transition ${
                          active
                            ? 'bg-indigo-600 text-white ring-indigo-600'
                            : 'bg-white text-gray-600 ring-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              )}

              {presentSites.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-gray-400">
                    <Globe className="h-3.5 w-3.5" /> Site
                  </span>
                  <select
                    value={siteFilter ?? ''}
                    onChange={(event) => setSiteFilter(event.target.value || null)}
                    className="min-w-0 max-w-full flex-1 truncate rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-base text-gray-700 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400 sm:max-w-xs sm:flex-none sm:text-sm"
                  >
                    <option value="">All sites ({presentSites.length})</option>
                    {presentSites.map(([site, count]) => (
                      <option key={site} value={site}>
                        {site} ({count})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {presentTopics.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-gray-400">
                    Topic
                  </span>
                  <select
                    value={topicFilter ?? ''}
                    onChange={(event) => setTopicFilter(event.target.value || null)}
                    className="min-w-0 max-w-full flex-1 truncate rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-base text-gray-700 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400 sm:max-w-xs sm:flex-none sm:text-sm"
                  >
                    <option value="">All topics ({presentTopics.length})</option>
                    {presentTopics.map(([topic, count]) => (
                      <option key={topic} value={topic}>
                        {topic} ({count})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {presentLabels.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-gray-400">
                    Label
                  </span>
                  <select
                    value={labelFilter ?? ''}
                    onChange={(event) => setLabelFilter(event.target.value || null)}
                    className="min-w-0 max-w-full flex-1 truncate rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-base text-gray-700 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400 sm:max-w-xs sm:flex-none sm:text-sm"
                  >
                    <option value="">All labels ({presentLabels.length})</option>
                    {presentLabels.map(([label, count]) => (
                      <option key={label} value={label}>
                        {label} ({count})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {filter === 'FAILED' && failedCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5">
              <p className="text-sm text-rose-800">
                {failedCount} link{failedCount === 1 ? '' : 's'} couldn&apos;t be analyzed.{' '}
                {failedLoaded < failedCount
                  ? `Retrying re-queues all ${failedCount}, including the ${failedCount - failedLoaded} not shown here yet.`
                  : 'You can retry them all at once.'}
              </p>
              <button
                type="button"
                onClick={() => void reanalyzeMany('failed')}
                disabled={bulkBusy}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${bulkBusy ? 'animate-spin' : ''}`} />
                {bulkBusy ? 'Retrying…' : 'Retry all failed'}
              </button>
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search your library by title, site or URL…"
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-9 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-lg leading-none text-red-500 hover:text-red-600"
              >
                ✕
              </button>
            )}
          </div>

          {visibleDocs.length === 0 ? (
            <p className="text-sm text-gray-500">
              {search.trim()
                ? `No documents match “${search.trim()}”.`
                : 'No documents in this group.'}
            </p>
          ) : (
            <ul className="space-y-2">
              {visibleDocs.map((doc) => (
                <li key={doc.documentId}>
                  <DocumentRow
                    doc={doc}
                    busy={busyId === doc.documentId}
                    fullText={fullText}
                    onOpen={rememberContext}
                    onToggleFavorite={() => void toggleFavorite(doc)}
                    onToggleArchive={() => void toggleArchive(doc)}
                    onKnowledge={(signal) => void toggleKnowledge(doc, signal)}
                    onReanalyze={() => void reanalyzeDoc(doc)}
                    onDelete={() => void deleteDoc(doc)}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function LibrarySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading your library">
      <div className="h-12 animate-pulse rounded-xl bg-gray-100" />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="h-7 w-20 animate-pulse rounded-full bg-gray-100" />
        ))}
      </div>
      <ul className="space-y-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <li
            key={index}
            className="rounded-lg border border-l-4 border-gray-200 bg-white px-4 py-3"
          >
            <div className="h-4 w-2/3 animate-pulse rounded bg-gray-100" />
            <div className="mt-2 h-3 w-1/3 animate-pulse rounded bg-gray-100" />
            <div className="mt-3 h-3 w-full animate-pulse rounded bg-gray-100" />
            <div className="mt-3 h-5 w-16 animate-pulse rounded-full bg-gray-100" />
          </li>
        ))}
      </ul>
    </div>
  );
}
