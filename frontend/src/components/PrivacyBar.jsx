import { useId } from 'react';
import { ShieldIcon } from './Icons';

/** Privacy notice plus the opt-in "remember in this browser" control. */
export function PrivacyBar({ remember, onRememberChange, onClearSaved, saveFailed }) {
  const checkboxId = useId();
  const hintId = useId();
  return (
    <footer className="privacy-bar">
      <p className="privacy-notice">
        <ShieldIcon />
        <span>
          Your code is sent to Google Gemini for analysis and is not stored on our server. Don&apos;t submit confidential
          code, API keys, passwords or other credentials.
        </span>
      </p>
      <div className="privacy-controls">
        <label className="checkbox" htmlFor={checkboxId}>
          <input
            id={checkboxId}
            type="checkbox"
            checked={remember}
            onChange={(e) => onRememberChange(e.target.checked)}
            aria-describedby={hintId}
          />
          <span>Remember my code in this browser</span>
        </label>
        <span id={hintId} className="privacy-hint">
          {saveFailed
            ? 'Could not save: browser storage is unavailable or full.'
            : remember
              ? 'Code, language and mode are saved in this browser only (localStorage).'
              : 'Off: nothing is saved.'}
        </span>
        {remember && (
          <button type="button" className="link-button" onClick={onClearSaved}>
            Clear saved data
          </button>
        )}
      </div>
    </footer>
  );
}
