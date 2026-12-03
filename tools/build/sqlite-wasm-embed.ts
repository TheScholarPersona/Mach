/**
 * Bettet SQLite-WASM in die Einzeldatei ein (ADR-0021, erprobt in Spike S6):
 * 1. Patcht die drei `new URL(…, import.meta.url)`-Verweise der Bibliothek, damit Vite keine Zusatzdateien erzeugt.
 *    Bricht den Build ab, wenn die Muster fehlen (Bibliotheksversion geändert → Spike wiederholen).
 * 2. Stellt `sqlite3.wasm` gzip-komprimiert als Base64 über das virtuelle Modul `virtual:forge-sqlite-wasm` bereit.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';

const VID = 'virtual:forge-sqlite-wasm';

export function patchSqliteAssetUrls(): Plugin {
  return {
    name: 'forge:patch-sqlite-asset-urls',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('@sqlite.org/sqlite-wasm/dist/index.mjs')) return null;
      const patched = code
        .replace('new URL("sqlite3.wasm", import.meta.url).href', '"sqlite3.wasm"')
        .replace('new URL("sqlite3-opfs-async-proxy.js", import.meta.url)', 'new URL("sqlite3-opfs-async-proxy.js", self.location.href)')
        .replace('new Worker(new URL("sqlite3-worker1.mjs", import.meta.url), { type: "module" })', 'new Worker("sqlite3-worker1.mjs", { type: "module" })');
      for (const marker of ['"sqlite3.wasm"', 'self.location.href)', 'new Worker("sqlite3-worker1.mjs"']) {
        if (!patched.includes(marker)) this.error(`sqlite-wasm: Patch nicht anwendbar (${marker}) – Bibliotheksversion geändert?`);
      }
      return { code: patched, map: null };
    },
  };
}

export function embeddedSqliteWasm(fromDir: string): Plugin {
  return {
    name: 'forge:embedded-sqlite-wasm',
    resolveId: (id) => (id === VID ? '\0' + VID : null),
    load(id) {
      if (id !== '\0' + VID) return null;
      const require = createRequire(fromDir.endsWith('/') ? fromDir : `${fromDir}/`);
      const wasm = readFileSync(require.resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm'));
      const gz = gzipSync(wasm, { level: 9 });
      const meta = { rawSize: wasm.length, gzSize: gz.length, sha256: createHash('sha256').update(wasm).digest('hex') };
      return `export const wasmGzBase64 = ${JSON.stringify(gz.toString('base64'))};\nexport const wasmMeta = ${JSON.stringify(meta)};\n`;
    },
  };
}
