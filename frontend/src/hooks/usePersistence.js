import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Opt-in localStorage persistence for the editor's code, language and mode.
 *
 * Nothing is written unless the user turns "remember" on. Turning it off, or
 * clearing saved data, deletes the stored entry. Data never leaves the browser.
 */
export const STORAGE_KEY = 'codereview:saved:v1';
const SAVE_DELAY_MS = 400;

function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null; // e.g. disabled storage / privacy mode
  }
}

export function loadSaved() {
  try {
    const raw = safeStorage()?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.remember !== true) return null;
    return {
      code: typeof data.code === 'string' ? data.code : undefined,
      language: typeof data.language === 'string' ? data.language : undefined,
      mode: typeof data.mode === 'string' ? data.mode : undefined,
    };
  } catch {
    return null;
  }
}

function write(value) {
  try {
    const storage = safeStorage();
    if (!storage) return false;
    if (value === null) storage.removeItem(STORAGE_KEY);
    else storage.setItem(STORAGE_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false; // quota exceeded etc.
  }
}

/**
 * @param {{ code: string, language: string, mode: string }} values current editor values
 * @param {boolean} initialRemember whether saved data existed on load
 */
export function usePersistence(values, initialRemember) {
  const [remember, setRememberState] = useState(initialRemember);
  const [saveFailed, setSaveFailed] = useState(false);
  const timerRef = useRef(null);
  const { code, language, mode } = values;

  useEffect(() => {
    if (!remember) return undefined;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setSaveFailed(!write({ remember: true, code, language, mode, savedAt: new Date().toISOString() }));
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timerRef.current);
  }, [remember, code, language, mode]);

  const setRemember = useCallback((next) => {
    setRememberState(next);
    if (!next) {
      clearTimeout(timerRef.current);
      write(null);
      setSaveFailed(false);
    }
  }, []);

  const clearSaved = useCallback(() => setRemember(false), [setRemember]);

  return { remember, setRemember, clearSaved, saveFailed };
}
