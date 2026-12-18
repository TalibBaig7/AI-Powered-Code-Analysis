import { memo, useMemo } from 'react';
import { highlight } from '../lib/highlight';
import { useCopy } from '../hooks/useCopy';
import { CheckIcon, CopyIcon } from './Icons';

/** A fenced code block from the AI review, with highlighting and a copy button. */
export const CodeBlock = memo(function CodeBlock({ code, language }) {
  const { status, copy } = useCopy();
  const content = useMemo(() => highlight(code, language), [code, language]);

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span className="code-block-lang">{language || 'text'}</span>
        <button
          type="button"
          className={`code-copy ${status === 'copied' ? 'is-copied' : ''}`}
          onClick={() => copy(code)}
          aria-label={status === 'copied' ? 'Code copied' : language ? `Copy ${language} code` : 'Copy code'}
        >
          {status === 'copied' ? <CheckIcon /> : <CopyIcon />}
          <span aria-hidden="true">{status === 'copied' ? 'Copied' : status === 'error' ? 'Failed' : 'Copy'}</span>
        </button>
      </div>
      <pre className={language ? `language-${language}` : undefined} tabIndex={0}>
        <code>{content}</code>
      </pre>
    </div>
  );
});
