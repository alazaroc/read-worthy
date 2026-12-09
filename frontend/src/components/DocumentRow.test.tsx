import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { KnowledgeDocument } from '@app/shared';
import DocumentRow from './DocumentRow';

const doc = {
  documentId: 'd1',
  ownerId: 'u',
  batchId: 'b',
  rawUrl: 'https://e.com/a',
  canonicalUrl: 'https://e.com/a',
  status: 'completed',
  metadata: { title: 'A title' },
  extraction: {
    topics: ['Kubernetes', 'DevOps'],
    concepts: [],
    claims: [],
    difficulty: 'INTRO',
    summary: 'What the article says.',
  },
  scores: { relevance: 80, novelty: 70, redundancy: 5, freshness: 50, mkv: 80 },
  recommendationState: 'READ',
  explanation: 'It matches your interests. It also adds a new angle you lack.',
  createdAt: '',
  updatedAt: '',
} as unknown as KnowledgeDocument;

const noop = () => undefined;
const row = (props: Partial<Parameters<typeof DocumentRow>[0]> = {}) =>
  render(
    <MemoryRouter>
      <DocumentRow
        doc={doc}
        onToggleFavorite={noop}
        onToggleArchive={noop}
        onReanalyze={noop}
        onDelete={noop}
        {...props}
      />
    </MemoryRouter>
  );

describe('DocumentRow explanation', () => {
  it('shows the reason once, and expanded text only adds what is new', () => {
    row();
    expect(screen.getByText(/It matches your interests\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /details/i }));
    // The first sentence is not repeated; the rest appears as extra context.
    expect(screen.getAllByText(/It matches your interests\./)).toHaveLength(1);
    expect(screen.getByText(/It also adds a new angle you lack\./)).toBeInTheDocument();
    expect(screen.getByText('Kubernetes')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit topics' })).toBeInTheDocument();
  });

  it('keeps the goal reason apart from the general explanation', () => {
    row({
      contextual: { state: 'READ', change: 'promoted', reason: 'Matches this goal on kubernetes.' },
    });
    expect(screen.getByText('Matches this goal on kubernetes.')).toBeInTheDocument();
    expect(screen.queryByText(/^Why:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /details/i }));
    expect(screen.getByText(/In general:/)).toBeInTheDocument();
  });
});
