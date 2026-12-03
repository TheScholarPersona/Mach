/**
 * Verschlüsselte Backups (Stufe F3, ADR-0029): das unveränderte Backup-Paket im offenen Format age (v1).
 * Entschlüsseln ohne CUONG OS mit jedem age-Werkzeug (age, rage, pyrage). Zwei Schutzarten:
 * Passwort (scrypt nach age-Standard) oder Schlüssel (X25519; CUONG OS speichert nur den öffentlichen Teil).
 */
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { err, forgeError, ok, type Result } from '@forge/foundation';

export const ENCRYPTED_BACKUP_EXTENSION = '.forgebackup.age';
/** scrypt-Arbeitsfaktor (log2 N) für Passwörter: age-Standard 18 (≈ 256 MiB). Senkung auf 17 nur nach Gerätetest S4b. */
export const SCRYPT_LOG_N = 18;
export const MIN_PASSPHRASE_LENGTH = 12;

const MAGIC = new TextEncoder().encode('age-encryption.org/v1\n');
const IDENTITY = /^AGE-SECRET-KEY-1[0-9A-Z]{58}$/;
const RECIPIENT = /^age1[0-9a-z]{58}$/;

export type BackupSecret = { passphrase: string } | { identity: string };
export type BackupProtection = { kind: 'passphrase'; passphrase: string } | { kind: 'key'; recipient: string };

/** Beginnt die Datei mit der age-Kennung? */
export function isEncryptedBackup(bytes: Uint8Array): boolean {
  return bytes.length > MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);
}

export const isIdentity = (s: string): boolean => IDENTITY.test(s.trim());
export const isRecipient = (s: string): boolean => RECIPIENT.test(s.trim());

/** Schlüsselpaar für Backups. Der geheime Teil wird dem Anwender gezeigt und NICHT gespeichert. */
export async function generateBackupKey(): Promise<{ identity: string; recipient: string }> {
  const identity = await generateX25519Identity();
  return { identity, recipient: await identityToRecipient(identity) };
}

/** Öffentlicher Teil eines eingefügten Schlüssels (Probe beim Einschalten, Prüfung vor dem Wiederherstellen). */
export async function recipientOf(identity: string): Promise<Result<string>> {
  const id = identity.trim();
  if (!isIdentity(id)) return err(forgeError('backup.key_format', 'Kein gültiger Schlüssel (erwartet: AGE-SECRET-KEY-1…, 74 Zeichen)'));
  return ok(await identityToRecipient(id));
}

/** Probleme eines neuen Passworts (leer = in Ordnung). */
export function passphraseProblems(p: string): string[] {
  const out: string[] = [];
  if (p.length < MIN_PASSPHRASE_LENGTH) out.push(`Mindestens ${MIN_PASSPHRASE_LENGTH} Zeichen`);
  if (/^(.)\1*$/.test(p)) out.push('Nicht nur ein wiederholtes Zeichen');
  return out;
}

/** Gut merk- und abtippbares Zufallspasswort: 5 Gruppen à 4 Zeichen (Crockford-Base32, ≈ 100 Bit). */
export function generatePassphrase(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const groups: string[] = [];
  for (let g = 0; g < 5; g++) {
    const bytes = random(4);
    groups.push([...bytes].map((b) => alphabet[b & 31]).join(''));
  }
  return groups.join('-');
}

export async function encryptBackup(bytes: Uint8Array, protection: BackupProtection): Promise<Result<Uint8Array>> {
  const e = new Encrypter();
  if (protection.kind === 'passphrase') {
    const problems = passphraseProblems(protection.passphrase);
    if (problems.length) return err(forgeError('backup.passphrase_weak', `Passwort zu schwach: ${problems.join(', ')}`));
    e.setScryptWorkFactor(SCRYPT_LOG_N);
    e.setPassphrase(protection.passphrase);
  } else {
    if (!isRecipient(protection.recipient)) return err(forgeError('backup.recipient', 'Gespeicherter Backup-Schlüssel ist ungültig – bitte Verschlüsselung neu einrichten'));
    e.addRecipient(protection.recipient.trim());
  }
  return ok(await e.encrypt(bytes));
}

/** Entschlüsselt ein age-Backup. Falsches Passwort/falscher Schlüssel und beschädigte Dateien ergeben verständliche Fehler. */
export async function decryptBackup(bytes: Uint8Array, secret: BackupSecret): Promise<Result<Uint8Array>> {
  if (!isEncryptedBackup(bytes)) return err(forgeError('backup.not_encrypted', 'Die Datei ist nicht verschlüsselt'));
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512)));
  const byPassword = /\n-> scrypt /.test(head);
  const d = new Decrypter();
  if ('passphrase' in secret) {
    if (!byPassword) return err(forgeError('backup.needs_key', 'Dieses Backup ist mit einem Schlüssel verschlüsselt, nicht mit einem Passwort'));
    d.addPassphrase(secret.passphrase);
  } else {
    if (byPassword) return err(forgeError('backup.needs_passphrase', 'Dieses Backup ist mit einem Passwort verschlüsselt, nicht mit einem Schlüssel'));
    if (!isIdentity(secret.identity)) return err(forgeError('backup.key_format', 'Kein gültiger Schlüssel (erwartet: AGE-SECRET-KEY-1…, 74 Zeichen)'));
    d.addIdentity(secret.identity.trim());
  }
  try {
    return ok(await d.decrypt(bytes));
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/no identity matched|incorrect passphrase|failed to decrypt|could not unwrap|header mac/i.test(msg)) {
      return err(forgeError('backup.wrong_secret', 'passphrase' in secret ? 'Passwort falsch' : 'Schlüssel passt nicht zu diesem Backup'));
    }
    return err(forgeError('backup.corrupt', `Verschlüsselte Datei beschädigt oder verändert (${msg})`));
  }
}

/** Welche Schutzart braucht diese Datei? (für die Oberfläche: Passwort- oder Schlüsselabfrage) */
export function requiredSecret(bytes: Uint8Array): 'none' | 'passphrase' | 'key' {
  if (!isEncryptedBackup(bytes)) return 'none';
  return /\n-> scrypt /.test(new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512)))) ? 'passphrase' : 'key';
}
