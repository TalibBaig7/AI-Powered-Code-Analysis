import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import {
  DEFAULT_CODE, DEFAULT_LANGUAGE, DEFAULT_MODE, MAX_CODE_CHARS, isLanguage, isMode,
} from './config/options';
import { useReviewStream } from './hooks/useReviewStream';
import { loadSaved, usePersistence } from './hooks/usePersistence';
import { useMediaQuery } from './hooks/useMediaQuery';
import { EditorPanel } from './components/EditorPanel';
import { ReviewPanel } from './components/ReviewPanel';
import { preloadReviewViews } from './lib/markdownLoader';
import { SplitPane } from './components/SplitPane';
import { PrivacyBar } from './components/PrivacyBar';

const NO_FINDINGS = [];

const ANNOUNCEMENTS = {
  streaming: 'Reviewing code…',
  done: 'Review complete.',
  cancelled: 'Review stopped. The review is incomplete.',
  // Errors are announced by the alert in the review panel.
};

function App() {
  const [saved] = useState(loadSaved);
  const [code, setCode] = useState(saved?.code ?? DEFAULT_CODE);
  const [language, setLanguage] = useState(isLanguage(saved?.language) ? saved.language : DEFAULT_LANGUAGE);
  const [mode, setMode] = useState(isMode(saved?.mode) ? saved.mode : DEFAULT_MODE);
  const persistence = usePersistence({ code, language, mode }, Boolean(saved));

  const review = useReviewStream();
  const { start, stop, isStreaming, status, truncated, findings, request } = review;
  const editorApiRef = useRef(null);

  // Findings belong to the exact code snapshot that was reviewed. Any edit
  // makes them outdated: they're removed from the editor and marked in the list.
  const stale = Boolean(request) && code !== request.code;
  const editorFindings = useMemo(() => (stale || findings.length === 0 ? NO_FINDINGS : findings), [stale, findings]);
  const locatedCount = editorFindings.filter((f) => f.location).length;
  const findingsNote = stale && findings.length > 0
    ? 'Findings outdated: code changed'
    : locatedCount > 0
      ? `${locatedCount} AI ${locatedCount === 1 ? 'finding' : 'findings'} highlighted`
      : '';

  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [tab, setTab] = useState('code');
  const [fullscreen, setFullscreen] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  // Latest values for stable callbacks (keyboard shortcuts, Monaco command).
  const latest = useRef({});
  useEffect(() => {
    latest.current = { code, language, mode, isStreaming, isDesktop };
  });

  const submit = useCallback(() => {
    const { code: c, language: l, mode: m, isStreaming: busy, isDesktop: desktop } = latest.current;
    if (busy || c.trim() === '' || c.length > MAX_CODE_CHARS) return;
    latest.current.isStreaming = true; // guard against a double trigger before re-render
    setFullscreen(false);
    if (!desktop) setTab('review');
    preloadReviewViews();
    start({ code: c, language: l, mode: m });
  }, [start]);

  const clearEditor = useCallback(() => {
    setCode('');
    setAnnouncement('Editor cleared. Press Control+Z in the editor to undo.');
  }, []);

  const toggleFullscreen = useCallback(() => setFullscreen((f) => !f), []);

  // Jump from a finding to its lines in the editor (switching tabs on mobile).
  const navigateToFinding = useCallback((location) => {
    if (!location) return;
    const reveal = () => editorApiRef.current?.reveal(location.startLine, location.endLine);
    if (latest.current.isDesktop) {
      reveal();
    } else {
      setTab('code');
      setTimeout(reveal, 50); // let the tab panel become visible first
    }
  }, []);

  // Warm the Markdown renderer once the page is idle, before the first review.
  useEffect(() => {
    const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1500));
    const cancel = window.cancelIdleCallback || clearTimeout;
    const handle = idle(() => preloadReviewViews());
    return () => cancel(handle);
  }, []);

  // Global shortcuts: Ctrl/Cmd+Enter to review, Escape to leave full screen.
  useEffect(() => {
    function onKeyDown(e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        if (e.defaultPrevented || e.target.closest?.('.monaco-host')) return; // Monaco handles its own
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape' && fullscreen && !e.defaultPrevented) {
        setFullscreen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [submit, fullscreen]);

  // Brief, polite status announcements; the streamed text itself is not announced.
  const findingsSuffix = findings.length === 1 ? ' 1 finding.' : ` ${findings.length} findings.`;
  const statusAnnouncement =
    status === 'done'
      ? `${truncated ? 'Review complete, but it may be cut off.' : 'Review complete.'}${findingsSuffix}`
      : ANNOUNCEMENTS[status] || '';

  const editor = (
    <EditorPanel
      code={code}
      onCodeChange={setCode}
      language={language}
      onLanguageChange={setLanguage}
      mode={mode}
      onModeChange={setMode}
      onSubmit={submit}
      onStop={stop}
      isStreaming={isStreaming}
      fullscreen={fullscreen}
      onToggleFullscreen={toggleFullscreen}
      onClear={clearEditor}
      findings={editorFindings}
      editorApiRef={editorApiRef}
      findingsNote={findingsNote}
    />
  );
  const reviewPanel = (
    <ReviewPanel key={review.id} review={review} mode={mode} stale={stale} onNavigate={navigateToFinding} onRerun={submit} />
  );

  const tabs = [
    { id: 'code', label: 'Code' },
    { id: 'review', label: 'Review' },
  ];
  const onTabKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = tab === 'code' ? 'review' : 'code';
      setTab(next);
      document.getElementById(`tab-${next}`)?.focus();
    }
  };

  return (
    <div className="app-container">
      <a className="skip-link" href="#main">Skip to editor</a>
      <header className="app-header">
        <div className="header-content">
          <h1 className="logo">
            <span className="logo-bracket" aria-hidden="true">{'<'}</span>
            <span className="logo-text">CodeReview</span>
            <span className="logo-bracket" aria-hidden="true">{'/>'}</span>
          </h1>
          <p className="tagline">AI-Powered Code Analysis</p>
        </div>
      </header>

      <main id="main" className="main-content">
        {isDesktop ? (
          <SplitPane left={editor} right={reviewPanel} label="Resize editor and review panels" />
        ) : (
          <>
            <div className="mobile-tabs" role="tablist" aria-label="Panels">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  id={`tab-${t.id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  aria-controls={`panel-${t.id}`}
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={onTabKeyDown}
                >
                  {t.label}
                  {t.id === 'review' && isStreaming && <span className="pulse-dot" aria-label="(in progress)" />}
                </button>
              ))}
            </div>
            <div role="tabpanel" id="panel-code" aria-labelledby="tab-code" className="tab-panel" hidden={tab !== 'code'}>
              {editor}
            </div>
            <div role="tabpanel" id="panel-review" aria-labelledby="tab-review" className="tab-panel" hidden={tab !== 'review'}>
              {reviewPanel}
            </div>
          </>
        )}
      </main>

      <PrivacyBar
        remember={persistence.remember}
        onRememberChange={persistence.setRemember}
        onClearSaved={persistence.clearSaved}
        saveFailed={persistence.saveFailed}
      />

      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {statusAnnouncement}
      </div>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </div>
  );
}

export default App;
