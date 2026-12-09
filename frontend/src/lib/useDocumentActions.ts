import { useState, type Dispatch, type SetStateAction } from 'react';
import type { KnowledgeDocument, KnowledgeSignal } from '@app/shared';
import { deleteDocument, patchDocument, reanalyzeDocument } from './documents';

/** Shared mutations for document lists (Focus, Favorites). */
export function useDocumentActions(
  setDocuments: Dispatch<SetStateAction<KnowledgeDocument[]>>,
  onReload?: () => Promise<void>
) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const replace = (doc: KnowledgeDocument) => {
    setDocuments((previous) =>
      previous.map((item) => (item.documentId === doc.documentId ? { ...item, ...doc } : item))
    );
  };

  const toggleFavorite = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    setError('');
    try {
      replace(await patchDocument(doc.documentId, { starred: !doc.starred }));
    } catch (err) {
      setError((err as Error).message || 'Failed to update the favorite.');
    } finally {
      setBusyId(null);
    }
  };

  /** "Already read" / "I know this". Selecting the active signal clears it. */
  const toggleKnowledge = async (doc: KnowledgeDocument, signal: KnowledgeSignal) => {
    setBusyId(doc.documentId);
    setError('');
    try {
      const next = doc.knowledgeSignal === signal ? null : signal;
      const updated = await patchDocument(doc.documentId, { knowledgeSignal: next });
      // A cleared signal is absent from the response: set it explicitly so the merge drops it.
      replace({ ...updated, knowledgeSignal: updated.knowledgeSignal });
    } catch (err) {
      setError((err as Error).message || 'Failed to update the document.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleArchive = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    setError('');
    try {
      replace(await patchDocument(doc.documentId, { archived: !doc.archived }));
    } catch (err) {
      setError((err as Error).message || 'Failed to update the document.');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (doc: KnowledgeDocument) => {
    if (
      !window.confirm(
        'This permanently deletes the document. You may re-import it later. Continue?'
      )
    ) {
      return;
    }
    setBusyId(doc.documentId);
    setError('');
    try {
      await deleteDocument(doc.documentId);
      setDocuments((previous) => previous.filter((item) => item.documentId !== doc.documentId));
    } catch (err) {
      setError((err as Error).message || 'Failed to delete the document.');
    } finally {
      setBusyId(null);
    }
  };

  const reanalyze = async (doc: KnowledgeDocument) => {
    setBusyId(doc.documentId);
    setError('');
    try {
      await reanalyzeDocument(doc.documentId);
      await onReload?.();
    } catch (err) {
      setError((err as Error).message || 'Failed to re-analyze the document.');
    } finally {
      setBusyId(null);
    }
  };

  return {
    busyId,
    error,
    setError,
    toggleFavorite,
    toggleKnowledge,
    toggleArchive,
    remove,
    reanalyze,
  };
}
