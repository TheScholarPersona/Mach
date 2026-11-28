/** Nachrichtenprotokoll zwischen Haupt-Thread und Datenbank-Worker (Spike). */

export type Req =
  | { id: number; cmd: 'init'; wasmGz: Uint8Array }
  | { id: number; cmd: 'features' }
  | { id: number; cmd: 'launch'; ua: string; origin: string }
  | { id: number; cmd: 'bench' }
  | { id: number; cmd: 'integrity' }
  | { id: number; cmd: 'export' }
  | { id: number; cmd: 'wipe' };

export type Res = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

export interface InitResult {
  sqliteVersion: string;
  decompress: { method: 'DecompressionStream' | 'fflate'; ms: number; bytes: number };
  wasmInitMs: number;
  vfs: { name: 'opfs-sahpool' | 'memory'; ms: number; error?: string; fileCount?: number; capacity?: number };
  persistent: boolean;
}

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
  ms?: number;
}

export interface LaunchResult {
  count: number;
  first: string;
  previous: string | null;
  distinctOrigins: string[];
}

export interface BenchResult {
  insert10kMs: number;
  rowsTotal: number;
  seedMs: number;
  queryFilterSortMs: number;
  queryAggregateMs: number;
  dbBytes: number | null;
}
