/**
 * Vite-Plugin für den Single-File-Build (ADR-0021), erprobt in Spike S6:
 * berechnet nach dem Inlining SHA-256-Hashes aller eingebetteten Skripte/Styles, setzt eine strikte CSP
 * (per Boot-Skript als erstes Element, damit der HTML-App-Runner eine eigene Richtlinie bekommen kann, ADR-0035),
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

/**
 * Richtlinie des Runners für eingelesene HTML-Apps (ADR-0035): fremde Inline-Skripte erlaubt, sonst nichts –
 * kein Netzwerk, keine Frames, keine Worker, keine Formular-Ziele. Gilt nur in einer opaken Sandbox (siehe bootScript).
 */
export const RUNNER_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * Erstes Element im <head>: setzt die CSP, bevor irgendetwas anderes geladen oder ausgeführt wird.
 * Runner-Modus NUR, wenn (1) die Adresse auf #forge-runner endet, (2) die Seite eingebettet ist und
 * (3) die Herkunft opak ist ("null" = Sandbox ohne allow-same-origin). Bettet eine fremde Seite CUONG OS ohne Sandbox ein,
 * gilt die strikte Richtlinie – fremder Code bekäme sonst Zugriff auf die CUONG-OS-Daten dieser Herkunft.
 */
export function bootScript(strictCsp: string): string {
  // Netz-Freigaben (Stufe R1, ADR-0046): connect-src aus der Liste im localStorage – nur Einträge, die dem Muster genügen;
  // ohne Liste gelten die Standardfreigaben (localhost). Im Runner nie (HTML-Apps bleiben ohne Netz).
  // Offline-Start (ADR-0098): worker-src erlaubt zusätzlich genau die Datei cuong-os-sw.js im eigenen Ordner – nur unter
  // https:// oder http://localhost (sonst gibt es keine Service Worker) und nie im Runner.
  // Anwendungsserver (ADR-0113): Nur er setzt das Kennzeichen in die Seite; dann ist zusätzlich die eigene Adresse erlaubt,
  // auch für das Manifest (ADR-0115) – ohne das gibt es auf dem iPhone keine Mitteilungen.
  return `(function(){var S=${JSON.stringify(strictCsp)},R=${JSON.stringify(RUNNER_CSP)},P=new RegExp(${JSON.stringify(ORIGIN_PATTERN)}),D=${JSON.stringify(DEFAULT_NETWORK_ALLOW)};var r=location.hash==='#forge-runner'&&window.parent!==window&&self.origin==='null';if(!r){var a=D;try{var v=localStorage.getItem(${JSON.stringify(NETWORK_ALLOW_KEY)});if(v!==null){a=JSON.parse(v);if(!Array.isArray(a))a=[];}}catch(e){}var ok=[];for(var i=0;i<a.length&&i<50;i++){if(typeof a[i]==='string'&&P.test(a[i]))ok.push(a[i]);}if(document.querySelector('meta[name="${SERVER_META}"]')&&/^https?:\\/\\/[^\\s;,'"]+$/.test(location.origin)){ok.unshift(location.origin);S+='; manifest-src '+location.origin;}if(ok.length)S=S.replace("connect-src 'none'","connect-src "+ok.join(' '));var h=location.hostname;if(location.protocol==='https:'||(location.protocol==='http:'&&(h==='localhost'||h==='127.0.0.1'||h==='[::1]'))){var w=location.href.split('#')[0].split('?')[0];w=w.slice(0,w.lastIndexOf('/')+1)+${JSON.stringify(OFFLINE_WORKER_FILE)};if(/^https?:\\/\\/[^\\s;,'"]+$/.test(w))S=S.replace('worker-src blob:','worker-src blob: '+w);}}var m=document.createElement('meta');m.httpEquiv='Content-Security-Policy';m.content=r?R:S;document.head.appendChild(m);if(r)document.documentElement.setAttribute('data-forge-runner','');})();`;
}

/** Muster und Standard der Netz-Freigaben – identisch mit packages/app-service/src/connections.ts (Test gleicht ab). */
export const ORIGIN_PATTERN = '^(https?)://(localhost|127\\.0\\.0\\.1|\\[::1\\]|[a-z0-9-]+(\\.[a-z0-9-]+)+)(:(\\*|[0-9]{1,5}))?$';
export const DEFAULT_NETWORK_ALLOW = ['http://localhost:*', 'http://127.0.0.1:*'];
export const NETWORK_ALLOW_KEY = 'forge:connect-src';
/** Kennzeichen des Anwendungsservers (ADR-0113) – identisch mit packages/rpc/src/server-contract.ts (Test gleicht ab). */
export const SERVER_META = 'cuong-os-server';
/** Dateiname des Service Workers für den Offline-Start (ADR-0098) – identisch mit apps/forge-web/src/ui/offline.ts (Test gleicht ab). */
export const OFFLINE_WORKER_FILE = 'cuong-os-sw.js';

/**
 * Inhalte der <script>- und <style>-Elemente so, wie der HTML-Parser sie liest: Diese Elemente enthalten reinen Text,
 * der erst beim passenden End-Tag endet. Eine Zeichenkette „<style…>“ in einem Skript ist also kein Style-Element
 * (sonst stünde ein falscher Hash in der CSP und das Stylesheet würde blockiert).
 */
export function rawTextBlocks(html: string): { scripts: string[]; styles: string[] } {
  const out = { scripts: [] as string[], styles: [] as string[] };
  const open = /<(script|style)\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = open.exec(html))) {
    const tag = m[1]!.toLowerCase();
    const start = m.index + m[0].length;
    const end = html.toLowerCase().indexOf(`</${tag}`, start);
    if (end < 0) break;
    (tag === 'script' ? out.scripts : out.styles).push(html.slice(start, end));
    open.lastIndex = end + tag.length + 2;
  }
  return out;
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
      const blocks = rawTextBlocks(html);
      const scripts = blocks.scripts.map(hash);
      const styles = blocks.styles.map(hash);
      const csp = [
        "default-src 'none'",
        `script-src ${scripts.join(' ')} 'wasm-unsafe-eval'`,
        'worker-src blob:',
        `style-src ${styles.join(' ') || "'none'"}`,
        'img-src data: blob:',
        'font-src data:',
        "connect-src 'none'",
        // Nur der eigene Runner darf eingebettet werden (HTML-Apps, ADR-0035)
        "frame-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        ...(opts.extraDirectives ?? []),
      ].join('; ');
      html = html.replace('<head>', `<head>\n<script>${bootScript(csp)}</script>`);
      writeFileSync(join(outDir, opts.fileName), html);
      rmSync(src);
      const others = readdirSync(outDir).filter((f) => f !== opts.fileName);
      if (others.length) throw new Error(`Single-File-Regel verletzt (ADR-0021) – zusätzliche Dateien: ${others.join(', ')}`);
    },
  };
}
