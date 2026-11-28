/**
 * Vite-Plugin für den Single-File-Build (ADR-0021), erprobt in Spike S6:
 * berechnet nach dem Inlining SHA-256-Hashes aller eingebetteten Skripte/Styles, setzt eine strikte CSP,
 * benennt index.html um und bricht ab, wenn außer der HTML-Datei weitere Dateien entstehen.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export interface ForgeSingleFileOptions {
  fileName: string;
  /** Zusätzliche CSP-Direktiven, z. B. später connect-src für den eigenen Server. */
  extraDirectives?: string[];
}

export function forgeSingleFile(opts: ForgeSingleFileOptions): Plugin {
  let outDir = 'dist';
  return {
    name: 'forge:single-file',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const src = join(outDir, 'index.html');
      let html = readFileSync(src, 'utf8');
      const hash = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
      const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => hash(m[1]!));
      const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => hash(m[1]!));
      const csp = [
        "default-src 'none'",
        `script-src ${scripts.join(' ')} 'wasm-unsafe-eval'`,
        'worker-src blob:',
        `style-src ${styles.join(' ') || "'none'"}`,
        'img-src data: blob:',
        'font-src data:',
        "connect-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        ...(opts.extraDirectives ?? []),
      ].join('; ');
      html = html.replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
      writeFileSync(join(outDir, opts.fileName), html);
      rmSync(src);
      const others = readdirSync(outDir).filter((f) => f !== opts.fileName);
      if (others.length) throw new Error(`Single-File-Regel verletzt (ADR-0021) – zusätzliche Dateien: ${others.join(', ')}`);
    },
  };
}
