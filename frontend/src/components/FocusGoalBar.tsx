import { useState, type FormEvent } from 'react';
import { Check, Pencil, Target, Trash2, X } from 'lucide-react';
import type { FocusState } from '@app/shared';

const MAX_VISIBLE_RECENT = 6;

/**
 * "What do you want to learn now?" — sets the temporary learning goal. It never
 * edits the permanent Knowledge Profile; "General" returns to the global ranking.
 */
export default function FocusGoalBar({
  focus,
  busy,
  unavailable = false,
  error,
  onCreate,
  onSelect,
  onEdit,
  onDelete,
  onPlan,
}: {
  focus: FocusState;
  busy: boolean;
  /** The server does not offer the focus API (yet): the bar explains instead of failing. */
  unavailable?: boolean;
  error: string;
  onCreate: (text: string) => Promise<void>;
  onSelect: (goalId: string | null) => Promise<void>;
  onEdit: (goalId: string, text: string) => Promise<void>;
  onDelete: (goalId: string) => Promise<void>;
  onPlan: (goalId: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const active = focus.goals.find((goal) => goal.goalId === focus.activeGoalId) ?? null;
  const recent = [...focus.goals]
    .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
    .slice(0, MAX_VISIBLE_RECENT);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    if (editing && active) await onEdit(active.goalId, value);
    else await onCreate(value);
    setText('');
    setEditing(false);
  };

  const startEdit = () => {
    if (!active) return;
    setText(active.text);
    setEditing(true);
  };

  return (
    <section
      aria-labelledby="learn-now"
      className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4"
    >
      <h2 id="learn-now" className="flex items-center gap-2 text-base font-semibold text-gray-900">
        <Target className="h-4 w-4 text-indigo-600" /> What do you want to learn now?
      </h2>
      {unavailable && (
        <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Learning goals are not available on this server yet. The backend needs the latest version.
        </p>
      )}
      <form onSubmit={(event) => void submit(event)} className="mt-2 flex gap-2">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={200}
          placeholder="e.g. Anthropic certifications, Obsidian and MCP"
          aria-label="Learning goal"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 sm:text-sm"
        />
        <button
          type="submit"
          disabled={busy || unavailable || !text.trim()}
          className="shrink-0 cursor-pointer rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {editing ? 'Save' : 'Focus'}
        </button>
        {editing && (
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setText('');
            }}
            aria-label="Cancel edit"
            className="shrink-0 cursor-pointer rounded-lg px-2 text-gray-500 hover:bg-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void onSelect(null)}
          aria-pressed={!active}
          className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium ${
            active
              ? 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
              : 'border-indigo-600 bg-indigo-600 text-white'
          }`}
        >
          General
        </button>
        {recent.map((goal) => {
          const isActive = goal.goalId === focus.activeGoalId;
          return (
            <button
              key={goal.goalId}
              type="button"
              disabled={busy}
              onClick={() => void onSelect(goal.goalId)}
              aria-pressed={isActive}
              className={`inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium ${
                isActive
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
              }`}
            >
              {isActive && <Check className="h-3 w-3 shrink-0" />}
              <span className="truncate">{goal.text}</span>
            </button>
          );
        })}
      </div>

      {active && (
        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-gray-600">
          <span>
            Showing what helps with <strong>{active.text}</strong>. Your profile is unchanged.
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onPlan(active.goalId)}
              className="cursor-pointer rounded-full border border-indigo-300 bg-white px-3 py-1 font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
            >
              Reading plan
            </button>
            <button
              type="button"
              onClick={startEdit}
              aria-label="Edit goal"
              className="cursor-pointer rounded p-1.5 hover:bg-white"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void onDelete(active.goalId)}
              aria-label="Delete goal"
              className="cursor-pointer rounded p-1.5 text-red-600 hover:bg-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}
