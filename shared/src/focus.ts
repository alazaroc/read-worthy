// Current Focus / Learning Goal: a TEMPORARY lens over the library.
//
// The Knowledge Profile (stable interests/known topics) feeds the global MKV
// score stored on each document. A Learning Goal never touches that score or the
// profile: it is evaluated on demand, from metadata already extracted (title,
// topics, concepts, labels, summary) plus a few optional keywords expanded once
// per goal. All functions here are pure and dependency-free so the API, the web
// app and the MCP server share one implementation.

import type { RecommendationState } from './constants.js';
import type { KnowledgeDocument } from './types.js';
import { effectiveTopics } from './topics.js';
import { tokenize } from './text.js';

export const MAX_LEARNING_GOALS = 20;
export const MAX_GOAL_TEXT_CHARS = 200;
export const MAX_GOAL_KEYWORDS = 12;

export interface LearningGoal {
  goalId: string;
  text: string;
  /** Related terms expanded once per goal (best effort). Never user-visible truth. */
  keywords: string[];
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
}

export interface FocusState {
  goals: LearningGoal[];
  activeGoalId: string | null;
}

// ---------------------------------------------------------------------------
// Text matching
// ---------------------------------------------------------------------------

export type GoalDocument = Pick<
  KnowledgeDocument,
  | 'documentId'
  | 'canonicalUrl'
  | 'status'
  | 'degraded'
  | 'archived'
  | 'knowledgeSignal'
  | 'contentPreference'
  | 'metadata'
  | 'extraction'
  | 'scores'
  | 'recommendationState'
  | 'readingMinutes'
  | 'userLabels'
  | 'userTopics'
>;

// Evidence weight by where a term is found: the title, topics and the user's
// own labels are strong; extracted concepts slightly less; summary text weakest.
const SHORT_TERM_WEIGHT = 0.4;
const MIN_KEYWORD_EVIDENCE_ALONE = 2;
const TIER_WEIGHT = { strong: 1, concept: 0.8, summary: 0.5 } as const;

interface DocTokens {
  strong: Set<string>;
  concept: Set<string>;
  summary: Set<string>;
}

function docTokens(doc: GoalDocument): DocTokens {
  return {
    strong: new Set(
      tokenize(
        [
          doc.metadata?.title ?? '',
          ...(doc.extraction?.topics ?? []),
          ...(doc.userLabels ?? []),
        ].join(' ')
      )
    ),
    concept: new Set(tokenize((doc.extraction?.concepts ?? []).join(' '))),
    summary: new Set(tokenize(doc.extraction?.summary ?? '')),
  };
}

/** Best evidence weight for a set of tokens that must ALL appear in one tier. */
function evidence(tokens: string[], doc: DocTokens): number {
  if (tokens.length === 0) return 0;
  for (const tier of ['strong', 'concept', 'summary'] as const) {
    const set = doc[tier];
    if (tokens.every((t) => set.has(t))) return TIER_WEIGHT[tier];
  }
  return 0;
}

export interface GoalMatch {
  /** 0..100: how directly the document is about the goal. */
  goalRelevance: number;
  /** Goal terms / keywords found in the document, for explanations. */
  matchedTerms: string[];
  /** Words of the goal found nowhere in the document (only when the goal has 2+ words). */
  missingTerms: string[];
}

/** The word the user typed for a (stemmed) goal token, for readable explanations. */
export function spelledAs(goalText: string, token: string): string {
  const word = goalText.split(/[^\p{L}\p{N}]+/u).find((w) => w && tokenize(w).includes(token));
  return word?.toLowerCase() ?? token;
}

/** Lexical match between a goal (text + expanded keywords) and a document. */
export function matchGoal(
  doc: GoalDocument,
  goal: Pick<LearningGoal, 'text' | 'keywords'>
): GoalMatch {
  const tokens = docTokens(doc);
  const core = tokenize(goal.text);
  const matched: string[] = [];
  const missing: string[] = [];

  // Very short terms ("ai") appear in most documents of this library: they count less.
  const termWeight = (term: string) => (term.length <= 2 ? SHORT_TERM_WEIGHT : 1);
  let coreSum = 0;
  let coreMax = 0;
  for (const term of core) {
    const w = evidence([term], tokens);
    if (w > 0) matched.push(spelledAs(goal.text, term));
    else if (term.length > 2) missing.push(spelledAs(goal.text, term));
    coreSum += w * termWeight(term);
    coreMax += termWeight(term);
  }
  const coreCoverage = coreMax > 0 ? coreSum / coreMax : 0;

  let keywordSum = 0;
  for (const keyword of goal.keywords) {
    const w = evidence(tokenize(keyword), tokens);
    if (w > 0) {
      keywordSum += w;
      if (!matched.includes(keyword.toLowerCase())) matched.push(keyword.toLowerCase());
    }
  }
  // Expanded keywords are broader than the goal: on their own (no goal word
  // found) one generic hit such as "architecture" is noise, so they need to agree.
  const keywordScore =
    coreSum === 0 && keywordSum < MIN_KEYWORD_EVIDENCE_ALONE ? 0 : Math.min(1, keywordSum / 2);

  const goalRelevance = Math.round(100 * Math.min(1, 0.65 * coreCoverage + 0.5 * keywordScore));
  return {
    goalRelevance,
    matchedTerms: matched.slice(0, 5),
    missingTerms: core.length >= 2 ? missing : [],
  };
}

// ---------------------------------------------------------------------------
// Contextual recommendation
// ---------------------------------------------------------------------------

/** Below this goal relevance a document is simply not about the goal. */
export const MIN_GOAL_RELEVANCE = 25;

export type ContextualChange = 'promoted' | 'demoted' | 'same';

export interface ContextualItem {
  documentId: string;
  title: string;
  url: string;
  minutes: number | null;
  /** Only present with `includeArchived`: listed for reference, never promoted into plans. */
  archived?: boolean;
  globalState: RecommendationState;
  globalPriority: number;
  contextualState: RecommendationState;
  /** 0..100 priority inside this goal. Independent from the stored global priority. */
  contextualPriority: number;
  goalRelevance: number;
  change: ContextualChange;
  reason: string;
  matchedTerms: string[];
  missingTerms: string[];
}

export interface ContextualResult {
  items: ContextualItem[];
  /** Documents left out on purpose, so the UI can say so instead of hiding silently. */
  excluded: { archived: number; knownOrRead: number; notAnalyzed: number; unrelated: number };
}

const STATE_RANK: Record<RecommendationState, number> = { READ: 0, SKIM: 1, SKIP: 2 };
const PREFERENCE_BONUS_MORE = 8;
const PREFERENCE_PENALTY_LESS = 15;
const READ_THRESHOLD = 67;
const SKIM_THRESHOLD = 34;
const FULLY_REDUNDANT = 80;

function toState(priority: number, redundancy: number): RecommendationState {
  const state: RecommendationState =
    priority >= READ_THRESHOLD ? 'READ' : priority >= SKIM_THRESHOLD ? 'SKIM' : 'SKIP';
  // A document the user mostly knows already can be worth a skim for a goal,
  // never a full read (same rule as the global CP-5 invariant).
  return redundancy >= FULLY_REDUNDANT && state === 'READ' ? 'SKIM' : state;
}

function describe(terms: string[]): string {
  return terms.slice(0, 3).join(', ');
}

function buildReason(
  change: ContextualChange,
  globalState: RecommendationState,
  m: GoalMatch,
  globalRelevance: number,
  redundancy: number
): string {
  const about = describe(m.matchedTerms) || 'your goal';
  const partial =
    m.missingTerms.length > 0 ? ` Partial match: not covered ${describe(m.missingTerms)}.` : '';
  return baseReason(change, globalState, about, globalRelevance, redundancy) + partial;
}

function baseReason(
  change: ContextualChange,
  globalState: RecommendationState,
  about: string,
  globalRelevance: number,
  redundancy: number
): string {
  if (change === 'promoted') {
    return globalRelevance < MIN_GOAL_RELEVANCE
      ? `Outside your usual interests (${globalState === 'SKIP' ? 'skipped' : 'skimmed'} in your general ranking), but it covers ${about}, which matches this goal.`
      : `Ranked lower in general, but it matches this goal on ${about}.`;
  }
  if (change === 'demoted') {
    return `High priority in general, but it only touches ${about} of this goal.`;
  }
  return redundancy >= 60
    ? `Matches this goal on ${about}, though much of it is familiar to you.`
    : `Matches this goal on ${about} and adds things you do not know yet.`;
}

/**
 * Re-evaluate the library for ONE goal without modifying any stored score.
 * Never resurfaces archived documents, documents the user marked as read/known,
 * or documents that failed analysis. An explicit "less like this" lowers the
 * contextual priority; "more like this" raises it.
 */
export function recommendForGoal(
  docs: GoalDocument[],
  goal: Pick<LearningGoal, 'text' | 'keywords'>,
  options: { includeArchived?: boolean } = {}
): ContextualResult {
  const excluded = { archived: 0, knownOrRead: 0, notAnalyzed: 0, unrelated: 0 };
  const items: ContextualItem[] = [];

  for (const doc of docs) {
    if (doc.archived && !options.includeArchived) {
      excluded.archived++;
      continue;
    }
    if (doc.knowledgeSignal) {
      excluded.knownOrRead++;
      continue;
    }
    if (doc.degraded || doc.status !== 'completed' || !doc.scores || !doc.recommendationState) {
      excluded.notAnalyzed++;
      continue;
    }

    const match = matchGoal(doc, goal);
    if (match.goalRelevance < MIN_GOAL_RELEVANCE) {
      excluded.unrelated++;
      continue;
    }

    const { novelty, redundancy, relevance, mkv } = doc.scores;
    let priority = 0.6 * match.goalRelevance + 0.25 * novelty + 0.15 * (100 - redundancy);
    if (doc.contentPreference === 'more') priority += PREFERENCE_BONUS_MORE;
    if (doc.contentPreference === 'less') priority -= PREFERENCE_PENALTY_LESS;
    priority = Math.max(0, Math.min(100, Math.round(priority)));

    const contextualState = toState(priority, redundancy);
    const change: ContextualChange =
      STATE_RANK[contextualState] < STATE_RANK[doc.recommendationState]
        ? 'promoted'
        : STATE_RANK[contextualState] > STATE_RANK[doc.recommendationState]
          ? 'demoted'
          : 'same';

    items.push({
      documentId: doc.documentId,
      title: doc.metadata?.title?.trim() || doc.canonicalUrl,
      url: doc.canonicalUrl,
      minutes: doc.readingMinutes ?? null,
      ...(doc.archived ? { archived: true } : {}),
      globalState: doc.recommendationState,
      globalPriority: mkv,
      contextualState,
      contextualPriority: priority,
      goalRelevance: match.goalRelevance,
      change,
      reason: buildReason(change, doc.recommendationState, match, relevance, redundancy),
      matchedTerms: match.matchedTerms,
      missingTerms: match.missingTerms,
    });
  }

  items.sort(
    (a, b) =>
      STATE_RANK[a.contextualState] - STATE_RANK[b.contextualState] ||
      b.contextualPriority - a.contextualPriority
  );
  return { items, excluded };
}
