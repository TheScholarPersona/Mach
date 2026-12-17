/**
 * Verweise im Markdown über Tabellen und Apps (ADR-0094). Reine Funktionen ohne Datenbank.
 *
 * Schreibweisen eines Ziels (Vergleich ohne Groß/klein und Leerraum, wie normalizeTitle):
 * - `[[Titel]]` – Seite derselben Tabelle (ADR-0030, unverändert);
 * - `[[Tabelle/Titel]]` – Eintrag einer anderen Tabelle derselben App;
 * - `[[App/Tabelle/Titel]]` – Eintrag einer Tabelle einer anderen App.
 * Ein Präfix zählt nur, wenn es eine vorhandene Tabelle (bzw. App und Tabelle) benennt; sonst ist der ganze Text der Titel
 * (Titel mit „/“ wie „Q1/2027“ bleiben möglich). Passt das Präfix, aber der Eintrag fehlt, wird noch der ganze Text als Titel
 * derselben Tabelle versucht.
 */
import { normalizeTitle } from '@forge/view-model';

export interface LinkTable {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
}

/** Ein möglicher Ort eines Ziels: Tabelle und Titel darin. */
export interface LinkCandidate {
  appId: string;
  tableId: string;
  title: string;
}

/** Kandidaten für ein Ziel in der Reihenfolge, in der sie geprüft werden. */
export function linkCandidates(target: string, from: { appId: string; tableId: string }, tables: readonly LinkTable[]): LinkCandidate[] {
  const out: LinkCandidate[] = [];
  const parts = target.split('/');
  const same = (a: string, b: string) => normalizeTitle(a) === normalizeTitle(b);
  if (parts.length >= 2) {
    const rest = parts.slice(1).join('/').trim();
    for (const t of tables) if (rest && t.appId === from.appId && same(t.tableName, parts[0]!)) out.push({ appId: t.appId, tableId: t.tableId, title: rest });
  }
  if (parts.length >= 3) {
    const rest = parts.slice(2).join('/').trim();
    for (const t of tables) if (rest && same(t.appName, parts[0]!) && same(t.tableName, parts[1]!)) out.push({ appId: t.appId, tableId: t.tableId, title: rest });
  }
  out.push({ appId: from.appId, tableId: from.tableId, title: target.trim() });
  // doppelte Orte (z. B. App-Präfix der eigenen App) nur einmal
  const seen = new Set<string>();
  return out.filter((c) => {
    const k = `${c.tableId}\u0000${normalizeTitle(c.title)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Präfixe, mit denen ein Eintrag in `from` auf die Tabelle `to` verweist: leer (nur in derselben Tabelle), „Tabelle/“ (gleiche App)
 * und „App/Tabelle/“. Für Rückverweise und das Mitändern beim Umbenennen.
 */
export function linkPrefixes(from: { appId: string; tableId: string }, to: LinkTable): string[] {
  const out: string[] = [];
  if (from.tableId === to.tableId && from.appId === to.appId) out.push('');
  if (from.appId === to.appId) out.push(`${to.tableName}/`);
  out.push(`${to.appName}/${to.tableName}/`);
  return out;
}

/** Zeigt der geschriebene Verweis `written` (aus `from`) auf `title` in `to`? Die Auflösung der Kandidaten entscheidet nicht mit. */
export function linkPointsTo(written: string, from: { appId: string; tableId: string }, to: LinkTable, title: string): boolean {
  const key = normalizeTitle(written);
  return linkPrefixes(from, to).some((p) => normalizeTitle(p + title) === key);
}
