import { Component, lazy, Suspense, useEffect, useRef } from 'react';
import { isValidLocation } from '../../lib/findings';

// Monaco is loaded on demand, after the shell has rendered.
const MonacoEditor = lazy(() => import('./MonacoEditor'));

/**
 * Plain textarea used while Monaco loads, and as a permanent fallback if it
 * fails to load (e.g. a blocked chunk). Users can type immediately either way.
 */
function PlainEditor({ value, onChange, ariaLabel, loading, apiRef }) {
  const textareaRef = useRef(null);

  // Same navigation API as the Monaco editor: select the line range.
  useEffect(() => {
    if (!apiRef) return undefined;
    const api = {
      reveal(start, end) {
        const el = textareaRef.current;
        if (!el) return false;
        const lines = el.value.split(/\r\n|\r|\n/);
        if (!isValidLocation({ startLine: start, endLine: end }, lines.length)) return false;
        const offset = (n) => lines.slice(0, n - 1).reduce((sum, l) => sum + l.length + 1, 0);
        el.focus();
        el.setSelectionRange(offset(start), offset(end) + lines[end - 1].length);
        el.scrollTop = Math.max(0, (start - 3) * 22);
        return true;
      },
    };
    apiRef.current = api;
    return () => {
      if (apiRef.current === api) apiRef.current = null;
    };
  }, [apiRef]);

  return (
    <div className="plain-editor-wrap">
      <textarea
        ref={textareaRef}
        className="plain-editor"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
      />
      {loading && <span className="editor-loading" aria-hidden="true">Loading editor…</span>}
    </div>
  );
}

class EditorErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function CodeEditor(props) {
  const plain = (loading) => (
    <PlainEditor value={props.value} onChange={props.onChange} ariaLabel={props.ariaLabel} loading={loading} apiRef={props.apiRef} />
  );
  return (
    <EditorErrorBoundary fallback={plain(false)}>
      <Suspense fallback={plain(true)}>
        <MonacoEditor {...props} />
      </Suspense>
    </EditorErrorBoundary>
  );
}
