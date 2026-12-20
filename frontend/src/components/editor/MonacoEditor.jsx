import { useEffect, useRef } from 'react';
import { monaco, THEME } from './monacoSetup';
import { categoryLabel, severityLabel } from '../../config/options';
import { isValidLocation } from '../../lib/findings';

const MARKER_OWNER = 'ai-review';
const MARKER_SEVERITY = {
  critical: monaco.MarkerSeverity.Error,
  high: monaco.MarkerSeverity.Error,
  medium: monaco.MarkerSeverity.Warning,
  low: monaco.MarkerSeverity.Info,
  informational: monaco.MarkerSeverity.Hint,
};

function severityColor(severity) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--sev-${severity}`).trim() || '#8b949e';
}

/**
 * Thin, controlled wrapper around a Monaco editor instance.
 * `value` changes from outside (clear, restore) are applied as an edit, so they
 * can be undone with Ctrl/Cmd+Z.
 *
 * `findings` (already checked against the reviewed code snapshot) are shown as
 * markers (squiggles + hover text) and gutter/overview-ruler decorations.
 * `apiRef.current.reveal(start, end)` scrolls to and selects a line range.
 */
export default function MonacoEditor({ value, onChange, monacoLanguage, onSubmit, ariaLabel, reducedMotion, findings, apiRef }) {
  const containerRef = useRef(null);
  const editorRef = useRef(null);
  const decorationsRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const onSubmitRef = useRef(onSubmit);

  useEffect(() => {
    onChangeRef.current = onChange;
    onSubmitRef.current = onSubmit;
  });

  // Create once. Initial props are read only here; later changes are synced below.
  useEffect(() => {
    const editor = monaco.editor.create(containerRef.current, {
      value,
      language: monacoLanguage,
      theme: THEME,
      ariaLabel,
      automaticLayout: true,
      minimap: { enabled: false },
      fontFamily: '"JetBrains Mono", "Fira Code", "Fira Mono", monospace',
      fontLigatures: true,
      fontSize: 14,
      lineHeight: 22,
      padding: { top: 16, bottom: 16 },
      scrollBeyondLastLine: false,
      tabSize: 2,
      detectIndentation: true,
      autoIndent: 'full',
      autoClosingBrackets: 'languageDefined',
      autoClosingQuotes: 'languageDefined',
      matchBrackets: 'always',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: 'active', indentation: true },
      renderLineHighlight: 'line',
      smoothScrolling: !reducedMotion,
      cursorBlinking: reducedMotion ? 'solid' : 'smooth',
      cursorSmoothCaretAnimation: reducedMotion ? 'off' : 'on',
      wordBasedSuggestions: 'currentDocument',
      quickSuggestions: false,
      contextmenu: true,
      fixedOverflowWidgets: true,
      accessibilitySupport: 'auto',
    });
    editorRef.current = editor;
    decorationsRef.current = editor.createDecorationsCollection();

    const sub = editor.onDidChangeModelContent(() => onChangeRef.current(editor.getValue()));
    // CtrlCmd is Cmd on macOS; also accept Ctrl+Enter there (WinCtrl = the Ctrl key on every platform).
    const submit = () => onSubmitRef.current?.();
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, submit);
    editor.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.Enter, submit);

    return () => {
      sub.dispose();
      decorationsRef.current?.clear();
      editor.getModel()?.dispose();
      editor.dispose();
      editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External value changes (clear editor, restore saved code).
  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!model || model.getValue() === value) return;
    editor.pushUndoStop();
    editor.executeEdits('external', [{ range: model.getFullModelRange(), text: value }]);
    editor.pushUndoStop();
  }, [value]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (model) monaco.editor.setModelLanguage(model, monacoLanguage);
  }, [monacoLanguage]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      smoothScrolling: !reducedMotion,
      cursorBlinking: reducedMotion ? 'solid' : 'smooth',
      cursorSmoothCaretAnimation: reducedMotion ? 'off' : 'on',
    });
  }, [reducedMotion]);

  // AI findings -> markers + decorations. Ranges are re-checked against the model.
  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (!model) return;
    const total = model.getLineCount();
    const located = (findings || []).filter((f) => isValidLocation(f.location, total));

    monaco.editor.setModelMarkers(
      model,
      MARKER_OWNER,
      located.map((f) => ({
        startLineNumber: f.location.startLine,
        startColumn: model.getLineFirstNonWhitespaceColumn(f.location.startLine) || 1,
        endLineNumber: f.location.endLine,
        endColumn: model.getLineMaxColumn(f.location.endLine),
        severity: MARKER_SEVERITY[f.severity] ?? monaco.MarkerSeverity.Info,
        message: [f.title, f.explanation, f.suggestion && `Suggested fix: ${f.suggestion}`].filter(Boolean).join('\n\n'),
        source: `AI suggestion · ${severityLabel(f.severity)} · ${categoryLabel(f.category)} · not verified`,
        code: f.id,
      })),
    );

    decorationsRef.current?.set(
      located.map((f) => ({
        range: new monaco.Range(f.location.startLine, 1, f.location.endLine, 1),
        options: {
          isWholeLine: true,
          className: `ai-line sev-${f.severity}`,
          linesDecorationsClassName: `ai-gutter sev-${f.severity}`,
          overviewRuler: { color: severityColor(f.severity), position: monaco.editor.OverviewRulerLane.Right },
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      })),
    );
  }, [findings]);

  // Imperative navigation used by the findings list.
  useEffect(() => {
    if (!apiRef) return undefined;
    const api = {
      reveal(start, end) {
        const editor = editorRef.current;
        const model = editor?.getModel();
        if (!model || !isValidLocation({ startLine: start, endLine: end }, model.getLineCount())) return false;
        const range = new monaco.Range(start, 1, end, model.getLineMaxColumn(end));
        editor.revealRangeInCenter(range, reducedMotion ? 1 : 0);
        editor.setSelection(range);
        editor.focus();
        return true;
      },
    };
    apiRef.current = api;
    return () => {
      if (apiRef.current === api) apiRef.current = null;
    };
  }, [apiRef, reducedMotion]);

  return <div ref={containerRef} className="monaco-host" data-testid="monaco-host" />;
}
