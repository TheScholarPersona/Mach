/**
 * Ziehen in Kalender und Zeitleiste sowie Graph-Ansicht einer Tabelle (Stufe V1).
 * Rein und DOM-frei: liefert Änderungen (Patch) bzw. Knoten, Kanten und Positionen; die Oberfläche zeichnet nur.
 */
import type { CanonicalValue } from '@forge/field-types';
import type { FieldDef } from '@forge/definition';
import { forceLayout, type Point } from './graph-layout.ts';
import type { RecordLike } from './index.ts';

const DAY_MS = 86_400_000;
/** Felder, die das System setzt – nicht per Ziehen änderbar. */
const SYSTEM_DATES = new Set(['created_at', 'updated_at']);

/** Verschiebt einen Datums- oder Zeitpunktwert um ganze Tage (Zeitpunkt: Uhrzeit bleibt). */
export function shiftDateValue(value: CanonicalValue | null | undefined, type: string, days: number): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    return new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  }
  const t = Date.parse(value);
  if (Number.isNaN(t)) return null;
  return new Date(t + days * DAY_MS).toISOString();
}

/** Lässt sich der Eintrag in dieser Ansicht verschieben? (Beginn vorhanden und kein Systemfeld.) */
export function canDrag(start: FieldDef, end: FieldDef | undefined, r: RecordLike): boolean {
  if (SYSTEM_DATES.has(start.type) || (end && SYSTEM_DATES.has(end.type))) return false;
  return typeof r.values[start.id] === 'string';
}

/**
 * Änderung für Ziehen: Beginn um `startDays`, Ende um `endDays` verschieben.
 * Ganzer Eintrag verschieben: beide gleich; nur Ende ziehen: startDays = 0. Das Ende fällt nie vor den Beginn.
 * Ohne Wirkung (0 Tage, nicht ziehbar) → null.
 */
export function datePatch(r: RecordLike, start: FieldDef, end: FieldDef | undefined, startDays: number, endDays: number): Record<string, string> | null {
  if (!canDrag(start, end, r) || (startDays === 0 && endDays === 0)) return null;
  const patch: Record<string, string> = {};
  const s = startDays ? shiftDateValue(r.values[start.id], start.type, startDays) : (r.values[start.id] as string);
  if (!s) return null;
  if (startDays) patch[start.id] = s;
  const endValue = end ? r.values[end.id] : null;
  if (end && typeof endValue === 'string' && endDays) {
    let e = shiftDateValue(endValue, end.type, endDays);
    if (!e) return null;
    // Ende nie vor dem Beginn (beim Ziehen des Endes)
    if (dayKey(e, end.type) < dayKey(s, start.type)) e = end.type === 'date' ? dayKey(s, start.type) : s;
    if (e !== endValue) patch[end.id] = e;
  }
  return Object.keys(patch).length ? patch : null;
}

const dayKey = (v: string, type: string) => (type === 'date' ? v : new Date(Date.parse(v)).toISOString().slice(0, 10));

/** Tage zwischen zwei Kalendertagen (JJJJ-MM-TT). */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

// ---------------- Graph-Ansicht ----------------

export interface GraphNode {
  id: string;
  label: string;
  /** Eintrag der angezeigten Tabelle (true) oder verknüpftes Ziel einer anderen Tabelle. */
  own: boolean;
  /** Tabelle des Ziels (nur bei fremden Knoten). */
  tableId?: string;
}

export interface GraphEdge {
  from: number;
  to: number;
  /** Bezeichnung des Verknüpfungsfelds. */
  label: string;
}

export interface RecordGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  points: Point[];
}

export interface GraphInput {
  records: readonly RecordLike[];
  primary: FieldDef;
  /** Verknüpfungsfelder der Tabelle (n:1) mit Zieltabelle. */
  references: readonly { field: FieldDef; targetTableId: string }[];
  ownTableId: string;
  /** Anzeigenamen der Ziele je Feld-ID → Datensatz-ID → Name. */
  labels: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Anzeige des Primärfelds eines Eintrags. */
  title(r: RecordLike): string;
  size?: number;
}

/**
 * Graph einer Tabelle: Einträge als Knoten, n:1-Verknüpfungen als Kanten; Ziele in anderen Tabellen erscheinen als
 * eigene Knoten (je Ziel einmal), Ziele in derselben Tabelle verbinden die Einträge direkt.
 */
export function recordGraph(input: GraphInput): RecordGraph {
  const nodes: GraphNode[] = [];
  const index = new Map<string, number>();
  for (const r of input.records) {
    index.set(r.id, nodes.length);
    nodes.push({ id: r.id, label: input.title(r) || '(ohne Namen)', own: true });
  }
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  for (const r of input.records) {
    const from = index.get(r.id)!;
    for (const { field, targetTableId } of input.references) {
      const target = r.values[field.id];
      if (typeof target !== 'string' || !target) continue;
      const self = targetTableId === input.ownTableId;
      let to = index.get(target);
      if (to === undefined) {
        if (self) continue; // Ziel derselben Tabelle liegt außerhalb der Auswahl
        to = nodes.length;
        index.set(target, to);
        nodes.push({ id: target, label: input.labels[field.id]?.[target] ?? '…', own: false, tableId: targetTableId });
      }
      const key = `${from}>${to}>${field.id}`;
      if (from === to || seen.has(key)) continue;
      seen.add(key);
      edges.push({ from, to, label: field.label });
    }
  }
  const points = forceLayout(
    nodes.length,
    edges.map((e) => [e.from, e.to] as const),
    { size: input.size ?? 1000 },
  );
  return { nodes, edges, points };
}
