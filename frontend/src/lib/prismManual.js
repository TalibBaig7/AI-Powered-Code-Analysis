// Must be imported before 'prismjs': stops Prism from scanning and rewriting the
// whole document on load. We only call Prism.tokenize() explicitly.
globalThis.Prism = globalThis.Prism || {};
globalThis.Prism.manual = true;
