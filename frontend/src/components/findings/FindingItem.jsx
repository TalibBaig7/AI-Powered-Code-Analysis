import { memo, useId } from 'react';
import { categoryLabel, severityLabel } from '../../config/options';
import { fixText, locationLabel } from '../../lib/findings';
import { useCopy } from '../../hooks/useCopy';
import { CodeBlock } from '../CodeBlock';
import { CheckIcon, ChevronIcon, CopyIcon, TargetIcon } from '../Icons';

/**
 * One finding as an accessible disclosure. All model-provided text is rendered
 * as plain text (React escapes it); corrected code goes through CodeBlock.
 */
export const FindingItem = memo(function FindingItem({ finding, expanded, onToggle, onNavigate, stale, language }) {
  const bodyId = useId();
  const { status, copy } = useCopy();
  const canNavigate = Boolean(finding.location) && !stale;
  const fix = fixText(finding);

  return (
    <li className={`finding sev-${finding.severity} ${stale ? 'is-stale' : ''}`}>
      <button
        type="button"
        className="finding-header"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={() => onToggle(finding.id)}
      >
        <ChevronIcon />
        <span className={`severity-badge sev-${finding.severity}`}>{severityLabel(finding.severity)}</span>
        <span className="finding-title">{finding.title}</span>
        <span className="finding-meta">
          <span className="finding-id">{finding.id}</span>
          <span>{locationLabel(finding.location)}</span>
        </span>
      </button>

      <div id={bodyId} className="finding-body" hidden={!expanded}>
        <p className="finding-category">
          <span className="visually-hidden">Category: </span>
          {categoryLabel(finding.category)}
        </p>
        <p className="finding-explanation">{finding.explanation}</p>
        {finding.suggestion && (
          <div className="finding-suggestion">
            <h4>Suggested fix</h4>
            <p>{finding.suggestion}</p>
          </div>
        )}
        {finding.fixedCode && <CodeBlock code={finding.fixedCode} language={language} />}
        <div className="finding-actions">
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => onNavigate(finding.location)}
            disabled={!canNavigate}
            title={stale ? 'The code has changed since this review' : finding.location ? undefined : 'No exact location'}
          >
            <TargetIcon />
            {finding.location ? `Go to ${locationLabel(finding.location).replace(' (approximate)', '').toLowerCase()}` : 'No location'}
          </button>
          {fix && (
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => copy(fix)}
              aria-label={status === 'copied' ? `Fix for ${finding.id} copied` : `Copy suggested fix for ${finding.id}`}
            >
              {status === 'copied' ? <CheckIcon /> : <CopyIcon />}
              <span aria-hidden="true">{status === 'copied' ? 'Copied' : 'Copy fix'}</span>
            </button>
          )}
        </div>
      </div>
    </li>
  );
});
