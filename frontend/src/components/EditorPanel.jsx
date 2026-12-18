import { memo, useId } from 'react';
import { LANGUAGES, MODES, MAX_CODE_CHARS, getLanguage, getMode } from '../config/options';
import { useCopy } from '../hooks/useCopy';
import { usePrefersReducedMotion } from '../hooks/useMediaQuery';
import { CodeEditor } from './editor/CodeEditor';
import { IconButton } from './IconButton';
import { CheckIcon, CodeIcon, CollapseIcon, CopyIcon, ExpandIcon, SparkleIcon, StopIcon, TrashIcon } from './Icons';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SUBMIT_SHORTCUT = { label: isMac ? '⌘ Enter' : 'Ctrl Enter', aria: isMac ? 'Meta+Enter' : 'Control+Enter' };

const numberFormat = new Intl.NumberFormat('en-US');

export const EditorPanel = memo(function EditorPanel({
  code, onCodeChange, language, onLanguageChange, mode, onModeChange,
  onSubmit, onStop, isStreaming, fullscreen, onToggleFullscreen, onClear, findings, editorApiRef, findingsNote,
}) {
  const ids = { language: useId(), mode: useId(), modeHint: useId(), counter: useId() };
  const reducedMotion = usePrefersReducedMotion();
  const { status: copyStatus, copy } = useCopy();

  const chars = code.length;
  const lines = code === '' ? 0 : code.split('\n').length;
  const overLimit = chars > MAX_CODE_CHARS;
  const empty = code.trim() === '';
  const canSubmit = !isStreaming && !empty && !overLimit;

  return (
    <section className={`editor-panel panel ${fullscreen ? 'is-fullscreen' : ''}`} aria-label="Code editor">
      <div className="panel-header">
        <h2 className="panel-title">
          <CodeIcon />
          <span>Your Code</span>
        </h2>
        <div className="panel-tools" role="toolbar" aria-label="Editor actions">
          <IconButton label={copyStatus === 'copied' ? 'Code copied' : 'Copy code'} onClick={() => copy(code)} disabled={empty}>
            {copyStatus === 'copied' ? <CheckIcon /> : <CopyIcon />}
          </IconButton>
          <IconButton label="Clear editor" onClick={onClear} disabled={code === '' || isStreaming}>
            <TrashIcon />
          </IconButton>
          <IconButton
            label={fullscreen ? 'Exit full screen' : 'Full screen editor'}
            shortcut={fullscreen ? { label: 'Esc', aria: 'Escape' } : undefined}
            pressed={fullscreen}
            onClick={onToggleFullscreen}
            tooltipSide={fullscreen ? 'left' : 'bottom'}
          >
            {fullscreen ? <CollapseIcon /> : <ExpandIcon />}
          </IconButton>
        </div>
      </div>

      <div className="options-bar">
        <div className="field">
          <label htmlFor={ids.language}>Language</label>
          <select id={ids.language} value={language} onChange={(e) => onLanguageChange(e.target.value)}>
            {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </div>
        <div className="field field-grow">
          <label htmlFor={ids.mode}>Review mode</label>
          <select id={ids.mode} value={mode} onChange={(e) => onModeChange(e.target.value)} aria-describedby={ids.modeHint}>
            {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <span id={ids.modeHint} className="visually-hidden">{getMode(mode).description}</span>
        </div>
        <div className="action-group">
          {isStreaming && (
            <button type="button" className="button button-secondary stop-button" onClick={onStop}>
              <StopIcon />
              Stop
            </button>
          )}
          <span className="tooltip-wrap tooltip-bottom">
            <button
              type="button"
              className={`button button-primary review-button ${isStreaming ? 'loading' : ''}`}
              onClick={onSubmit}
              disabled={!canSubmit}
              aria-keyshortcuts={SUBMIT_SHORTCUT.aria}
              aria-describedby={overLimit ? ids.counter : undefined}
            >
              {isStreaming ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  Analyzing…
                </>
              ) : (
                <>
                  <SparkleIcon />
                  Review Code
                </>
              )}
            </button>
            <span role="tooltip" className="tooltip">
              {getMode(mode).label} <kbd>{SUBMIT_SHORTCUT.label}</kbd>
            </span>
          </span>
        </div>
      </div>

      <div className="code-editor">
        <CodeEditor
          value={code}
          onChange={onCodeChange}
          monacoLanguage={getLanguage(language).monaco}
          onSubmit={onSubmit}
          ariaLabel={`Code editor, ${getLanguage(language).label}. Press ${SUBMIT_SHORTCUT.label} to review.`}
          reducedMotion={reducedMotion}
          findings={findings}
          apiRef={editorApiRef}
        />
      </div>

      <div className="status-bar">
        <span id={ids.counter} className={overLimit ? 'is-over' : undefined}>
          {numberFormat.format(lines)} {lines === 1 ? 'line' : 'lines'} · {numberFormat.format(chars)} / {numberFormat.format(MAX_CODE_CHARS)} characters
          {overLimit && ' (too long to review)'}
        </span>
        {findingsNote && <span className="status-findings">{findingsNote}</span>}
        <span className="status-hint" aria-hidden="true">
          <kbd>{SUBMIT_SHORTCUT.label}</kbd> to review
        </span>
      </div>
    </section>
  );
});
