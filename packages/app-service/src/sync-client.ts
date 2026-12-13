/**
 * Synchronisation mit einem selbst betriebenen Sync-Server (ADR-0013, umgesetzt in ADR-0082).
 * Ablauf eines Durchgangs: eigene Operationen hochladen (vorher fehlende Dateien), dann neue Operationen abholen
 * (vorher fehlende Dateien laden) und anwenden. Das Zusammenführen macht data-engine; hier nur Protokoll und Ablauf.
 * Netz nur über den HTTP-Port (Text), Dateien daher als Base64 in JSON.
 */
import {
  applyRemoteOps,
  blobsInOp,
  collectOutgoing,
  isSyncOp,
  listBlobMeta,
  markSynced,
  missingBlobs,
  registerBlob,
  resetOutgoing,
  type ApplyHooks,
  type ApplySummary,
  type SyncOp,
  type Workspace,
} from '@forge/data-engine';
import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { BlobPort, HttpPort } from '@forge/ports';
import { base64 } from './html-bundle.ts';

export interface SyncSettings {
  /** Adresse des Sync-Servers (Ursprung, z. B. https://mac-mini.tailnet.ts.net:8789). */
  url: string;
  /** Raum auf dem Server: alle Geräte mit demselben Raum teilen ihre Daten. */
  space: string;
  enabled: boolean;
  /** Zeitgesteuerte Automationen auf diesem Gerät ausführen (sonst liefen sie auf jedem Gerät doppelt). */
  runsAutomations: boolean;
}

/** Gespeicherter Zustand (Arbeitsbereich-Einstellungen, Schlüssel „sync“): Einstellungen, Schlüssel und Position. */
export interface StoredSync extends SyncSettings {
  token: string;
  cursor: number;
  /** op_id der Operation an Position `cursor` – erkennt einen zurückgesetzten oder ersetzten Server (ADR-0083). */
  cursorOp?: string;
  lastSyncAt?: string;
  lastError?: string;
}

export const SYNC_DEFAULT: StoredSync = { url: '', space: '', enabled: false, runsAutomations: true, token: '', cursor: 0 };
export const SPACE_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** Höchstgröße einer Datei bei der Übertragung (wie beim Hochladen). */
const MAX_SYNC_BLOB = 100 * 1024 * 1024;
const PUSH_BATCH = 200;
const PULL_LIMIT = 500;
const MAX_ROUNDS = 200;

export function readStoredSync(raw: unknown): StoredSync {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    url: typeof s.url === 'string' ? s.url : '',
    space: typeof s.space === 'string' ? s.space : '',
    enabled: s.enabled === true,
    runsAutomations: s.runsAutomations !== false,
    token: typeof s.token === 'string' ? s.token : '',
    cursor: typeof s.cursor === 'number' && Number.isInteger(s.cursor) && s.cursor >= 0 ? s.cursor : 0,
    ...(typeof s.cursorOp === 'string' && s.cursorOp ? { cursorOp: s.cursorOp } : {}),
    ...(typeof s.lastSyncAt === 'string' ? { lastSyncAt: s.lastSyncAt } : {}),
    ...(typeof s.lastError === 'string' ? { lastError: s.lastError } : {}),
  };
}

/** Adresse des Servers: nur http(s), ohne Pfad. */
export function normalizeSyncUrl(input: string): string | null {
  let u: URL;
  try {
    u = new URL(String(input ?? '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  return u.origin;
}

export function base64ToBytes(s: string): Uint8Array | null {
  const clean = s.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4) return null;
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = [0, 1, 2, 3].map((k) => (clean[i + k] === '=' ? 0 : B64.indexOf(clean[i + k]!)));
    const v = (n[0]! << 18) | (n[1]! << 12) | (n[2]! << 6) | n[3]!;
    if (o < out.length) out[o++] = (v >> 16) & 255;
    if (o < out.length) out[o++] = (v >> 8) & 255;
    if (o < out.length) out[o++] = v & 255;
  }
  return out;
}

export interface SyncReport {
  pushed: number;
  pulled: number;
  applied: number;
  pending: number;
  conflicts: number;
  blobsUp: number;
  blobsDown: number;
  at: string;
  /**
   * Der Server kannte weniger Operationen als dieses Gerät schon abgeholt hatte (z. B. Datenordner aus einem älteren Backup
   * zurückgespielt, ADR-0083): alles erneut hochgeladen und von vorn abgeholt.
   */
  serverRecovered?: true;
}

export interface SyncDeps {
  ws: Workspace;
  http: HttpPort;
  blobs?: BlobPort;
  settings: StoredSync;
  hooks: ApplyHooks;
  /** Position nach jeder angewendeten Seite sichern (Abbruch mitten im Abruf verliert nichts). */
  saveCursor: (cursor: number, cursorOp: string | null) => Promise<void>;
  /** intern: Wiederholung nach erkanntem Serververlust (nur einmal je Durchgang). */
  recovering?: boolean;
}

class Transport {
  constructor(
    private readonly http: HttpPort,
    private readonly base: string,
    private readonly token: string,
  ) {}

  async call(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = 30_000): Promise<Result<Record<string, unknown>>> {
    let res;
    try {
      res = await this.http.request({
        method,
        url: `${this.base}${path}`,
        headers: { authorization: `Bearer ${this.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        timeoutMs,
      });
    } catch (e) {
      const m = (e as Error)?.name === 'TimeoutError' ? 'Zeitüberschreitung' : ((e as Error)?.message ?? String(e));
      return err(forgeError('sync.network', `Sync-Server ${this.base} nicht erreichbar (${m})`));
    }
    if (res.status === 401) return err(forgeError('sync.unauthorized', 'Der Sync-Server lehnt den Zugangsschlüssel ab'));
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(res.text) as Record<string, unknown>;
    } catch {
      return err(forgeError('sync.format', `Antwort des Sync-Servers ist kein JSON (Status ${res.status})`));
    }
    if (res.status < 200 || res.status >= 300) {
      const e = json.error as { message?: unknown } | undefined;
      return err(forgeError('sync.status', `Sync-Server: ${typeof e?.message === 'string' ? e.message : `Status ${res.status}`}`));
    }
    return ok(json);
  }
}

/** Ein Durchgang: hochladen, dann abholen und anwenden. */
export async function runSync(deps: SyncDeps): Promise<Result<SyncReport & { summary: ApplySummary }>> {
  const { ws, settings } = deps;
  const space = encodeURIComponent(settings.space);
  const t = new Transport(deps.http, settings.url, settings.token);
  const report: SyncReport = { pushed: 0, pulled: 0, applied: 0, pending: 0, conflicts: 0, blobsUp: 0, blobsDown: 0, at: ws.nowIso() };
  const total: ApplySummary = { applied: 0, duplicates: 0, pending: 0, conflicts: 0, changedApps: [], definitionApps: [], deletedApps: [], txIds: [] };

  // 1. Hochladen
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const out = await collectOutgoing(ws, PUSH_BATCH);
    if (!out.ops.length) break;
    if (out.blobs.length && deps.blobs) {
      const m = await t.call('POST', `/sync/v1/${space}/blobs/missing`, { shas: out.blobs });
      if (!m.ok) return m;
      const missing = Array.isArray(m.value.missing) ? (m.value.missing as unknown[]).filter((s): s is string => typeof s === 'string') : [];
      if (missing.length) {
        const meta = new Map((await ws.storage.transaction((tx) => listBlobMeta(tx), 'read')).map((b) => [b.sha256, b]));
        for (const sha of missing) {
          const bytes = await deps.blobs.get(sha);
          if (!bytes) continue; // lokal fehlend: das andere Gerät meldet die Datei als fehlend (Systemzustand)
          const up = await t.call('POST', `/sync/v1/${space}/blobs/${sha}`, { mime: meta.get(sha)?.mime ?? 'application/octet-stream', base64: base64(bytes) }, 120_000);
          if (!up.ok) return up;
          report.blobsUp++;
        }
      }
    }
    const pushed = await t.call('POST', `/sync/v1/${space}/push`, { ops: out.ops }, 60_000);
    if (!pushed.ok) return pushed;
    await markSynced(ws, out.ops.map((o) => o.opId));
    report.pushed += out.ops.length;
  }

  // 2. Abholen und anwenden
  let cursor = settings.cursor;
  let cursorOp: string | null = settings.cursorOp ?? null;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    // Erste Seite ab der letzten schon bekannten Operation: Steht dort noch dieselbe? (ADR-0083)
    const check = round === 0 && cursor > 0;
    const page = await t.call('GET', `/sync/v1/${space}/pull?since=${check ? cursor - 1 : cursor}&limit=${PULL_LIMIT}`, undefined, 60_000);
    if (!page.ok) return page;
    const raw = Array.isArray(page.value.ops) ? (page.value.ops as unknown[]) : [];
    // Server kennt die zuletzt abgeholte Operation nicht mehr (Datenordner aus älterem Backup, gelöscht oder ersetzt):
    // alles, was dieses Gerät hat, erneut hochladen (der Server erkennt Doppeltes an der op_id) und von vorn abholen.
    const first = raw[0] as { seq?: unknown; op?: { opId?: unknown } } | undefined;
    const lost = check && ((typeof page.value.head === 'number' && page.value.head < cursor) || first?.seq !== cursor || (!!cursorOp && first.op?.opId !== cursorOp));
    if (lost && !deps.recovering) {
      await resetOutgoing(ws, { all: true });
      await deps.saveCursor(0, null);
      const again = await runSync({ ...deps, settings: { ...settings, cursor: 0 }, recovering: true });
      if (!again.ok) return again;
      const r = again.value;
      return ok({ ...r, pushed: r.pushed + report.pushed, blobsUp: r.blobsUp + report.blobsUp, serverRecovered: true });
    }
    if (check && typeof first?.op?.opId === 'string') cursorOp = first.op.opId; // ältere Stände ohne gemerkte Kennung
    const entries: { seq: number; op: SyncOp }[] = [];
    let last = cursor;
    for (const e of raw) {
      const seq = (e as { seq?: unknown })?.seq;
      const op = (e as { op?: unknown })?.op;
      if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= last) continue;
      last = seq;
      if (isSyncOp(op)) entries.push({ seq, op });
      cursorOp = typeof (op as { opId?: unknown })?.opId === 'string' ? (op as { opId: string }).opId : null;
    }
    // Dateien, auf die die neuen Operationen verweisen, vorher holen
    const need = await missingBlobs(ws, entries.flatMap((e) => blobsInOp(e.op)));
    if (need.length && deps.blobs) {
      for (const sha of need) {
        const b = await t.call('GET', `/sync/v1/${space}/blobs/${sha}`, undefined, 120_000);
        if (!b.ok) continue; // Sollte nicht vorkommen (das sendende Gerät lädt Dateien vor den Operationen hoch); der Systemzustand meldet die Datei dann als fehlend
        const bytes = typeof b.value.base64 === 'string' ? base64ToBytes(b.value.base64) : null;
        if (!bytes || bytes.byteLength > MAX_SYNC_BLOB) continue;
        const put = await deps.blobs.put(bytes);
        if (put.sha256 !== sha) {
          await deps.blobs.delete(put.sha256);
          continue;
        }
        const mime = typeof b.value.mime === 'string' && /^[a-z0-9!#$&^_.+-]{1,64}\/[a-z0-9!#$&^_.+-]{1,64}$/i.test(b.value.mime) ? b.value.mime.toLowerCase() : 'application/octet-stream';
        await ws.storage.transaction((tx) => registerBlob(tx, { sha256: sha, size: put.size, mime, createdAt: ws.nowIso() }), 'write');
        report.blobsDown++;
      }
    }
    const s = await applyRemoteOps(ws, entries, deps.hooks);
    total.applied += s.applied;
    total.duplicates += s.duplicates;
    total.conflicts += s.conflicts;
    total.pending = s.pending;
    for (const k of ['changedApps', 'definitionApps', 'deletedApps', 'txIds'] as const) for (const v of s[k]) if (!total[k].includes(v)) total[k].push(v);
    report.pulled += entries.length;
    cursor = last;
    await deps.saveCursor(cursor, cursorOp);
    if (!raw.length || page.value.more !== true) break;
    if (check && raw.length === 1) break; // nur die Prüf-Operation: nichts Neues
  }
  report.applied = total.applied;
  report.pending = total.pending;
  report.conflicts = total.conflicts;
  return ok({ ...report, summary: total });
}
