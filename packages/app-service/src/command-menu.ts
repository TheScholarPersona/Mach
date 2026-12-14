/**
 * Befehlsmenü (ADR-0084): Treffer für Orte und Befehle finden und ordnen, Schnellanlage erkennen.
 * Rein und deterministisch – die Oberfläche liefert die Einträge, die Einträge der Datenbank kommen aus der Volltextsuche.
 * Getestet in test/command-menu.test.ts.
 */

export type CommandGroup = 'favorite' | 'command' | 'place' | 'app' | 'table' | 'dashboard' | 'new';

export interface CommandItem {
  /** Stabile Kennung (für „zuletzt benutzt“), z. B. `place:settings` oder `table:<appId>:<tableId>`. */
  id: string;
  label: string;
  group: CommandGroup;
  /** Zusatz rechts, z. B. der App-Name einer Tabelle. */
  hint?: string;
  /** Weitere Suchwörter (Synonyme, englische Begriffe). */
  keywords?: readonly string[];
}

/** Kleinbuchstaben ohne diakritische Zeichen, ß → ss: „Größe“ und „grosse“ finden einander. */
export function foldText(s: string): string {
  return s
    .toLocaleLowerCase('de-DE')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

const WORD_START = /[\s\-_/·(„"'.:]/;

/** Wertung eines Eintrags für eine Eingabe; null = passt nicht. Jedes Wort der Eingabe muss vorkommen. */
export function scoreCommand(query: string, item: CommandItem): number | null {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const label = foldText(item.label);
  const hint = item.hint ? foldText(item.hint) : '';
  const keys = (item.keywords ?? []).map(foldText);
  let score = 0;
  for (const w of words) {
    const at = label.indexOf(w);
    if (at === 0) score += 4;
    else if (at > 0 && WORD_START.test(label[at - 1]!)) score += 3;
    else if (at > 0) score += 1.5;
    else if (keys.some((k) => k.startsWith(w))) score += 2;
    else if (keys.some((k) => k.includes(w))) score += 1;
    else if (hint.includes(w)) score += 0.5;
    else return null;
  }
  // Vollständige Übereinstimmung und kurze Bezeichnungen zuerst
  if (label === words.join(' ')) score += 3;
  return score - label.length / 200;
}

const GROUP_ORDER: Record<CommandGroup, number> = { favorite: -1, place: 0, app: 1, table: 2, dashboard: 3, command: 4, new: 5 };

/**
 * Ordnet die Einträge: ohne Eingabe zuerst die zuletzt benutzten (neueste zuerst), dann in der gegebenen Reihenfolge;
 * mit Eingabe nach Wertung, bei Gleichstand zuletzt Benutztes und dann die Gruppe.
 * Favoriten (ADR-0085) stehen ohne Eingabe ganz vorn und erhalten mit Eingabe einen Vorsprung.
 */
export function rankCommands(items: readonly CommandItem[], query: string, recent: readonly string[] = [], limit = 50): CommandItem[] {
  const recentRank = new Map(recent.map((id, i) => [id, i] as const));
  const bonus = (id: string) => {
    const r = recentRank.get(id);
    return r === undefined ? 0 : 1.5 - Math.min(r, 10) * 0.1;
  };
  if (!query.trim()) {
    const favs = items.filter((i) => i.group === 'favorite');
    const others = items.filter((i) => i.group !== 'favorite');
    const used = others.filter((i) => recentRank.has(i.id)).sort((a, b) => recentRank.get(a.id)! - recentRank.get(b.id)!);
    const rest = others.filter((i) => !recentRank.has(i.id));
    return [...favs, ...used, ...rest].slice(0, limit);
  }
  const scored: { item: CommandItem; score: number; pos: number }[] = [];
  items.forEach((item, pos) => {
    const s = scoreCommand(query, item);
    if (s !== null) scored.push({ item, score: s + bonus(item.id) + (item.group === 'favorite' ? 1 : 0), pos });
  });
  scored.sort((a, b) => b.score - a.score || GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group] || a.pos - b.pos);
  return scored.slice(0, limit).map((s) => s.item);
}

/** Zuletzt benutzt: Kennung nach vorn, ohne Doppel, höchstens `max` Einträge. */
export function rememberCommand(recent: readonly string[], id: string, max = 12): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, max);
}

/**
 * Schnellanlage: Eingabe beginnt mit „+“. Optional mit Ziel vor einem Doppelpunkt („+ aufgaben: Steuer machen“).
 * Liefert den Titel und den Zielteil (gefaltet) oder null, wenn keine Schnellanlage gemeint ist.
 */
export function parseQuickCreate(query: string): { title: string; target: string | null } | null {
  const m = /^\s*\+\s*(.*)$/s.exec(query);
  if (!m) return null;
  const rest = m[1]!.trim();
  const colon = /^([^:]{1,60}):\s+(.*)$/s.exec(rest); // „10:30“ ist kein Ziel – Leerzeichen nach dem Doppelpunkt nötig
  if (colon && colon[2]!.trim()) return { title: colon[2]!.trim(), target: foldText(colon[1]!.trim()) };
  const onlyTarget = /^([^:]{1,60}):$/.exec(rest); // „+ Aufgaben:“ – Ziel gewählt, Titel folgt noch
  if (onlyTarget) return { title: '', target: foldText(onlyTarget[1]!.trim()) };
  return { title: rest, target: null };
}

/** Ziele der Schnellanlage ordnen: passendes Ziel zuerst, sonst zuletzt benutzte Tabellen zuerst. */
export function rankQuickTargets<T extends { id: string; label: string; hint?: string }>(targets: readonly T[], target: string | null, recent: readonly string[] = []): T[] {
  const recentRank = new Map(recent.map((id, i) => [id, i] as const));
  const byRecent = (a: T, b: T) => (recentRank.get(a.id) ?? 99) - (recentRank.get(b.id) ?? 99);
  if (!target) return [...targets].sort(byRecent);
  const matching = targets
    .map((t) => ({ t, s: scoreCommand(target, { id: t.id, label: t.label, group: 'table', ...(t.hint ? { hint: t.hint } : {}) }) }))
    .filter((x) => x.s !== null)
    .sort((a, b) => b.s! - a.s! || byRecent(a.t, b.t))
    .map((x) => x.t);
  return matching;
}
