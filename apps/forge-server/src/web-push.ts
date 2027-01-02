/**
 * Web Push mit Bordmitteln von Node (ADR-0115): Inhalt Ende-zu-Ende verschlüsselt (RFC 8291 und 8188), Absender ausgewiesen
 * (VAPID, RFC 8292), Versand nach RFC 8030. Ohne Ablage und ohne Regeln – die stehen in notifier.ts.
 */
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type JsonWebKey, type KeyObject } from 'node:crypto';

/** Empfänger aus `PushSubscription`; Schlüssel als base64url. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Größter Text, der verschlüsselt in die 4096 Byte passt, die jeder Push-Dienst annimmt (RFC 8291 §4). */
const MAX_TEXT = 3993;
const RECORD_SIZE = 4096;
const TIMEOUT_MS = 10_000;
/** Apple verlangt: höchstens einen Tag gültig und nicht öfter als stündlich erneuert. */
const TOKEN_VALID_MS = 12 * 3_600_000;
const TOKEN_REUSE_MS = 6 * 3_600_000;

const SERVICES = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];

/** Nur bekannte Push-Dienste: Sonst ließe sich der Server beliebige Adressen aufrufen, auch im eigenen Netz. */
export function isPushService(endpoint: string, extraOrigin: string | null = null): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (extraOrigin && u.origin === extraOrigin) return true;
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && SERVICES.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
}

/** Verschlüsselt für genau diesen Empfänger. Wirft bei ungültigen Schlüsseln. `fixed` nur für die Prüfung gegen das RFC-Beispiel. */
export function encryptPush(text: string, to: Pick<PushTarget, 'p256dh' | 'auth'>, fixed?: { salt: Buffer; privateKey: Buffer }): Buffer {
  const plain = Buffer.from(text, 'utf8');
  if (plain.length > MAX_TEXT) throw new Error('Mitteilung ist zu lang');
  const receiver = Buffer.from(to.p256dh, 'base64url');
  const secret = Buffer.from(to.auth, 'base64url');
  if (receiver.length !== 65 || secret.length !== 16) throw new Error('Schlüssel des Geräts sind ungültig');
  const ecdh = createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const own = ecdh.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const derive = (key: Uint8Array, using: Uint8Array, info: Uint8Array, length: number) => Buffer.from(hkdfSync('sha256', key, using, info, length));
  const shared = derive(ecdh.computeSecret(receiver), secret, Buffer.concat([Buffer.from('WebPush: info\0'), receiver, own]), 32);
  const cipher = createCipheriv('aes-128-gcm', derive(shared, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), derive(shared, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_SIZE);
  // Ein einziger Abschnitt; 2 = „letzter“ (RFC 8188 §2)
  return Buffer.concat([salt, size, Buffer.from([own.length]), own, cipher.update(plain), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

/** Ausweis des Servers gegenüber den Push-Diensten. */
export class Vapid {
  /** Öffentlicher Schlüssel, unkomprimiert, base64url. */
  readonly publicKey: string;
  private readonly key: KeyObject;
  private readonly tokens = new Map<string, { value: string; until: number }>();

  constructor(
    jwk: JsonWebKey,
    private readonly contact: string,
    private readonly now: () => number = Date.now,
  ) {
    this.key = createPrivateKey({ key: jwk, format: 'jwk' });
    this.publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(String(jwk.x), 'base64url'), Buffer.from(String(jwk.y), 'base64url')]).toString('base64url');
  }

  static newKey(): JsonWebKey {
    return generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  }

  authorization(endpoint: string): string {
    const aud = new URL(endpoint).origin;
    let token = this.tokens.get(aud);
    if (!token || token.until <= this.now()) {
      const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
      const claims = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp: Math.floor((this.now() + TOKEN_VALID_MS) / 1000), sub: this.contact })}`;
      token = { value: `${claims}.${sign('sha256', Buffer.from(claims), { key: this.key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`, until: this.now() + TOKEN_REUSE_MS };
      this.tokens.set(aud, token);
    }
    return `vapid t=${token.value}, k=${this.publicKey}`;
  }
}

export type PushResult =
  | { status: 'ok' }
  /** Das Gerät gibt es beim Push-Dienst nicht mehr. */
  | { status: 'gone' }
  /** Diese Nachricht wird nie ankommen. */
  | { status: 'refused'; reason: string }
  | { status: 'failed'; reason: string; retryAfterMs: number };

/** Gewünschte Wartezeit aus `Retry-After` (Sekunden oder Zeitpunkt), höchstens eine Stunde. */
const retryAfter = (v: string | null): number => {
  const ms = /^\d+$/.test(v ?? '') ? Number(v) * 1000 : Date.parse(v ?? '') - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), 3_600_000) : 0;
};

/** Übergibt eine Nachricht an den Push-Dienst. Wirft nie. `topic`: Eine noch wartende Nachricht mit demselben Thema wird ersetzt. */
export async function sendPush(text: string, to: PushTarget, o: { vapid: Vapid; ttlSeconds: number; topic: string }): Promise<PushResult> {
  let body: Uint8Array<ArrayBuffer>;
  try {
    body = new Uint8Array(encryptPush(text, to));
  } catch (e) {
    return { status: 'refused', reason: (e as Error).message };
  }
  let res: Response;
  let detail: string;
  try {
    res = await fetch(to.endpoint, {
      method: 'POST',
      headers: { authorization: o.vapid.authorization(to.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(Math.max(0, Math.round(o.ttlSeconds))), topic: o.topic, urgency: 'high' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Apple nennt den Grund als JSON, die übrigen als Text; er dient nur der Anzeige
    detail = (await res.text()).replace(/[^\x20-\x7e]+/g, ' ').trim().slice(0, 160);
  } catch (e) {
    return { status: 'failed', reason: `Push-Dienst nicht erreichbar (${(e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message})`, retryAfterMs: 0 };
  }
  if (res.ok) return { status: 'ok' };
  if (res.status === 404 || res.status === 410) return { status: 'gone' };
  const reason = `Push-Dienst antwortet mit ${res.status}${detail ? `: ${detail}` : ''}`;
  return res.status === 413 ? { status: 'refused', reason } : { status: 'failed', reason, retryAfterMs: retryAfter(res.headers.get('retry-after')) };
}
