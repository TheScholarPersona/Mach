import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { getWorkspaceSettings, openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { decryptBackup, generatePassphrase, isEncryptedBackup } from '@forge/vault';
import { ForgeService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs: new MemoryBlobStore(), openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')) as AppDefinition));
  await designer.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { fld_9b1n3m5k7j: 'M-V 1', fld_3n9v0r2k1a: 'VW' } as never });
  return { ws, designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}

describe('Verschlüsselte Backups im Dienst (Stufe F3)', () => {
  it('ohne Schutz: unverschlüsseltes Paket wie bisher; Systemzustand weist darauf hin', async () => {
    const { designer } = await setup();
    const b = unwrap(await designer.createProtectedBackup());
    expect(b.encrypted).toBe('none');
    expect(isEncryptedBackup(b.bytes)).toBe(false);
    expect(b.fileName).toMatch(/\.forgebackup$/);
    const h = await designer.systemHealth({ opfs: true, persisted: true, usage: null, quota: null, selfTestFailures: [] });
    expect(h.items.find((i) => i.id === 'backup_protection')?.status).toBe('info');
  });

  it('Schlüssel: nur der öffentliche Teil wird gespeichert; Prüfen und Wiederherstellen nur mit dem Schlüssel', async () => {
    const { ws, designer, user } = await setup();
    const key = await designer.newBackupKey();
    expect((await user.setBackupProtection({ kind: 'key', identity: key.identity })).ok).toBe(false); // nur Designer
    expect((await designer.setBackupProtection({ kind: 'key', identity: 'falsch' })).ok).toBe(false);
    expect(unwrap(await designer.setBackupProtection({ kind: 'key', identity: key.identity }))).toEqual({ kind: 'key', recipient: key.recipient });
    expect(JSON.stringify(await getWorkspaceSettings(ws))).not.toContain('AGE-SECRET-KEY'); // Geheimnis nie gespeichert

    const b = unwrap(await user.createProtectedBackup());
    expect(b.encrypted).toBe('key');
    expect(b.fileName).toMatch(/\.forgebackup\.age$/);
    expect(isEncryptedBackup(b.bytes)).toBe(true);

    const other = await setup();
    const noSecret = await other.designer.verifyBackup(b.bytes);
    expect([noSecret.ok, noSecret.needsSecret]).toEqual([false, 'key']);
    const wrong = await other.designer.verifyBackup(b.bytes, { identity: (await other.designer.newBackupKey()).identity });
    expect(wrong.errors[0]).toMatch(/Schlüssel passt nicht/);
    const v = await other.designer.verifyBackup(b.bytes, { identity: key.identity });
    expect([v.ok, v.encrypted]).toEqual([true, true]);
    unwrap(await other.designer.restoreVerified(v.sqlite!, v.blobs));
    expect((await other.user.query(APP, { tableId: FZ })).records.map((r) => r.values.fld_9b1n3m5k7j)).toEqual(['M-V 1']);
  });

  it('Passwort: Probe beim Einschalten, Pflicht beim Erstellen; auch die Sicherung vor dem Wiederherstellen ist geschützt', async () => {
    const { designer } = await setup();
    const pw = generatePassphrase();
    expect((await designer.setBackupProtection({ kind: 'passphrase', passphrase: pw, repeat: `${pw}!` })).ok).toBe(false);
    expect((await designer.setBackupProtection({ kind: 'passphrase', passphrase: 'kurz', repeat: 'kurz' })).ok).toBe(false);
    unwrap(await designer.setBackupProtection({ kind: 'passphrase', passphrase: pw, repeat: pw }));
    expect((await designer.backupProtection()).kind).toBe('passphrase');
    const missing = await designer.createProtectedBackup();
    expect(!missing.ok && missing.error.code).toBe('backup.passphrase_required');
    const b = unwrap(await designer.createProtectedBackup({ passphrase: pw }));
    expect(b.encrypted).toBe('passphrase');
    const v = await designer.verifyBackup(b.bytes, { passphrase: pw });
    expect(v.ok).toBe(true);
    expect((await designer.verifyBackup(b.bytes, { passphrase: 'ganz-falsches-passwort' })).errors[0]).toBe('Passwort falsch');
    // Wiederherstellen verlangt das Passwort auch für die Sicherung des bisherigen Stands
    const noPw = await designer.restoreVerified(v.sqlite!, v.blobs);
    expect(!noPw.ok && noPw.error.code).toBe('backup.passphrase_required');
    const r = unwrap(await designer.restoreVerified(v.sqlite!, v.blobs, { passphrase: pw }));
    expect(isEncryptedBackup(r.preRestore.bytes)).toBe(true);
    expect((await decryptBackup(r.preRestore.bytes, { passphrase: pw })).ok).toBe(true);
    unwrap(await designer.setBackupProtection({ kind: 'none' }));
    expect(unwrap(await designer.createProtectedBackup()).encrypted).toBe('none');
  }, 60_000);
});
