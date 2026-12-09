import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  BookOpen,
  Clock,
  CheckCheck,
  ChevronDown,
  Lightbulb,
  ExternalLink,
  Target,
  MoreHorizontal,
  RefreshCw,
  Star,
  Trash2,
} from 'lucide-react';
import {
  FAVORITE_LABEL,
  KNOWLEDGE_SIGNAL_LABEL,
  RECOMMENDATION_LABEL,
  effectiveTopics,
  type ContextualChange,
  type KnowledgeDocument,
  type KnowledgeSignal,
  type RecommendationState,
} from '@app/shared';

const MAX_TOPIC_CHIPS = 6;

const STATE_STYLES: Record<RecommendationState, { badge: string; accent: string }> = {
  READ: { badge: 'bg-emerald-100 text-emerald-800', accent: 'border-l-emerald-500' },
  SKIM: { badge: 'bg-amber-100 text-amber-800', accent: 'border-l-amber-500' },
  SKIP: { badge: 'bg-slate-200 text-slate-600', accent: 'border-l-slate-400' },
};

export function timeAgo(iso?: string): string {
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

export function failureHint(reason?: string): string {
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

function PriorityBadge({ value, general = false }: { value: number; general?: boolean }) {
  const [label, tone] =
    value >= 67
      ? ['High priority', 'bg-green-100 text-green-800']
      : value >= 34
        ? ['Medium priority', 'bg-amber-100 text-amber-800']
        : ['Low priority', 'bg-gray-100 text-gray-600'];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}
      title={`General priority ${value}/100: how much this adds to what you know and care about, regardless of your current goal.`}
    >
      {label}
      {general ? ' in general' : ''}
    </span>
  );
}

/** First sentence of the AI explanation: the one-line "why". */
function firstSentence(text: string): string {
  const match = text.match(/^.*?[.!?](?=\s|$)/s);
  return (match ? match[0] : text).trim();
}

function MoreMenu({
  doc,
  busy,
  onReanalyze,
  onToggleArchive,
  onDelete,
  onKnowledge,
}: {
  doc: KnowledgeDocument;
  busy: boolean;
  onKnowledge?: (signal: KnowledgeSignal) => void;
  onReanalyze: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={busy}
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden />
        <span className="hidden sm:inline">More</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute bottom-full right-0 z-20 mb-1 w-44 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
        >
          {onKnowledge && (
            <button
              type="button"
              role="menuitem"
              onClick={() => run(() => onKnowledge('known'))}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              {doc.knowledgeSignal === 'known'
                ? 'Not known after all'
                : KNOWLEDGE_SIGNAL_LABEL.known}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => run(onReanalyze)}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Re-analyze
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(onToggleArchive)}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50"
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
            role="menuitem"
            onClick={() => run(onDelete)}
            className="flex w-full cursor-pointer items-center gap-2 border-t border-gray-100 px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      )}
    </div>
  );
}

export default function DocumentRow({
  doc,
  busy = false,
  fullText = false,
  onOpen,
  onToggleFavorite,
  onToggleArchive,
  onReanalyze,
  onDelete,
  onKnowledge,
  contextual,
}: {
  doc: KnowledgeDocument;
  busy?: boolean;
  fullText?: boolean;
  /** Recommendation for the active learning goal (independent from the global verdict). */
  contextual?: { state: RecommendationState; reason: string; change: ContextualChange };
  onOpen?: () => void;
  onToggleFavorite: () => void;
  onToggleArchive: () => void;
  onReanalyze: () => void;
  onDelete: () => void;
  /** Quick "Already read" / "I know this" toggle. Opening a link never implies either. */
  onKnowledge?: (signal: KnowledgeSignal) => void;
}) {
  const title = doc.metadata?.title?.trim() || doc.canonicalUrl || doc.rawUrl;
  const domain = doc.metadata?.sourceDomain ?? doc.canonicalUrl;
  const when = timeAgo(doc.updatedAt);
  const failed = Boolean(doc.degraded);
  const state = failed ? null : doc.recommendationState;
  const priority = !failed && typeof doc.scores?.mkv === 'number' ? doc.scores.mkv : null;
  const minutes = typeof doc.readingMinutes === 'number' ? doc.readingMinutes : null;
  const accent = failed
    ? 'border-l-rose-300'
    : state
      ? STATE_STYLES[state].accent
      : 'border-l-gray-200';
  const detailPath = `/app/library/${doc.documentId}`;
  const [expanded, setExpanded] = useState(false);
  const showAll = fullText || expanded;
  // The one-line reason already shows the first sentence: expanded text adds only what is new.
  const moreWhy = doc.explanation
    ? contextual
      ? doc.explanation
      : doc.explanation.slice(firstSentence(doc.explanation).length).trim()
    : '';
  const location = useLocation();
  const from = `${location.pathname}${location.search}`;

  return (
    <article
      className={`rounded-lg border border-l-4 border-gray-200 bg-white px-4 py-3 transition-colors hover:border-indigo-300 hover:bg-indigo-50/30 ${accent} ${
        doc.archived ? 'opacity-60' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2 sm:gap-3">
        {doc.metadata?.imageUrl && !failed && (
          <img
            src={doc.metadata.imageUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={(event) => {
              event.currentTarget.style.display = 'none';
            }}
            className="h-14 w-14 shrink-0 rounded-md border border-gray-100 object-cover sm:h-16 sm:w-16"
          />
        )}
        <div className="min-w-0 flex-1">
          <Link to={detailPath} state={{ from }} onClick={onOpen} className="block">
            <h2 className="line-clamp-2 text-sm font-semibold leading-snug text-gray-900 hover:text-indigo-700 sm:text-base">
              {title}
            </h2>
          </Link>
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
              className={`rounded-md px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wide sm:px-2.5 sm:py-1 sm:text-xs ${STATE_STYLES[contextual?.state ?? state].badge}`}
            >
              {RECOMMENDATION_LABEL[contextual?.state ?? state]}
            </span>
          )}
          {state && contextual && contextual.state !== state && (
            <span className="text-[0.65rem] text-gray-400">
              General: {RECOMMENDATION_LABEL[state]}
            </span>
          )}
          {doc.starred && (
            <span
              className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[0.6rem] font-bold uppercase tracking-wide text-amber-700 sm:px-2.5 sm:py-1 sm:text-xs"
              title="Your favorite — independent of the AI verdict"
            >
              <Star className="h-3 w-3 fill-current" /> {FAVORITE_LABEL}
            </span>
          )}
          {doc.knowledgeSignal && (
            <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-[0.6rem] font-bold uppercase tracking-wide text-sky-700 sm:px-2.5 sm:py-1 sm:text-xs">
              <BookOpen className="h-3 w-3" /> {KNOWLEDGE_SIGNAL_LABEL[doc.knowledgeSignal]}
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

      <Link to={detailPath} state={{ from }} onClick={onOpen} className="mt-2 block">
        {failed ? (
          <p className="text-sm text-rose-700">
            This link couldn&apos;t be analyzed
            {failureHint(doc.failureReason) ? ` — ${failureHint(doc.failureReason)}` : ''}. No score
            was assigned.
          </p>
        ) : (
          <>
            {contextual ? (
              <p className="flex items-start gap-1.5 text-sm leading-snug text-indigo-800">
                <Target className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{contextual.reason}</span>
              </p>
            ) : (
              doc.explanation && (
                <p className="text-sm leading-snug text-indigo-800">
                  <span className="font-semibold">Why: </span>
                  {firstSentence(doc.explanation)}
                </p>
              )
            )}
            {doc.extraction?.summary && (
              <p
                className={`mt-1.5 text-sm leading-relaxed text-gray-600 ${
                  showAll ? '' : 'line-clamp-2'
                }`}
              >
                {doc.extraction.summary}
              </p>
            )}
            {showAll && moreWhy && (
              <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
                <span className="font-semibold text-indigo-600">
                  {contextual ? 'In general: ' : 'More: '}
                </span>
                {moreWhy}
              </p>
            )}
          </>
        )}
      </Link>

      {showAll && !failed && effectiveTopics(doc).length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          {effectiveTopics(doc)
            .slice(0, MAX_TOPIC_CHIPS)
            .map((topic) => (
              <span key={topic} className="rounded bg-gray-100 px-1.5 py-0.5 text-gray-600">
                {topic}
              </span>
            ))}
          <Link to={detailPath} state={{ from }} className="text-indigo-600 hover:underline">
            Edit topics
          </Link>
        </p>
      )}

      {!failed && !fullText && (doc.explanation || doc.extraction?.summary) && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="mt-1 inline-flex cursor-pointer items-center gap-0.5 text-xs font-medium text-gray-500 hover:text-indigo-700"
        >
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
          {expanded ? 'Less' : 'Details'}
        </button>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {priority !== null ? (
          <PriorityBadge value={priority} general={Boolean(contextual)} />
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            aria-label="Open link"
            onClick={() =>
              window.open(doc.canonicalUrl || doc.rawUrl, '_blank', 'noopener,noreferrer')
            }
            className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden sm:inline">Open</span>
          </button>
          <button
            type="button"
            onClick={onToggleFavorite}
            disabled={busy}
            aria-pressed={Boolean(doc.starred)}
            title={doc.starred ? 'Remove from favorites' : 'Add to favorites'}
            className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs font-medium hover:bg-amber-50 disabled:opacity-50 ${
              doc.starred ? 'text-amber-600' : 'text-gray-500 hover:text-amber-600'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${doc.starred ? 'fill-current' : ''}`} />
            {doc.starred ? 'Favorited' : FAVORITE_LABEL}
          </button>
          {onKnowledge && (
            <button
              type="button"
              onClick={() => onKnowledge('read')}
              disabled={busy}
              aria-pressed={doc.knowledgeSignal === 'read'}
              title={doc.knowledgeSignal === 'read' ? 'Mark as not read' : 'Mark as already read'}
              className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs font-medium hover:bg-sky-50 disabled:opacity-50 ${
                doc.knowledgeSignal === 'read' ? 'text-sky-700' : 'text-gray-500 hover:text-sky-700'
              }`}
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">
                {doc.knowledgeSignal === 'read' ? 'Read' : 'Mark read'}
              </span>
            </button>
          )}
          <MoreMenu
            doc={doc}
            onKnowledge={onKnowledge}
            busy={busy}
            onReanalyze={onReanalyze}
            onToggleArchive={onToggleArchive}
            onDelete={onDelete}
          />
        </div>
      </div>
    </article>
  );
}
