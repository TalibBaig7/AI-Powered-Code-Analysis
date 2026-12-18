import options from './reviewOptions.json';

/** Languages and review modes offered in the UI. The backend validates the same ids. */
export const LANGUAGES = options.languages;
export const MODES = options.modes;
export const MAX_CODE_CHARS = options.maxCodeChars;
export const SEVERITIES = options.severities;
export const CATEGORIES = options.categories;

export const DEFAULT_LANGUAGE = 'javascript';
export const DEFAULT_MODE = 'general';

export const DEFAULT_CODE = `function Sum() {
  return 1 + 1;
}`;

const byId = (list) => Object.fromEntries(list.map((item) => [item.id, item]));
const LANGUAGE_MAP = byId(LANGUAGES);
const MODE_MAP = byId(MODES);

export const getLanguage = (id) => LANGUAGE_MAP[id] || LANGUAGE_MAP[DEFAULT_LANGUAGE];
export const getMode = (id) => MODE_MAP[id] || MODE_MAP[DEFAULT_MODE];
export const isLanguage = (id) => Object.hasOwn(LANGUAGE_MAP, id);
export const isMode = (id) => Object.hasOwn(MODE_MAP, id);

const SEVERITY_MAP = byId(SEVERITIES);
const CATEGORY_MAP = byId(CATEGORIES);
export const severityRank = (id) => SEVERITIES.findIndex((s) => s.id === id);
export const severityLabel = (id) => SEVERITY_MAP[id]?.label || id;
export const categoryLabel = (id) => CATEGORY_MAP[id]?.label || 'Other';
