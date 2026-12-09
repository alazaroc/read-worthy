// Reading plans: which saved links to read for a learning goal, in what order.
//
// Deterministic and metadata-only: it reuses the contextual ranking, the stored
// difficulty, concepts, topics and reading time. It never invents prerequisites
// or an official syllabus: the order is inferred from difficulty and relevance,
// and the plan says which statements are facts of the library and which are
// inferences. Documents are always real documents of the user.

import type { Difficulty } from './constants.js';
import {
  recommendForGoal,
  type ContextualItem,
  type GoalDocument,
  type LearningGoal,
} from './focus.js';
import { spelledAs } from './focus.js';
import { sha256Hex } from './sha256.js';
import { tokenize } from './text.js';
import { effectiveTopics } from './topics.js';
import { normalizeConcepts } from './scoring.js';

export const MAX_READING_PLANS = 10;
export const MAX_PLAN_ITEMS = 40;
const DEFAULT_MINUTES_WHEN_UNKNOWN = 5;
/** Two documents covering at least this share of concepts are treated as redundant. */
const REDUNDANT_OVERLAP = 0.7;
const MIN_CONCEPTS_FOR_OVERLAP = 3;
const MIN_DOCS_FOR_A_PLAN = 3;
/** A document must match the goal at least this well to get a place in the plan. */
const MIN_PLAN_RELEVANCE = 40;

export type PlanLevel = 'intro' | 'core' | 'advanced';
const LEVEL_RANK: Record<PlanLevel, number> = { intro: 0, core: 1, advanced: 2 };
const LEVEL_LABEL: Record<PlanLevel, string> = {
  intro: 'Introductory',
  core: 'Core',
  advanced: 'Advanced',
};

export interface PlanItem {
  documentId: string;
  position: number;
  title: string;
  url: string;
  level: PlanLevel;
  /** READ-worthy for this goal, or only worth a skim. */
  action: 'READ' | 'SKIM';
  minutes: number | null;
  reason: string;
  /** Title of an earlier item this one complements (shares topics but adds different concepts). */
  complementOf?: string;
}

export interface PlanLeftOut {
  documentId: string;
  title: string;
  kind: 'redundant' | 'skippable';
  reason: string;
}

export interface PlanBody {
  items: PlanItem[];
  leftOut: PlanLeftOut[];
  /** Inferences about what the library lacks for this goal. Never claims an official syllabus. */
  gaps: string[];
  /** Related documents left out because the user archived them, or marked them read/known. */
  excluded: { archived: number; knownOrRead: number };
  totalMinutes: number;
  fingerprint: string;
}

export interface ReadingPlan extends PlanBody {
  planId: string;
  goalId: string;
  goalText: string;
  /** Documents the user ticked off in the plan. Opening a link never counts. */
  done: string[];
  createdAt: string;
  updatedAt: string;
}

const levelOf = (difficulty: Difficulty | undefined): PlanLevel =>
  difficulty === 'INTRO'
    ? 'intro'
    : difficulty === 'ADVANCED' || difficulty === 'EXPERT'
      ? 'advanced'
      : 'core';

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size < MIN_CONCEPTS_FOR_OVERLAP || b.size < MIN_CONCEPTS_FOR_OVERLAP) return 0;
  let shared = 0;
  for (const c of a) if (b.has(c)) shared++;
  return shared / Math.min(a.size, b.size);
}

const titleOf = (doc: GoalDocument) => doc.metadata?.title?.trim() || doc.canonicalUrl;

/** Build the plan body for a goal from the user's documents. Pure. */
export function buildPlan(
  docs: GoalDocument[],
  goal: Pick<LearningGoal, 'text' | 'keywords'>
): PlanBody {
  const byId = new Map(docs.map((d) => [d.documentId, d]));
  const ranked = recommendForGoal(docs, goal);

  const worth = ranked.items.filter(
    (i) => i.contextualState !== 'SKIP' && i.goalRelevance >= MIN_PLAN_RELEVANCE
  );
  const skippable = ranked.items.filter(
    (i) => i.contextualState === 'SKIP' || i.goalRelevance < MIN_PLAN_RELEVANCE
  );

  const kept: Array<{ item: ContextualItem; doc: GoalDocument; level: PlanLevel }> = [];
  const leftOut: PlanLeftOut[] = [];

  // Redundancy: walk from the best document down; a later one that mostly
  // repeats the concepts of a kept one at the same level adds little.
  for (const item of worth) {
    const doc = byId.get(item.documentId);
    if (!doc) continue;
    const level = levelOf(doc.extraction?.difficulty);
    const concepts = normalizeConcepts(doc.extraction?.concepts ?? []);
    const twin = kept.find(
      (k) =>
        k.level === level &&
        overlap(concepts, normalizeConcepts(k.doc.extraction?.concepts ?? [])) >= REDUNDANT_OVERLAP
    );
    if (twin) {
      leftOut.push({
        documentId: doc.documentId,
        title: titleOf(doc),
        kind: 'redundant',
        reason: `Covers mostly the same concepts as "${titleOf(twin.doc)}".`,
      });
    } else if (kept.length < MAX_PLAN_ITEMS) {
      kept.push({ item, doc, level });
    }
  }

  for (const item of skippable) {
    const doc = byId.get(item.documentId);
    if (doc) {
      leftOut.push({
        documentId: doc.documentId,
        title: titleOf(doc),
        kind: 'skippable',
        reason:
          item.goalRelevance < MIN_PLAN_RELEVANCE
            ? 'Only a weak match with this goal.'
            : 'Related to the goal, but it adds little you do not already know.',
      });
    }
  }

  // Order: introductory before core before advanced, best match first within a level.
  kept.sort(
    (a, b) =>
      LEVEL_RANK[a.level] - LEVEL_RANK[b.level] ||
      b.item.contextualPriority - a.item.contextualPriority
  );

  const hasAdvanced = kept.some((k) => k.level === 'advanced');
  const items: PlanItem[] = kept.map((k, index) => {
    const topics = new Set(effectiveTopics(k.doc).map((t) => t.toLowerCase()));
    const earlier = kept
      .slice(0, index)
      .find((e) => effectiveTopics(e.doc).some((t) => topics.has(t.toLowerCase())));
    const about = k.item.matchedTerms.slice(0, 3).join(', ');
    const parts = [
      `${LEVEL_LABEL[k.level]}.`,
      about ? `Covers ${about}.` : '',
      index === 0 ? 'Start here.' : '',
      k.level === 'intro' && hasAdvanced ? 'Read before the advanced ones.' : '',
      earlier ? `Complements "${titleOf(earlier.doc)}".` : '',
    ].filter(Boolean);
    return {
      documentId: k.doc.documentId,
      position: index + 1,
      title: titleOf(k.doc),
      url: k.doc.canonicalUrl,
      level: k.level,
      action: k.item.contextualState === 'READ' ? 'READ' : 'SKIM',
      minutes: k.doc.readingMinutes ?? null,
      reason: parts.join(' '),
      ...(earlier ? { complementOf: titleOf(earlier.doc) } : {}),
    };
  });

  const gaps: string[] = [];
  if (items.length < MIN_DOCS_FOR_A_PLAN) {
    gaps.push(
      items.length === 0
        ? 'No saved link matches this goal yet.'
        : `Only ${items.length} saved link${items.length === 1 ? ' matches' : 's match'} this goal.`
    );
  }
  if (items.length > 0 && !items.some((i) => i.level === 'intro') && hasAdvanced) {
    gaps.push(
      'No introductory material for this goal in your library; the first links assume background.'
    );
  }
  if (items.length > 0 && !hasAdvanced && items.length >= MIN_DOCS_FOR_A_PLAN) {
    gaps.push('No advanced material for this goal in your library.');
  }
  if (ranked.partial.length > 0) {
    gaps.push(
      `${ranked.partial.length} saved link${ranked.partial.length === 1 ? ' covers' : 's cover'} only part of this goal and ${ranked.partial.length === 1 ? 'is' : 'are'} not in the plan.`
    );
  }
  const missing = tokenize(goal.text).filter(
    (term) =>
      ![...ranked.items, ...ranked.partial].some((r) =>
        r.matchedTerms.some((m) => tokenize(m).includes(term))
      )
  );
  if (missing.length > 0) {
    gaps.push(`No saved link mentions: ${missing.map((t) => spelledAs(goal.text, t)).join(', ')}.`);
  }

  const fingerprint = sha256Hex(
    JSON.stringify([
      goal.text,
      goal.keywords,
      items.map((i) => [i.documentId, i.level, i.action]),
      leftOut.map((l) => [l.documentId, l.kind]),
    ])
  );

  return {
    items,
    leftOut,
    gaps,
    excluded: { archived: ranked.excluded.archived, knownOrRead: ranked.excluded.knownOrRead },
    totalMinutes: items.reduce((sum, i) => sum + (i.minutes ?? DEFAULT_MINUTES_WHEN_UNKNOWN), 0),
    fingerprint,
  };
}

/**
 * Pick the next items that fit in a session of `minutes`, in plan order,
 * skipping what is already done. Always returns at least one item when any is
 * pending, so a 15-minute session on a 25-minute article is not empty.
 */
export function sliceSession(items: PlanItem[], done: Set<string>, minutes: number): PlanItem[] {
  const picked: PlanItem[] = [];
  let used = 0;
  for (const item of items) {
    if (done.has(item.documentId)) continue;
    const cost = item.minutes ?? DEFAULT_MINUTES_WHEN_UNKNOWN;
    if (picked.length > 0 && used + cost > minutes) break;
    picked.push(item);
    used += cost;
  }
  return picked;
}
