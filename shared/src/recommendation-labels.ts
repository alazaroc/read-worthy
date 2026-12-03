import type { RecommendationState } from './constants.js';

// User-facing LABELS for the recommendation states. The internal values
// (READ / SKIM / SKIP) are the single source of truth for data, counters, the
// GSI and scoring — they are NEVER renamed. This is the one place the UI maps
// an internal state to the words the user reads, so the strings are not
// repeated across pages.
export const RECOMMENDATION_LABEL: Record<RecommendationState, string> = {
  READ: 'Read',
  SKIM: 'Skim',
  SKIP: 'Skip',
};

// Personal signals use a different vocabulary on purpose: they are NOT
// recommendation states and must never look like a fourth verdict.
export const FAVORITE_LABEL = 'Favorite';
export const FAVORITES_LABEL = 'Favorites';
export const KNOWLEDGE_SIGNAL_LABEL: Record<'read' | 'known', string> = {
  read: 'Already read',
  known: 'I know this',
};

// Convenience: the visible label for an internal state (falls back to the raw
// value if an unexpected state ever appears).
export function recommendationLabel(state: RecommendationState | string | undefined): string {
  if (!state) return '';
  return RECOMMENDATION_LABEL[state as RecommendationState] ?? state;
}
