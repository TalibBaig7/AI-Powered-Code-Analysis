// The review views (Markdown report, findings list, Prism grammars) are only
// needed once a review starts, so they're loaded on demand and preloaded when
// the browser is idle.
export const loadMarkdownView = () => import('../components/MarkdownView');
export const loadFindingsView = () => import('../components/findings/FindingsView');
export const preloadReviewViews = () => Promise.all([loadMarkdownView(), loadFindingsView()]).catch(() => {});
