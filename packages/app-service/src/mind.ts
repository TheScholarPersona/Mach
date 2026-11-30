/**
 * Wissensgraph „Mind“ (Stufe G3, ADR-0032): Einträge als Knoten, Wiki-Verweise und Verknüpfungen (n:1) als Kanten.
 * Überblick (am stärksten verbundene Einträge) oder Umgebung eines Eintrags; Layout im Worker (view-model).
 */
import type { SqlTx } from '@forge/ports';
import { graphRows, type AppModel, type GraphRow } from '@forge/data-engine';
import { extractWikiLinks, forceLayout, normalizeTitle } from '@forge/view-model';

export interface MindNode {
  key: string;
  appId: string;
  tableId: string;
  recordId: string;
  label: string;
  /** Index in `tables` (Farbe/Legende). */
  table: number;
  degree: number;
  x: number;
  y: number;
}

export interface MindEdge {
  from: number;
  to: number;
  kind: 'wiki' | 'ref';
  /** Feldname (Verknüpfung) bzw. „Verweis“. */
  label: string;
}

export interface MindGraph {
  nodes: MindNode[];
  edges: MindEdge[];
  tables: { appId: string; tableId: string; name: string; appName: string }[];
  /** Mehr Einträge vorhanden als gezeigt. */
  truncated: boolean;
  /** Einträge mit mindestens einer Verbindung (vor der Begrenzung). */
  connected: number;
}

export interface MindQuery {
  appId?: string;
  /** Umgebung eines Eintrags statt Überblick. */
  focus?: { appId: string; tableId: string; recordId: string };
  /** Tiefe der Umgebung (1–3). */
  depth?: number;
  /** Auch Einträge ohne Verbindung zeigen (nur Überblick). */
  includeIsolated?: boolean;
  limit?: number;
}

const ROWS_PER_TABLE = 2000;
const ROWS_TOTAL = 8000;

export async function buildMindGraph(tx: SqlTx, models: readonly AppModel[], q: MindQuery): Promise<MindGraph> {
  const limit = Math.min(Math.max(q.limit ?? 250, 1), 400);
  const scope = q.focus ? models.filter((m) => m.def.app.id === q.focus!.appId) : q.appId ? models.filter((m) => m.def.app.id === q.appId) : models;
  const tables: MindGraph['tables'] = [];
  const keys: string[] = [];
  const meta: { appId: string; tableId: string; recordId: string; label: string; table: number }[] = [];
  const index = new Map<string, number>();
  const pending: { from: number; appId: string; targetTable: string; target: string; label: string; kind: 'wiki' | 'ref' }[] = [];
  const titleIndex = new Map<string, Map<string, number>>(); // tableId → Vergleichsform → Knoten
  let budget = ROWS_TOTAL;
  let truncated = false;

  for (const m of scope) {
    for (const tm of m.tables.values()) {
      if (tm.table.archived || budget <= 0) continue;
      const refFields = tm.ordered.filter((f) => f.field.type === 'reference' && f.storage.kind === 'column' && f.relation && !f.field.archived);
      const textFields = tm.ordered.filter((f) => f.field.type === 'long_text' && f.field.options?.format === 'markdown' && !f.field.archived);
      const want = Math.min(ROWS_PER_TABLE, budget);
      let rows: GraphRow[] = await graphRows(tx, tm, { refFields: refFields.map((f) => f.field.id), textFields: textFields.map((f) => f.field.id), limit: want + 1 });
      if (rows.length > want) {
        truncated = true;
        rows = rows.slice(0, want);
      }
      budget -= rows.length;
      const ti = tables.push({ appId: m.def.app.id, tableId: tm.table.id, name: tm.table.name, appName: m.def.app.name }) - 1;
      const titles = new Map<string, number>();
      titleIndex.set(tm.table.id, titles);
      for (const r of rows) {
        const key = `${tm.table.id}:${r.id}`;
        const i = keys.push(key) - 1;
        index.set(key, i);
        meta.push({ appId: m.def.app.id, tableId: tm.table.id, recordId: r.id, label: r.label, table: ti });
        const t = normalizeTitle(r.label);
        if (t && !titles.has(t)) titles.set(t, i);
        for (const f of refFields) {
          const v = r.refs[f.field.id];
          if (v) pending.push({ from: i, appId: m.def.app.id, targetTable: f.relation!.to.tableId, target: v, label: f.field.label, kind: 'ref' });
        }
        for (const f of textFields) {
          const v = r.texts[f.field.id];
          if (v) for (const link of extractWikiLinks(v)) pending.push({ from: i, appId: m.def.app.id, targetTable: tm.table.id, target: normalizeTitle(link), label: 'Verweis', kind: 'wiki' });
        }
      }
    }
  }

  // Kanten auflösen (Ziel muss im Graph sein), Doppelte entfernen
  const seen = new Set<string>();
  const all: MindEdge[] = [];
  for (const p of pending) {
    const to = p.kind === 'ref' ? index.get(`${p.targetTable}:${p.target}`) : titleIndex.get(p.targetTable)?.get(p.target);
    if (to === undefined || to === p.from) continue;
    const k = `${p.kind}:${Math.min(p.from, to)}:${Math.max(p.from, to)}:${p.label}`;
    if (seen.has(k)) continue;
    seen.add(k);
    all.push({ from: p.from, to, kind: p.kind, label: p.label });
  }
  const degree = new Array<number>(keys.length).fill(0);
  const adj: number[][] = keys.map(() => []);
  for (const e of all) {
    degree[e.from]!++;
    degree[e.to]!++;
    adj[e.from]!.push(e.to);
    adj[e.to]!.push(e.from);
  }
  const connected = degree.filter((d) => d > 0).length;

  // Auswahl der Knoten
  let chosen: number[];
  if (q.focus) {
    const start = index.get(`${q.focus.tableId}:${q.focus.recordId}`);
    chosen = [];
    if (start !== undefined) {
      const depth = Math.min(Math.max(q.depth ?? 2, 1), 3);
      const dist = new Map<number, number>([[start, 0]]);
      const queue = [start];
      while (queue.length && dist.size < limit) {
        const cur = queue.shift()!;
        if (dist.get(cur)! >= depth) continue;
        for (const nb of [...adj[cur]!].sort((a, b) => degree[b]! - degree[a]!)) {
          if (dist.has(nb)) continue;
          if (dist.size >= limit) {
            truncated = true;
            break;
          }
          dist.set(nb, dist.get(cur)! + 1);
          queue.push(nb);
        }
      }
      chosen = [...dist.keys()];
    }
  } else {
    const pool = keys.map((_, i) => i).filter((i) => q.includeIsolated || degree[i]! > 0);
    pool.sort((a, b) => degree[b]! - degree[a]! || meta[a]!.label.localeCompare(meta[b]!.label, 'de'));
    if (pool.length > limit) truncated = true;
    chosen = pool.slice(0, limit);
  }

  const pos = new Map(chosen.map((old, i) => [old, i] as const));
  const edges = all.filter((e) => pos.has(e.from) && pos.has(e.to)).map((e) => ({ ...e, from: pos.get(e.from)!, to: pos.get(e.to)! }));
  const points = forceLayout(chosen.length, edges.map((e) => [e.from, e.to] as const));
  const localDegree = new Array<number>(chosen.length).fill(0);
  for (const e of edges) {
    localDegree[e.from]!++;
    localDegree[e.to]!++;
  }
  const nodes = chosen.map((old, i): MindNode => ({ key: keys[old]!, ...meta[old]!, degree: localDegree[i]!, x: points[i]!.x, y: points[i]!.y }));
  // Nur Tabellen behalten, die vorkommen (Legende), Indizes neu vergeben
  const usedTables = [...new Set(nodes.map((n) => n.table))].sort((a, b) => a - b);
  const remap = new Map(usedTables.map((t, i) => [t, i] as const));
  return { nodes: nodes.map((n) => ({ ...n, table: remap.get(n.table)! })), edges, tables: usedTables.map((t) => tables[t]!), truncated, connected };
}
