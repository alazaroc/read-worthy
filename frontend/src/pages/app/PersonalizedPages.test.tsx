import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { LibraryResponse } from '@app/shared';

vi.mock('../../lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false, logout: vi.fn(), refresh: vi.fn() }),
}));

import { api } from '../../lib/api';
import FocusPage from './FocusPage';
import FavoritesPage from './FavoritesPage';

const mockGet = vi.mocked(api.get);

function doc(partial: Record<string, unknown>) {
  return {
    documentId: 'd1',
    ownerId: 'u1',
    batchId: 'b1',
    rawUrl: 'https://example.com/a',
    canonicalUrl: 'https://example.com/a',
    status: 'completed',
    metadata: { title: 'A document', sourceDomain: 'example.com' },
    extraction: { topics: [], concepts: [], claims: [], difficulty: 'INTERMEDIATE', summary: '' },
    scores: { relevance: 80, novelty: 70, redundancy: 10, freshness: 50, mkv: 75 },
    recommendationState: 'READ',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

function response(documents: unknown[]): LibraryResponse {
  return {
    documents: documents as LibraryResponse['documents'],
    counts: { READ: 1, SKIM: 1, SKIP: 1, total: 3, failed: 0 },
  };
}

function renderPage(page: ReactNode) {
  return render(<MemoryRouter>{page}</MemoryRouter>);
}

describe('FocusPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts with one recommendation and keeps the rest as a summary', async () => {
    mockGet.mockResolvedValueOnce(
      response([
        doc({
          documentId: 'read',
          metadata: { title: 'Read this first' },
          scores: { relevance: 90, novelty: 80, redundancy: 5, freshness: 50, mkv: 90 },
        }),
        doc({
          documentId: 'skim',
          recommendationState: 'SKIM',
          metadata: { title: 'Skim this later' },
          scores: { relevance: 60, novelty: 50, redundancy: 20, freshness: 50, mkv: 55 },
        }),
        doc({
          documentId: 'skip',
          recommendationState: 'SKIP',
          metadata: { title: 'Skip this one' },
          scores: { relevance: 10, novelty: 20, redundancy: 80, freshness: 50, mkv: 10 },
        }),
      ])
    );

    renderPage(<FocusPage />);

    expect(await screen.findByText('Start here')).toBeInTheDocument();
    expect(screen.getByText('Read this first')).toBeInTheDocument();
    expect(screen.getByText('Also worth a look')).toBeInTheDocument();
    expect(screen.getByText('Skim this later')).toBeInTheDocument();
    expect(screen.getByText(/Filtered out, not hidden/i)).toBeInTheDocument();
    expect(screen.queryByText('Skip this one')).not.toBeInTheDocument();
  });

  it('shows a useful empty state before the first import', async () => {
    mockGet.mockResolvedValueOnce(response([]));

    renderPage(<FocusPage />);

    expect(await screen.findByText('What deserves your attention?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /add your first links/i })).toBeInTheDocument();
  });
});

describe('FavoritesPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows only active favorites, including a SKIP the user disagrees with', async () => {
    mockGet.mockResolvedValueOnce(
      response([
        doc({
          documentId: 'fav',
          starred: true,
          recommendationState: 'SKIP',
          metadata: { title: 'My favorite skip' },
        }),
        doc({ documentId: 'normal', metadata: { title: 'Not a favorite' } }),
        doc({
          documentId: 'archived',
          starred: true,
          archived: true,
          metadata: { title: 'Archived favorite' },
        }),
      ])
    );

    renderPage(<FavoritesPage />);

    expect(await screen.findByText('My favorite skip')).toBeInTheDocument();
    expect(screen.queryByText('Not a favorite')).not.toBeInTheDocument();
    expect(screen.queryByText('Archived favorite')).not.toBeInTheDocument();
    expect(screen.getByText('Favorite')).toBeInTheDocument();
  });
});
