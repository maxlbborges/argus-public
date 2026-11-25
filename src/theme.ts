import { DEFAULT_THEME, THEME_IDS, type ThemeId } from '../shared/types.ts';

const KEY = 'argus.theme';
const VALID: ThemeId[] = THEME_IDS;

/** Theme to paint before the API answers: ?theme= → last used in this browser → default. */
export function currentTheme(): ThemeId {
  const q = new URLSearchParams(location.search).get('theme') as ThemeId | null;
  if (q && VALID.includes(q)) return q;
  try {
    const saved = localStorage.getItem(KEY) as ThemeId | null;
    if (saved && VALID.includes(saved)) return saved;
  } catch {
    /* storage blocked */
  }
  return DEFAULT_THEME;
}

export function applyTheme(t: ThemeId) {
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* storage blocked */
  }
}
