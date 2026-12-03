// Pure, deterministic MKV (Marginal Knowledge Value) scoring core.
//
// All functions here are side-effect free and dependency-free so the exact
// same code is exercised by fast-check property tests and by the analysis
// worker Lambda. Determinism is preserved by injecting `now` into any
// time-dependent computation (freshness).
//
// Requirements: 5.1–5.9, 6.1. Design: Concept-set math, MKV scoring,
// Recommendation state mapping.

import type { RecommendationState, RecommendationTag } from './constants.js';
import type { Extraction, Profile, Scores } from './types.js';

// ---------------------------------------------------------------------------
// Concept-set math (Req 5.6, 5.7; CP-7, CP-8)
// ---------------------------------------------------------------------------

/** Lowercased, trimmed, de-duplicated token set (empties dropped). */
export function normalizeConcepts(items: string[]): Set<string> {
  return new Set(items.map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/**
 * Fraction of the document's concepts already covered by the known set. 0..1.
 * Returns 0 when the document has no concepts. Monotonically non-decreasing as
 * `known` grows (adding elements can only turn misses into hits — CP-7).
 */
function coverage(docConcepts: Set<string>, known: Set<string>): number {
  if (docConcepts.size === 0) return 0;
  let hit = 0;
  for (const c of docConcepts) if (known.has(c)) hit++;
  return hit / docConcepts.size;
}

// ---------------------------------------------------------------------------
// MKV scoring (Req 5; CP-1, CP-4..CP-8)
// ---------------------------------------------------------------------------

export interface ScoreInput {
  docConcepts: Set<string>;
  docTopics: Set<string>;
  interests: Set<string>; // high ∪ medium ∪ currentlyResearching ∪ activeContexts
  known: Set<string>; // alreadyKnown ∪ concepts from explicit read/known signals
  publishedAt?: string; // ISO, optional
  now: Date; // injected for determinism/testability
  isExactPriorDuplicate: boolean; // canonicalUrl seen before (Req 5.4)
  halfLifeDays?: number; // default 180
}

/** Round and clamp to an integer in 0..100 (Req 5.1 — CP-1). */
const clamp100 = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function computeRelevance(i: ScoreInput): number {
  // Overlap of doc topics/concepts with the user's interests.
  const c = coverage(new Set([...i.docConcepts, ...i.docTopics]), i.interests);
  return clamp100(c * 100);
}

export function computeRedundancy(i: ScoreInput): number {
  if (i.isExactPriorDuplicate)
    return Math.max(90, clamp100(coverage(i.docConcepts, i.known) * 100)); // Req 5.4 / CP-4
  const cov = coverage(i.docConcepts, i.known);
  const base = clamp100(cov * 100);
  // Req 5.3: all concepts known ⇒ redundancy ≥ 80.
  return cov >= 1 ? Math.max(80, base) : base;
}

export function computeNovelty(i: ScoreInput): number {
  // CP-8: exact complement of coverage ⇒ novelty and redundancy move oppositely,
  // and CP-7: growing `known` raises coverage, so novelty is non-increasing.
  const cov = coverage(i.docConcepts, i.known);
  return clamp100((1 - cov) * 100);
}

export function computeFreshness(i: ScoreInput): number {
  if (!i.publishedAt) return 50; // Req 5.9 (caller also sets freshnessEstimated=true)
  const ageDays = Math.max(0, (i.now.getTime() - Date.parse(i.publishedAt)) / 86_400_000);
  const halfLife = i.halfLifeDays ?? 180;
  // Exponential half-life decay: monotonically non-increasing in age ⇒ CP-6 / Req 5.8.
  return clamp100(100 * Math.pow(0.5, ageDays / halfLife));
}

export function computeMkv(s: Scores): number {
  // Priority combines relevance, novelty and NON-redundancy. Freshness is
  // intentionally NOT part of MKV: it is a separate advisory signal exposed
  // through FRESH/OUTDATED tags. Keeping it out avoids penalising evergreen
  // material just because it is old.
  const mkv = 0.45 * s.relevance + 0.35 * s.novelty + 0.2 * (100 - s.redundancy);
  return clamp100(mkv);
}

// ---------------------------------------------------------------------------
// Preference adjustment — Level 1: deterministic, no LLM (the app "learns from
// you" without any inference cost).
//
// Only EXPLICIT content preferences ("more like this" / "less like this") feed
// this adjustment. Verdict-accuracy feedback (userFeedback) is a quality signal
// and must never change ranking: "the verdict was wrong" does not mean "show me
// less of this topic".
// ---------------------------------------------------------------------------

/** Aggregated net preference counts keyed by lowercased domain and topic. */
export interface PreferenceSignals {
  /** domain (lowercased) -> net (more − less) across the user's documents. */
  byDomain: Map<string, number>;
  /** topic (lowercased, trimmed) -> net (more − less). */
  byTopic: Map<string, number>;
}

/** @deprecated Use PreferenceSignals. Kept as an alias for API compatibility. */
export type FeedbackSignals = PreferenceSignals;

// Per-👎 penalty and per-👍 reward (points of MKV), applied to the SATURATING
// net count. Downs weigh more than ups: a rejection is a stronger "stop showing
// me this" signal than an approval is a "show me more", and we must never
// inflate a genuinely low-value doc into a READ on approvals alone.
const FEEDBACK_DOWN_WEIGHT = 8;
const FEEDBACK_UP_WEIGHT = 4;
// Saturation: the net count contributes through a smooth curve that caps each
// axis' influence, so e.g. the 1st 👎 matters most and the 10th barely moves it.
const FEEDBACK_SATURATION = 3;
// Hard cap on the total adjustment (points), so feedback never dominates the
// deterministic score — it nudges, it does not replace.
const FEEDBACK_MAX_DELTA = 20;

/** Smooth saturating transform: sign-preserving, |f(n)| < 1, f(0)=0. */
function saturate(net: number): number {
  return net / (Math.abs(net) + FEEDBACK_SATURATION);
}

/** Per-axis signed delta in MKV points from a net feedback count. */
function axisDelta(net: number): number {
  if (net === 0) return 0;
  const weight = net > 0 ? FEEDBACK_UP_WEIGHT : FEEDBACK_DOWN_WEIGHT;
  return saturate(net) * weight;
}

/**
 * Adjust a document's MKV by the user's historical feedback on its domain and
 * topics. Returns an integer 0..100. When there is no relevant feedback the
 * input MKV is returned unchanged (f(0)=0), so this is a safe no-op for users
 * who never gave feedback. Deterministic and monotonic in the net counts.
 */
export function applyPreferenceAdjustment(
  mkv: number,
  signals: PreferenceSignals,
  docDomain: string | undefined,
  docTopics: string[]
): number {
  let delta = 0;

  const domain = docDomain?.trim().toLowerCase();
  if (domain) delta += axisDelta(signals.byDomain.get(domain) ?? 0);

  // Average the topic deltas so a doc with many topics is not over-penalized or
  // over-rewarded relative to a single-topic doc.
  const topics = normalizeConcepts(docTopics);
  if (topics.size > 0) {
    let topicDelta = 0;
    for (const t of topics) topicDelta += axisDelta(signals.byTopic.get(t) ?? 0);
    delta += topicDelta / topics.size;
  }

  // Bound the total nudge, then clamp the result into 0..100.
  const bounded = Math.max(-FEEDBACK_MAX_DELTA, Math.min(FEEDBACK_MAX_DELTA, delta));
  return clamp100(mkv + bounded);
}

/**
 * Build the aggregated preference signals from the user's documents. Only
 * documents carrying an explicit `more`/`less` content preference contribute.
 * Verdict-accuracy feedback (userFeedback) is intentionally ignored. Pure
 * helper so the worker can feed it the same `byOwner` scan it already performs
 * — no extra reads. `self` (the document being scored) must be excluded by the
 * caller.
 */
export function buildPreferenceSignals(
  docs: Array<{
    contentPreference?: 'more' | 'less';
    metadata?: { sourceDomain?: string };
    extraction?: { topics?: string[] };
  }>
): PreferenceSignals {
  const byDomain = new Map<string, number>();
  const byTopic = new Map<string, number>();

  for (const d of docs) {
    if (d.contentPreference !== 'more' && d.contentPreference !== 'less') continue;
    const sign = d.contentPreference === 'more' ? 1 : -1;

    const domain = d.metadata?.sourceDomain?.trim().toLowerCase();
    if (domain) byDomain.set(domain, (byDomain.get(domain) ?? 0) + sign);

    for (const t of normalizeConcepts(d.extraction?.topics ?? [])) {
      byTopic.set(t, (byTopic.get(t) ?? 0) + sign);
    }
  }

  return { byDomain, byTopic };
}

// Backwards-compatible aliases. New code should use the preference names.
export const applyFeedbackAdjustment = applyPreferenceAdjustment;
export const buildFeedbackSignals = buildPreferenceSignals;

// ---------------------------------------------------------------------------
// Deterministic scoring glue (shared by the worker fallback and the offline
// recommendation-quality evaluation).
// ---------------------------------------------------------------------------

export interface DeterministicScoreInput {
  extraction?: Extraction;
  profile: Profile;
  /** Concepts from documents the user EXPLICITLY marked read/known. */
  priorConcepts: string[];
  freshness: number;
  isDup: boolean;
  now: Date;
}

/** Deterministic fallback scorer: profile string-match + explicit prior knowledge. */
export function computeDeterministicScores(input: DeterministicScoreInput): Scores {
  const { extraction, profile, priorConcepts, freshness, isDup, now: nowDate } = input;

  const interests = normalizeConcepts([
    ...profile.highInterests,
    ...profile.mediumInterests,
    ...profile.currentlyResearching,
    ...profile.activeContexts,
  ]);
  const known = normalizeConcepts([...profile.alreadyKnown, ...priorConcepts]);
  const docConcepts = normalizeConcepts(extraction?.concepts ?? []);
  const docTopics = normalizeConcepts(extraction?.topics ?? []);

  const scoreInput: ScoreInput = {
    docConcepts,
    docTopics,
    interests,
    known,
    now: nowDate,
    isExactPriorDuplicate: isDup,
  };

  const relevance = computeRelevance(scoreInput);
  const novelty = computeNovelty(scoreInput);
  const redundancy = computeRedundancy(scoreInput);
  const base: Scores = { relevance, novelty, redundancy, freshness, mkv: 0 };
  return { ...base, mkv: computeMkv(base) };
}

// ---------------------------------------------------------------------------
// Recommendation state mapping (Req 6.1; CP-5, CP-9)
// ---------------------------------------------------------------------------

export interface StateResult {
  state: RecommendationState;
  tags: RecommendationTag[];
}

/** Below this relevance a document is skipped even if it is novel: novelty in
 * a topic the user does not care about is not attention-worthy. */
export const MIN_RELEVANCE_FOR_ATTENTION = 20;

/** Deterministic; always returns exactly one state (CP-9). */
export function scoresToRecommendationState(
  s: Scores,
  ctx: {
    isExactPriorDuplicate: boolean;
    publishedAt?: string;
    now: Date;
  }
): StateResult {
  const tags: RecommendationTag[] = [];
  const fullyRedundant = s.redundancy >= 80;
  if (fullyRedundant) tags.push('REDUNDANT');
  if (s.freshness < 25) tags.push('OUTDATED');
  if (s.freshness >= 75) tags.push('FRESH');

  // CP-5: a fully-redundant doc cannot be treated as high-novelty READ.
  // Its high redundancy has already suppressed novelty (CP-8) and thus mkv,
  // so the ordinary thresholds below naturally route it to SKIP. No override needed.
  let state: RecommendationState;
  if (fullyRedundant || s.relevance < MIN_RELEVANCE_FOR_ATTENTION || s.mkv < 34) {
    state = 'SKIP';
  } else if (s.mkv < 67) state = 'SKIM';
  else state = 'READ';

  if (state !== 'READ' && s.relevance >= 70 && s.novelty < 40) tags.push('REFERENCE');
  return { state, tags };
}
