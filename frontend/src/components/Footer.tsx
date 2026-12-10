import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import GithubIcon from './ui/GithubIcon';
import FeedbackModal from './FeedbackModal';
import { useScrollLock } from '../lib/useScrollLock';

// Optional feedback service, set at deploy time. Without it, "Feedback" links to GitHub Issues.
const getFeedbackApiUrl = () => (import.meta.env.VITE_FEEDBACK_API_URL as string | undefined) || '';

// Injected at build time from the root package.json (the release version).
const APP_VERSION = `v${__APP_VERSION__}`;
const REPO_URL = 'https://github.com/alazaroc/read-worthy';
const ISSUES_URL = `${REPO_URL}/issues/new`;
const BLOG_URL = 'https://www.playingaws.com';
const GITHUB_URL = 'https://github.com/alazaroc';
const LINKEDIN_URL = 'https://www.linkedin.com/in/alejandrolazaro';

export default function Footer() {
  const [aboutOpen, setAboutOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const FEEDBACK_API_URL = getFeedbackApiUrl();

  return (
    <>
      <footer className="mt-2 border-t border-gray-200 px-4 py-4 text-center text-xs text-gray-500">
        <nav className="app-shell-width flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setAboutOpen(true)}
            className="font-medium text-gray-600 hover:text-indigo-600"
          >
            About
          </button>
          <span aria-hidden className="text-gray-300">
            ·
          </span>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-gray-600 hover:text-indigo-600"
          >
            <GithubIcon className="h-3.5 w-3.5" />
            GitHub
          </a>
          <span aria-hidden className="text-gray-300">
            ·
          </span>
          {FEEDBACK_API_URL ? (
            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              className="font-medium text-gray-600 hover:text-indigo-600"
            >
              Feedback
            </button>
          ) : (
            <a
              href={ISSUES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-gray-600 hover:text-indigo-600"
            >
              Feedback
            </a>
          )}
          <span aria-hidden className="text-gray-300">
            ·
          </span>
          <span>{APP_VERSION}</span>
        </nav>
      </footer>

      {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)} />}
      {feedbackOpen && FEEDBACK_API_URL && (
        <FeedbackModal apiUrl={FEEDBACK_API_URL} onClose={() => setFeedbackOpen(false)} />
      )}
    </>
  );
}

function AboutModal({ onClose }: { onClose: () => void }) {
  useScrollLock();

  // Escape closes the modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="About Read Worthy"
      onClick={onClose}
    >
      <div
        className="scroll-hint-y relative max-h-[85dvh] w-full max-w-md rounded-xl bg-white p-6 shadow-xl"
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

        <div className="flex items-center gap-2">
          <img src="/logo.svg" alt="" className="h-7 w-7" />
          <h2 className="text-lg font-semibold text-gray-900">Read Worthy</h2>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-gray-600">
          Paste the links you keep meaning to read. Each one is fetched, extracted and scored for
          how much it is worth your attention, so you can read what matters and skip the rest — only
          what is read-worthy.
        </p>

        <p className="mt-3 text-sm leading-relaxed text-gray-600">
          This is an open-source project.{' '}
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-indigo-600 hover:underline"
          >
            View the code on GitHub
          </a>
          .
        </p>

        <div className="mt-5 border-t border-gray-100 pt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Who built it</p>
          <p className="mt-1 text-sm text-gray-600">
            Built by Alejandro Lázaro, AWS Community Builder &amp; Kiro Ambassador.
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <a
              href={BLOG_URL}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 hover:underline"
            >
              Blog
            </a>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 hover:underline"
            >
              GitHub
            </a>
            <a
              href={LINKEDIN_URL}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 hover:underline"
            >
              LinkedIn
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
