import { summarizeAttention } from '@app/shared';

describe('summarizeAttention', () => {
  it('reports no-full-read counts without claiming time saved', () => {
    const summary = summarizeAttention({ READ: 2, SKIM: 3, SKIP: 5, total: 10 });
    expect(summary).toEqual({ total: 10, read: 2, skim: 3, skip: 5, noFullRead: 8 });
    expect(summary).not.toHaveProperty('minutesSaved');
  });

  it('clamps negative counters to zero', () => {
    const summary = summarizeAttention({ READ: -1, SKIM: 1, SKIP: 2, total: 3 });
    expect(summary.read).toBe(0);
    expect(summary.noFullRead).toBe(3);
  });
});
