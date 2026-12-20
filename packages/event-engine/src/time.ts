/**
 * Zeit: UTC-Zeitpunkte (ISO 8601, wie Feldtyp datetime) ↔ Minuten ab Mitternacht des Veranstaltungstags in einer IANA-Zeitzone.
 * Nur ECMAScript-Intl, keine Browser-APIs. Mehrdeutige oder nicht existierende Ortszeiten (Zeitumstellung) werden abgelehnt.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formatters.set(zone, f);
  }
  return f;
}

export function isValidZone(zone: string): boolean {
  try {
    fmt(zone);
    return true;
  } catch {
    return false;
  }
}

/** Ortsdatum (JJJJ-MM-TT) und Sekunden seit Mitternacht eines Zeitpunkts in einer Zone. */
function local(ms: number, zone: string): { date: string; seconds: number } {
  const p = Object.fromEntries(fmt(zone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, seconds: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) };
}

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** Minuten ab Mitternacht von `date` (Ortszeit `zone`) für einen UTC-Zeitpunkt; Sekunden werden abgeschnitten. */
export function minuteOf(iso: string, date: string, zone: string): number {
  const l = local(Date.parse(iso), zone);
  return (dayNumber(l.date) - dayNumber(date)) * 1440 + Math.floor(l.seconds / 60);
}

export type IsoAt = { ok: true; iso: string } | { ok: false; code: 'gap' | 'ambiguous' };

/** UTC-Zeitpunkt für Minute `minute` des Tags `date` in `zone`. */
export function isoAt(date: string, minute: number, zone: string): IsoAt {
  const naive = Date.parse(`${date}T00:00:00Z`) + minute * 60_000;
  const found = new Set<number>();
  // Kandidaten aus den Versätzen kurz vor und nach dem gesuchten Zeitpunkt (deckt Zeitumstellungen ab)
  for (const probe of [naive - 86_400_000, naive, naive + 86_400_000]) {
    const l = local(probe, zone);
    const offset = Date.parse(`${l.date}T00:00:00Z`) + l.seconds * 1000 - probe;
    const candidate = naive - offset;
    if (minuteOf(new Date(candidate).toISOString(), date, zone) === minute && local(candidate, zone).seconds % 60 === 0) found.add(candidate);
  }
  if (found.size === 0) return { ok: false, code: 'gap' };
  if (found.size > 1) return { ok: false, code: 'ambiguous' };
  return { ok: true, iso: new Date([...found][0]!).toISOString() };
}

/** „HH:MM“, bei anderen Tagen mit „+1“ / „−1“. */
export function clock(minute: number): string {
  const day = Math.floor(minute / 1440);
  const m = minute - day * 1440;
  const s = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return day === 0 ? s : `${s} (${day > 0 ? '+' : '−'}${Math.abs(day)})`;
}

/** „HH:MM“ → Minuten; null bei ungültiger Eingabe. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}
