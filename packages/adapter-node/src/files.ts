/**
 * Dateien (Blob-Store, ADR-0016) und Schnappschüsse im Dateisystem des Servers (ADR-0113). Aufbau wie im OPFS:
 * `<Ordner>/<2 Zeichen>/<sha256>`; der Hash wird beim Lesen geprüft, Beschädigtes gilt als nicht vorhanden.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sha256HexBytes } from '@forge/foundation';
import type { BlobPort, SnapshotInfo, SnapshotPort } from '@forge/ports';
import { writeFileAtomic } from './sqlite.ts';

const SHA = /^[0-9a-f]{64}$/;
const read = (path: string): Uint8Array | null => {
  try {
    return new Uint8Array(readFileSync(path));
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return null;
    throw e;
  }
};
const list = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []);

export class FileBlobStore implements BlobPort {
  constructor(private readonly dir: string) {}

  private path(sha: string): string {
    if (!SHA.test(sha)) throw new Error(`Ungültiger Blob-Schlüssel: ${sha}`);
    return join(this.dir, sha.slice(0, 2), sha);
  }

  async put(bytes: Uint8Array): Promise<{ sha256: string; size: number }> {
    const sha256 = sha256HexBytes(bytes);
    if (!(await this.get(sha256))) {
      mkdirSync(join(this.dir, sha256.slice(0, 2)), { recursive: true, mode: 0o700 });
      writeFileAtomic(this.path(sha256), bytes);
    }
    return { sha256, size: bytes.byteLength };
  }
  async get(sha: string): Promise<Uint8Array | null> {
    const b = read(this.path(sha));
    return b && sha256HexBytes(b) === sha ? b : null;
  }
  async has(sha: string): Promise<boolean> {
    return existsSync(this.path(sha));
  }
  async *list(): AsyncIterable<{ sha256: string; size: number }> {
    for (const shard of list(this.dir)) {
      if (!/^[0-9a-f]{2}$/.test(shard)) continue;
      for (const sha256 of list(join(this.dir, shard))) if (SHA.test(sha256)) yield { sha256, size: statSync(this.path(sha256)).size };
    }
  }
  async delete(sha: string): Promise<void> {
    rmSync(this.path(sha), { force: true });
  }
}

const REF = /^snap-\d{1,17}-[0-9a-f]{8}$/;

export class FileSnapshotStore implements SnapshotPort {
  constructor(
    private readonly dir: string,
    private readonly keep = 5,
  ) {}

  async put(bytes: Uint8Array, meta: { reason: string; createdAt: string }): Promise<SnapshotInfo> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const info: SnapshotInfo = { ref: `snap-${meta.createdAt.replace(/[^0-9]/g, '').slice(0, 17)}-${randomBytes(4).toString('hex')}`, createdAt: meta.createdAt, reason: meta.reason, sizeBytes: bytes.byteLength };
    writeFileAtomic(join(this.dir, `${info.ref}.sqlite3`), bytes);
    // Die Beschreibung zuletzt: Erst mit ihr gilt der Schnappschuss als vorhanden
    writeFileAtomic(join(this.dir, `${info.ref}.json`), new TextEncoder().encode(JSON.stringify(info)));
    for (const old of (await this.list()).slice(this.keep)) await this.delete(old.ref);
    return info;
  }
  async list(): Promise<SnapshotInfo[]> {
    const out: SnapshotInfo[] = [];
    for (const f of list(this.dir)) {
      const ref = f.replace(/\.json$/, '');
      if (!f.endsWith('.json') || !REF.test(ref) || !existsSync(join(this.dir, `${ref}.sqlite3`))) continue;
      try {
        out.push({ ...(JSON.parse(readFileSync(join(this.dir, f), 'utf8')) as SnapshotInfo), ref });
      } catch {
        /* unlesbare Beschreibung: überspringen, Datei bleibt liegen */
      }
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.ref < b.ref ? 1 : -1));
  }
  async get(ref: string): Promise<Uint8Array | null> {
    return REF.test(ref) ? read(join(this.dir, `${ref}.sqlite3`)) : null;
  }
  async delete(ref: string): Promise<void> {
    if (!REF.test(ref)) return;
    for (const ext of ['json', 'sqlite3']) rmSync(join(this.dir, `${ref}.${ext}`), { force: true });
  }
}
