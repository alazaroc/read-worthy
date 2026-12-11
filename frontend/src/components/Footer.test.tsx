import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Footer from './Footer';

const FEEDBACK_URL = 'https://feedback.example.com';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Footer feedback link', () => {
  it('links to GitHub Issues without calling the API when VITE_FEEDBACK_API_URL is not set', () => {
    vi.stubEnv('VITE_FEEDBACK_API_URL', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<Footer />);
    const link = screen.getByRole('link', { name: 'Feedback' });
    expect(link.getAttribute('href')).toBe('https://github.com/alazaroc/read-worthy/issues/new');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    fireEvent.click(link);
    expect(screen.queryByLabelText('Feedback description')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sits between GitHub and the version when configured', () => {
    vi.stubEnv('VITE_FEEDBACK_API_URL', FEEDBACK_URL);
    render(<Footer />);
    const nav = screen.getByRole('navigation');
    const text = nav.textContent ?? '';
    expect(text.indexOf('GitHub')).toBeLessThan(text.indexOf('Feedback'));
    expect(text.indexOf('Feedback')).toBeLessThan(text.search(/v\d+\./));
  });

  it('rejects a too-short description without calling the API', () => {
    vi.stubEnv('VITE_FEEDBACK_API_URL', FEEDBACK_URL);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<Footer />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback' }));
    fireEvent.change(screen.getByLabelText('Feedback description'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText(/at least 10 characters/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the feedback with the read-worthy app name', async () => {
    vi.stubEnv('VITE_FEEDBACK_API_URL', FEEDBACK_URL);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    render(<Footer />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback' }));
    fireEvent.change(screen.getByLabelText('Feedback description'), {
      target: { value: 'Please add dark mode' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${FEEDBACK_URL}/api/feedback`);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      app: 'read-worthy',
      type: 'feature',
      description: 'Please add dark mode',
    });
    await screen.findByText(/Thanks for your feedback/);
  });
});
