/**
 * Spike S1/S3/S6 – Build-Konfiguration für eine einzelne HTML-Datei.
 *
 * Ergebnis: dist/forge-spike.html (mit CSP) und dist/forge-spike-nocsp.html (ohne CSP, nur zur Diagnose).
 * Gesteuert über die Umgebungsvariable SPIKE_CSP=0|1 (siehe scripts/build-all.mjs).
 */
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const withCsp = process.env.SPIKE_CSP !== '0';
const outName = withCsp ? 'forge-spike.html' : 'forge-spike-nocsp.html';

/**
 * Die offizielle Bibliothek verweist per `new URL('sqlite3.wasm', import.meta.url)` auf ihre WASM-Datei.
 * Vite würde diese Datei sonst ein zweites Mal (unkomprimiert, Base64) einbetten. Wir übergeben die Bytes
 * selbst über `wasmBinary`, daher wird der Verweis auf einen inerten String reduziert.
 */
function patchSqliteAssetUrls(): Plugin {
  return {
    name: 'forge-spike:patch-sqlite-asset-urls',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('@sqlite.org/sqlite-wasm/dist/index.mjs')) return null;
      const patched = code
        .replace('new URL("sqlite3.wasm", import.meta.url).href', '"sqlite3.wasm"')
        .replace('new URL("sqlite3-opfs-async-proxy.js", import.meta.url)', 'new URL("sqlite3-opfs-async-proxy.js", self.location.href)')
        // Worker-API #1 der Bibliothek wird nicht benutzt; ohne diesen Patch gibt Vite sie als eigene Datei aus.
        .replace('new Worker(new URL("sqlite3-worker1.mjs", import.meta.url), { type: "module" })', 'new Worker("sqlite3-worker1.mjs", { type: "module" })');
      for (const marker of ['"sqlite3.wasm"', 'self.location.href)', 'new Worker("sqlite3-worker1.mjs"']) {
        if (!patched.includes(marker)) this.error(`sqlite-wasm: Patch nicht anwendbar (${marker}) – Bibliotheksversion geändert?`);
      }
      return { code: patched, map: null };
    },
  };
}

/** Bettet sqlite3.wasm gzip-komprimiert als Base64 ein (virtuelles Modul). */
function embeddedSqliteWasm(): Plugin {
  const VID = 'virtual:sqlite-wasm-gz';
  return {
    name: 'forge-spike:embedded-sqlite-wasm',
    resolveId: (id) => (id === VID ? '\0' + VID : null),
    load(id) {
      if (id !== '\0' + VID) return null;
      const wasm = readFileSync(require.resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm'));
      const gz = gzipSync(wasm, { level: 9 });
      const meta = {
        rawSize: wasm.length,
        gzSize: gz.length,
        sha256: createHash('sha256').update(wasm).digest('hex'),
      };
      return `export const wasmGzBase64 = ${JSON.stringify(gz.toString('base64'))};\nexport const wasmMeta = ${JSON.stringify(meta)};\n`;
    },
  };
}

/**
 * Berechnet NACH dem Inlining (auf der geschriebenen Datei) die SHA-256-Hashes aller eingebetteten Skripte und Styles,
 * setzt eine strikte CSP als <meta> und benennt die Ausgabedatei um.
 */
function cspAndRename(): Plugin {
  let outDir = 'dist';
  return {
    name: 'forge-spike:csp-and-rename',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const src = join(outDir, 'index.html');
      let source = readFileSync(src, 'utf8');
      if (withCsp) {
        const hash = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
        const scripts = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => hash(m[1]));
        const styles = [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => hash(m[1]));
        const csp = [
          "default-src 'none'",
          `script-src ${scripts.join(' ')} 'wasm-unsafe-eval'`,
          'worker-src blob:',
          `style-src ${styles.join(' ') || "'none'"}`,
          'img-src data: blob:',
          "connect-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; ');
        source = source.replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
      }
      source = source.replace('<meta name="forge-spike-csp" content="?"', `<meta name="forge-spike-csp" content="${withCsp ? 'on' : 'off'}"`);
      writeFileSync(join(outDir, outName), source);
      rmSync(src);
      const others = readdirSync(outDir).filter((f) => !f.endsWith('.html'));
      if (others.length) throw new Error(`Single-File verletzt – zusätzliche Dateien: ${others.join(', ')}`);
    },
  };
}

export default defineConfig({
  plugins: [patchSqliteAssetUrls(), embeddedSqliteWasm(), viteSingleFile({ removeViteModuleLoader: true }), cspAndRename()],
  worker: {
    // Klassischer Worker statt Modul-Worker: Modul-Worker aus Blob-URLs werden z. B. unter file:// blockiert.
    format: 'iife',
    plugins: () => [patchSqliteAssetUrls()],
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: withCsp,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
  },
});
