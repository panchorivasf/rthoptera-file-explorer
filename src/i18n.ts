// Languages — as in Rthoptera Desk (src/i18n.js): English is the default and IS the key.
// Static text opts in with `data-i18n` (the element's own text), `data-i18n-title`,
// `data-i18n-placeholder` or `data-i18n-aria`; strings built in code go through t().
// Placeholders: t('{n} records', { n: 4 }). The choice is kept under the same key as Desk
// ("rt_lang"). What is written into exported files (JSON fields, issue texts) always stays in
// English, so a file reads the same whatever language produced it.

import { DICT } from './i18nDict';

export type Lang = 'en' | 'es' | 'it' | 'pt';
export const LANGS: { code: Lang; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'it', name: 'Italiano' },
  { code: 'pt', name: 'Português' },
];
const KEY = 'rt_lang';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

let current: Lang = (() => {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    const v = (q || localStorage.getItem(KEY) || 'en') as Lang;
    return LANGS.some((l) => l.code === v) ? v : 'en';
  } catch {
    return 'en';
  }
})();

const listeners = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

export function t(s: string, vars?: Record<string, string | number>): string {
  let out = current === 'en' ? s : DICT[current]?.[norm(s)] ?? s;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split('{' + k + '}').join(String(v));
  return out;
}

type Src = { src: string; pre: string; post: string } | null;
const textSrc = new WeakMap<Node, Src>();

// rewrites only the element's own text nodes (nested elements keep their content)
function translateOwnText(el: Element) {
  el.childNodes.forEach((node) => {
    if (node.nodeType !== 3) return;
    let src = textSrc.get(node);
    if (src === undefined) {
      const raw = node.nodeValue ?? '';
      const trimmed = raw.trim();
      if (!trimmed) src = null;
      else {
        const i = raw.indexOf(trimmed);
        src = { src: trimmed, pre: raw.slice(0, i), post: raw.slice(i + trimmed.length) };
      }
      textSrc.set(node, src);
    }
    if (src) node.nodeValue = src.pre + t(src.src) + src.post;
  });
}

function translateAttr(el: HTMLElement, attr: string, dataKey: string) {
  const ds = el.dataset as Record<string, string | undefined>;
  if (ds[dataKey] === undefined || ds[dataKey] === '') ds[dataKey] = el.getAttribute(attr) ?? '';
  el.setAttribute(attr, t(ds[dataKey]!));
}

export function applyTranslations(root: ParentNode = document) {
  root.querySelectorAll('[data-i18n]').forEach(translateOwnText);
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => translateAttr(el, 'title', 'i18nTitleSrc'));
  root.querySelectorAll<HTMLElement>('[data-i18n-placeholder]').forEach((el) => translateAttr(el, 'placeholder', 'i18nPhSrc'));
  root.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => translateAttr(el, 'aria-label', 'i18nAriaSrc'));
  document.documentElement.lang = current;
}

export function setLanguage(lang: Lang) {
  current = LANGS.some((l) => l.code === lang) ? lang : 'en';
  try {
    localStorage.setItem(KEY, current);
  } catch {
    /* not kept */
  }
  applyTranslations();
  listeners.forEach((f) => f());
}

/** Called after a language change (to rebuild text made in code). */
export function onLanguageChange(f: () => void) {
  listeners.add(f);
}
