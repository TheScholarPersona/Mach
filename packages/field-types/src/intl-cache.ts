/**
 * Zwischenspeicher für Intl-Formatierer (Stufe S1): Das Erzeugen von Intl.NumberFormat/DateTimeFormat ist teuer
 * (bei 50 000 Einträgen im Export mehrere Sekunden); Formatierer sind unveränderlich und lassen sich wiederverwenden.
 */
const numbers = new Map<string, Intl.NumberFormat>();
const dates = new Map<string, Intl.DateTimeFormat>();
const LIMIT = 200;

export function numberFormat(locale: string, opts: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = numbers.get(key);
  if (!f) {
    if (numbers.size >= LIMIT) numbers.clear();
    f = new Intl.NumberFormat(locale, opts);
    numbers.set(key, f);
  }
  return f;
}

export function dateTimeFormat(locale: string, opts: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = dates.get(key);
  if (!f) {
    if (dates.size >= LIMIT) dates.clear();
    f = new Intl.DateTimeFormat(locale, opts);
    dates.set(key, f);
  }
  return f;
}
