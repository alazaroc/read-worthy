import { buildPlan, exportMarkdown, type KnowledgeDocument, type ReadingPlan } from '@app/shared';

function doc(id: string, title: string, over: Partial<KnowledgeDocument> = {}): KnowledgeDocument {
  return {
    documentId: id,
    ownerId: 'o',
    batchId: 'b',
    rawUrl: `https://e.com/${id}`,
    canonicalUrl: `https://e.com/${id}`,
    status: 'completed',
    metadata: { title },
    extraction: {
      topics: ['Anthropic'],
      concepts: ['claude', 'exam', 'certification'],
      claims: [],
      difficulty: 'INTRO',
      summary: 'A "quoted" summary.',
    },
    scores: { relevance: 5, novelty: 90, redundancy: 0, freshness: 50, mkv: 21 },
    recommendationState: 'SKIP',
    explanation: 'Because it is new.',
    readingMinutes: 7,
    userLabels: ['cert'],
    createdAt: '',
    updatedAt: '',
    ...over,
  } as KnowledgeDocument;
}

const exportedAt = '2026-12-09T00:00:00.000Z';
const docs = [
  doc('a', 'Claude exam guide'),
  doc('b', 'Archived Claude note', { archived: true }),
  doc('c', 'Gardening', {
    extraction: {
      topics: ['Gardening'],
      concepts: [],
      claims: [],
      difficulty: 'INTRO',
      summary: '',
    },
  }),
  doc('d', 'Broken', { degraded: true }),
];

describe('exportMarkdown', () => {
  it('exports one note per active analyzed document, with safe YAML and no scores', () => {
    const files = exportMarkdown(docs, { exportedAt });
    expect(files.map((f) => f.path.split('/')[1]).sort()).toEqual(['anthropic', 'gardening']);
    const note = files.find((f) => f.content.includes('Claude exam guide'))!;
    expect(note.content).toContain('source: "https://e.com/a"');
    expect(note.content).toContain('labels: ["cert"]');
    expect(note.content).toContain('recommendation: SKIP');
    expect(note.content).toContain('knowledge: none');
    expect(note.content).toContain('## Summary');
    expect(note.content).not.toMatch(/mkv|priority|score/i);
    expect(files.some((f) => f.content.includes('Archived Claude note'))).toBe(false);
  });

  it('keeps file names stable between exports', () => {
    expect(exportMarkdown(docs, { exportedAt }).map((f) => f.path)).toEqual(
      exportMarkdown(docs, { exportedAt: 'later' }).map((f) => f.path)
    );
  });

  it('exports a goal with the reason and a plan index linking the notes in order', () => {
    const goal = { text: 'Anthropic certifications', keywords: [] };
    const body = buildPlan(docs, goal);
    const plan: ReadingPlan = {
      ...body,
      planId: 'p',
      goalId: 'g',
      goalText: goal.text,
      done: ['a'],
      createdAt: '',
      updatedAt: '',
    };
    const files = exportMarkdown(docs, { goal, plan, exportedAt });
    const note = files.find(
      (f) => f.content.includes('Claude exam guide') && !f.path.includes('/plans/')
    )!;
    expect(note.content).toContain('goals: ["Anthropic certifications"]');
    expect(note.content).toContain('## For your goal');
    const index = files.find((f) => f.path.includes('/plans/'))!;
    expect(index.content).toContain('1. [x] [[');
    expect(index.content).toContain(note.path.replace(/\.md$/, ''));
  });

  it('includes archived notes only when asked, flagged', () => {
    const files = exportMarkdown(docs, { exportedAt, includeArchived: true });
    expect(files.find((f) => f.content.includes('Archived Claude note'))?.content).toContain(
      'archived: true'
    );
  });

  it('exports a topic through the user merges', () => {
    const files = exportMarkdown(docs, {
      exportedAt,
      topic: 'Claude',
      aliases: { claude: 'Anthropic' },
    });
    expect(files).toHaveLength(1);
  });
});
