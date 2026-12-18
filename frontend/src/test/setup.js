import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom has no matchMedia: default to a desktop viewport without reduced motion.
beforeEach(() => {
  window.matchMedia = vi.fn((query) => ({
    matches: /min-width/.test(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});
