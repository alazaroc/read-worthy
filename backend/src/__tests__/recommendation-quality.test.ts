import {
  evaluateRecommendationCases,
  deterministicQualityScorer,
  RECOMMENDATION_CASES,
} from '../evaluation/recommendation-quality.js';
import { scoresToRecommendationState, type Scores } from '@app/shared';

describe('recommendation quality golden set', () => {
  it('keeps the deterministic fallback aligned with the expected verdicts', async () => {
    const report = await evaluateRecommendationCases(deterministicQualityScorer);
    const failures = report.results
      .filter((result) => !result.passed)
      .map((result) => `${result.id}: expected ${result.expected}, got ${result.actual}`);

    expect(failures).toEqual([]);
    expect(report.accuracy).toBe(1);
    expect(report.total).toBe(RECOMMENDATION_CASES.length);
  });

  it('does not treat imported content as known without an explicit signal', async () => {
    const report = await evaluateRecommendationCases(deterministicQualityScorer);
    const imported = report.results.find((result) => result.id === 'imported-is-not-known');
    const known = report.results.find((result) => result.id === 'explicit-known-signal');

    expect(imported?.actual).toBe('READ');
    expect(known?.actual).toBe('SKIP');
  });
});

describe('recommendation quality guardrails', () => {
  const base: Scores = {
    relevance: 0,
    novelty: 100,
    redundancy: 0,
    freshness: 50,
    mkv: 55,
  };

  it('skips novel but irrelevant content instead of turning it into SKIM', () => {
    const result = scoresToRecommendationState(base, {
      isExactPriorDuplicate: false,
      now: new Date('2026-12-03T12:00:00Z'),
    });
    expect(result.state).toBe('SKIP');
  });

  it('keeps a relevant high-priority document as READ', () => {
    const result = scoresToRecommendationState(
      { ...base, relevance: 90, mkv: 85 },
      { isExactPriorDuplicate: false, now: new Date('2026-12-03T12:00:00Z') }
    );
    expect(result.state).toBe('READ');
  });
});
