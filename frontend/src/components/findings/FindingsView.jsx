import { useCallback, useId, useMemo, useState } from 'react';
import { CATEGORIES, SEVERITIES, categoryLabel } from '../../config/options';
import { countBy, sortFindings } from '../../lib/findings';
import { AlertIcon, CheckIcon, InfoIcon } from '../Icons';
import { FindingItem } from './FindingItem';

/**
 * Explains why the findings list might not be the full picture, or null.
 */
function completenessNote({ status, structured, truncated }) {
  if (status === 'streaming') return null;
  if (status === 'cancelled') return 'The review was stopped, so this list may be incomplete.';
  if (status === 'error') return 'The review failed before it finished, so this list may be incomplete.';
  if (truncated || structured?.status === 'partial') return 'The response was cut off, so this list may be incomplete.';
  if (structured?.status === 'invalid') return 'Part of the response was malformed and could not be read, so this list may be incomplete.';
  return null;
}

export function FindingsView({ review, stale, onNavigate, onRerun, onShowReport, language }) {
  const { status, summary, findings, structured } = review;
  const [severityFilter, setSeverityFilter] = useState(() => new Set());
  const [category, setCategory] = useState('all');
  const [expanded, setExpanded] = useState(() => new Set());
  const categoryId = useId();

  const sorted = useMemo(() => sortFindings(findings), [findings]);
  const bySeverity = useMemo(() => countBy(findings, 'severity'), [findings]);
  const byCategory = useMemo(() => countBy(findings, 'category'), [findings]);
  const visible = sorted.filter(
    (f) => (severityFilter.size === 0 || severityFilter.has(f.severity)) && (category === 'all' || f.category === category),
  );

  const toggleSeverity = (id) =>
    setSeverityFilter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggle = useCallback(
    (id) =>
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  const note = completenessNote(review);
  const unstructured = structured?.status === 'unstructured';
  const filtersActive = severityFilter.size > 0 || category !== 'all';
  const allExpanded = visible.length > 0 && visible.every((f) => expanded.has(f.id));

  return (
    <div className="findings-view">
      {stale && (
        <div className="notice tone-warning" role="status">
          <AlertIcon />
          <div>
            <strong>The code has changed since this review.</strong>
            <p>Findings are outdated and are no longer shown in the editor.</p>
            <button type="button" className="link-button" onClick={onRerun} disabled={status === 'streaming'}>
              Review the current code
            </button>
          </div>
        </div>
      )}

      {summary && (
        <section className="review-summary" aria-label="Summary">
          <h3>Summary</h3>
          <p>{summary}</p>
        </section>
      )}

      <p className="ai-disclaimer">
        <InfoIcon />
        <span>
          AI-generated suggestions, not results from a compiler, linter or static analyser. Check each one before applying it.
        </span>
      </p>

      {note && (
        <p className="notice tone-warning compact">
          <AlertIcon />
          <span>{note}</span>
        </p>
      )}
      {structured?.rejected > 0 && (
        <p className="findings-rejected">
          {structured.rejected} {structured.rejected === 1 ? 'finding was' : 'findings were'} discarded because{' '}
          {structured.rejected === 1 ? 'it' : 'they'} failed validation.
        </p>
      )}

      {findings.length > 0 && (
        <>
          <div className="findings-toolbar">
            <div className="severity-filters" role="group" aria-label="Filter by severity">
              {SEVERITIES.filter((s) => bySeverity[s.id]).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`severity-chip sev-${s.id}`}
                  aria-pressed={severityFilter.has(s.id)}
                  onClick={() => toggleSeverity(s.id)}
                >
                  {s.label} <span className="chip-count">{bySeverity[s.id]}</span>
                </button>
              ))}
            </div>
            <div className="findings-toolbar-row">
              <label htmlFor={categoryId} className="visually-hidden">
                Filter by category
              </label>
              <select id={categoryId} className="compact-select" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="all">All categories ({findings.length})</option>
                {CATEGORIES.filter((c) => byCategory[c.id]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({byCategory[c.id]})
                  </option>
                ))}
              </select>
              {filtersActive && (
                <button type="button" className="link-button" onClick={() => { setSeverityFilter(new Set()); setCategory('all'); }}>
                  Clear filters
                </button>
              )}
              <button
                type="button"
                className="link-button push-right"
                onClick={() => setExpanded(allExpanded ? new Set() : new Set(visible.map((f) => f.id)))}
                disabled={visible.length === 0}
              >
                {allExpanded ? 'Collapse all' : 'Expand all'}
              </button>
            </div>
          </div>

          <p className="findings-breakdown">
            {findings.length} {findings.length === 1 ? 'finding' : 'findings'} ·{' '}
            {CATEGORIES.filter((c) => byCategory[c.id]).map((c) => `${categoryLabel(c.id)} ${byCategory[c.id]}`).join(' · ')}
          </p>

          <p className="visually-hidden" aria-live="polite">
            {filtersActive ? `Showing ${visible.length} of ${findings.length} findings.` : ''}
          </p>

          {visible.length > 0 ? (
            <ul className="findings-list" aria-label="Findings">
              {visible.map((f) => (
                <FindingItem
                  key={f.id}
                  finding={f}
                  expanded={expanded.has(f.id)}
                  onToggle={toggle}
                  onNavigate={onNavigate}
                  stale={stale}
                  language={language}
                />
              ))}
            </ul>
          ) : (
            <p className="findings-empty-filter">No findings match these filters.</p>
          )}
        </>
      )}

      {findings.length === 0 && status === 'streaming' && <p className="findings-waiting">Looking for issues…</p>}

      {findings.length === 0 && status !== 'streaming' && (
        unstructured ? (
          <div className="findings-empty">
            <InfoIcon />
            <p>Structured findings aren&apos;t available for this review.</p>
            <button type="button" className="link-button" onClick={onShowReport}>
              Read the full report
            </button>
          </div>
        ) : !note && structured?.status === 'complete' ? (
          <div className="findings-empty tone-success">
            <CheckIcon />
            <p>
              <strong>No issues reported.</strong> The AI didn&apos;t flag any specific problems in this code. That&apos;s not
              a guarantee the code is correct.
            </p>
          </div>
        ) : null
      )}

    </div>
  );
}
