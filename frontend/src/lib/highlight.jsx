import './prismManual';
import Prism from 'prismjs';
// Core bundles markup, css, clike and javascript. Order matters for dependants.
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-markup-templating';
import 'prismjs/components/prism-php';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-diff';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-tsx';

const ALIASES = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
  ts: 'typescript', py: 'python', 'c++': 'cpp', cc: 'cpp', h: 'c', hpp: 'cpp',
  cs: 'csharp', 'c#': 'csharp', golang: 'go', rs: 'rust',
  html: 'markup', xml: 'markup', svg: 'markup',
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  postgres: 'sql', postgresql: 'sql', mysql: 'sql', sqlite: 'sql',
};

export function resolveLanguage(lang) {
  if (!lang) return null;
  const key = lang.toLowerCase();
  const id = ALIASES[key] || key;
  return Prism.languages[id] ? id : null;
}

function renderTokens(tokens, prefix = 't') {
  return tokens.map((token, i) => {
    const key = `${prefix}-${i}`;
    if (typeof token === 'string') return token;
    const content = Array.isArray(token.content) ? token.content : [token.content];
    const alias = Array.isArray(token.alias) ? token.alias.join(' ') : token.alias || '';
    return (
      <span key={key} className={`token ${token.type} ${alias}`.trim()}>
        {renderTokens(content, key)}
      </span>
    );
  });
}

/**
 * Highlights code as React elements (no innerHTML), so model output can never
 * inject markup. Unknown languages are returned as plain text.
 */
export function highlight(code, lang) {
  const id = resolveLanguage(lang);
  if (!id) return code;
  return renderTokens(Prism.tokenize(code, Prism.languages[id]));
}
