/**
 * Dateien in der Oberfläche (Stufe F1b): hochladen, Vorschau-URLs (begrenzter Zwischenspeicher), herunterladen.
 * Bytes kommen geprüft aus dem Kern (Hash); Darstellung nur über <img src="blob:…"> und Download – nie als HTML.
 */
import { decodeFileRef, IMAGE_MIME, type FileRef } from '@forge/field-types';
import type { Result } from '@forge/foundation';
import type { ForgeApi } from '../worker/protocol.ts';
import { download } from './files.ts';

export interface FileApi {
  put(file: File): Promise<Result<string>>;
  /** Objekt-URL für die Anzeige (zwischengespeichert); null, wenn die Datei fehlt oder beschädigt ist. */
  url(ref: FileRef): Promise<string | null>;
  download(ref: FileRef): Promise<boolean>;
  /** Betrachter öffnen (Stufe F2). */
  view(ref: FileRef): void;
}

const MAX_CACHED = 150;

export function createFileApi(api: ForgeApi): FileApi {
  const cache = new Map<string, string>();
  const pending = new Map<string, Promise<string | null>>();
  const remember = (sha: string, url: string) => {
    cache.set(sha, url);
    while (cache.size > MAX_CACHED) {
      const [old, u] = cache.entries().next().value as [string, string];
      cache.delete(old);
      URL.revokeObjectURL(u);
    }
  };
  return {
    async put(file) {
      return api.putFile(new Uint8Array(await file.arrayBuffer()), file.type || 'application/octet-stream', file.name);
    },
    url(ref) {
      const hit = cache.get(ref.sha256);
      if (hit) {
        cache.delete(ref.sha256);
        cache.set(ref.sha256, hit); // zuletzt benutzt
        return Promise.resolve(hit);
      }
      const p =
        pending.get(ref.sha256) ??
        api.getFile(ref.sha256).then((bytes) => {
          pending.delete(ref.sha256);
          if (!bytes) return null;
          const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: ref.mime }));
          remember(ref.sha256, u);
          return u;
        });
      pending.set(ref.sha256, p);
      return p;
    },
    view(ref) {
      void import('./viewer.ts').then((m) => m.openViewer(api, this, ref));
    },
    async download(ref) {
      const bytes = await api.getFile(ref.sha256);
      if (!bytes) return false;
      download({ bytes, fileName: ref.name, mime: ref.mime });
      return true;
    },
  };
}

export const isImageRef = (r: FileRef): boolean => (IMAGE_MIME as readonly string[]).includes(r.mime);
export const refsOf = (v: unknown): FileRef[] => (Array.isArray(v) ? v.map((s) => decodeFileRef(String(s))).filter((x): x is FileRef => !!x) : []);

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toLocaleString('de-DE', { maximumFractionDigits: 0 })} KB`;
  return `${(n / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}

/** Vorschaubild (lazy): leerer Rahmen, der sich füllt; bei fehlender Datei ein Hinweis. */
export function thumb(files: FileApi, ref: FileRef, cls = 'thumb'): HTMLElement {
  const box = document.createElement('span');
  box.className = cls;
  box.title = ref.name;
  if (!isImageRef(ref)) {
    box.classList.add('file-icon');
    box.textContent = (ref.name.split('.').pop() ?? '').slice(0, 4).toUpperCase() || 'DATEI';
    return box;
  }
  void files.url(ref).then((u) => {
    if (!u) {
      box.classList.add('missing');
      box.textContent = '!';
      box.title = `${ref.name} – Datei fehlt oder ist beschädigt`;
      return;
    }
    const img = document.createElement('img');
    img.src = u;
    img.alt = ref.name;
    img.loading = 'lazy';
    img.decoding = 'async';
    box.append(img);
  });
  return box;
}
