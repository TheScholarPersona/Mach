/**
 * CSV-Import (Stufe E7, ADR-0045) – rein, ohne Speicher. Liest CSV aus Tabellenkalkulationen und aus dem eigenen Export
 * (Semikolon, Komma oder Tab; UTF-8 mit/ohne BOM oder Windows-1252; Anführungszeichen, Zeilenumbrüche in Zellen) und
 * macht daraus Zeilen für denselben Importplan wie JSON (ADR-0044). Werte wie angezeigt („24.999,90 €“, „01.05.2026“, „Ja“).
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { TableDef } from '@forge/definition';
import { decodeHtml } from './html-bundle.ts';
import { findBridgeField } from './html-bridge.ts';

export const MAX_CSV_BYTES = 30 * 1024 * 1024;
export const CSV_ID_COLUMN = 'ID';

/** Text einer CSV-Datei (Zeichensatz wie bei HTML erkannt: BOM, UTF-8, sonst Windows-1252). */
export const csvText = (bytes: Uint8Array): string => decodeHtml(bytes);

/** Trennzeichen aus der Kopfzeile: das häufigste von ; , Tab außerhalb von Anführungszeichen. */
export function detectSeparator(text: string): ';' | ',' | '\t' {
  const counts = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (const ch of text.slice(0, 10_000)) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && ch in counts) counts[ch as keyof typeof counts]++;
  }
  return counts['\t'] > counts[';'] && counts['\t'] > counts[','] ? '\t' : counts[','] > counts[';'] ? ',' : ';';
}

/** CSV nach RFC 4180 (mit wählbarem Trennzeichen). Leere Zeilen werden übersprungen. */
export function parseCsv(text: string, separator = detectSeparator(text), strict = false): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else { quoted = false; closed = true; }
      } else cell += ch;
      continue;
    }
    if (strict && ((closed && ch !== separator && ch !== '\n' && ch !== '\r') || (ch === '"' && cell !== ''))) throw new Error('Ungültige Anführungszeichen in CSV-Zeile ' + (rows.length + 1) + '.');
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === separator) {
      row.push(cell);
      closed = false;
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c !== '') || (strict && (row.length > 1 || closed))) rows.push(row);
      closed = false;
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (strict && quoted) throw new Error('Nicht geschlossenes Anführungszeichen am Dateiende.');
  row.push(cell);
  if (row.some((c) => c !== '') || (strict && (row.length > 1 || closed))) rows.push(row);
  return rows;
}

/** Schutz gegen Formeln im Export (' vor = + - @, auch vor schon vorhandenen ') wieder entfernen – genau ein '. */
const unescapeFormula = (v: string) => (/^'+[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

/** „TT.MM.JJJJ, HH:MM[:SS]“ (lokale Anzeige) → ISO-Zeitpunkt; Versatz östlich von UTC in Minuten. */
export function localDateTime(text: string, zoneOffsetMinutes: number): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const [, d, mo, y, h, mi, se] = m;
  const t = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se ?? 0)) - zoneOffsetMinutes * 60_000;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export interface CsvRows {
  rows: { id?: string; values: Record<string, unknown> }[];
  /** Spalten, die zu keinem Feld passen oder nicht per CSV übertragbar sind (Dateien, Bilder). */
  unknown: string[];
}

/**
 * Zeilen einer CSV-Tabelle für den Import in `t`: Kopfzeile = Bezeichnungen oder Schlüssel der Felder (optional Spalte „ID“).
 * Leere Zellen → leer; Mehrfachauswahl durch Komma getrennt; lokale Zeitpunkte werden umgerechnet.
 */
export function csvToRows(t: TableDef, table: string[][], opts: { zoneOffsetMinutes: number }): Result<CsvRows> {
  const [header, ...body] = table;
  if (!header?.length) return err(forgeError('import.format', 'Die CSV-Datei ist leer'));
  const cols = header.map((h) => {
    const name = h.trim();
    if (name.toLowerCase() === CSV_ID_COLUMN.toLowerCase()) return { name, kind: 'id' as const };
    const f = findBridgeField(t, name);
    // Dateien und Bilder stehen in der CSV nur als Dateiname – sie lassen sich so nicht übertragen; vorhandene Dateien bleiben unverändert
    if (f && (f.type === 'file' || f.type === 'image')) return { name, kind: 'unknown' as const };
    return f ? { name, kind: 'field' as const, f } : { name, kind: 'unknown' as const };
  });
  if (!cols.some((c) => c.kind === 'field')) return err(forgeError('import.format', `Keine Spalte passt zu einem Feld von „${t.name}“ – erwartet z. B. ${t.fields.filter((f) => !f.archived).slice(0, 3).map((f) => `„${f.label}“`).join(', ')}`));
  const rows = body.map((cells) => {
    const values: Record<string, unknown> = {};
    let id: string | undefined;
    cols.forEach((c, i) => {
      const raw = unescapeFormula((cells[i] ?? '').trim());
      if (c.kind === 'id') {
        if (raw) id = raw;
        return;
      }
      if (c.kind !== 'field') return;
      if (raw === '') {
        values[c.f.key] = null;
        return;
      }
      if (c.f.type === 'multi_select') values[c.f.key] = raw.split(/\s*[,;]\s*/).filter(Boolean);
      else if (c.f.type === 'datetime') values[c.f.key] = localDateTime(raw, opts.zoneOffsetMinutes) ?? raw;
      else values[c.f.key] = raw;
    });
    return { ...(id ? { id } : {}), values };
  });
  return ok({ rows, unknown: cols.filter((c) => c.kind === 'unknown').map((c) => c.name) });
}


export function newTableCsv(bytes:Uint8Array) {
  const [head,...rows]=parseCsv(csvText(bytes),undefined,true);
  if (!head) throw new Error('Die CSV-Datei benötigt eine Kopfzeile.');
  const headers=head.map(h=>h.trim());
  if (headers.some(h=>!h || h.length>200)) throw new Error('Jede Überschrift benötigt 1 bis 200 Zeichen.');
  if (new Set(headers.map(h=>h.toLocaleLowerCase('de'))).size!==headers.length) throw new Error('Doppelte Überschrift in der Kopfzeile.');
  const wrong=rows.findIndex(row=>row.length!==headers.length);
  if(wrong>=0) throw new Error('CSV-Datensatz '+(wrong+1)+' enthält '+rows[wrong]!.length+' statt '+headers.length+' Spalten.');
  return {headers,rows};
}
