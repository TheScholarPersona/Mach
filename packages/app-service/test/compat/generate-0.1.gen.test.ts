// Erzeugt die Kompatibilitäts-Fixtures von CUONG OS 0.1 (ADR-0049) – EINMALIG, nur auf Anforderung:
//   FORGE_MAKE_COMPAT=1 pnpm vitest run packages/app-service/test/compat/generate-0.1.gen.test.ts
// Die erzeugten Dateien unter test/fixtures/compat-0.1/ werden danach NIE geändert oder gelöscht (Projektregel 8);
// das Skript bleibt nur als Nachweis, wie sie entstanden sind. Vorhandene Dateien überschreibt es nicht.
import { describe, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { encryptBackup } from '@forge/vault';
import { ForgeService } from '../../src/index.ts';
import { APP, COMPAT_PASSPHRASE, F, FZ, HA } from './compat-0.1.ids.ts';

const OUT = new URL('../fixtures/compat-0.1/', import.meta.url);

describe.skipIf(process.env.FORGE_MAKE_COMPAT !== '1')('Fixtures 0.1 erzeugen', () => {
  it('Backup (offen und mit Passwort), forge.data, CSV, Vorlage', async () => {
    if (existsSync(new URL('workspace.forgebackup', OUT))) throw new Error('Fixtures 0.1 existieren bereits – sie werden nie neu erzeugt');
    mkdirSync(OUT, { recursive: true });
    const now = { t: Date.parse('2026-12-02T10:00:00.000Z') };
    const blobs = new MemoryBlobStore();
    const ws = unwrap(await openWorkspace(await createMemoryStorage('wsp_compat01000'), { clock: { nowMs: () => (now.t += 1000) } }));
    const svc = new ForgeService(ws, { forgeVersion: '0.1.0', blobs, openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    def.tables[0]!.fields.push({ id: F.fotos, key: 'fotos', label: 'Fotos', type: 'image', options: { maxFiles: 3 } });
    unwrap(await designer.installApp(def));
    const exec = async (cmd: object) => {
      const r = await designer.execute(cmd as never);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r.record!;
    };
    const halter = await exec({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika Mustermann', [F.email]: 'erika@example.org', [F.telefon]: '+49 89 123456' } });
    const foto = unwrap(await designer.putFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x46, 0x30, 0x2e, 0x31]), 'image/png', 'Golf vorne.png'));
    await exec({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-AB 1234', [F.hersteller]: 'Volkswagen', [F.modell]: 'Golf 8 – „Life“', [F.kaufpreis]: 2_499_990n, [F.kaufdatum]: '2024-03-15', [F.km]: 12345, [F.kraftstoff]: 'opt_benzin0001', [F.aktiv]: true, [F.halter]: halter.id, [F.fotos]: [foto] } });
    await exec({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'B-EV 42E', [F.hersteller]: 'Tesla', [F.modell]: 'Model 3', [F.kaufpreis]: 1n, [F.kaufdatum]: '2025-12-31', [F.km]: 0, [F.kraftstoff]: 'opt_elektro001', [F.aktiv]: false } });
    const weg = await exec({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'HH-XY 9', [F.hersteller]: 'Ford' } });
    await exec({ type: 'record.update', appId: APP, tableId: FZ, recordId: weg.id, expectedVersion: weg.version, patch: { [F.modell]: 'Focus' } });
    const r = await designer.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: weg.id } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.error));

    const backup = await designer.createBackup();
    writeFileSync(new URL('workspace.forgebackup', OUT), backup.bytes);
    writeFileSync(new URL('workspace-passwort.forgebackup.age', OUT), unwrap(await encryptBackup(backup.bytes, { kind: 'passphrase', passphrase: COMPAT_PASSPHRASE })));
    writeFileSync(new URL('fahrzeugverwaltung.forge-data.json', OUT), (await designer.exportData(APP)).text);
    writeFileSync(new URL('fahrzeuge.csv', OUT), (await designer.exportCsv(APP, FZ, { idColumn: true, locale: 'de-DE' })).text);
    writeFileSync(new URL('fahrzeugverwaltung.forge-template.json', OUT), JSON.stringify(unwrap(await designer.exportTemplate(APP, { name: 'Fahrzeugverwaltung 0.1', withData: true })), null, 2));
  }, 120_000);
});
