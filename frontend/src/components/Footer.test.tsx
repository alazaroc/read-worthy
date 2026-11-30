import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Footer from './Footer';

const FEEDBACK_URL = 'https://feedback.example.com';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Footer feedback link', () => {
  it('uses the shared service URL when VITE_FEEDBACK_API_URL is not set', async () => {
    vi.stubEnv('VITE_FEEDBACK_API_URL', '');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    render(<Footer />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback' }));
    fireEvent.change(screen.getByLabelText('Feedback description'), {
      target: { value: 'Please add dark mode' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://lqzplpy842.execute-api.eu-south-2.amazonaws.com/api/feedback'
    );
  });

  it('sits between GitHub and the version when configured', () => {
    vi.stubEnv('VITE_FEEDBACK_API_URL', FEEDBACK_URL);
    render(<Footer />);
    const nav = screen.getByRole('navigation');
    const text = nav.textContent ?? '';
    expect(text.indexOf('GitHub')).toBeLessThan(text.indexOf('Feedback'));
    expect(text.indexOf('Feedback')).toBeLessThan(text.indexOf('v1.'));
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
