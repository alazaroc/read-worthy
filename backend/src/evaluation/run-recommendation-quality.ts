/**
 * On-demand Bedrock evaluation of the recommendation golden set.
 *
 * Requires AWS credentials + BEDROCK_MODEL_ID. Not run in CI because it calls
 * a paid model. Usage: npm run eval:recommendations -w backend
 */

import {
  computeFreshness,
  computeMkv,
  scoresToRecommendationState,
  type Scores,
} from '@app/shared';
import { bedrockScore } from '../lib/bedrock.js';
import {
  evaluateRecommendationCases,
  RECOMMENDATION_CASES,
  type QualityScorer,
} from './recommendation-quality.js';

const NOW = new Date();

const bedrockQualityScorer: QualityScorer = async (testCase) => {
  if (!testCase.extraction) {
    return {
      scores: { relevance: 0, novelty: 0, redundancy: 0, freshness: 50, mkv: 0 },
      reasoning: 'No extraction available.',
    };
  }

  const llm = await bedrockScore({
    extraction: testCase.extraction,
    profile: testCase.profile,
    knownConcepts: testCase.knownConcepts,
  });
  const freshness = computeFreshness({
    docConcepts: new Set(),
    docTopics: new Set(),
    interests: new Set(),
    known: new Set(),
    publishedAt: testCase.publishedAt,
    now: NOW,
    isExactPriorDuplicate: false,
  });
  const base: Scores = {
    relevance: llm.relevance,
    novelty: llm.novelty,
    redundancy: llm.redundancy,
    freshness,
    mkv: 0,
  };
  return {
    scores: { ...base, mkv: computeMkv(base) },
    reasoning: llm.reasoning,
  };
};

const report = await evaluateRecommendationCases(bedrockQualityScorer, RECOMMENDATION_CASES);
console.log(
  JSON.stringify(
    {
      ...report,
      results: report.results.map((result) => ({
        ...result,
        state: scoresToRecommendationState(result.scores, {
          isExactPriorDuplicate: false,
          now: NOW,
        }).state,
      })),
    },
    null,
    2
  )
);

if (report.accuracy < 1) process.exitCode = 1;
