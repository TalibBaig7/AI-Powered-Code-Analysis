/**
 * Monaco, trimmed to what this app needs. This module (and everything it
 * imports) lives in a lazily loaded chunk, so it never blocks the first render.
 *
 * - Editor core + a curated set of editing features (no full `editor.main`).
 * - Monarch syntax definitions for the 14 supported languages. Each
 *   language's tokenizer is itself loaded on demand.
 * - JSON gets Monaco's JSON language service (validation) via a small worker.
 *   The heavy TypeScript/CSS/HTML language services are deliberately left out.
 */
import * as monaco from 'monaco-editor/editor/editor.api';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker';

// Editing features
import 'monaco-editor/features/codicon/register';
import 'monaco-editor/features/bracketMatching/register';
import 'monaco-editor/features/caretOperations/register';
import 'monaco-editor/features/clipboard/register';
import 'monaco-editor/features/comment/register';
import 'monaco-editor/features/contextmenu/register';
import 'monaco-editor/features/cursorUndo/register';
import 'monaco-editor/features/find/register';
import 'monaco-editor/features/folding/register';
import 'monaco-editor/features/gotoError/register';
import 'monaco-editor/features/hover/register';
import 'monaco-editor/features/indentation/register';
import 'monaco-editor/features/linesOperations/register';
import 'monaco-editor/features/multicursor/register';
import 'monaco-editor/features/smartSelect/register';
import 'monaco-editor/features/suggest/register';
import 'monaco-editor/features/snippet/register';
import 'monaco-editor/features/toggleTabFocusMode/register';
import 'monaco-editor/features/tokenization/register';
import 'monaco-editor/features/wordHighlighter/register';
import 'monaco-editor/features/wordOperations/register';

// Languages (syntax highlighting, brackets, auto-indent rules, comments)
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/typescript/register';
import 'monaco-editor/languages/definitions/python/register';
import 'monaco-editor/languages/definitions/java/register';
import 'monaco-editor/languages/definitions/cpp/register';
import 'monaco-editor/languages/definitions/csharp/register';
import 'monaco-editor/languages/definitions/go/register';
import 'monaco-editor/languages/definitions/rust/register';
import 'monaco-editor/languages/definitions/php/register';
import 'monaco-editor/languages/definitions/sql/register';
import 'monaco-editor/languages/definitions/html/register';
import 'monaco-editor/languages/definitions/css/register';
import 'monaco-editor/languages/features/json/register';

self.MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === 'json') return new JsonWorker();
    return new EditorWorker();
  },
};

export const THEME = 'codereview-dark';

/** Builds the editor theme from the app's CSS custom properties. */
function defineTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => (css.getPropertyValue(name).trim() || fallback);
  const hex = (name, fallback) => v(name, fallback).replace('#', '');

  monaco.editor.defineTheme(THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: hex('--syntax-comment', '#6e7681'), fontStyle: 'italic' },
      { token: 'keyword', foreground: hex('--syntax-keyword', '#c792ea') },
      { token: 'string', foreground: hex('--syntax-string', '#a5d6a7') },
      { token: 'number', foreground: hex('--syntax-number', '#f78c6c') },
      { token: 'type', foreground: hex('--syntax-type', '#ffcb6b') },
      { token: 'identifier', foreground: hex('--text-primary', '#e6edf3') },
      { token: 'delimiter', foreground: hex('--syntax-punctuation', '#8b949e') },
      { token: 'tag', foreground: hex('--syntax-tag', '#7dd3fc') },
      { token: 'attribute.name', foreground: hex('--syntax-attr', '#ffcb6b') },
      { token: 'attribute.value', foreground: hex('--syntax-string', '#a5d6a7') },
      { token: 'string.key.json', foreground: hex('--syntax-tag', '#7dd3fc') },
      { token: 'string.value.json', foreground: hex('--syntax-string', '#a5d6a7') },
    ],
    colors: {
      'editor.background': v('--bg-primary', '#0a0e14'),
      'editor.foreground': v('--text-primary', '#e6edf3'),
      'editorLineNumber.foreground': v('--text-tertiary', '#6e7681'),
      'editorLineNumber.activeForeground': v('--text-secondary', '#8b949e'),
      'editor.lineHighlightBackground': v('--bg-secondary', '#0f1419'),
      'editor.selectionBackground': v('--selection', '#264f78'),
      'editorCursor.foreground': v('--accent-primary', '#3b82f6'),
      'editorIndentGuide.background1': v('--border-color', '#30363d'),
      'editorWidget.background': v('--bg-tertiary', '#161b22'),
      'editorWidget.border': v('--border-color', '#30363d'),
      'focusBorder': v('--accent-primary', '#3b82f6'),
      'scrollbarSlider.background': `${v('--border-color', '#30363d')}99`,
    },
  });
}

defineTheme();

export { monaco };
