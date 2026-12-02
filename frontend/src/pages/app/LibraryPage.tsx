import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  Clock,
  Trash2,
  AlertTriangle,
  Search,
  Globe,
  Star,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  SlidersHorizontal,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  KnowledgeDocument,
  LibraryResponse,
  RecommendationState,
  RecommendationTag,
} from '@app/shared';
import { RECOMMENDATION_STATE, RECOMMENDATION_LABEL } from '@app/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

// The filter tabs: "All" plus one per recommendation state. The active filter
// drives the ?state= query param (Req 8.5).
type Filter = 'ALL' | RecommendationState | 'FAILED';
const FILTERS: Filter[] = ['ALL', ...RECOMMENDATION_STATE, 'FAILED'];

// Visual treatment per state. The state is the dominant signal of the card:
// READ = act (green), SKIM = maybe (amber), SKIP = ignore (muted). Labels come
// from the shared RECOMMENDATION_LABEL map ("Worth it / Maybe / Skip").
const STATE_STYLES: Record<RecommendationState, { badge: string; accent: string }> = {
  READ: { badge: 'bg-emerald-100 text-emerald-800', accent: 'border-l-emerald-500' },
  SKIM: { badge: 'bg-amber-100 text-amber-800', accent: 'border-l-amber-500' },
  SKIP: { badge: 'bg-slate-200 text-slate-600', accent: 'border-l-slate-400' },
};

function buildPath(filter: Filter, cursor?: string, batch?: string | null): string {
  const params = new URLSearchParams();
  // A batch is fetched whole from the server (the paged library order is by
  // hash, so a client-side batch filter would miss most of its documents).
  if (batch) params.set('batch', batch);
  // FAILED is a client-only category (degraded docs have no backend state), so
  // it fetches everything and filters locally; ALL also fetches everything.
  if (filter !== 'ALL' && filter !== 'FAILED') params.set('state', filter);
  if (cursor) params.set('cursor', cursor);
  const qs = params.toString();
  return qs ? `/documents?${qs}` : '/documents';
}

// Turn a worker failureReason code into a short, human explanation for the card.
function failureHint(reason?: string): string {
  if (!reason) return '';
  const r = reason.toLowerCase();
  if (r.includes('403') || r.includes('401')) return 'the site blocked automated access';
  if (r.includes('404') || r.includes('410')) return 'the page no longer exists';
  if (r.includes('429') || r.includes('too many requests') || r.includes('throttl'))
    return 'the service was rate-limited (try re-analyzing)';
  if (r.includes('no_readable_text')) return 'no readable text was found on the page';
  if (r.includes('no_captions'))
    return 'this video has no transcript we could read (captions were not accessible)';
  if (r.includes('caption_fetch_failed')) return 'the video transcript could not be downloaded';
  if (r.includes('fetch_failed')) return 'the page could not be reached';
  if (r.includes('timeout')) return 'fetching the page timed out';
  return '';
}

// Relative "time ago" for the card metadata line.
function timeAgo(iso?: string): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

// Sort by MKV descending (most valuable first). Degraded ("couldn't analyze")
// documents ALWAYS sink below every analyzed one — they have no meaningful
// score, so they belong at the end of the list, not interleaved by a fallback
// MKV. Within each group, ties break by updatedAt DESC.
function sortByValue(docs: KnowledgeDocument[]): KnowledgeDocument[] {
  return [...docs].sort((a, b) => {
    const aFailed = Boolean(a.degraded);
    const bFailed = Boolean(b.degraded);
    // Analyzed docs always rank above degraded ones.
    if (aFailed !== bFailed) return aFailed ? 1 : -1;
    const am = typeof a.scores?.mkv === 'number' ? a.scores.mkv : -1;
    const bm = typeof b.scores?.mkv === 'number' ? b.scores.mkv : -1;
    if (bm !== am) return bm - am;
    return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
  });
}

export default function LibraryPage({ mode = 'library' }: { mode?: 'library' | 'to-read' } = {}) {
  // Reading the session keeps the shared api client authenticated (Req 8.12);
  // the client itself attaches the token and handles retry/backoff.
  useAuth();
  const toReadMode = mode === 'to-read';

  // Optional ?batch=<id> filter: when the user arrives from the "See your
  // library" button on the Add-content page, show ONLY the documents from that
  // import batch instead of the whole mixed library. Client-side filter over
  // the loaded documents (each doc carries its batchId) — no backend change.
  const [searchParams, setSearchParams] = useSearchParams();
  const batchFilter = searchParams.get('batch');
  const clearBatchFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('batch');
    setSearchParams(next, { replace: true });
  };

  const [filter, setFilter] = useState<Filter>('ALL');
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [counts, setCounts] = useState<LibraryResponse['counts'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Archived visibility: active-only (default), archived-only, or all together.
  const [archivedView, setArchivedView] = useState<'active' | 'archived' | 'all'>('active');
  // Free-text filter over the loaded documents (title + domain + url).
  const [search, setSearch] = useState('');
  // Optional recommendation-tag (signal) filter: FRESH/REFERENCE/REDUNDANT/OUTDATED.
  const [tagFilter, setTagFilter] = useState<RecommendationTag | null>(null);
  // Optional source-site filter: show only the links from one domain.
  const [siteFilter, setSiteFilter] = useState<string | null>(null);
  // Optional topic filter: show only docs whose extraction topics include this.
  const [topicFilter, setTopicFilter] = useState<string | null>(null);
  // Show only starred ("to read / keep") documents.
  const [starredOnly, setStarredOnly] = useState(toReadMode);
  // Optional user-label filter (the user's own organizing labels).
  const [labelFilter, setLabelFilter] = useState<string | null>(null);
  // #1: secondary filters (signals/site/topic/starred) are hidden behind a
  // "Filters" button so the article list is what fills the first screen.
  const [showFilters, setShowFilters] = useState(false);
  // Show each card's full summary/explanation instead of the clamped preview.
  // Remembered across visits: it is a reading preference, not a transient filter.
  const [fullText, setFullText] = useState(readFullTextPreference);
  const toggleFullText = () => {
    const next = !fullText;
    setFullText(next);
    localStorage.setItem(FULL_TEXT_STORAGE_KEY, String(next));
  };
  // Per-document in-flight lifecycle action (archive/delete) to disable buttons.
  const [busyId, setBusyId] = useState<string | null>(null);

  // Fetch the WHOLE library for the current filter, following the cursor until
  // the server has no more pages. The library is sized for tens–hundreds of
  // docs per user (not thousands), so loading everything up front is cheap and
  // removes the "Load more" trap entirely: every filter, the free-text search
  // and a delete all operate over the complete set, so a delete can never leave
  // a visibly empty list just because the row lived on an unloaded page. The
  // shared api client exhausts its own retries/backoff before throwing (Req
  // 8.12); a throw here is terminal and surfaces the error + retry (Req 8.8).
  const load = async (f: Filter) => {
    setLoading(true);
    setError('');
    try {
      const all: KnowledgeDocument[] = [];
      let cursor: string | undefined;
      let latestCounts: LibraryResponse['counts'] | null = null;
      // Hard safety cap so a runaway cursor can never loop forever.
      for (let page = 0; page < 50; page++) {
        const res = await api.get<LibraryResponse>(buildPath(f, cursor, batchFilter));
        all.push(...res.documents);
        latestCounts = res.counts;
        cursor = res.nextCursor;
        if (!cursor) break;
      }
      setDocuments(all);
      setCounts(latestCounts);
    } catch (err) {
      setError((err as Error).message || 'Failed to load your library.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Re-fetch whenever the active filter or the batch filter changes.
    void load(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, batchFilter]);

  // #5: restore the scroll position the user left from when they return from a
  // document, WITHOUT the "jump to top, then snap back" flash. The flash came
  // from restoring in a post-paint requestAnimationFrame, which lets the browser
  // paint one frame at the top first. We instead disable the browser's own
  // scroll restoration and restore in a useLayoutEffect — it runs BEFORE the
  // browser paints the loaded list, so the first (and only) frame the user sees
  // is already at the saved position.
  const SCROLL_KEY = 'library:scrollY';
  // Only restore once per return trip, so later re-renders (filtering, archive,
  // delete) don't yank the page back to a stale position.
  const scrollRestored = useRef(false);
  useEffect(() => {
    const prev = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = prev;
    };
  }, []);
  useLayoutEffect(() => {
    if (loading || scrollRestored.current) return;
    const saved = sessionStorage.getItem(SCROLL_KEY);
    if (saved === null) return;
    scrollRestored.current = true;
    sessionStorage.removeItem(SCROLL_KEY);
    const y = Number(saved);
    if (!Number.isFinite(y) || y <= 0) return;
    // Synchronous, before paint: no intermediate top frame, no visible jump.
    window.scrollTo(0, y);
  }, [loading]);

  // #filters: remember the user's FULL filter context (state tab, archived view,
  // free-text search, signal/site/topic/label selectors, starred-only) whenever
  // they leave for a document, and restore it when they come back. The filters
  // live in component state (not the URL), so a plain back-navigation to
  // /app/library would otherwise reset every one of them to its default — which
  // is exactly the "I lose my filter when I delete / go back" complaint. We keep
  // the snapshot in sessionStorage so it survives the unmount/remount of this
  // page and is scoped to the tab.
  const FILTER_KEY = 'library:filters';
  const rememberScroll = () => {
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
        starredOnly,
        labelFilter,
      })
    );
  };

  // Restore the saved filter context once, on first mount after returning from a
  // document. Runs before the first fetch so the right filter is fetched.
  const filtersRestored = useRef(false);
  useEffect(() => {
    if (filtersRestored.current) return;
    filtersRestored.current = true;
    const saved = sessionStorage.getItem(FILTER_KEY);
    if (!saved) return;
    sessionStorage.removeItem(FILTER_KEY);
    try {
      const s = JSON.parse(saved) as Partial<{
        filter: Filter;
        archivedView: 'active' | 'archived' | 'all';
        search: string;
        tagFilter: RecommendationTag | null;
        siteFilter: string | null;
        topicFilter: string | null;
        starredOnly: boolean;
        labelFilter: string | null;
      }>;
      if (s.filter) setFilter(s.filter);
      if (s.archivedView) setArchivedView(s.archivedView);
      if (typeof s.search === 'string') setSearch(s.search);
      if ('tagFilter' in s) setTagFilter(s.tagFilter ?? null);
      if ('siteFilter' in s) setSiteFilter(s.siteFilter ?? null);
      if ('topicFilter' in s) setTopicFilter(s.topicFilter ?? null);
      if (typeof s.starredOnly === 'boolean') setStarredOnly(s.starredOnly);
      if ('labelFilter' in s) setLabelFilter(s.labelFilter ?? null);
    } catch {
      // Corrupt snapshot: ignore and keep defaults.
    }
  }, []);

  // Toggle archived state. Optimistic: update the item in place; archiving does
  // not change the owner-wide counts (the backend leaves COUNTS untouched).
  const toggleArchive = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    const nextArchived = !doc.archived;
    try {
      const updated = await api.patch<KnowledgeDocument>(`/documents/${doc.documentId}`, {
        archived: nextArchived,
      });
      setDocuments((prev) =>
        prev.map((d) => (d.documentId === doc.documentId ? { ...d, ...updated } : d))
      );
    } catch (err) {
      setError((err as Error).message || 'Failed to update the document.');
    } finally {
      setBusyId(null);
    }
  };

  // Toggle the "to read / keep" star. Optimistic in-place update like archive;
  // starring does not change the owner-wide counts.
  const toggleStar = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    const nextStarred = !doc.starred;
    try {
      const updated = await api.patch<KnowledgeDocument>(`/documents/${doc.documentId}`, {
        starred: nextStarred,
      });
      setDocuments((prev) =>
        prev.map((d) => (d.documentId === doc.documentId ? { ...d, ...updated } : d))
      );
    } catch (err) {
      setError((err as Error).message || 'Failed to update the document.');
    } finally {
      setBusyId(null);
    }
  };

  // Re-queue a document for a fresh analysis against the CURRENT profile. The
  // backend resets it to pending and the worker re-processes it; we optimistically
  // mark it pending locally and re-sync the library once done is best-effort via
  // a short poll so counts/scores reflect the new run.
  const reanalyzeDoc = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    try {
      await api.post(`/documents/${doc.documentId}/reanalyze`, {});
      // Poll a few times until the document leaves pending/processing, then
      // refresh the whole library so counts and ordering are correct.
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        try {
          const fresh = await api.get<KnowledgeDocument>(`/documents/${doc.documentId}`);
          if (fresh.status !== 'pending' && fresh.status !== 'processing') break;
        } catch {
          // Ignore transient read errors during polling.
        }
      }
      await load(filter);
    } catch (err) {
      setError((err as Error).message || 'Failed to re-analyze the document.');
    } finally {
      setBusyId(null);
    }
  };

  // Bulk re-analysis against the CURRENT profile. `scope: 'all'` re-evaluates
  // the whole library (MKV depends on the profile, so after editing it the old
  // verdicts are stale); `scope: 'failed'` retries only the degraded ones.
  // The daily quota is enforced server-side; we surface what it blocked.
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkNotice, setBulkNotice] = useState('');
  const reanalyzeMany = async (scope: 'all' | 'failed') => {
    const count = scope === 'failed' ? failedCount : (counts?.total ?? 0);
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
      const res = await api.post<{ pending: number; total: number; blocked?: string[] }>(
        '/documents/reanalyze-all',
        { scope }
      );
      const blocked = res.blocked?.length ?? 0;
      setBulkNotice(
        `Re-analyzing ${res.pending} document${res.pending === 1 ? '' : 's'}…` +
          (blocked > 0 ? ` ${blocked} were left for tomorrow (daily limit reached).` : '')
      );
      // Give the worker a moment, then refresh so states/scores update.
      await new Promise((r) => setTimeout(r, 4000));
      await load(filter);
    } catch (err) {
      setError((err as Error).message || 'Failed to start the re-analysis.');
    } finally {
      setBulkBusy(false);
    }
  };

  // Hard delete, with confirmation. The flow the user wants is: stay exactly
  // where you are and keep reviewing the next one — no redirect, no scroll jump,
  // no reload. So we drop the row locally and adjust the owner-wide counts in
  // place (decrement total, and the doc's own state bucket) instead of
  // re-reading the whole library, which would reset scroll and pagination.
  const deleteDoc = async (doc: KnowledgeDocument) => {
    const ok = window.confirm(
      'This permanently deletes the document. You may re-import it later. Continue?'
    );
    if (!ok) return;
    setBusyId(doc.documentId);
    try {
      await api.delete(`/documents/${doc.documentId}`);
      setDocuments((prev) => prev.filter((d) => d.documentId !== doc.documentId));
      setCounts((prev) => {
        if (!prev) return prev;
        const next = { ...prev, total: Math.max(0, prev.total - 1) };
        if (doc.degraded) {
          next.failed = Math.max(0, (prev.failed ?? 0) - 1);
        } else if (doc.recommendationState) {
          const s = doc.recommendationState;
          next[s] = Math.max(0, prev[s] - 1);
        }
        return next;
      });
    } catch (err) {
      setError((err as Error).message || 'Failed to delete the document.');
    } finally {
      setBusyId(null);
    }
  };

  // Visible list: sorted by MKV desc, archived hidden unless toggled, and the
  // FAILED tab shows only degraded docs (which carry no real state).
  const visibleDocs = useMemo(() => {
    // Batch filter (from ?batch=): narrow to a single import batch first, so
    // every other filter and the free-text search apply within that batch.
    let filtered = batchFilter ? documents.filter((d) => d.batchId === batchFilter) : documents;
    // Archived visibility: active-only, archived-only, or all.
    filtered =
      archivedView === 'active'
        ? filtered.filter((d) => !d.archived)
        : archivedView === 'archived'
          ? filtered.filter((d) => d.archived)
          : filtered;
    if (filter === 'FAILED') {
      filtered = filtered.filter((d) => d.degraded);
    } else if (filter !== 'ALL') {
      // A state tab never shows degraded docs (their state is not meaningful).
      filtered = filtered.filter((d) => !d.degraded);
      // A batch is fetched whole (all states), so narrow to the tab's state here.
      if (batchFilter) filtered = filtered.filter((d) => d.recommendationState === filter);
    }
    // Optional source-site filter (one domain only).
    if (siteFilter) {
      filtered = filtered.filter((d) => (d.metadata?.sourceDomain ?? '') === siteFilter);
    }
    // Optional signal filter (FRESH/REFERENCE/REDUNDANT/OUTDATED).
    if (tagFilter) {
      filtered = filtered.filter((d) => d.tags?.includes(tagFilter));
    }
    // Optional topic filter (article subject, from the LLM extraction).
    if (topicFilter) {
      filtered = filtered.filter((d) => d.extraction?.topics?.includes(topicFilter));
    }
    // Starred-only ("to read / keep").
    if (starredOnly) {
      filtered = filtered.filter((d) => d.starred);
    }
    // Free-text search over title, domain and URL (case-insensitive).
    // Optional user-label filter (the user's own organizing labels).
    if (labelFilter) {
      filtered = filtered.filter((d) => d.userLabels?.includes(labelFilter));
    }
    const q = search.trim().toLowerCase();
    if (q) {
      filtered = filtered.filter((d) => {
        const hay = [
          d.metadata?.title ?? '',
          d.metadata?.sourceDomain ?? '',
          d.canonicalUrl ?? '',
          d.rawUrl ?? '',
          ...(d.userLabels ?? []),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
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
    starredOnly,
    tagFilter,
    labelFilter,
    batchFilter,
  ]);

  // How many secondary filters are currently applied — shown on the "Filters"
  // button so the user knows a filter is hiding results even when the panel is
  // closed. ("To read" is a first-class chip outside the panel, so it is not
  // counted here.)
  const activeFilterCount =
    (tagFilter ? 1 : 0) + (siteFilter ? 1 : 0) + (topicFilter ? 1 : 0) + (labelFilter ? 1 : 0);

  // Topics actually present across the loaded docs, with counts, most frequent
  // first. Powers the "filter by topic" selector (article subjects, not the
  // system freshness/redundancy signals).
  const presentTopics = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of documents) {
      for (const t of d.extraction?.topics ?? []) {
        const topic = t.trim();
        if (topic) counts.set(topic, (counts.get(topic) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [documents]);

  // The user's own labels present across the loaded docs, with counts, most
  // frequent first. Powers the "filter by label" selector.
  const presentLabels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of documents) {
      for (const l of d.userLabels ?? []) {
        const label = l.trim();
        if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [documents]);
  // Signals (recommendation tags) actually present across the loaded docs.
  // Powers the "Signals" filter chips — a dimension distinct from the state.
  const presentTags = useMemo(() => {
    const set = new Set<RecommendationTag>();
    for (const d of documents) for (const t of d.tags ?? []) set.add(t);
    return [...set];
  }, [documents]);

  // Source sites across the loaded docs, with per-site counts, most frequent
  // first. Powers the "view only one site" selector (Req: a user with 100 links
  // wants to see just the ones from a given site, not the mixed list).
  const presentSites = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of documents) {
      const site = d.metadata?.sourceDomain?.trim();
      if (site) counts.set(site, (counts.get(site) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [documents]);

  // Owner-wide "couldn't analyze" count comes from the authoritative aggregate
  // (counts.failed), NOT from the loaded page — with pagination the loaded page
  // holds only a subset, which is exactly the "11 shown but 42 re-analyzed" bug.
  const failedCount = counts?.failed ?? 0;
  // How many degraded docs are actually loaded on screen right now (for the
  // "showing N of M" hint when not all pages are loaded).
  const failedLoaded = useMemo(() => documents.filter((d) => d.degraded).length, [documents]);

  const archivedCount = useMemo(() => documents.filter((d) => d.archived).length, [documents]);

  // #3: how many documents are marked "to read" — drives the count on the
  // first-class "To read" quick filter.
  const starredCount = useMemo(() => documents.filter((d) => d.starred).length, [documents]);

  // Attention saved: documents the app judged do NOT deserve attention. SKIP is
  // the core signal; SKIM is partial. Surfaced as the primary success metric
  // rather than total stored (Req 8.10).
  const total = counts?.total ?? 0;
  const attentionSaved = counts ? counts.SKIP + counts.SKIM : 0;
  const savedPct = total > 0 ? Math.round((attentionSaved / total) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Library</h1>
          <p className="text-sm text-gray-500">Your analyzed documents, most valuable first.</p>
        </div>
      </div>

      {bulkNotice && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-800">
          {bulkNotice}
        </div>
      )}

      {loading ? (
        // Req 8.7: loading indicator. Skeleton rows that keep the page layout
        // stable instead of a centered paragraph that reflows everything in.
        <LibrarySkeleton />
      ) : error ? (
        // Req 8.8: error message + retry control after the client's retries are exhausted.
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
        // Req 8.6: empty state, and do NOT render any per-state document list.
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
          {/* Attention saved — compact single-line stat with an inline bar.
              The old 4xl card ate ~25% of the first screen before any article;
              this keeps the signal but gives the list the space. */}
          <div className="flex items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50/60 px-4 py-2.5">
            <span className="text-sm font-semibold text-indigo-900">
              {attentionSaved}
              <span className="font-medium text-indigo-500">/{total}</span>
            </span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-indigo-100">
              <div
                className="h-full rounded-full bg-indigo-500"
                style={{ width: `${savedPct}%` }}
              />
            </div>
            <span className="shrink-0 text-xs font-medium text-indigo-700">
              {savedPct}% attention saved
            </span>
          </div>

          {/* Batch filter banner: when arriving from "See your library" after an
              import, make it obvious we're showing only that batch, with a one-
              click way back to the full library. */}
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

          {/* Primary filters — a single coherent group. Row 1: the recommendation
              STATE (what the app thinks of each doc). Row 2: the lifecycle VIEW
              (active / archived) on the left and the "more filters" toggle on
              the right, kept at the SAME visual level so no control looks
              second-class (#2). */}
          <div className="space-y-2">
            {/* Row 1 — recommendation state (Req 8.5). */}
            <div className="flex flex-wrap items-center gap-2">
              {FILTERS.map((f) => {
                const label =
                  f === 'ALL'
                    ? 'All'
                    : f === 'FAILED'
                      ? "Couldn't analyze"
                      : RECOMMENDATION_LABEL[f];
                const count =
                  f === 'ALL' ? counts!.total : f === 'FAILED' ? failedCount : counts![f];
                const active = f === filter;
                return (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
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

            {/* Row 2 — lifecycle view + to-read + more filters, same level. */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Active / Archived / All, now a labelled segmented control that
                  reads as a peer of the state chips above. */}
              <div className="inline-flex items-center gap-1 rounded-lg bg-gray-100 p-0.5 text-xs">
                {(['active', 'archived', 'all'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setArchivedView(v)}
                    aria-pressed={archivedView === v}
                    className={`rounded-md px-3 py-1 font-medium capitalize transition ${
                      archivedView === v
                        ? 'bg-white text-gray-900 shadow-sm'
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {v === 'archived' && archivedCount > 0 ? `Archived (${archivedCount})` : v}
                  </button>
                ))}
              </div>

              {/* #3: "To read" is a FIRST-CLASS quick filter, not buried under
                  "More filters" — it is the one lifecycle action a user takes
                  inside a document and then wants to find again in the list. */}
              <button
                type="button"
                onClick={() => setStarredOnly((v) => !v)}
                aria-pressed={starredOnly}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 transition ${
                  starredOnly
                    ? 'bg-amber-500 text-white ring-amber-500'
                    : 'bg-white text-gray-600 ring-gray-200 hover:bg-gray-50'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${starredOnly ? 'fill-current' : ''}`} />
                To read{starredCount > 0 ? ` (${starredCount})` : ''}
              </button>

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

              {/* "More filters" (signals / site / topic) on the right. */}
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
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

          {/* Secondary filters — hidden by default (#1), revealed by "Filters". */}
          {showFilters && (
            <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/60 p-3">
              {/* Signal filter chips — the system's freshness/redundancy SIGNALS
              (distinct from the Worth it/Maybe/Skip state). Click to filter. */}
              {presentTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="text-xs font-medium uppercase tracking-wide text-gray-400"
                    title="System signals about each link (how fresh, redundant, or reference-like it is) — a separate dimension from the Worth it / Maybe / Skip state."
                  >
                    Signals
                  </span>
                  {presentTags.map((t) => {
                    const active = tagFilter === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTagFilter(active ? null : t)}
                        aria-pressed={active}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 transition ${
                          active
                            ? 'bg-indigo-600 text-white ring-indigo-600'
                            : 'bg-white text-gray-600 ring-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                  {tagFilter && (
                    <button
                      type="button"
                      onClick={() => setTagFilter(null)}
                      className="text-xs text-gray-400 underline hover:text-gray-600"
                    >
                      clear
                    </button>
                  )}
                </div>
              )}

              {/* Source-site selector: narrow the list to a single domain so a big
              library can be read one site at a time. Only shown with 2+ sites. */}
              {presentSites.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-gray-400">
                    <Globe className="h-3.5 w-3.5" /> Site
                  </span>
                  <select
                    value={siteFilter ?? ''}
                    onChange={(e) => setSiteFilter(e.target.value || null)}
                    className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-sm text-gray-700 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                  >
                    <option value="">All sites ({presentSites.length})</option>
                    {presentSites.map(([site, count]) => (
                      <option key={site} value={site}>
                        {site} ({count})
                      </option>
                    ))}
                  </select>
                  {siteFilter && (
                    <button
                      type="button"
                      onClick={() => setSiteFilter(null)}
                      className="text-xs text-gray-400 underline hover:text-gray-600"
                    >
                      clear
                    </button>
                  )}
                </div>
              )}

              {/* Topic selector: the article SUBJECTS (from the LLM extraction),
              which is what most users mean by "tags". Only shown with 2+ topics. */}
              {presentTopics.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-gray-400">
                    Topic
                  </span>
                  <select
                    value={topicFilter ?? ''}
                    onChange={(e) => setTopicFilter(e.target.value || null)}
                    className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-sm text-gray-700 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                  >
                    <option value="">All topics ({presentTopics.length})</option>
                    {presentTopics.map(([topic, count]) => (
                      <option key={topic} value={topic}>
                        {topic} ({count})
                      </option>
                    ))}
                  </select>
                  {topicFilter && (
                    <button
                      type="button"
                      onClick={() => setTopicFilter(null)}
                      className="text-xs text-gray-400 underline hover:text-gray-600"
                    >
                      clear
                    </button>
                  )}
                </div>
              )}

              {/* Filter by the user's own labels (free-form organizing). Only
                  shown once the user has created at least one. */}
              {presentLabels.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-gray-400">
                    Label
                  </span>
                  <select
                    value={labelFilter ?? ''}
                    onChange={(e) => setLabelFilter(e.target.value || null)}
                    className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-sm text-gray-700 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                  >
                    <option value="">All labels ({presentLabels.length})</option>
                    {presentLabels.map(([label, count]) => (
                      <option key={label} value={label}>
                        {label} ({count})
                      </option>
                    ))}
                  </select>
                  {labelFilter && (
                    <button
                      type="button"
                      onClick={() => setLabelFilter(null)}
                      className="text-xs text-gray-400 underline hover:text-gray-600"
                    >
                      clear
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Retry-all banner — only on the "Couldn't analyze" tab, when there
              is something to retry. One click re-queues every failed link. */}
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

          {/* Free-text search over the loaded documents. */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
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
                    onOpen={rememberScroll}
                    onToggleStar={() => void toggleStar(doc)}
                    onToggleArchive={() => void toggleArchive(doc)}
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

// Skeleton shown while the first page loads. Mirrors the real card layout
// (title line, meta line, body, footer) so content does not jump when it
// arrives — the fix for the "everything disappears then pops in" flash.
function LibrarySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading your library">
      <div className="h-24 animate-pulse rounded-xl bg-gray-100" />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-7 w-20 animate-pulse rounded-full bg-gray-100" />
        ))}
      </div>
      <ul className="space-y-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <li key={i} className="rounded-lg border border-l-4 border-gray-200 bg-white px-4 py-3">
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

const FULL_TEXT_STORAGE_KEY = 'library.fullText';

function readFullTextPreference(): boolean {
  try {
    return localStorage.getItem(FULL_TEXT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function DocumentRow({
  doc,
  busy,
  fullText,
  onOpen,
  onToggleStar,
  onToggleArchive,
  onReanalyze,
  onDelete,
}: {
  doc: KnowledgeDocument;
  busy: boolean;
  fullText: boolean;
  onOpen: () => void;
  onToggleStar: () => void;
  onToggleArchive: () => void;
  onReanalyze: () => void;
  onDelete: () => void;
}) {
  const title = doc.metadata?.title?.trim() || doc.canonicalUrl || doc.rawUrl;
  const domain = doc.metadata?.sourceDomain ?? doc.canonicalUrl;
  const when = timeAgo(doc.updatedAt);
  // A degraded doc could not be fetched/extracted, so its scores and state are
  // not meaningful — treat it as its own "couldn't analyze" category rather than
  // showing an invented MKV/state.
  const failed = Boolean(doc.degraded);
  const state = failed ? null : doc.recommendationState;
  const mkv = !failed && typeof doc.scores?.mkv === 'number' ? doc.scores.mkv : null;
  const minutes = typeof doc.readingMinutes === 'number' ? doc.readingMinutes : null;
  const accent = failed
    ? 'border-l-rose-300'
    : state
      ? STATE_STYLES[state].accent
      : 'border-l-gray-200';

  // Lifecycle buttons live outside the <Link> navigation: stop propagation so a
  // click on Archive/Delete does not open the detail page.
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };

  // --- Mobile swipe (user's scheme) ---
  // Swipe LEFT  → partial = re-analyze, full = star ("to read"). Two left-side
  //               thresholds let one gesture pick re-analyze vs star by distance.
  // Swipe RIGHT → partial = archive, full = delete (confirms).
  const ARCHIVE_THRESHOLD = 64; // right swipe past here = archive
  const DELETE_THRESHOLD = 132; // right swipe past here = delete instead
  const REANALYZE_THRESHOLD = 64; // left swipe past here = re-analyze
  const STAR_THRESHOLD = 132; // left swipe past here (further) = star
  const startX = useRef(0);
  const startY = useRef(0);
  const dragging = useRef(false);
  const [dx, setDx] = useState(0);

  const onTouchStart = (e: React.TouchEvent) => {
    if (busy) return;
    startX.current = e.touches[0].clientX;
    startY.current = e.touches[0].clientY;
    dragging.current = true;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!dragging.current) return;
    const deltaX = e.touches[0].clientX - startX.current;
    const deltaY = e.touches[0].clientY - startY.current;
    // Ignore vertical scrolls: only track once horizontal clearly dominates.
    if (Math.abs(deltaX) < Math.abs(deltaY)) return;
    // Allow a longer drag on BOTH sides so each far threshold is reachable.
    setDx(Math.max(-180, Math.min(180, deltaX)));
  };
  const onTouchEnd = () => {
    if (!dragging.current) return;
    dragging.current = false;
    const d = dx;
    setDx(0);
    if (d <= -STAR_THRESHOLD)
      onToggleStar(); // long swipe left → star / "to read"
    else if (d <= -REANALYZE_THRESHOLD)
      onReanalyze(); // swipe left → re-analyze
    else if (d >= DELETE_THRESHOLD)
      onDelete(); // long swipe right → delete (confirms)
    else if (d >= ARCHIVE_THRESHOLD) onToggleArchive(); // swipe right → archive
  };

  // Which action the current drag will reveal, for the colored backdrop.
  const revealing =
    dx <= -STAR_THRESHOLD
      ? 'star'
      : dx <= -1
        ? 'reanalyze'
        : dx >= DELETE_THRESHOLD
          ? 'delete'
          : dx >= 1
            ? 'archive'
            : null;

  return (
    <div className="relative overflow-hidden rounded-lg">
      {/* Swipe backdrop (mobile only): shows the pending action under the card.
          The card slides in the drag direction, so the action must sit in the
          gutter the card UNCOVERS — not under the card itself. Swipe LEFT
          uncovers the RIGHT gutter (star / re-analyze → justify-end); swipe
          RIGHT uncovers the LEFT gutter (archive / delete → justify-start). */}
      {revealing && (
        <div
          className={`pointer-events-none absolute inset-0 flex items-center px-5 text-sm font-semibold sm:hidden ${
            revealing === 'star'
              ? 'justify-end bg-amber-100 text-amber-800'
              : revealing === 'reanalyze'
                ? 'justify-end bg-indigo-100 text-indigo-800'
                : revealing === 'archive'
                  ? 'justify-start bg-sky-100 text-sky-800'
                  : 'justify-start bg-red-100 text-red-700'
          }`}
          aria-hidden="true"
        >
          {revealing === 'star' ? (
            <span className="inline-flex items-center gap-1">
              <Star className="h-4 w-4" /> {doc.starred ? 'Unstar' : 'To read'}
            </span>
          ) : revealing === 'reanalyze' ? (
            <span className="inline-flex items-center gap-1">
              <RefreshCw className="h-4 w-4" /> Re-analyze
              <span className="ml-1 text-xs font-normal opacity-70">· keep sliding to star</span>
            </span>
          ) : revealing === 'archive' ? (
            <span className="inline-flex items-center gap-1">
              <Archive className="h-4 w-4" /> {doc.archived ? 'Unarchive' : 'Archive'}
              <span className="ml-1 text-xs font-normal opacity-70">· keep sliding to delete</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Trash2 className="h-4 w-4" /> Delete
            </span>
          )}
        </div>
      )}

      <Link
        to={`/app/library/${doc.documentId}`}
        onClick={onOpen}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        className={`relative block rounded-lg border border-l-4 border-gray-200 bg-white px-4 py-3 transition-colors hover:border-indigo-300 hover:bg-indigo-50/30 ${accent} ${
          doc.archived ? 'opacity-60' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-2 sm:gap-3">
          {/* Share thumbnail (og:image), when the page exposed one. Hidden on
              load error so a broken image never leaves an empty box. */}
          {doc.metadata?.imageUrl && !failed && (
            <img
              src={doc.metadata.imageUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
              className="h-14 w-14 shrink-0 rounded-md border border-gray-100 object-cover sm:h-16 sm:w-16"
            />
          )}
          <div className="min-w-0 flex-1">
            {/* Title — the primary line. Clamp to 2 lines on mobile so long
                titles do not overflow off-screen. */}
            <p className="line-clamp-2 text-sm font-semibold leading-snug text-gray-900 sm:text-base">
              {title}
            </p>
            {/* Thin meta line: domain · relative date · reading time. */}
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-400">
              <span className="truncate">{domain}</span>
              {when && <span>· {when}</span>}
              {minutes !== null && (
                <span className="inline-flex items-center gap-0.5">
                  · <Clock className="h-3 w-3" /> {minutes} min
                </span>
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {state && (
              <span
                className={`rounded-md px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wide sm:px-2.5 sm:py-1 sm:text-xs ${STATE_STYLES[state].badge}`}
              >
                {RECOMMENDATION_LABEL[state]}
              </span>
            )}
            {/* #3: surface the "to read" mark in the list itself, so a star set
                inside a document is visible when scanning the library. */}
            {doc.starred && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[0.6rem] font-bold uppercase tracking-wide text-amber-700 sm:px-2.5 sm:py-1 sm:text-xs">
                <Star className="h-3 w-3 fill-current" /> To read
              </span>
            )}
            {failed && (
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-100 px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wide text-rose-700 sm:px-2.5 sm:py-1 sm:text-xs">
                <AlertTriangle className="h-3 w-3" /> Couldn&apos;t analyze
              </span>
            )}
            {doc.archived && (
              <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide text-gray-500">
                Archived
              </span>
            )}
          </div>
        </div>

        {/* Explanation, or the real reason analysis failed. */}
        {failed ? (
          <p className="mt-2 text-sm text-rose-700">
            This link couldn&apos;t be analyzed
            {failureHint(doc.failureReason) ? ` — ${failureHint(doc.failureReason)}` : ''}. No score
            was assigned.
          </p>
        ) : (
          <>
            {/* What the article is about (objective), so the user can judge it
                without trusting the personalised verdict. Falls back to the
                explanation alone for documents analysed before summaries. */}
            {doc.extraction?.summary && (
              <p
                className={`mt-2 text-sm leading-relaxed text-gray-700 ${fullText ? '' : 'line-clamp-3'}`}
              >
                {doc.extraction.summary}
              </p>
            )}
            {doc.explanation && (
              <p
                className={`leading-relaxed text-gray-500 ${fullText ? '' : 'line-clamp-2'} ${
                  doc.extraction?.summary ? 'mt-1.5 text-xs' : 'mt-2 text-sm'
                }`}
              >
                {doc.extraction?.summary && (
                  <span className="font-semibold text-indigo-600">For you: </span>
                )}
                {doc.explanation}
              </p>
            )}
          </>
        )}

        {/* Footer: MKV (analyzed only) + lifecycle actions. */}
        <div className="mt-2 flex items-center justify-between gap-3">
          {mkv !== null ? <MkvBadge value={mkv} /> : <span />}
          <div className="hidden items-center gap-1 sm:flex">
            {/* Open the ORIGINAL article in a new tab, straight from the list —
                so the user can check what a link is without opening the detail
                page and then having to navigate back. A button (not an <a>)
                because this row is itself a <Link> and <a> cannot nest in <a>. */}
            <button
              type="button"
              onClick={stop(() =>
                window.open(doc.canonicalUrl || doc.rawUrl, '_blank', 'noopener,noreferrer')
              )}
              title="Open the original article in a new tab"
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open
            </button>
            <button
              type="button"
              onClick={stop(onToggleStar)}
              disabled={busy}
              title={doc.starred ? 'Remove from “to read”' : 'Mark to read / keep'}
              aria-pressed={doc.starred}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium hover:bg-amber-50 disabled:opacity-50 ${
                doc.starred ? 'text-amber-500' : 'text-gray-400 hover:text-amber-500'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${doc.starred ? 'fill-current' : ''}`} />
              {doc.starred ? 'Starred' : 'To read'}
            </button>
            <button
              type="button"
              onClick={stop(onReanalyze)}
              disabled={busy}
              title={
                failed
                  ? 'Retry: fetch and analyze this link again against your current profile'
                  : 'Re-analyze this document against your current profile'
              }
              className={
                failed
                  ? 'inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50'
                  : 'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-500 hover:bg-indigo-50 hover:text-indigo-600 disabled:opacity-50'
              }
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />{' '}
              {failed ? 'Retry' : 'Re-analyze'}
            </button>
            <button
              type="button"
              onClick={stop(onToggleArchive)}
              disabled={busy}
              title={doc.archived ? 'Unarchive' : 'Archive'}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
            >
              {doc.archived ? (
                <>
                  <ArchiveRestore className="h-3.5 w-3.5" /> Unarchive
                </>
              ) : (
                <>
                  <Archive className="h-3.5 w-3.5" /> Archive
                </>
              )}
            </button>
            <button
              type="button"
              onClick={stop(onDelete)}
              disabled={busy}
              title="Delete permanently"
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
          {/* Mobile: quick "open original" + a hint that swipe is available. */}
          <div className="flex items-center gap-3 sm:hidden">
            <button
              type="button"
              onClick={stop(() =>
                window.open(doc.canonicalUrl || doc.rawUrl, '_blank', 'noopener,noreferrer')
              )}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open
            </button>
            <span className="text-[0.65rem] text-gray-300">swipe ↔</span>
          </div>
        </div>
      </Link>
    </div>
  );
}

// MKV (marginal knowledge value, 0-100) as a colored badge: the higher the
// score the more it is worth reading. Green = high, amber = medium, gray = low.
function MkvBadge({ value }: { value: number }) {
  const tone =
    value >= 67
      ? 'bg-green-100 text-green-800'
      : value >= 34
        ? 'bg-amber-100 text-amber-800'
        : 'bg-gray-100 text-gray-600';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}
      title="Marginal knowledge value (0–100)"
    >
      <span className="text-[0.65rem] font-bold uppercase tracking-wide opacity-70">MKV</span>
      {value}
    </span>
  );
}
