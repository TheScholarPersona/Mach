import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { OFFLINE_WORKER_FILE as BUILD_FILE, bootScript } from '../../../tools/build/forge-single-file.ts';
import { OFFLINE_WORKER_FILE, assessHealth, assessOffline, overallHealth, type BrowserFacts, type CoreFacts } from '../src/index.ts';

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const core: CoreFacts = {
  integrity: { ok: true, sqlite: ['ok'], foreignKeyViolations: 0, apps: [] },
  platformVersion: 3,
  platformLatest: 3,
  journalEntries: 10,
  dbBytes: 1024,
  lastBackupAt: '2026-12-18T08:00:00.000Z',
  snapshots: { count: 0, latestAt: null },
  drafts: [],
  missingSearchIndexes: 0,
  trash: { count: 0, oldestAt: null },
  records: 5,
};
const browser = (over: Partial<BrowserFacts> = {}): BrowserFacts => ({ opfs: true, persisted: true, usage: 10e6, quota: 1e9, selfTestFailures: [], ...over });

describe('Offline-Start (ADR-0098)', () => {
  it('Systemzustand: bereit, wird angelegt, Datei fehlt, keine https-Adresse; ohne Angabe kein Punkt', () => {
    expect(assessOffline('ready').status).toBe('ok');
    expect(assessOffline('pending').status).toBe('info');
    const missing = assessOffline('missing');
    expect(missing.status).toBe('warn');
    expect(missing.detail).toContain('cuong-os-sw.js');
    expect(assessOffline('unavailable').status).toBe('info');
    expect(assessHealth(core, browser(), NOW).some((i) => i.id === 'offline')).toBe(false);
    expect(overallHealth(assessHealth(core, browser({ offline: 'missing' }), NOW))).toBe('warn');
    expect(assessHealth(core, browser({ offline: 'ready' }), NOW).find((i) => i.id === 'offline')?.status).toBe('ok');
  });

  it('Boot-Skript erlaubt genau die Worker-Datei im eigenen Ordner – nur unter https/localhost und nie im Runner', () => {
    expect(BUILD_FILE).toBe(OFFLINE_WORKER_FILE);
    const boot = bootScript("default-src 'none'; worker-src blob:; connect-src 'none'");
    const runnerGuard = boot.indexOf('if(!r){');
    const offline = boot.indexOf(JSON.stringify(OFFLINE_WORKER_FILE));
    expect(runnerGuard).toBeGreaterThan(0);
    expect(offline).toBeGreaterThan(runnerGuard);
    expect(boot).toContain("location.protocol==='https:'");
    expect(boot).toContain("S.replace('worker-src blob:','worker-src blob: '+w)");
    // Die Adresse wird nur übernommen, wenn sie eine einzelne CSP-Quelle bleibt
    expect(boot).toContain("/^https?:\\/\\/[^\\s;,'\"]+$/.test(w)");
  });

  it('Service Worker: nur eigene Seiten, Netz zuerst mit Wartezeit, alte Kopien werden entfernt', () => {
    const sw = readFileSync(new URL('../../../tools/forge-offline/cuong-os-sw.js', import.meta.url), 'utf8');
    expect(sw).toContain("if (r.method !== 'GET' || !isPage(r.url)) return;");
    expect(sw).toContain('u.origin === self.location.origin && u.href.startsWith(self.registration.scope)');
    expect(sw).toContain('Promise.race([network');
    expect(sw).toContain("name.startsWith(PREFIX) && name !== CACHE");
    // Weiterleitungen und Fehlerseiten werden nie als Kopie gespeichert
    expect(sw).toContain("res.status === 200 && res.type === 'basic' && !res.redirected");
    // Die Kopie im Release ist dieselbe Datei
    expect(readFileSync(new URL('../../../release/cuong-os-sw.js', import.meta.url), 'utf8')).toBe(sw);
  });
});
