import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import { FAVORITES_LABEL, type KnowledgeDocument } from '@app/shared';
import { useAuth } from '../../context/AuthContext';
import DocumentRow from '../../components/DocumentRow';
import { fetchAllDocuments } from '../../lib/documents';
import { useDocumentActions } from '../../lib/useDocumentActions';

export default function FavoritesPage() {
  useAuth();
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const result = await fetchAllDocuments();
      setDocuments(result.documents);
    } catch (err) {
      setLoadError((err as Error).message || 'Failed to load your favorites.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const actions = useDocumentActions(setDocuments, load);
  const favorites = documents.filter((doc) => doc.starred && !doc.archived);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">
          <Star className="h-5 w-5 fill-amber-400 text-amber-500" /> {FAVORITES_LABEL}
        </h1>
        <p className="text-sm text-gray-500">
          Your picks, independent of the AI verdict. A favorite is not a reading obligation.
        </p>
      </div>

      {loading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading your favorites">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-28 animate-pulse rounded-lg bg-gray-100" />
          ))}
        </div>
      ) : loadError || actions.error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-700">{loadError || actions.error}</p>
          <button
            onClick={() => void load()}
            className="mt-3 rounded bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      ) : favorites.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center">
          <Star className="mx-auto h-8 w-8 text-amber-400" />
          <p className="mt-3 text-sm font-medium text-gray-900">No favorites yet</p>
          <p className="mt-1 text-sm text-gray-500">
            Star the recommendations you want to find again, even when you disagree with the AI.
          </p>
          <Link
            to="/app/library"
            className="mt-4 inline-block rounded bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Browse your library
          </Link>
        </div>
      ) : (
        <ul className="space-y-2">
          {favorites.map((doc) => (
            <li key={doc.documentId}>
              <DocumentRow
                doc={doc}
                busy={actions.busyId === doc.documentId}
                onToggleFavorite={() => void actions.toggleFavorite(doc)}
                onToggleArchive={() => void actions.toggleArchive(doc)}
                onKnowledge={(signal) => void actions.toggleKnowledge(doc, signal)}
                onReanalyze={() => void actions.reanalyze(doc)}
                onDelete={() => void actions.remove(doc)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export { FavoritesPage };
