// Spike S4 (Verschlüsselung) – Messschritte. Läuft in Node und, gebündelt, im Browser (Gerätetest-Seite).
// Kein Produktcode: nur zur Entscheidungsfindung. Ergebnisse: docs/spikes/S4-verschluesselung.md
import { Encrypter, Decrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { argon2id } from 'hash-wasm';

const now = () => performance.now();
const PASS = 'korrekt-pferd-batterie-heftklammer';
export const rnd = (n) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536)));
  return b;
};
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Einzelne Messschritte – jeder liefert ein Teilergebnis und kann für sich scheitern. */
export function steps(mb) {
  let data;
  const getData = () => (data ??= rnd(mb * 1024 * 1024));
  return [
    ['PBKDF2-SHA-256 600 000 (WebCrypto)', async () => {
      const t = now();
      const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(PASS), 'PBKDF2', false, ['deriveBits']);
      await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: rnd(16), iterations: 600_000 }, k, 256);
      return { pbkdf2_600k_ms: Math.round(now() - t) };
    }],
    ['Argon2id 64 MiB, t=3 (WASM)', async () => {
      const t = now();
      await argon2id({ password: PASS, salt: rnd(16), parallelism: 1, iterations: 3, memorySize: 65536, hashLength: 32, outputType: 'binary' });
      return { argon2id_64m_t3_ms: Math.round(now() - t) };
    }],
    [`AES-256-GCM ${mb} MB (WebCrypto)`, async () => {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const iv = rnd(12);
      let t = now();
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, getData()));
      const enc = Math.round(mb / ((now() - t) / 1000));
      t = now();
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return { aesgcm_enc_MBps: enc, aesgcm_dec_MBps: Math.round(mb / ((now() - t) / 1000)) };
    }],
    [`age mit Passwort (scrypt 2^18, ~256 MiB Speicher) ${mb} MB`, async () => {
      const e = new Encrypter();
      e.setPassphrase(PASS);
      let t = now();
      const ct = await e.encrypt(getData());
      const encMs = Math.round(now() - t);
      const d = new Decrypter();
      d.addPassphrase(PASS);
      t = now();
      const pt = await d.decrypt(ct);
      const decMs = Math.round(now() - t);
      const bad = new Decrypter();
      bad.addPassphrase('falsch');
      const tampered = ct.slice();
      tampered[tampered.length - 100] ^= 1;
      return {
        age_pass_enc_ms: encMs,
        age_pass_dec_ms: decMs,
        age_pass_roundtrip_ok: same(pt, getData()),
        age_wrong_pass_rejected: await bad.decrypt(ct).then(() => false, () => true),
        age_tamper_detected: await d.decrypt(tampered).then(() => false, () => true),
      };
    }],
    [`age mit Schlüssel (X25519) ${mb} MB`, async () => {
      const id = await generateX25519Identity();
      const e = new Encrypter();
      e.addRecipient(await identityToRecipient(id));
      let t = now();
      const ct = await e.encrypt(getData());
      const enc = Math.round(mb / ((now() - t) / 1000));
      const d = new Decrypter();
      d.addIdentity(id);
      t = now();
      const pt = await d.decrypt(ct);
      return { age_key_enc_MBps: enc, age_key_dec_MBps: Math.round(mb / ((now() - t) / 1000)), age_key_roundtrip_ok: same(pt, getData()) };
    }],
  ];
}

export async function runBench({ mb = 50 } = {}) {
  const out = {};
  for (const [name, fn] of steps(mb)) {
    try {
      Object.assign(out, await fn());
    } catch (e) {
      out[`FEHLER ${name}`] = String(e?.message ?? e);
    }
  }
  return out;
}

/** Kleine Beispieldateien für die Gegenprobe mit einer unabhängigen age-Implementierung (interop.py). */
export async function makeInteropFiles() {
  const msg = new TextEncoder().encode('FORGE S4 Gegenprobe – äöü €');
  const e1 = new Encrypter();
  e1.setPassphrase('S4-gegenprobe-passwort');
  const byPass = await e1.encrypt(msg);
  const id = await generateX25519Identity();
  const e2 = new Encrypter();
  e2.addRecipient(await identityToRecipient(id));
  return { byPass, byKey: await e2.encrypt(msg), identity: id };
}
