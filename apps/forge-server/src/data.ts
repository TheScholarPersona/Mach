/**
 * Datenordner des Anwendungsservers (ADR-0113): der gemeinsame Kern auf SQLite-Dateien, dazu tägliche Backups.
 *
 *   <Daten>/cuong-databases.json        Verzeichnis der Datenbanken
 *   <Daten>/<id>.sqlite3                je Datenbank eine Datei
 *   <Daten>/forge-blobs[-<id>]/         Dateien und Bilder
 *   <Daten>/forge-snapshots[-<id>]/     Schnappschüsse vor Strukturänderungen
 *   <Daten>/backups/                    tägliche Backups (.forgebackup)
 *   <Daten>/konto.json, sitzungen.json  Anmeldung (auth.ts)
 *   <Daten>/mitteilungen.json           Geräte und Werte der Mitteilungen (notifier.ts, ADR-0115)
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FileBlobStore, FileSnapshotStore, isSqliteFile, NodeSqliteStorage, writeFileAtomic } from '@forge/adapter-node';
import type { Clock } from '@forge/foundation';
import type { HttpPort } from '@forge/ports';
import { createForgeCore, type ForgeCore } from '@forge/rpc';
import { createBackup } from '@forge/vault';

const REGISTRY_FILE = 'cuong-databases.json';
/** Kennungen und Ordnernamen entstehen im Kern nur aus IDs (Projektregel 5); hier zusätzlich gegen Pfadwechsel geprüft. */
const NAME = /^[a-z0-9_-]{1,80}$/;
const DAY = 86_400_000;
const MAX_HTTP_BYTES = 50 * 1024 * 1024;

/** Ausgehende Verbindungen: Die Freigabeliste prüft der Kern. Weiterleitungen führen zu ungeprüften Adressen → abgelehnt. */
export const serverHttp: HttpPort = {
  async request(req) {
    const res = await fetch(req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}), redirect: 'error', signal: AbortSignal.timeout(req.timeoutMs ?? 15_000) });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of (res.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      size += c.byteLength;
      if (size > MAX_HTTP_BYTES) throw new Error('Antwort ist zu groß');
      chunks.push(c);
    }
    return { status: res.status, contentType: res.headers.get('content-type') ?? '', text: new TextDecoder().decode(Buffer.concat(chunks)) };
  },
};

/** Beginn eines Backups aus dem Dateinamen `<id>.JJJJ-MM-TT-hh-mm-ss.forgebackup` (UTC). */
const startOf = (name: string | undefined): string | null => {
  const m = /\.(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})-(\d{2})\.forgebackup$/.exec(name ?? '');
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.000Z` : null;
};

export interface AutoBackupState {
  lastAt: string | null;
  error: string | null;
}

export class DataFolder {
  readonly core: ForgeCore;
  readonly backup: AutoBackupState = { lastAt: null, error: null };
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;

  constructor(
    readonly dir: string,
    private readonly opts: { version: string; http?: HttpPort; keepBackups?: number; clock?: Clock },
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Reste eines Abbruchs entfernen – nur eigene Dateien: `--data` kann auf einen Ordner zeigen, in dem schon anderes liegt
    const tmp = join(dir, 'cuong-os-tmp');
    for (const f of existsSync(tmp) ? readdirSync(tmp) : []) if (/^[0-9a-f]{16}\.sqlite3(-journal)?$/.test(f)) rmSync(join(tmp, f), { force: true });
    const at = (name: string) => {
      if (!NAME.test(name)) throw new Error(`Ungültiger Name: ${name}`);
      return join(dir, name);
    };
    this.core = createForgeCore({
      server: true,
      forgeVersion: opts.version,
      http: opts.http ?? serverHttp,
      ...(opts.clock ? { clock: opts.clock } : {}),
      readRegistry: async () => {
        const path = join(dir, REGISTRY_FILE);
        if (!existsSync(path)) return null;
        const text = readFileSync(path, 'utf8');
        // Der Kern weicht bei einem beschädigten Verzeichnis auf die erste Datenbank aus. Auf dem Server lieber anhalten:
        // Sonst überschriebe die nächste Änderung die Liste der übrigen Datenbanken.
        try {
          JSON.parse(text);
        } catch {
          throw new Error(`${path} ist beschädigt – bitte aus einer Sicherung des Datenordners zurückholen`);
        }
        return text;
      },
      writeRegistry: async (text) => writeFileAtomic(join(dir, REGISTRY_FILE), new TextEncoder().encode(text)),
      open: async (loc) => {
        const storage = new NodeSqliteStorage(`${at(loc.file)}.sqlite3`);
        await storage.open();
        return {
          storage,
          persistent: true,
          snapshots: new FileSnapshotStore(at(loc.snapshots)),
          blobs: new FileBlobStore(at(loc.blobs)),
          files: {
            write: async (id, bytes) => {
              if (!isSqliteFile(bytes)) throw new Error('Keine SQLite-Datenbankdatei');
              writeFileAtomic(`${at(id)}.sqlite3`, bytes);
            },
            remove: (id) => {
              for (const suffix of ['', '-journal']) rmSync(`${at(id)}.sqlite3${suffix}`, { force: true });
            },
            blobs: (name) => new FileBlobStore(at(name)),
            removeDirectory: async (name) => rmSync(at(name), { recursive: true, force: true }),
          },
        };
      },
      openTempStorage: async () => {
        mkdirSync(tmp, { recursive: true, mode: 0o700 });
        const s = new NodeSqliteStorage(join(tmp, `${randomBytes(8).toString('hex')}.sqlite3`), { temporary: true });
        await s.open();
        return s;
      },
      afterSwitch: async () => {
        await this.running;
        await this.core.close();
        await this.core.open();
        this.readBackupState();
      },
    });
  }

  async open(): Promise<void> {
    await this.core.open();
    this.readBackupState();
    const check = () => void this.backupIfDue();
    setTimeout(check, 60_000).unref();
    this.timer = setInterval(check, 3_600_000);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
    await this.core.close();
  }

  private get backupDir(): string {
    return join(this.dir, 'backups');
  }
  private async activeId(): Promise<string> {
    return (await this.core.open()).database.id;
  }
  private files(id: string): string[] {
    return existsSync(this.backupDir) ? readdirSync(this.backupDir).filter((f) => f.startsWith(`${id}.`) && f.endsWith('.forgebackup')).sort().reverse() : [];
  }
  private readBackupState(): void {
    this.activeId()
      .then((id) => (this.backup.lastAt = startOf(this.files(id)[0])))
      .catch((e: unknown) => (this.backup.error = (e as Error).message));
  }

  /** Einmal täglich, sofern sich seit dem letzten Mal etwas geändert hat. Fehler stehen im Zustand und halten nichts auf. */
  async backupIfDue(now = Date.now()): Promise<void> {
    const last = this.backup.lastAt ? Date.parse(this.backup.lastAt) : 0;
    if (now - last < DAY - 3_600_000) return;
    try {
      const id = await this.activeId();
      if (last && statSync(join(this.dir, `${id}.sqlite3`)).mtimeMs <= last) return;
    } catch (e) {
      this.backup.error = (e as Error).message;
      return;
    }
    await this.backupNow();
  }

  /**
   * Vollständiges Backup neben die Daten. Es schützt vor Fehlbedienung und beschädigter Datenbank, nicht vor dem Ausfall des
   * Datenträgers – deshalb zählt es in der Oberfläche nicht als „Letztes Backup“. Unverschlüsselt wie die Datenbank daneben.
   */
  backupNow(): Promise<void> {
    this.running ??= this.doBackup().finally(() => (this.running = null));
    return this.running;
  }
  private async doBackup(): Promise<void> {
    try {
      const id = await this.activeId();
      const blobs = this.core.service().options.blobs;
      // Beginn, nicht Ende: Was sich während des Laufs ändert, ist damit neuer als das Backup und löst das nächste aus
      const name = `${id}.${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.forgebackup`;
      const b = await createBackup(this.core.service().workspace, { forgeVersion: this.opts.version, ...(blobs ? { blobs } : {}) });
      mkdirSync(this.backupDir, { recursive: true, mode: 0o700 });
      writeFileAtomic(join(this.backupDir, name), b.bytes);
      for (const old of this.files(id).slice(this.opts.keepBackups ?? 7)) rmSync(join(this.backupDir, old), { force: true });
      this.backup.lastAt = startOf(name);
      this.backup.error = null;
    } catch (e) {
      this.backup.error = (e as Error).message;
      console.error(`Automatisches Backup fehlgeschlagen: ${this.backup.error}`);
    }
  }
}
