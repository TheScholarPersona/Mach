import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { startDraft } from '@forge/studio-core';
import { ForgeService, assessHealth, assessSync, overallHealth, type BrowserFacts, type CoreFacts } from '../src/index.ts';

const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const core = (over: Partial<CoreFacts> = {}): CoreFacts => ({
  integrity: { ok: true, sqlite: ['ok'], foreignKeyViolations: 0, apps: [] },
  platformVersion: 3,
  platformLatest: 3,
  journalEntries: 10,
  dbBytes: 2 * 1024 * 1024,
  lastBackupAt: '2026-11-29T12:00:00.000Z',
  snapshots: { count: 0, latestAt: null },
  drafts: [],
  missingSearchIndexes: 0,
  trash: { count: 0, oldestAt: null },
  records: 5,
  ...over,
});
const browser = (over: Partial<BrowserFacts> = {}): BrowserFacts => ({ opfs: true, persisted: true, usage: 10e6, quota: 1e9, selfTestFailures: [], ...over });
const status = (items: ReturnType<typeof assessHealth>, id: string) => items.find((i) => i.id === id)?.status;

describe('Systemzustand: Synchronisation (ADR-0083)', () => {
  const sync = (over: Partial<NonNullable<CoreFacts['sync']>> = {}) => ({ enabled: true, lastSyncAt: '2026-11-30T11:50:00.000Z', lastError: null, outgoing: 0, pending: 0, conflicts: 0, ...over });
  it('ausgeschaltet → kein Punkt; frisch abgeglichen → in Ordnung', () => {
    expect(assessHealth(core({ sync: sync({ enabled: false }) }), browser(), NOW).some((i) => i.id === 'sync')).toBe(false);
    const ok = assessSync(sync(), NOW);
    expect([ok.status, ok.action]).toEqual(['ok', null]);
    expect(ok.detail).toContain('weniger als einer Stunde');
  });
  it('Server länger nicht erreichbar: ab einem Tag Warnung, ab sieben Tagen ernst, wartende Änderungen werden genannt', () => {
    const w = assessSync(sync({ lastSyncAt: '2026-11-28T12:00:00.000Z', lastError: 'Sync-Server nicht erreichbar', outgoing: 3 }), NOW);
    expect([w.status, w.action]).toEqual(['warn', 'restore_hint']);
    expect(w.detail).toContain('vor 2 Tagen');
    expect(w.detail).toContain('3 eigene Änderungen warten');
    expect(assessSync(sync({ lastSyncAt: '2026-11-20T12:00:00.000Z' }), NOW).status).toBe('bad');
    expect(assessSync(sync({ lastSyncAt: null, lastError: 'Zugangsschlüssel falsch' }), NOW).detail).toContain('Noch kein erfolgreicher Abgleich');
  });
  it('Konflikte und nicht anwendbare Änderungen → Warnung', () => {
    const c = assessSync(sync({ conflicts: 2, pending: 1 }), NOW);
    expect(c.status).toBe('warn');
    expect(c.detail).toContain('2 offene Konflikte');
    expect(c.detail).toContain('1 Änderung von anderen Geräten kann');
    expect(overallHealth(assessHealth(core({ sync: sync({ conflicts: 1 }) }), browser(), NOW))).toBe('warn');
  });
});

describe('Systemzustand: Bewertung (Stufe E4)', () => {
  it('alles in Ordnung', () => {
    const items = assessHealth(core(), browser(), NOW);
    expect(overallHealth(items)).toBe('ok');
    expect(items.map((i) => i.id)).toEqual(['storage', 'space', 'backup', 'integrity', 'platform', 'search', 'snapshots']);
  });

  it('Backup: Alter und Datenmenge bestimmen die Stufe', () => {
    expect(status(assessHealth(core({ lastBackupAt: null }), browser(), NOW), 'backup')).toBe('bad');
    expect(status(assessHealth(core({ lastBackupAt: null, records: 0 }), browser(), NOW), 'backup')).toBe('warn');
    expect(status(assessHealth(core({ lastBackupAt: '2026-11-20T12:00:00.000Z' }), browser(), NOW), 'backup')).toBe('warn');
    expect(status(assessHealth(core({ lastBackupAt: '2026-10-01T12:00:00.000Z' }), browser(), NOW), 'backup')).toBe('bad');
  });

  it('Speicher: nur Arbeitsspeicher, nicht geschützt, fast voll, unbekannt', () => {
    expect(status(assessHealth(core(), browser({ opfs: false }), NOW), 'storage')).toBe('bad');
    const w = assessHealth(core(), browser({ persisted: false }), NOW).find((i) => i.id === 'storage')!;
    expect([w.status, w.action]).toEqual(['warn', 'persist']);
    expect(status(assessHealth(core(), browser({ usage: 950, quota: 1000 }), NOW), 'space')).toBe('bad');
    expect(status(assessHealth(core(), browser({ usage: null, quota: null }), NOW), 'space')).toBe('info');
  });

  it('Integrität, Plattform, Suchindex, Entwürfe, Papierkorb, Selbsttest', () => {
    const items = assessHealth(
      core({
        integrity: { ok: false, sqlite: ['row 3 missing from index'], foreignKeyViolations: 2, apps: [] },
        platformVersion: 2,
        missingSearchIndexes: 1,
        drafts: [{ appId: 'app_x000000000', name: 'X' }],
        trash: { count: 3, oldestAt: '2026-09-01T00:00:00.000Z' },
      }),
      browser({ selfTestFailures: ['OPFS'] }),
      NOW,
    );
    expect(status(items, 'integrity')).toBe('bad');
    expect(items.find((i) => i.id === 'integrity')!.detail).toMatch(/2 ungültige Verweise/);
    expect(status(items, 'platform')).toBe('bad');
    expect(items.find((i) => i.id === 'search')!.action).toBe('reindex');
    expect(items.find((i) => i.id === 'draft:app_x000000000')).toMatchObject({ action: 'open_studio', target: 'app_x000000000' });
    expect(items.find((i) => i.id === 'trash')!.detail).toMatch(/ältester seit 90 Tagen/);
    expect(status(items, 'selftest')).toBe('bad');
    expect(overallHealth(items)).toBe('bad');
  });
});

describe('Systemzustand: Dienst', () => {
  it('erkennt fehlenden Suchindex, Papierkorb und Entwürfe; Reparatur baut den Index neu auf', async () => {
    const storage = await createMemoryStorage();
    const ws = unwrap(await openWorkspace(storage, { clock: { nowMs: () => NOW } }));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    unwrap(await designer.installApp(def));
    const r = await designer.execute({ type: 'record.create', appId: def.app.id, tableId: def.tables[0]!.id, values: { fld_9b1n3m5k7j: 'M-A 1', fld_3n9v0r2k1a: 'VW' } as never });
    await designer.execute({ type: 'record.delete', appId: def.app.id, tableId: def.tables[0]!.id, recordId: r.ok ? r.record!.id : '' });
    unwrap(await designer.saveDraft(def.app.id, startDraft(await designer.getDefinition(def.app.id))));
    await storage.transaction(async (tx) => {
      for (const t of await tx.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'fts\\_%' ESCAPE '\\'")) await tx.run(`DROP TRIGGER "${t.name}"`);
    }, 'write');

    const h = await designer.systemHealth(browser());
    const by = Object.fromEntries(h.items.map((i) => [i.id, i]));
    expect(by.search!.status).toBe('warn');
    expect(by.trash!.detail).toMatch(/^1 Eintrag im Papierkorb/);
    expect(by[`draft:${def.app.id}`]?.action).toBe('open_studio');
    expect(by.backup!.status).toBe('warn'); // kein Backup, aber keine lebenden Einträge
    expect(by.platform!.status).toBe('ok');
    expect(by.integrity!.status).toBe('ok');
    expect(await designer.rebuildSearch()).toBe(2);
    expect((await designer.systemHealth(browser())).items.find((i) => i.id === 'search')!.status).toBe('ok');
    // Einrichtungshilfe ausblenden wird im Arbeitsbereich gemerkt
    expect((await designer.settings()).onboardingDismissed).toBe(false);
    await designer.setOnboardingDismissed(true);
    expect((await designer.settings()).onboardingDismissed).toBe(true);
  });
});
