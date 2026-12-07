/**
 * Sprache der Oberfläche (ADR-0068): Deutsch (Quelle) oder Englisch. Der deutsche Text ist zugleich der Schlüssel –
 * fehlt eine Übersetzung, bleibt er stehen (Etappen). Platzhalter `{name}` werden in beiden Sprachen ersetzt.
 * Zahlen und Datum bleiben im deutschen Format (Entscheidung des Anwenders). `tools/check-i18n.mjs` prüft in `lint`,
 * dass jeder `__('…')`-Text übersetzt ist und die Platzhalter übereinstimmen.
 */
import EN from '../i18n/en.json';

export type Lang = 'de' | 'en';
export const LANGS: readonly { id: Lang; label: string }[] = [
  { id: 'de', label: 'Deutsch' },
  { id: 'en', label: 'English' },
];
const KEY = 'cuong.lang';

function stored(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'en' ? 'en' : 'de';
  } catch {
    return 'de';
  }
}

let current: Lang = stored();
const dict: Readonly<Record<string, string>> = EN as Record<string, string>;

export function lang(): Lang {
  return current;
}

/** Text in der eingestellten Sprache; `params` füllen `{name}`-Platzhalter. */
export function __(text: string, params?: Readonly<Record<string, string | number>>): string {
  const s = current === 'en' ? (dict[text] ?? text) : text;
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s;
}

/** Sprache merken und die Oberfläche neu laden (alle Texte entstehen beim Aufbau). */
export function setLang(l: Lang, reload: () => void = () => location.reload()): void {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* ohne Speicher gilt die Wahl nur bis zum Neuladen */
  }
  current = l;
  reload();
}

/** Nur für Tests/Initialisierung ohne Neuladen. */
export function applyLang(): void {
  current = stored();
  document.documentElement.lang = current;
}
