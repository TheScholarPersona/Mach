// Ein ganzer Durchlauf dauert in der CI rund zehn Minuten. Liegt Mitternacht dazwischen, gilt das am Anfang gemerkte „heute“ nicht
// mehr, und Prüfungen mit Datum scheitern (Feedback F-011). Kurz vor Mitternacht läuft der Test deshalb in einer Zeitzone, in der es
// gerade nach 22 Uhr ist. Browser und Hilfsserver erben sie. Muss vor dem Start des Browsers geladen werden.
const MARGIN_MINUTES = 45;

/** Zeitzone für den Durchlauf, oder null, wenn bis Mitternacht genug Zeit bleibt. */
export function zoneAwayFromMidnight(now) {
  if (now.getHours() * 60 + now.getMinutes() < 24 * 60 - MARGIN_MINUTES) return null;
  const offset = ((22 - now.getUTCHours() + 36) % 24) - 12; // Stunden vor (+) oder hinter (−) UTC, −12 bis +11
  // „Etc/GMT“ zählt umgekehrt: Etc/GMT+1 liegt eine Stunde hinter UTC
  return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset < 0 ? '+' : '-'}${Math.abs(offset)}`;
}

const zone = zoneAwayFromMidnight(new Date());
if (zone) process.env.TZ = zone;
