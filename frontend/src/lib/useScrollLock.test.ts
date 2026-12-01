import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useScrollLock } from './useScrollLock';

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  Object.defineProperty(window, 'scrollY', { value: 240, configurable: true });
});

describe('useScrollLock', () => {
  it('fixes the body at the current scroll offset and restores it on unmount', () => {
    const { unmount } = renderHook(() => useScrollLock());
    expect(document.body.style.position).toBe('fixed');
    expect(document.body.style.top).toBe('-240px');

    unmount();
    expect(document.body.style.position).toBe('');
    expect(document.body.style.top).toBe('');
    expect(window.scrollTo).toHaveBeenCalledWith(0, 240);
  });

  it('keeps the lock until the last nested modal closes', () => {
    const outer = renderHook(() => useScrollLock());
    const inner = renderHook(() => useScrollLock());

    inner.unmount();
    expect(document.body.style.position).toBe('fixed');

    outer.unmount();
    expect(document.body.style.position).toBe('');
  });
});
