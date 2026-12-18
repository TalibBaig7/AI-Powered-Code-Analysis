import { lazy, Suspense, useId, useState } from 'react';
import { getLanguage, getMode } from '../config/options';
import { useCopy } from '../hooks/useCopy';
import { downloadText } from '../lib/download';
import { buildMarkdownExport } from '../lib/findings';
import { loadFindingsView, loadMarkdownView } from '../lib/markdownLoader';
import { IconButton } from './IconButton';
import { AlertIcon, CheckIcon, CopyIcon, DocIcon, DownloadIcon, EmptyStateIcon, ListIcon, ReviewIcon } from './Icons';

const MarkdownView = lazy(() => loadMarkdownView().then((m) => ({ default: m.MarkdownView })));
const FindingsView = lazy(() => loadFindingsView().then((m) => ({ default: m.FindingsView })));

const STATUS = {
  streaming: { label: 'Reviewing…', tone: 'info' },
  done: { label: 'Complete', tone: 'success' },
  cancelled: { label: 'Stopped', tone: 'warning' },
  error: { label: 'Failed', tone: 'error' },
};

function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

/** Notice explaining why a review is incomplete (or null if it's complete). */
function incompleteNotice({ status, text, findings, error, truncated }) {
  const hasOutput = Boolean(text) || findings.length > 0;
  if (status === 'error') {
    return {
      tone: 'error',
      title: hasOutput ? 'Review failed — the content below is incomplete.' : 'Review failed.',
      detail: error?.message,
    };
  }
  if (status === 'cancelled') {
    return { tone: 'warning', title: hasOutput ? 'Review stopped — the content below is incomplete.' : 'Review stopped before any output.' };
  }
  if (status === 'done' && truncated) {
    return { tone: 'warning', title: 'The review reached its maximum length and may be cut off.' };
  }
  return null;
}

/**
 * The review panel. App renders it with `key={review.id}`, so the view and
 * filters reset for every new review.
 */
export function ReviewPanel({ review, mode, stale, onNavigate, onRerun }) {
  const { status, text, request, findings, summary } = review;
  const titleId = useId();
  const tabsId = useId();
  const activeMode = getMode(request?.mode || mode);
  const [view, setView] = useState(activeMode.id === 'explain' ? 'report' : 'findings');
  const { status: copyStatus, copy } = useCopy();
  const notice = incompleteNotice(review);
  const badge = STATUS[status];
  const hasText = text.length > 0;
  const hasOutput = hasText || findings.length > 0 || Boolean(summary);
  const languageId = request?.language;

  function download() {
    const content = buildMarkdownExport({
      title: activeMode.label,
      languageLabel: languageId ? getLanguage(languageId).label : 'Not specified',
      statusNote: notice?.title,
      summary,
      findings,
      report: text,
    });
    downloadText(`code-review-${activeMode.id}-${stamp()}.md`, content, 'text/markdown');
  }

  const views = [
    { id: 'findings', label: 'Findings', icon: <ListIcon />, count: findings.length },
    { id: 'report', label: 'Report', icon: <DocIcon /> },
  ];
  const onTabKeyDown = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = view === 'findings' ? 'report' : 'findings';
    setView(next);
    document.getElementById(`${tabsId}-${next}`)?.focus();
  };

  return (
    <section className="review-panel panel" aria-labelledby={titleId}>
      <div className="panel-header">
        <h2 className="panel-title" id={titleId}>
          <ReviewIcon />
          <span>AI Review</span>
          {badge && (
            <span className={`status-badge tone-${badge.tone}`}>
              {status === 'streaming' && <span className="pulse-dot" aria-hidden="true" />}
              {badge.label}
            </span>
          )}
        </h2>
        <div className="panel-tools" role="toolbar" aria-label="Review actions">
          <IconButton
            label={copyStatus === 'copied' ? 'Report copied' : 'Copy report'}
            onClick={() => copy(text)}
            disabled={!hasText || status === 'streaming'}
          >
            {copyStatus === 'copied' ? <CheckIcon /> : <CopyIcon />}
          </IconButton>
          <IconButton label="Download as Markdown" onClick={download} disabled={!hasOutput || status === 'streaming'} tooltipSide="left">
            <DownloadIcon />
          </IconButton>
        </div>
      </div>

      {status === 'idle' ? (
        <div className="review-content">
          <div className="empty-state">
            <EmptyStateIcon />
            <h3>Ready to review your code</h3>
            <p>
              Mode: <strong>{getMode(mode).label}</strong> — {getMode(mode).description}.
            </p>
            <p>Click &quot;Review Code&quot; to get AI-powered findings, highlighted in the editor, plus a full report.</p>
          </div>
        </div>
      ) : (
        <>
          <div className="view-tabs" role="tablist" aria-label="Review views">
            {views.map((v) => (
              <button
                key={v.id}
                id={`${tabsId}-${v.id}`}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                aria-controls={`${tabsId}-${v.id}-panel`}
                tabIndex={view === v.id ? 0 : -1}
                onClick={() => setView(v.id)}
                onKeyDown={onTabKeyDown}
              >
                {v.icon}
                {v.label}
                {v.count !== undefined && <span className="tab-count">{v.count}</span>}
              </button>
            ))}
          </div>

          <div className="review-content" aria-busy={status === 'streaming'}>
            {notice && (
              <div className={`notice tone-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : undefined}>
                <AlertIcon />
                <div>
                  <strong>{notice.title}</strong>
                  {notice.detail && <p>{notice.detail}</p>}
                </div>
              </div>
            )}

            <div
              role="tabpanel"
              id={`${tabsId}-findings-panel`}
              aria-labelledby={`${tabsId}-findings`}
              hidden={view !== 'findings'}
            >
              <Suspense fallback={<p className="findings-waiting">Loading findings…</p>}>
                <FindingsView
                  review={review}
                  stale={stale}
                  onNavigate={onNavigate}
                  onRerun={onRerun}
                  onShowReport={() => setView('report')}
                  language={languageId ? getLanguage(languageId).prism : null}
                />
              </Suspense>
            </div>

            <div
              role="tabpanel"
              id={`${tabsId}-report-panel`}
              aria-labelledby={`${tabsId}-report`}
              hidden={view !== 'report'}
              tabIndex={0}
            >
              {hasText ? (
                <div className="markdown">
                  <Suspense fallback={<pre className="markdown-fallback">{text}</pre>}>
                    <MarkdownView text={text} />
                  </Suspense>
                  {status === 'streaming' && <span className="stream-caret" aria-hidden="true" />}
                </div>
              ) : status === 'streaming' ? (
                <div className="skeleton" aria-hidden="true">
                  <span /><span /><span />
                </div>
              ) : (
                <p className="findings-waiting">No report was produced.</p>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
