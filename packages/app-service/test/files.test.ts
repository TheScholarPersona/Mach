import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { decodeFileRef } from '@forge/field-types';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService, type SessionService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', fotos: 'fld_fotos000001', docs: 'fld_dokumente01' };
const DAY = 86_400_000;

function definition(): AppDefinition {
  const d: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  d.tables[0]!.fields.push({ id: F.fotos, key: 'fotos', label: 'Fotos', type: 'image', options: { maxFiles: 3 } }, { id: F.docs, key: 'dokumente', label: 'Dokumente', type: 'file' });
  return d;
}

async function setup(now = { t: Date.parse('2026-11-30T12:00:00.000Z') }) {
  const storage = await createMemoryStorage();
  const blobs = new MemoryBlobStore();
  const ws = unwrap(await openWorkspace(storage, { clock: { nowMs: () => now.t } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs, openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(definition()));
  return { storage, blobs, svc, designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }), now };
}
const bytes = (s: string) => new TextEncoder().encode(s);
// kleinstes gültiges PNG-Signaturpräfix reicht – der Feldtyp prüft den MIME-Typ, nicht den Inhalt
const png = (tag: string) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...bytes(tag)]);
const create = (u: SessionService, values: Record<string, unknown>) => u.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-F 1', [F.hersteller]: 'VW', ...values } as never });

describe('Dateien und Bilder (Stufe F1)', () => {
  it('ablegen, verweisen, lesen; Duplikate nur einmal; Name bereinigt', async () => {
    const { user, blobs } = await setup();
    const a = unwrap(await user.putFile(png('A'), 'image/PNG', '../../Urlaub:Sommer.png'));
    const b = unwrap(await user.putFile(png('A'), 'image/png', 'kopie.png'));
    expect(decodeFileRef(a)).toMatchObject({ mime: 'image/png', name: 'Urlaub:Sommer.png', size: 5 });
    expect(decodeFileRef(a)!.sha256).toBe(decodeFileRef(b)!.sha256);
    let n = 0;
    for await (const _ of blobs.list()) n++;
    expect(n).toBe(1);
    const r = await create(user, { [F.fotos]: [a] });
    expect(r.ok && r.record!.values[F.fotos]).toEqual([a]);
    expect(await user.getFile(decodeFileRef(a)!.sha256)).toEqual(png('A'));
    expect(await user.getFile('../etc/passwd')).toBeNull();
  });

  it('Prüfung: unbekannte Datei, kein Bild im Bildfeld, zu viele, leer', async () => {
    const { user } = await setup();
    const pdf = unwrap(await user.putFile(bytes('%PDF-1.7'), 'application/pdf', 'Brief.pdf'));
    const ghost = `${'b'.repeat(64)}:10:image/png:x.png`;
    const r1 = await create(user, { [F.fotos]: [ghost] });
    expect(!r1.ok && r1.error.code).toBe('record.blob_missing');
    const r2 = await create(user, { [F.fotos]: [pdf] });
    expect(!r2.ok && r2.fieldIssues?.[0]?.code).toBe('value.image_type');
    const imgs = await Promise.all(['1', '2', '3', '4'].map((t) => user.putFile(png(t), 'image/png', `${t}.png`).then(unwrap)));
    const r3 = await create(user, { [F.fotos]: imgs });
    expect(!r3.ok && r3.fieldIssues?.[0]?.code).toBe('value.max_files');
    expect((await create(user, { [F.docs]: [pdf] })).ok).toBe(true);
    expect((await user.putFile(new Uint8Array(0), 'text/plain', 'leer.txt')).ok).toBe(false);
  });

  it('Backup enthält die Dateien; Wiederherstellung in einen leeren Arbeitsbereich', async () => {
    const { user, designer } = await setup();
    const a = unwrap(await user.putFile(png('X'), 'image/png', 'x.png'));
    unwrap(await create(user, { [F.fotos]: [a] }).then((x) => (x.ok ? { ok: true as const, value: x } : x)));
    const backup = await designer.createBackup();
    const sha = decodeFileRef(a)!.sha256;
    expect(backup.manifest.files[`blobs/${sha}`]?.size).toBe(5);

    const fresh = await setup();
    const v = await fresh.designer.verifyBackup(backup.bytes);
    expect(v.ok).toBe(true);
    expect(Object.keys(v.blobs ?? {})).toEqual([sha]);
    unwrap(await fresh.designer.restoreVerified(v.sqlite!, v.blobs));
    expect(await fresh.user.getFile(sha)).toEqual(png('X'));
  });

  it('manipulierte Datei im Backup wird abgelehnt', async () => {
    const { user, designer } = await setup();
    const a = unwrap(await user.putFile(png('Y'), 'image/png', 'y.png'));
    await create(user, { [F.fotos]: [a] });
    const { unzip, zip } = await import('@forge/vault');
    const files = unzip((await designer.createBackup()).bytes, 1e9);
    const sha = decodeFileRef(a)!.sha256;
    files[`blobs/${sha}`] = png('Z');
    const v = await designer.verifyBackup(zip(files));
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toMatch(/Prüfsumme falsch/);
  });

  it('Aufräumen: erst nach Karenzzeit, nie bei Verweis aus Einträgen oder Journal; Systemzustand', async () => {
    const env = await setup();
    const { user, designer, blobs, now } = env;
    const keep = unwrap(await user.putFile(png('K'), 'image/png', 'k.png'));
    const old = unwrap(await user.putFile(png('O'), 'image/png', 'o.png'));
    const orphan = unwrap(await user.putFile(png('U'), 'image/png', 'u.png')); // nie verwendet
    const r = await create(user, { [F.fotos]: [old] });
    const rec = r.ok ? r.record! : null;
    // Foto ersetzen: der alte Verweis steht noch im Journal (Rückgängig muss möglich bleiben)
    await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: rec!.id, patch: { [F.fotos]: [keep] } as never, expectedVersion: rec!.version });
    expect(unwrap(await designer.collectGarbage())).toEqual({ files: 0, bytes: 0 }); // Karenzzeit
    now.t += 8 * DAY;
    expect(unwrap(await designer.collectGarbage())).toEqual({ files: 1, bytes: 5 }); // nur das nie verwendete
    expect(await blobs.has(decodeFileRef(orphan)!.sha256)).toBe(false);
    expect(await blobs.has(decodeFileRef(old)!.sha256)).toBe(true); // im Journal erwähnt
    // Endgültig löschen entfernt auch Journalspuren → danach aufräumbar
    await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: rec!.id });
    await designer.execute({ type: 'record.purge', appId: APP, tableId: FZ, recordId: rec!.id, confirm: 'purge' });
    expect(unwrap(await designer.collectGarbage()).files).toBe(2);
    expect((await user.collectGarbage()).ok).toBe(false); // nur Designer

    // Systemzustand meldet fehlende Datei
    const a = unwrap(await user.putFile(png('M'), 'image/png', 'm.png'));
    await create(user, { [F.fotos]: [a] });
    await blobs.delete(decodeFileRef(a)!.sha256);
    const h = await designer.systemHealth({ opfs: true, persisted: true, usage: null, quota: null, selfTestFailures: [] });
    expect(h.items.find((i) => i.id === 'files')).toMatchObject({ status: 'bad', action: 'restore_hint' });
  });

  it('beschädigte Datei wird beim Lesen erkannt; Vorlagen enthalten keine Dateien', async () => {
    const { user, designer, blobs } = await setup();
    const a = unwrap(await user.putFile(png('C'), 'image/png', 'c.png'));
    await create(user, { [F.fotos]: [a] });
    blobs.corrupt(decodeFileRef(a)!.sha256);
    expect(await user.getFile(decodeFileRef(a)!.sha256)).toBeNull();
    const t = unwrap(await designer.exportTemplate(APP, { name: 'T', withData: true }));
    expect(t.sampleData?.[FZ]?.[0]?.values[F.fotos]).toBeUndefined();
  });
});
