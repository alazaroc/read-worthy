import {
  DIGEST_MAX_REPEATS,
  DIGEST_MONTHLY_OLDEST,
  selectMonthlyReview,
  selectWeeklyDigest,
  type KnowledgeDocument,
} from '@app/shared';

/** Digest selection rules (shared/src/digest.ts): anti-repetition + monthly review. */

const NOW = Date.parse('2026-12-01T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

let seq = 0;
function doc(over: Partial<KnowledgeDocument> = {}): KnowledgeDocument {
  seq += 1;
  return {
    documentId: `d${seq}`,
    ownerId: 'u1',
    batchId: 'b1',
    rawUrl: `https://example.com/${seq}`,
    canonicalUrl: `https://example.com/${seq}`,
    status: 'completed',
    recommendationState: 'READ',
    scores: { relevance: 50, novelty: 50, redundancy: 0, freshness: 50, mkv: 50 },
    createdAt: iso(NOW - DAY),
    updatedAt: iso(NOW - DAY),
    ...over,
  } as KnowledgeDocument;
}

describe('selectWeeklyDigest', () => {
  it('lists a starred doc until it has been sent the maximum times, then only counts it', () => {
    const fresh = doc({ starred: true, digestSentCount: DIGEST_MAX_REPEATS - 1 });
    const seen = doc({ starred: true, digestSentCount: DIGEST_MAX_REPEATS });
    const r = selectWeeklyDigest([fresh, seen], NOW);
    expect(r.favorites.map((d) => d.documentId)).toEqual([fresh.documentId]);
    expect(r.alreadySent).toBe(1);
  });

  it('keeps old starred docs (user intent) but drops old non-starred ones', () => {
    const oldStarred = doc({ starred: true, updatedAt: iso(NOW - 60 * DAY) });
    const oldRead = doc({ updatedAt: iso(NOW - 60 * DAY) });
    const r = selectWeeklyDigest([oldStarred, oldRead], NOW);
    expect(r.favorites).toHaveLength(1);
    expect(r.read).toHaveLength(0);
  });

  it('never lists archived docs and never counts SKIP as already sent', () => {
    const archived = doc({ archived: true });
    const skipSeen = doc({ recommendationState: 'SKIP', digestSentCount: DIGEST_MAX_REPEATS });
    const r = selectWeeklyDigest([archived, skipSeen], NOW);
    expect(r.read).toHaveLength(0);
    expect(r.skip).toHaveLength(0);
    expect(r.alreadySent).toBe(0);
    expect(r.total).toBe(0);
  });

  it('groups recent docs by state, highest MKV first', () => {
    const low = doc({ scores: { relevance: 0, novelty: 0, redundancy: 0, freshness: 0, mkv: 10 } });
    const high = doc({
      scores: { relevance: 0, novelty: 0, redundancy: 0, freshness: 0, mkv: 90 },
    });
    const skim = doc({ recommendationState: 'SKIM' });
    const r = selectWeeklyDigest([low, high, skim], NOW);
    expect(r.read.map((d) => d.documentId)).toEqual([high.documentId, low.documentId]);
    expect(r.skim).toHaveLength(1);
    expect(r.total).toBe(3);
  });
});

describe('selectMonthlyReview', () => {
  it('returns a bounded review list and the full eligible total', () => {
    const docs = Array.from({ length: DIGEST_MONTHLY_OLDEST + 3 }, (_, i) =>
      doc({ createdAt: iso(NOW - (i + 1) * DAY) })
    );
    const r = selectMonthlyReview(docs);
    expect(r.total).toBe(DIGEST_MONTHLY_OLDEST + 3);
    expect(r.items).toHaveLength(DIGEST_MONTHLY_OLDEST);
    expect(r.items[0].documentId).toBe(docs[docs.length - 1].documentId);
  });

  it('includes starred SKIP docs but leaves out plain SKIP and archived ones', () => {
    const starredSkip = doc({ recommendationState: 'SKIP', starred: true });
    const plainSkip = doc({ recommendationState: 'SKIP' });
    const archived = doc({ archived: true });
    const r = selectMonthlyReview([starredSkip, plainSkip, archived]);
    expect(r.items.map((d) => d.documentId)).toEqual([starredSkip.documentId]);
    expect(r.total).toBe(1);
  });

  it('drops documents with an explicit knowledge signal from recommendation surfaces', () => {
    const known = doc({ knowledgeSignal: 'known' });
    const read = doc({ knowledgeSignal: 'read' });
    const fresh = doc();
    const r = selectWeeklyDigest([known, read, fresh], NOW);
    expect(r.read.map((d) => d.documentId)).toEqual([fresh.documentId]);
    expect(r.total).toBe(1);
  });
});
