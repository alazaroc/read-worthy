import { useState } from 'react';
import { Pencil, RotateCcw, X } from 'lucide-react';

const MAX_TOPICS = 12;
const MAX_TOPIC_LENGTH = 60;

/**
 * Topics describe the CONTENT (AI-generated); labels are the user's own tags.
 * Editing replaces the topics of this document only, and can be undone.
 */
export default function TopicEditor({
  topics,
  aiTopics,
  isCustom,
  onSave,
}: {
  topics: string[];
  aiTopics: string[];
  isCustom: boolean;
  /** `null` restores the AI-generated topics. */
  onSave: (topics: string[] | null) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (next: string[] | null) => {
    setBusy(true);
    try {
      await onSave(next);
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const value = draft.trim().slice(0, MAX_TOPIC_LENGTH);
    setDraft('');
    if (!value || topics.some((t) => t.toLowerCase() === value.toLowerCase())) return;
    if (topics.length >= MAX_TOPICS) return;
    void save([...topics, value]);
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500">Topics</h3>
        {isCustom && <span className="text-xs text-indigo-600">edited by you</span>}
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1 text-xs text-gray-500 hover:text-indigo-700"
        >
          <Pencil className="h-3 w-3" /> {editing ? 'Done' : 'Edit topics'}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {topics.map((topic) => (
          <span
            key={topic}
            className="inline-flex items-center gap-1 rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-700"
          >
            {topic}
            {editing && (
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove topic ${topic}`}
                onClick={() => void save(topics.filter((t) => t !== topic))}
                className="cursor-pointer text-gray-400 hover:text-red-600"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
        {editing && topics.length < MAX_TOPICS && (
          <input
            value={draft}
            maxLength={MAX_TOPIC_LENGTH}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
            onBlur={add}
            placeholder="Add topic…"
            aria-label="Add topic"
            className="min-w-[7rem] rounded border border-gray-200 px-2 py-0.5 text-base focus:border-indigo-400 focus:outline-none sm:text-xs"
          />
        )}
      </div>
      {editing && isCustom && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void save(null)}
          className="inline-flex cursor-pointer items-center gap-1 text-xs text-gray-500 hover:text-indigo-700"
        >
          <RotateCcw className="h-3 w-3" /> Restore AI topics ({aiTopics.join(', ') || 'none'})
        </button>
      )}
    </div>
  );
}
