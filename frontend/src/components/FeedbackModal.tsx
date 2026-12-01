import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useScrollLock } from '../lib/useScrollLock';

const APP_NAME = 'read-worthy';
const MIN_DESCRIPTION_LENGTH = 10;
const CLOSE_DELAY_MS = 2000;

type FeedbackType = 'bug' | 'feature';
type Status = 'idle' | 'sending' | 'success' | 'error';

interface FeedbackModalProps {
  /** Base URL of the shared feedback-to-github service. */
  apiUrl: string;
  userEmail?: string;
  onClose: () => void;
}

export default function FeedbackModal({ apiUrl, userEmail, onClose }: FeedbackModalProps) {
  const [type, setType] = useState<FeedbackType>('feature');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  useScrollLock();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (status !== 'success') return;
    const timer = setTimeout(onClose, CLOSE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [status, onClose]);

  const handleSubmit = async () => {
    if (description.trim().length < MIN_DESCRIPTION_LENGTH) {
      setErrorMsg(`Write at least ${MIN_DESCRIPTION_LENGTH} characters.`);
      return;
    }
    setStatus('sending');
    setErrorMsg('');
    try {
      const response = await fetch(`${apiUrl}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: APP_NAME,
          type,
          description: description.trim(),
          userEmail,
          metadata: { url: window.location.href, userAgent: navigator.userAgent },
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? `Error ${response.status}`);
      }
      setStatus('success');
      setDescription('');
    } catch (err) {
      console.error('Feedback submit failed', err);
      setStatus('error');
      setErrorMsg('Could not send your feedback. Please try again.');
    }
  };

  const typeButtonCls = (selected: boolean) =>
    `flex-1 rounded-lg border px-3 py-2 text-sm font-medium ${
      selected
        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Send feedback"
      onClick={onClose}
    >
      <div
        className="scroll-hint-y relative max-h-[85dvh] w-full max-w-sm rounded-xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 className="text-lg font-semibold text-gray-900">Feedback</h2>

        {status === 'success' ? (
          <p className="mt-4 text-center text-sm text-gray-600">
            Received. Thanks for your feedback!
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setType('feature')}
                className={typeButtonCls(type === 'feature')}
              >
                Idea
              </button>
              <button
                type="button"
                onClick={() => setType('bug')}
                className={typeButtonCls(type === 'bug')}
              >
                Bug
              </button>
            </div>

            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-label="Feedback description"
              placeholder={
                type === 'bug'
                  ? 'Describe the problem. What did you expect to happen?'
                  : 'Describe your idea. What would you like the app to do?'
              }
              rows={4}
              className="w-full resize-none rounded-lg border border-gray-300 p-3 text-base text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />

            {errorMsg && <p className="text-xs text-red-600">{errorMsg}</p>}

            <button
              type="button"
              onClick={handleSubmit}
              disabled={status === 'sending'}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {status === 'sending' ? 'Sending…' : 'Send'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
