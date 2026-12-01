import { useEffect } from 'react';

// Shared across hook instances so nested modals lock the page only once.
let lockCount = 0;
let savedScrollY = 0;

function lockBody() {
  savedScrollY = window.scrollY;
  const { style } = document.body;
  style.position = 'fixed';
  style.top = `-${savedScrollY}px`;
  style.left = '0';
  style.right = '0';
  style.width = '100%';
}

function unlockBody() {
  const { style } = document.body;
  style.position = '';
  style.top = '';
  style.left = '';
  style.right = '';
  style.width = '';
  window.scrollTo(0, savedScrollY);
}

/**
 * Freezes the page behind a modal while it is mounted. `overflow: hidden` is not
 * enough on iOS Safari: touch scrolling still moves the content underneath.
 */
export function useScrollLock() {
  useEffect(() => {
    if (lockCount++ === 0) lockBody();
    return () => {
      if (--lockCount === 0) unlockBody();
    };
  }, []);
}
