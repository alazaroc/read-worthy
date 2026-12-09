import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('../../lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false, logout: vi.fn(), refresh: vi.fn() }),
}));

import { api } from '../../lib/api';
import ExploreTopicsPage from './ExploreTopicsPage';
import ReadingPlanPage from './ReadingPlanPage';
import FocusPage from './FocusPage';

const get = vi.mocked(api.get);
const put = vi.mocked(api.put);
const patch = vi.mocked(api.patch);

const doc = {
  documentId: 'd1',
  ownerId: 'u',
  batchId: 'b',
  rawUrl: 'https://e.com/a',
  canonicalUrl: 'https://e.com/a',
  status: 'completed',
  metadata: { title: 'Claude exam guide' },
  extraction: { topics: ['Anthropic'], concepts: [], claims: [], difficulty: 'INTRO', summary: '' },
  scores: { relevance: 80, novelty: 70, redundancy: 5, freshness: 50, mkv: 80 },
  recommendationState: 'READ',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => vi.clearAllMocks());

describe('ExploreTopicsPage', () => {
  it('lists topics with counts and merges selected ones', async () => {
    const group = (id: string, name: string) => ({
      id,
      name,
      aliases: [],
      documentIds: ['d1'],
      counts: { READ: 1, SKIM: 0, SKIP: 0 },
      pending: 1,
      pendingMinutes: 12,
      archived: 0,
      difficulty: {},
    });
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('/topics')
          ? { groups: [group('anthropic', 'Anthropic'), group('claude', 'Claude')], aliases: {} }
          : { documents: [doc], counts: { READ: 1, SKIM: 0, SKIP: 0, total: 1, failed: 0 } }
      )
    );
    put.mockResolvedValue({ aliases: {} });
    vi.spyOn(window, 'prompt').mockReturnValue('Anthropic');

    render(
      <MemoryRouter>
        <ExploreTopicsPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Claude')).toBeInTheDocument();
    expect(screen.getAllByText('1 Read')).toHaveLength(2);
    expect(screen.getAllByText(/12 min left to read/)).toHaveLength(2);

    fireEvent.click(screen.getByLabelText('Select Anthropic'));
    fireEvent.click(screen.getByLabelText('Select Claude'));
    fireEvent.click(screen.getByRole('button', { name: /merge selected/i }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/topics/aliases', {
        aliases: { anthropic: 'Anthropic', claude: 'Anthropic' },
      })
    );
  });
});

describe('ReadingPlanPage', () => {
  it('shows the stale banner, gaps and saves progress', async () => {
    get.mockResolvedValue({
      stale: true,
      plan: {
        planId: 'p1',
        goalId: 'g1',
        goalText: 'Anthropic certifications',
        done: [],
        fingerprint: 'x',
        totalMinutes: 10,
        excluded: { archived: 0, knownOrRead: 0 },
        leftOut: [],
        gaps: ['No advanced material for this goal in your library.'],
        items: [
          {
            documentId: 'd1',
            position: 1,
            title: 'Claude exam guide',
            url: 'https://e.com/a',
            level: 'intro',
            action: 'READ',
            minutes: 10,
            reason: 'Introductory. Start here.',
          },
        ],
      },
    });
    put.mockResolvedValue({ done: ['d1'] });

    render(
      <MemoryRouter initialEntries={['/app/plans/p1']}>
        <Routes>
          <Route path="/app/plans/:planId" element={<ReadingPlanPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('Claude exam guide')).toBeInTheDocument();
    expect(screen.getByText(/library or goal changed/i)).toBeInTheDocument();
    expect(screen.getByText(/No advanced material/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Mark "Claude exam guide" as done/));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/plans/p1/progress', { documentId: 'd1', done: true })
    );
  });
});

describe('quick actions on For you', () => {
  it('marks a link as already read without opening it, and it leaves the list', async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('/focus')
          ? { goals: [], activeGoalId: null }
          : { documents: [doc], counts: { READ: 1, SKIM: 0, SKIP: 0, total: 1, failed: 0 } }
      )
    );
    patch.mockResolvedValue({ ...doc, knowledgeSignal: 'read' });

    render(
      <MemoryRouter>
        <FocusPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: /mark read/i }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/documents/d1', { knowledgeSignal: 'read' })
    );
    await waitFor(() => expect(screen.queryByText('Claude exam guide')).not.toBeInTheDocument());
  });
});

describe('ExploreTopicsPage with many topics', () => {
  it('collapses single-link topics and applies suggested themes only after review', async () => {
    const mk = (i: number, links: number) => ({
      id: `t${i}`,
      name: `Topic ${i}`,
      aliases: [],
      documentIds: Array.from({ length: links }, (_, n) => `d${i}-${n}`),
      counts: { READ: links, SKIM: 0, SKIP: 0 },
      pending: links,
      pendingMinutes: links * 5,
      archived: 0,
      difficulty: {},
    });
    const groups = [mk(0, 3), ...Array.from({ length: 29 }, (_, i) => mk(i + 1, 1))];
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('/topics')
          ? { groups, aliases: {} }
          : { documents: [], counts: { READ: 0, SKIM: 0, SKIP: 0, total: 0, failed: 0 } }
      )
    );
    const post = vi.mocked(api.post);
    post.mockResolvedValue({
      themes: [{ name: 'Everything', topics: ['Topic 1', 'Topic 2'] }],
      aliases: { 'topic 1': 'Everything', 'topic 2': 'Everything' },
    });
    put.mockResolvedValue({ aliases: {} });

    render(
      <MemoryRouter>
        <ExploreTopicsPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Topics with a single link \(29\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /suggest themes/i }));
    expect(await screen.findByText('Everything')).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /apply themes/i }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/topics/aliases', {
        aliases: { 'topic 1': 'Everything', 'topic 2': 'Everything' },
      })
    );
  }, 20_000);
});

describe('FocusPage when the server has no focus API', () => {
  it('explains it instead of failing on every attempt', async () => {
    get.mockImplementation((path: string) =>
      path.startsWith('/focus')
        ? Promise.reject(new Error('Could not reach the server.'))
        : Promise.resolve({
            documents: [doc],
            counts: { READ: 1, SKIM: 0, SKIP: 0, total: 1, failed: 0 },
          })
    );
    render(
      <MemoryRouter>
        <FocusPage />
      </MemoryRouter>
    );
    expect(await screen.findByText(/not available on this server yet/i)).toBeInTheDocument();
    expect(screen.getByText('Claude exam guide')).toBeInTheDocument();
  });
});

describe('FocusPage partial matches', () => {
  it('keeps partial matches out of the main list and shows them in a collapsed section', async () => {
    const goal = {
      goalId: 'g1',
      text: 'Agentic DevOps',
      keywords: [],
      createdAt: '',
      updatedAt: '',
      lastUsedAt: '',
    };
    const item = (id: string, partial: boolean) => ({
      documentId: id,
      title: id,
      url: 'u',
      minutes: 5,
      globalState: 'SKIP',
      globalPriority: 10,
      contextualState: 'SKIM',
      contextualPriority: 50,
      goalRelevance: 60,
      change: 'promoted',
      reason: partial ? 'Partial match: not covered devops.' : 'Matches this goal.',
      matchedTerms: [],
      missingTerms: partial ? ['devops'] : [],
    });
    get.mockImplementation((path: string) => {
      if (path.startsWith('/focus/recommendations'))
        return Promise.resolve({
          goal,
          items: [item('full', false)],
          partial: [item('half', true)],
          excluded: { archived: 0, knownOrRead: 0, notAnalyzed: 0, unrelated: 0 },
        });
      if (path.startsWith('/focus')) return Promise.resolve({ goals: [goal], activeGoalId: 'g1' });
      return Promise.resolve({
        documents: [
          { ...doc, documentId: 'full', metadata: { title: 'Full match' } },
          { ...doc, documentId: 'half', metadata: { title: 'Half match' } },
        ],
        counts: { READ: 2, SKIM: 0, SKIP: 0, total: 2, failed: 0 },
      });
    });

    render(
      <MemoryRouter>
        <FocusPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Full match')).toBeInTheDocument();
    expect(screen.getByText(/Partial matches \(1\)/)).toBeInTheDocument();
    expect(screen.getByText('Half match')).toBeInTheDocument();
    expect(screen.getByText('Half match').closest('details')).not.toBeNull();
    expect(screen.getByText('Full match').closest('details')).toBeNull();
  });
});
