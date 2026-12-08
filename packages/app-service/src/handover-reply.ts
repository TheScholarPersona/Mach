/**
 * Rückweg des AI Handovers (ADR-0069): die Antwort eines Sprachmodells lesen. Rein – sucht den JSON-Block mit Änderungen,
 * prüft nur die Form. Ob Tabelle, Eintrag, Felder und Werte passen, prüft der Dienst gegen die App.
 * Fremde Eingabe: kein eval, Größen begrenzt, unbekannte Schlüssel werden ignoriert.
 */
import { HANDOVER_REPLY_MAX } from './handover.ts';

export type ReplyAction = 'create' | 'update' | 'remove';

export interface ReplyChange {
  /** Position in der Antwort (ab 1). */
  index: number;
  action: ReplyAction;
  table: string;
  id?: string;
  values?: Record<string, unknown>;
  reason?: string;
}

export interface ReplyProblem {
  /** Position in der Antwort (ab 1); null = die Antwort als Ganzes. */
  index: number | null;
  message: string;
}

export interface ReplyParse {
  changes: ReplyChange[];
  problems: ReplyProblem[];
}

/** Längste Antwort, die gelesen wird (Zeichen). */
export const HANDOVER_REPLY_MAX_CHARS = 1_000_000;

const ACTIONS: Record<string, ReplyAction> = {
  anlegen: 'create', neu: 'create', create: 'create', add: 'create',
  aendern: 'update', ändern: 'update', update: 'update', change: 'update',
  loeschen: 'remove', löschen: 'remove', delete: 'remove', remove: 'remove',
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = (o: Record<string, unknown>, ...keys: string[]): unknown => {
  for (const k of keys) if (k in o) return o[k];
  return undefined;
};

/** Liste der Änderungen aus einem geparsten JSON-Wert, sonst null. */
function changeList(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (!isObject(v)) return null;
  const list = pick(v, 'aenderungen', 'änderungen', 'changes');
  return Array.isArray(list) ? list : null;
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Kandidaten in Reihenfolge: Codeblöcke (```json zuerst), der ganze Text, der Bereich vom ersten „{“ bis zum letzten „}“. */
function candidates(text: string): string[] {
  const blocks: { lang: string; body: string }[] = [];
  const fence = /```([a-zA-Z]*)[^\n]*\n([\s\S]*?)```/g;
  for (let m = fence.exec(text); m; m = fence.exec(text)) blocks.push({ lang: m[1]!.toLowerCase(), body: m[2]! });
  const out = [...blocks.filter((b) => b.lang === 'json').map((b) => b.body), ...blocks.filter((b) => b.lang !== 'json').map((b) => b.body), text];
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a >= 0 && b > a) out.push(text.slice(a, b + 1));
  return out;
}

/** Antwort eines Sprachmodells lesen: den ersten JSON-Wert mit einer Liste von Änderungen finden und deren Form prüfen. */
export function parseHandoverReply(text: string): ReplyParse {
  const problems: ReplyProblem[] = [];
  if (!text.trim()) return { changes: [], problems: [{ index: null, message: 'Bitte die Antwort des Sprachmodells einfügen' }] };
  if (text.length > HANDOVER_REPLY_MAX_CHARS) return { changes: [], problems: [{ index: null, message: 'Die Antwort ist zu lang (höchstens 1 Million Zeichen)' }] };
  let list: unknown[] | null = null;
  for (const c of candidates(text)) {
    list = changeList(tryJson(c.trim()));
    if (list) break;
  }
  if (!list) return { changes: [], problems: [{ index: null, message: 'Kein JSON mit Änderungen gefunden – erwartet wird ein Codeblock mit „aenderungen“ (siehe Abschnitt „Änderungen zurückgeben“ im Handover)' }] };
  if (list.length > HANDOVER_REPLY_MAX) problems.push({ index: null, message: `Höchstens ${HANDOVER_REPLY_MAX} Änderungen – die übrigen ${list.length - HANDOVER_REPLY_MAX} wurden nicht gelesen` });
  const changes: ReplyChange[] = [];
  list.slice(0, HANDOVER_REPLY_MAX).forEach((raw, i) => {
    const index = i + 1;
    const bad = (message: string) => problems.push({ index, message });
    if (!isObject(raw)) return bad('Keine Änderung (Objekt erwartet)');
    const a = pick(raw, 'aktion', 'action');
    const action = typeof a === 'string' ? ACTIONS[a.trim().toLowerCase()] : undefined;
    if (!action) return bad(`Unbekannte Aktion „${String(a ?? '').slice(0, 40)}“ – erlaubt: anlegen, aendern, loeschen`);
    const table = pick(raw, 'tabelle', 'table');
    if (typeof table !== 'string' || !table.trim()) return bad('Tabelle fehlt');
    const id = pick(raw, 'id');
    if (action !== 'create' && (typeof id !== 'string' || !id.trim())) return bad('ID des Eintrags fehlt');
    const values = pick(raw, 'werte', 'values');
    if (action !== 'remove') {
      if (!isObject(values) || !Object.keys(values).length) return bad('Werte fehlen');
      if (Object.keys(values).length > 200) return bad('Zu viele Felder (höchstens 200)');
    }
    const reason = pick(raw, 'begruendung', 'begründung', 'reason');
    changes.push({
      index,
      action,
      table: table.trim().slice(0, 200),
      ...(action !== 'create' ? { id: (id as string).trim().slice(0, 200) } : {}),
      ...(action !== 'remove' ? { values: values as Record<string, unknown> } : {}),
      ...(typeof reason === 'string' && reason.trim() ? { reason: reason.trim().slice(0, 2000) } : {}),
    });
  });
  return { changes, problems };
}
