/**
 * Blob-Store (Stufe F1, ADR-0016): inhaltsadressiert unter SHA-256, unveränderlich.
 * Beim Lesen wird der Hash geprüft – eine beschädigte oder halb geschriebene Datei gilt als nicht vorhanden.
 * OPFS-Variante nur im Worker (synchrone Zugriffshandles, wie Schnappschüsse und das VFS opfs-sahpool).
 */
import { sha256HexBytes } from '@forge/foundation';
import type { BlobPort } from '@forge/ports';

const SHA = /^[0-9a-f]{64}$/;
const check = (sha: string) => {
  if (!SHA.test(sha)) throw new Error(`Ungültiger Blob-Schlüssel: ${sha}`);
};

export class MemoryBlobStore implements BlobPort {
  private readonly items = new Map<string, Uint8Array>();

  async put(bytes: Uint8Array): Promise<{ sha256: string; size: number }> {
    const sha256 = sha256HexBytes(bytes);
    if (!this.items.has(sha256)) this.items.set(sha256, bytes.slice());
    return { sha256, size: bytes.byteLength };
  }
  async get(sha: string): Promise<Uint8Array | null> {
    check(sha);
    const b = this.items.get(sha);
    return b && sha256HexBytes(b) === sha ? b.slice() : null;
  }
  async has(sha: string): Promise<boolean> {
    check(sha);
    return this.items.has(sha);
  }
  async *list(): AsyncIterable<{ sha256: string; size: number }> {
    for (const [sha256, b] of this.items) yield { sha256, size: b.byteLength };
  }
  async delete(sha: string): Promise<void> {
    check(sha);
    this.items.delete(sha);
  }
  /** Nur für Tests: Inhalt beschädigen. */
  corrupt(sha: string): void {
    const b = this.items.get(sha);
    if (b && b.length) b[0] = b[0]! ^ 0xff;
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
type DirWithEntries = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };

/** OPFS: Verzeichnis `forge-blobs/<2 Zeichen>/<sha256>`. */
export class OpfsBlobStore implements BlobPort {
  private readonly root: Promise<FileSystemDirectoryHandle>;

  constructor(dirName = 'forge-blobs') {
    // Adapter läuft im Browser-Worker; der Zugriff auf OPFS ist hier gewollt (kein Kernpaket).
    // eslint-disable-next-line no-restricted-globals
    this.root = navigator.storage.getDirectory().then((r) => r.getDirectoryHandle(dirName, { create: true }));
  }

  private async shard(sha: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await (await this.root).getDirectoryHandle(sha.slice(0, 2), { create });
    } catch {
      return null;
    }
  }

  private async read(sha: string): Promise<Uint8Array | null> {
    const dir = await this.shard(sha, false);
    if (!dir) return null;
    try {
      const fh = (await dir.getFileHandle(sha)) as FileHandleWithSync;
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

  async put(bytes: Uint8Array): Promise<{ sha256: string; size: number }> {
    const sha256 = sha256HexBytes(bytes);
    const existing = await this.read(sha256);
    if (existing && existing.byteLength === bytes.byteLength && sha256HexBytes(existing) === sha256) return { sha256, size: bytes.byteLength };
    const dir = (await this.shard(sha256, true))!;
    const fh = (await dir.getFileHandle(sha256, { create: true })) as FileHandleWithSync;
    const h = await fh.createSyncAccessHandle();
    try {
      h.truncate(0);
      h.write(bytes, { at: 0 });
      h.flush();
    } finally {
      h.close();
    }
    return { sha256, size: bytes.byteLength };
  }

  async get(sha: string): Promise<Uint8Array | null> {
    check(sha);
    const b = await this.read(sha);
    return b && sha256HexBytes(b) === sha ? b : null;
  }

  async has(sha: string): Promise<boolean> {
    check(sha);
    const dir = await this.shard(sha, false);
    if (!dir) return false;
    try {
      await dir.getFileHandle(sha);
      return true;
    } catch {
      return false;
    }
  }

  async *list(): AsyncIterable<{ sha256: string; size: number }> {
    for await (const [, shard] of (await this.root as DirWithEntries).entries()) {
      if (shard.kind !== 'directory') continue;
      for await (const [name, f] of (shard as DirWithEntries).entries()) {
        if (f.kind === 'file' && SHA.test(name)) yield { sha256: name, size: (await (f as FileSystemFileHandle).getFile()).size };
      }
    }
  }

  async delete(sha: string): Promise<void> {
    check(sha);
    const dir = await this.shard(sha, false);
    try {
      await dir?.removeEntry(sha);
    } catch {
      /* schon weg */
    }
  }
}
