import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Registers the service worker. vite.config.ts uses registerType "autoUpdate":
 * a new version activates by itself and the page reloads, with no prompt.
 */
export function RegisterServiceWorker() {
  useRegisterSW();
  return null;
}
