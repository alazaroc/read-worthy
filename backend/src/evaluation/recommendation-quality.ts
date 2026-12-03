/**
 * Recommendation-quality evaluation.
 *
 * Unit tests prove the code is correct; this golden set measures whether the
 * RECOMMENDATION is useful. The same cases run against the deterministic
 * fallback in CI and against Bedrock on demand (`npm run eval:recommendations`).
 */

import {
  computeDeterministicScores,
  computeFreshness,
  scoresToRecommendationState,
  type Extraction,
  type Profile,
  type RecommendationState,
  type Scores,
} from '@app/shared';

const NOW = new Date('2026-12-03T12:00:00Z');

export interface RecommendationCase {
  id: string;
  title: string;
  profile: Profile;
  extraction?: Extraction;
  knownConcepts?: string[];
  publishedAt?: string;
  expectedState: RecommendationState;
  rationale: string;
}

export interface CaseResult {
  id: string;
  title: string;
  expected: RecommendationState;
  actual: RecommendationState;
  passed: boolean;
  scores: Scores;
  rationale: string;
}

export interface QualityReport {
  total: number;
  passed: number;
  accuracy: number;
  results: CaseResult[];
}

function profile(partial: Partial<Profile>): Profile {
  return {
    userId: 'eval-user',
    highInterests: [],
    mediumInterests: [],
    currentlyResearching: [],
    alreadyKnown: [],
    avoidContentTypes: [],
    activeContexts: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

function extraction(partial: Partial<Extraction>): Extraction {
  return {
    topics: [],
    concepts: [],
    claims: [],
    difficulty: 'INTERMEDIATE',
    summary: '',
    ...partial,
  };
}

export const RECOMMENDATION_CASES: RecommendationCase[] = [
  {
    id: 'intro-to-known-topic',
    title: 'Beginner material about something the user already masters',
    profile: profile({
      highInterests: ['backend engineering'],
      alreadyKnown: ['REST APIs', 'HTTP', 'JSON'],
    }),
    extraction: extraction({
      topics: ['backend engineering'],
      concepts: ['REST APIs', 'HTTP', 'JSON'],
      difficulty: 'INTRO',
      summary: 'A beginner introduction to REST.',
    }),
    expectedState: 'SKIP',
    rationale: 'High redundancy and no new capability must not consume attention.',
  },
  {
    id: 'advanced-new-pattern',
    title: 'Advanced pattern in an active interest',
    profile: profile({
      highInterests: ['serverless', 'event-driven architectures'],
      alreadyKnown: ['AWS Lambda'],
    }),
    extraction: extraction({
      topics: ['serverless', 'event-driven architectures'],
      concepts: ['idempotency', 'partial batch failure', 'DLQ redrive'],
      difficulty: 'ADVANCED',
      summary: 'A production pattern for idempotent event processing.',
    }),
    expectedState: 'READ',
    rationale: 'Relevant, novel and non-redundant material deserves full attention.',
  },
  {
    id: 'novel-but-irrelevant',
    title: 'High-quality novel content outside the user interests',
    profile: profile({ highInterests: ['Rust', 'systems programming'] }),
    extraction: extraction({
      topics: ['gardening'],
      concepts: ['soil composition', 'compost', 'irrigation'],
      difficulty: 'ADVANCED',
      summary: 'An excellent but unrelated guide to urban gardens.',
    }),
    expectedState: 'SKIP',
    rationale: 'Novelty alone must not turn an irrelevant document into SKIM.',
  },
  {
    id: 'partial-overlap',
    title: 'Partly known architecture material',
    profile: profile({
      highInterests: ['serverless', 'architecture'],
      alreadyKnown: ['Lambda', 'SQS'],
    }),
    extraction: extraction({
      topics: ['serverless', 'architecture'],
      concepts: ['Lambda', 'SQS', 'EventBridge', 'Step Functions'],
      difficulty: 'INTERMEDIATE',
      summary: 'An architecture overview with two new services.',
    }),
    expectedState: 'SKIM',
    rationale: 'Some new pieces are useful, but the document is not wholly new.',
  },
  {
    id: 'old-reference',
    title: 'Old reference material with little novelty',
    profile: profile({
      highInterests: ['Kubernetes', 'kubectl', 'ConfigMaps', 'Deployments'],
      alreadyKnown: ['Deployments', 'Services', 'ConfigMaps'],
    }),
    extraction: extraction({
      topics: ['Kubernetes'],
      concepts: ['Deployments', 'Services', 'ConfigMaps', 'kubectl'],
      difficulty: 'INTERMEDIATE',
      summary: 'A reference page mostly covering known primitives.',
    }),
    publishedAt: '2020-01-01T00:00:00.000Z',
    expectedState: 'SKIM',
    rationale: 'Relevant reference material can be skimmed; freshness is advisory.',
  },
  {
    id: 'explicit-known-signal',
    title: 'A document whose concepts the user explicitly marked as known',
    profile: profile({ highInterests: ['security'] }),
    extraction: extraction({
      topics: ['security'],
      concepts: ['IAM policy evaluation', 'permission boundaries'],
      difficulty: 'ADVANCED',
      summary: 'Advanced IAM evaluation.',
    }),
    knownConcepts: ['IAM policy evaluation', 'permission boundaries'],
    expectedState: 'SKIP',
    rationale: 'Explicit acquired knowledge must suppress novelty.',
  },
  {
    id: 'imported-is-not-known',
    title: 'Same document without any explicit knowledge signal',
    profile: profile({ highInterests: ['security'] }),
    extraction: extraction({
      topics: ['security'],
      concepts: ['IAM policy evaluation', 'permission boundaries'],
      difficulty: 'ADVANCED',
      summary: 'Advanced IAM evaluation.',
    }),
    knownConcepts: [],
    expectedState: 'READ',
    rationale: 'Importing a document must not make it redundant; only explicit knowledge does.',
  },
  {
    id: 'degraded-metadata-only',
    title: 'A document that could not be extracted',
    profile: profile({ highInterests: ['security'] }),
    extraction: undefined,
    expectedState: 'SKIP',
    rationale: 'Without readable content there is no evidence to recommend attention.',
  },
];

export type QualityScorer = (
  testCase: RecommendationCase
) => Promise<{ scores: Scores; reasoning?: string }>;

export async function evaluateRecommendationCases(
  scorer: QualityScorer,
  cases: RecommendationCase[] = RECOMMENDATION_CASES
): Promise<QualityReport> {
  const results: CaseResult[] = [];

  for (const testCase of cases) {
    const { scores } = await scorer(testCase);
    const { state } = scoresToRecommendationState(scores, {
      isExactPriorDuplicate: false,
      publishedAt: testCase.publishedAt,
      now: NOW,
    });
    results.push({
      id: testCase.id,
      title: testCase.title,
      expected: testCase.expectedState,
      actual: state,
      passed: state === testCase.expectedState,
      scores,
      rationale: testCase.rationale,
    });
  }

  const passed = results.filter((result) => result.passed).length;
  return {
    total: results.length,
    passed,
    accuracy: results.length === 0 ? 1 : passed / results.length,
    results,
  };
}

/** Offline scorer used by CI and as the production fallback. */
export const deterministicQualityScorer: QualityScorer = async (testCase) => {
  const freshness = computeFreshness({
    docConcepts: new Set(),
    docTopics: new Set(),
    interests: new Set(),
    known: new Set(),
    publishedAt: testCase.publishedAt,
    now: NOW,
    isExactPriorDuplicate: false,
  });
  return {
    scores: computeDeterministicScores({
      extraction: testCase.extraction,
      profile: testCase.profile,
      priorConcepts: testCase.knownConcepts ?? [],
      freshness,
      isDup: false,
      now: NOW,
    }),
  };
};
