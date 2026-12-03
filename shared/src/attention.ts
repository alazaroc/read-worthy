import type { RecommendationState } from './constants.js';

export interface AttentionCounts extends Record<RecommendationState, number> {
  total: number;
  failed?: number;
}

export interface AttentionSummary {
  total: number;
  read: number;
  skim: number;
  skip: number;
  /** SKIM + SKIP: documents that do not need a full read. Not "time saved". */
  noFullRead: number;
}

/**
 * Honest, non-behavioural summary of a triage result. We only know what the
 * system recommended; we do NOT know what the user actually read, so this
 * deliberately avoids claiming minutes or attention "saved".
 */
export function summarizeAttention(counts: AttentionCounts): AttentionSummary {
  const read = Math.max(0, counts.READ);
  const skim = Math.max(0, counts.SKIM);
  const skip = Math.max(0, counts.SKIP);
  return {
    total: Math.max(0, counts.total),
    read,
    skim,
    skip,
    noFullRead: skim + skip,
  };
}
