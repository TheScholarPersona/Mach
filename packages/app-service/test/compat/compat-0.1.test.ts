// Kompatibilität mit CUONG OS 0.1 (ADR-0049): Diese Dateien hat Version 0.1 geschrieben. Jede spätere Version MUSS sie lesen können.
// Fixtures unter test/fixtures/compat-0.1/ werden nie geändert oder gelöscht (Projektregel 8); dieser Test darf nur strenger werden.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { decryptBackup, MAX_BACKUP_UNCOMPRESSED_BYTES, unzip } from '@forge/vault';
import { ForgeService } from '../../src/index.ts';
import { APP, COMPAT_PASSPHRASE, F, FZ, HA } from './compat-0.1.ids.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/compat-0.1/${name}`, import.meta.url)));
const text = (name: string) => new TextDecoder().decode(fixture(name));
const FOTO_SHA = (() => Object.keys(unzip(fixture('workspace.forgebackup'), MAX_BACKUP_UNCOMPRESSED_BYTES)).find((k) => k.startsWith('blobs/'))!.slice(6))();

async function fresh() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: 'test', blobs: new MemoryBlobStore(), openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  return { designer: svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' }), user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}

/** App aus der Definition im Backup (export/apps/…/definition.json) installieren – ohne Daten. */
async function withApp() {
  const s = await fresh();
  const files = unzip(fixture('workspace.forgebackup'), MAX_BACKUP_UNCOMPRESSED_BYTES);
  unwrap(await s.designer.installApp(JSON.parse(new TextDecoder().decode(files['export/apps/fahrzeugverwaltung/definition.json']!)), 'import'));
  // Die Datei des Fotos liegt im Backup; Importe verweisen nur darauf
  unwrap(await s.user.putFile(files[`blobs/${FOTO_SHA}`]!, 'image/png', 'Golf vorne.png'));
  return s;
}

type Svc = Awaited<ReturnType<typeof fresh>>;
async function expectData({ user }: Svc, opts: { ids?: boolean; trash?: boolean; files?: boolean } = {}) {
  const fz = await user.query(APP, { tableId: FZ, orderBy: [{ fieldId: F.kz, dir: 'asc' }] });
  const ha = await user.query(APP, { tableId: HA });
  expect(ha.records.map((r) => [r.values[F.name], r.values[F.email], r.values[F.telefon]])).toEqual([['Erika Mustermann', 'erika@example.org', '+49 89 123456']]);
  const v = (r: (typeof fz.records)[number]) => [r.values[F.kz], r.values[F.hersteller], r.values[F.modell], r.values[F.kaufpreis], r.values[F.kaufdatum], r.values[F.km], r.values[F.kraftstoff], r.values[F.aktiv], r.values[F.halter] === ha.records[0]!.id];
  expect(fz.records.map(v)).toEqual([
    ['B-EV 42E', 'Tesla', 'Model 3', 1n, '2025-12-31', 0, 'opt_elektro001', false, false],
    ['M-AB 1234', 'Volkswagen', 'Golf 8 – „Life“', 2_499_990n, '2024-03-15', 12345, 'opt_benzin0001', true, true],
  ]);
  const golf = fz.records[1]!;
  if (opts.files !== false) expect(String(golf.values[F.fotos])).toContain(FOTO_SHA);
  expect(await user.getFile(FOTO_SHA)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x46, 0x30, 0x2e, 0x31]));
  if (opts.ids) expect(golf.id).toBe('01a23632-93b0-70e9-a19b-203114cec682');
  if (opts.trash) {
    const trash = await user.query(APP, { tableId: FZ, scope: 'trash' });
    expect(trash.records.map((r) => [r.values[F.kz], r.values[F.modell]])).toEqual([['HH-XY 9', 'Focus']]);
  }
  expect((await user.searchAll('Mustermann', 5)).length).toBeGreaterThan(0);
}

describe('Kompatibilität mit CUONG OS 0.1 (ADR-0049)', () => {
  it('Backup 0.1 (forge.backup v1): prüfen und vollständig wiederherstellen – Werte exakt, Verknüpfung, Datei, Papierkorb, Suche', async () => {
    const s = await fresh();
    const v = await s.designer.verifyBackup(fixture('workspace.forgebackup'));
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.manifest).toMatchObject({ format: 'forge.backup', formatVersion: 1, forgeVersion: '0.1.0', platformSchemaVersion: 4 });
    unwrap(await s.designer.restoreVerified(v.sqlite!, v.blobs));
    await expectData(s, { ids: true, trash: true });
    // nach dem Wiederherstellen weiter bearbeitbar (Migrationen der Plattform gelaufen, Journal schreibbar)
    const golf = (await s.user.query(APP, { tableId: FZ, search: 'Golf' })).records[0]!;
    const u = await s.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: golf.id, expectedVersion: golf.version, patch: { [F.km]: 20000 } } as never);
    expect(u.ok).toBe(true);
  });

  it('Backup 0.1 mit Passwort (age, scrypt): entschlüsseln, prüfen, wiederherstellen', async () => {
    const s = await fresh();
    const v = await s.designer.verifyBackup(fixture('workspace-passwort.forgebackup.age'), { passphrase: COMPAT_PASSPHRASE });
    expect([v.ok, v.encrypted]).toEqual([true, true]);
    expect((await decryptBackup(fixture('workspace-passwort.forgebackup.age'), { passphrase: 'falsches-passwort-123' })).ok).toBe(false);
    unwrap(await s.designer.restoreVerified(v.sqlite!, v.blobs));
    await expectData(s, { ids: true, trash: true });
  }, 60_000);

  it('Datenexport 0.1 (forge.data v1): Vorschau und Import in eine leere App', async () => {
    const s = await withApp();
    const input = JSON.parse(text('fahrzeugverwaltung.forge-data.json'));
    expect([input.format, input.formatVersion]).toEqual(['forge.data', 1]);
    const plan = unwrap(await s.user.importData(APP, input, { mode: 'upsert', dryRun: true }));
    expect(plan.tables.map((t) => [t.tableId, t.create, t.errors.length])).toEqual([[FZ, 2, 0], [HA, 1, 0]]);
    unwrap(await s.user.importData(APP, input, { mode: 'upsert' }));
    await expectData(s, { ids: true });
  });

  it('CSV 0.1 (Werte wie angezeigt, Semikolon, BOM): Import in eine leere App', async () => {
    const s = await withApp();
    unwrap(await s.user.importData(APP, [{ name: 'Erika Mustermann', email: 'erika@example.org', telefon: '+49 89 123456' }], { mode: 'add', target: 'halter' }));
    const plan = unwrap(await s.user.importCsv(APP, FZ, fixture('fahrzeuge.csv'), { mode: 'upsert', dryRun: true }));
    expect(plan.tables[0]!.create).toBe(2);
    expect(plan.ignoredColumns).toEqual(['Fotos']); // Dateien gehen per CSV nicht mit
    expect(plan.tables[0]!.errors).toEqual([]);
    unwrap(await s.user.importCsv(APP, FZ, fixture('fahrzeuge.csv'), { mode: 'upsert' }));
    await expectData(s, { files: false });
  });

  it('Vorlage 0.1 (forge.template v1, mit Daten): installieren', async () => {
    const s = await fresh();
    const t = JSON.parse(text('fahrzeugverwaltung.forge-template.json'));
    expect([t.format, t.formatVersion]).toEqual(['forge.template', 1]);
    const r = unwrap(await s.designer.installTemplate(t, { withData: true }));
    expect(r.dataError).toBeUndefined();
    // Vorlagen bekommen beim Installieren neue IDs – daher über den Export prüfen
    const data = JSON.parse((await s.user.exportData(r.appId)).text);
    const fz = data.tables.find((x: { key: string }) => x.key === 'fahrzeuge');
    expect(fz.records.map((x: { values: Record<string, unknown> }) => [x.values.kennzeichen, x.values.kaufpreis]).sort()).toEqual([['B-EV 42E', '0.01'], ['M-AB 1234', '24999.90']]);
  });
});
