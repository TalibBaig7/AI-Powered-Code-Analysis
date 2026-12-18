import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from './CodeBlock';

/**
 * Renders AI-generated Markdown safely:
 * - Raw HTML in the Markdown is never rendered as HTML (no rehype-raw), so
 *   model output can't inject elements or scripts.
 * - react-markdown's default URL transform drops `javascript:` and other
 *   unsafe link protocols.
 * - Images are not rendered: an injected image URL could silently send data to
 *   a third-party server. Their alt text is shown instead.
 * - Links open in a new tab without access to this page (noopener, noreferrer).
 */

function Pre({ children }) {
  const child = Array.isArray(children) ? children[0] : children;
  const props = (child && child.props) || {};
  const match = /language-([\w#+-]+)/.exec(props.className || '');
  const code = String(props.children ?? '').replace(/\n$/, '');
  return <CodeBlock code={code} language={match ? match[1] : null} />;
}

function Link({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow">
      {children}
    </a>
  );
}

function Image({ alt }) {
  return alt ? <span className="md-image-alt">[image: {alt}]</span> : null;
}

function Table({ children }) {
  return (
    <div className="table-wrap" tabIndex={0}>
      <table>{children}</table>
    </div>
  );
}

const COMPONENTS = { pre: Pre, a: Link, img: Image, table: Table };
const REMARK_PLUGINS = [remarkGfm];

export const MarkdownView = memo(function MarkdownView({ text }) {
  return (
    <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS} skipHtml>
      {text}
    </Markdown>
  );
});
