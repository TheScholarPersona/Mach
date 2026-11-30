import { describe, expect, it } from 'vitest';
import { unwrap } from '@forge/foundation';
import { decryptBackup, encryptBackup, generateBackupKey, generatePassphrase, isEncryptedBackup, passphraseProblems, recipientOf, requiredSecret } from '../src/index.ts';

const data = new TextEncoder().encode('PK\u0003\u0004 Backup-Inhalt äöü €'.repeat(1000));

describe('Verschlüsselte Backups (Stufe F3, ADR-0029)', () => {
  it('Schlüssel: Rundweg, nur öffentlicher Teil nötig, falscher Schlüssel abgelehnt', async () => {
    const k = await generateBackupKey();
    expect(k.identity).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]{58}$/);
    expect(unwrap(await recipientOf(`  ${k.identity}\n`))).toBe(k.recipient);
    const enc = unwrap(await encryptBackup(data, { kind: 'key', recipient: k.recipient }));
    expect(isEncryptedBackup(enc)).toBe(true);
    expect(requiredSecret(enc)).toBe('key');
    expect(unwrap(await decryptBackup(enc, { identity: k.identity }))).toEqual(data);
    const other = await generateBackupKey();
    const wrong = await decryptBackup(enc, { identity: other.identity });
    expect(!wrong.ok && wrong.error.code).toBe('backup.wrong_secret');
    const asPass = await decryptBackup(enc, { passphrase: 'irgendwas-langes' });
    expect(!asPass.ok && asPass.error.code).toBe('backup.needs_key');
  });

  it('Passwort: Rundweg, falsches Passwort, Manipulation erkannt, schwache Passwörter abgelehnt', async () => {
    const pw = generatePassphrase();
    expect(pw).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
    expect(passphraseProblems(pw)).toEqual([]);
    expect(passphraseProblems('kurz')).toHaveLength(1);
    expect((await encryptBackup(data, { kind: 'passphrase', passphrase: 'aaaaaaaaaaaaaa' })).ok).toBe(false);
    const enc = unwrap(await encryptBackup(data, { kind: 'passphrase', passphrase: pw }));
    expect(requiredSecret(enc)).toBe('passphrase');
    expect(unwrap(await decryptBackup(enc, { passphrase: pw }))).toEqual(data);
    const wrong = await decryptBackup(enc, { passphrase: `${pw}x` });
    expect(!wrong.ok && wrong.error.code).toBe('backup.wrong_secret');
    const t = enc.slice();
    t[t.length - 50]! ^= 1;
    const bad = await decryptBackup(t, { passphrase: pw });
    expect(!bad.ok && bad.error.code).toBe('backup.corrupt');
    expect(requiredSecret(data)).toBe('none');
    expect((await recipientOf('kein schlüssel')).ok).toBe(false);
  }, 30_000);
});
