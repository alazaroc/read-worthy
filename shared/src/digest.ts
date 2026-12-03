import type { KnowledgeDocument } from './types.js';

/**
 * Pure selection logic for the email digests (no I/O), so the "what goes in
 * this email" rules are unit-tested once and the handler only fetches + sends.
 *
 * Anti-repetition: a document is listed in at most DIGEST_MAX_REPEATS weekly
 * emails (tracked by `digestSentCount`). After that it is only counted, so the
 * same favorites stop filling every weekly email. Nothing is archived or hidden
 * from the library: this only changes what the email lists.
 */

export const DIGEST_MAX_REPEATS = 2;
export const DIGEST_WEEKLY_CAP = 15;
export const DIGEST_MONTHLY_OLDEST = 10;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface WeeklyDigest {
  favorites: KnowledgeDocument[];
  read: KnowledgeDocument[];
  skim: KnowledgeDocument[];
  skip: KnowledgeDocument[];
  /** Items not listed because earlier emails already showed them enough. */
  alreadySent: number;
  /** Non-archived worth-reading items (READ + SKIM), for the footer line. */
  total: number;
}

export interface MonthlyReview {
  /** A bounded review list, oldest first. */
  items: KnowledgeDocument[];
  /** Total favorites + worth-reading items eligible for review. */
  total: number;
}

const byMkvDesc = (a: KnowledgeDocument, b: KnowledgeDocument) =>
  (b.scores?.mkv ?? 0) - (a.scores?.mkv ?? 0);

function isEligible(doc: KnowledgeDocument): boolean {
  return Boolean(doc.recommendationState) && !doc.archived;
}

function isRecommendable(doc: KnowledgeDocument): boolean {
  // Explicit acquired knowledge removes a doc from recommendation surfaces:
  // there is no reason to keep telling the user to read what they already know.
  // A favorite is a user override and remains visible in the favorites section.
  return isEligible(doc) && !doc.knowledgeSignal;
}

function isWorthReading(doc: KnowledgeDocument): boolean {
  return doc.recommendationState === 'READ' || doc.recommendationState === 'SKIM';
}

export function selectWeeklyDigest(docs: KnowledgeDocument[], nowMs: number): WeeklyDigest {
  const out: WeeklyDigest = {
    favorites: [],
    read: [],
    skim: [],
    skip: [],
    alreadySent: 0,
    total: 0,
  };
  const cutoff = nowMs - SEVEN_DAYS_MS;

  for (const doc of docs.filter(isEligible)) {
    if (isRecommendable(doc) && isWorthReading(doc)) out.total += 1;

    if ((doc.digestSentCount ?? 0) >= DIGEST_MAX_REPEATS) {
      if (doc.starred || (isRecommendable(doc) && isWorthReading(doc))) out.alreadySent += 1;
      continue;
    }
    // The user's own favorite wins over the AI verdict, regardless of age or
    // acquired knowledge.
    if (doc.starred) {
      out.favorites.push(doc);
      continue;
    }
    if (!isRecommendable(doc)) continue;
    const updated = Date.parse(doc.updatedAt ?? '');
    if (Number.isNaN(updated) || updated < cutoff) continue;

    if (doc.recommendationState === 'READ') out.read.push(doc);
    else if (doc.recommendationState === 'SKIM') out.skim.push(doc);
    else out.skip.push(doc);
  }

  for (const key of ['favorites', 'read', 'skim', 'skip'] as const) {
    out[key] = out[key].sort(byMkvDesc).slice(0, DIGEST_WEEKLY_CAP);
  }
  return out;
}

export function selectMonthlyReview(docs: KnowledgeDocument[]): MonthlyReview {
  const reviewDocs = docs.filter(
    (d) => isEligible(d) && (d.starred || (isRecommendable(d) && isWorthReading(d)))
  );
  const items = [...reviewDocs]
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
    .slice(0, DIGEST_MONTHLY_OLDEST);
  return { items, total: reviewDocs.length };
}
