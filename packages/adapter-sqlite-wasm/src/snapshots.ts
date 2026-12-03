/**
 * Ablage von Schnappschüssen vor Migrationen (Schuld D11). Aufbewahrung: die neuesten `keep` Stück.
 * OPFS-Variante nur im Worker (synchrone Zugriffshandles, wie das VFS opfs-sahpool).
 */
import type { SnapshotInfo, SnapshotPort } from '@forge/ports';

const newRef = (createdAt: string) => `snap-${createdAt.replace(/[^0-9]/g, '').slice(0, 17)}-${Math.random().toString(36).slice(2, 8)}`;

export class MemorySnapshotStore implements SnapshotPort {
  private readonly items: { info: SnapshotInfo; bytes: Uint8Array }[] = [];
  constructor(private readonly keep = 5) {}

  async put(bytes: Uint8Array, meta: { reason: string; createdAt: string }): Promise<SnapshotInfo> {
    const info: SnapshotInfo = { ref: newRef(meta.createdAt), createdAt: meta.createdAt, reason: meta.reason, sizeBytes: bytes.byteLength };
    this.items.unshift({ info, bytes: bytes.slice() });
    this.items.splice(this.keep);
    return info;
  }
  async list(): Promise<SnapshotInfo[]> {
    return this.items.map((i) => i.info);
  }
  async get(ref: string): Promise<Uint8Array | null> {
    return this.items.find((i) => i.info.ref === ref)?.bytes.slice() ?? null;
  }
  async delete(ref: string): Promise<void> {
    const i = this.items.findIndex((x) => x.info.ref === ref);
    if (i >= 0) this.items.splice(i, 1);
  }
}

type SyncHandle = {
  write(b: Uint8Array, o: { at: number }): number;
  read(b: Uint8Array, o: { at: number }): number;
  getSize(): number;
  truncate(n: number): void;
  flush(): void;
  close(): void;
};
type FileHandleWithSync = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncHandle> };

export class OpfsSnapshotStore implements SnapshotPort {
  private dir: Promise<FileSystemDirectoryHandle>;

  constructor(
    private readonly keep = 5,
    dirName = 'forge-snapshots',
  ) {
    // Adapter läuft im Browser-Worker; der Zugriff auf OPFS ist hier gewollt (kein Kernpaket).
    // eslint-disable-next-line no-restricted-globals
    this.dir = navigator.storage.getDirectory().then((root) => root.getDirectoryHandle(dirName, { create: true }));
  }

  private async writeFile(name: string, bytes: Uint8Array): Promise<void> {
    const fh = (await (await this.dir).getFileHandle(name, { create: true })) as FileHandleWithSync;
    const h = await fh.createSyncAccessHandle();
    try {
      h.truncate(0);
      h.write(bytes, { at: 0 });
      h.flush();
    } finally {
      h.close();
    }
  }

  private async readFile(name: string): Promise<Uint8Array | null> {
    try {
      const fh = (await (await this.dir).getFileHandle(name)) as FileHandleWithSync;
      const h = await fh.createSyncAccessHandle();
      try {
        const out = new Uint8Array(h.getSize());
        h.read(out, { at: 0 });
        return out;
      } finally {
        h.close();
      }
    } catch {
      return null;
    }
  }

  private async index(): Promise<SnapshotInfo[]> {
    const raw = await this.readFile('index.json');
    if (!raw) return [];
    try {
      return JSON.parse(new TextDecoder().decode(raw)) as SnapshotInfo[];
    } catch {
      return [];
    }
  }

  private async saveIndex(list: SnapshotInfo[]): Promise<void> {
    await this.writeFile('index.json', new TextEncoder().encode(JSON.stringify(list)));
  }

  async put(bytes: Uint8Array, meta: { reason: string; createdAt: string }): Promise<SnapshotInfo> {
    const info: SnapshotInfo = { ref: newRef(meta.createdAt), createdAt: meta.createdAt, reason: meta.reason, sizeBytes: bytes.byteLength };
    await this.writeFile(`${info.ref}.sqlite3`, bytes);
    const list = [info, ...(await this.index())];
    const keep = list.slice(0, this.keep);
    await this.saveIndex(keep);
    for (const old of list.slice(this.keep)) await this.removeFile(`${old.ref}.sqlite3`);
    return info;
  }

  async list(): Promise<SnapshotInfo[]> {
    return this.index();
  }

  async get(ref: string): Promise<Uint8Array | null> {
    if (!(await this.index()).some((i) => i.ref === ref)) return null;
    return this.readFile(`${ref}.sqlite3`);
  }

  async delete(ref: string): Promise<void> {
    await this.saveIndex((await this.index()).filter((i) => i.ref !== ref));
    await this.removeFile(`${ref}.sqlite3`);
  }

  private async removeFile(name: string): Promise<void> {
    try {
      await (await this.dir).removeEntry(name);
    } catch {
      /* bereits entfernt */
    }
  }
}
