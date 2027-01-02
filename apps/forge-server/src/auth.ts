/**
 * Anmeldung des Anwendungsservers (ADR-0113): ein Konto mit Passwort, Sitzungen je Gerät.
 * Gespeichert werden nur Ableitungen – das Passwort als scrypt-Hash, Sitzungen und Einrichtungscode als SHA-256.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { err, forgeError, ok, type Result } from '@forge/foundation';
import { writeFileAtomic } from '@forge/adapter-node';

const ACCOUNT_FILE = 'konto.json';
const SESSION_FILE = 'sitzungen.json';
const SCRYPT = { N: 2 ** 17, r: 8, p: 1 };
const DAY = 86_400_000;
/** Ohne Nutzung läuft eine Sitzung nach 30 Tagen ab, spätestens nach einem halben Jahr. */
export const SESSION_IDLE_MS = 30 * DAY;
export const SESSION_MAX_MS = 180 * DAY;
const MAX_SESSIONS = 50;
export const MIN_PASSWORD = 10;
const MAX_PASSWORD = 1024;

interface StoredUser {
  id: string;
  salt: string;
  hash: string;
  scrypt: { N: number; r: number; p: number };
  createdAt: string;
}
/** Liste statt Einzelkonto: Weitere Nutzer (Stufe 2) brauchen dann kein neues Dateiformat. */
interface AccountFile {
  version: 1;
  users: StoredUser[];
}
interface StoredSession {
  hash: string;
  userId: string;
  createdAt: number;
  seenAt: number;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const derive = (password: string, salt: string, p: StoredUser['scrypt']): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, { ...p, maxmem: 256 * p.N * p.r }, (e, k) => (e ? reject(e) : resolve(k))));
const save = (path: string, value: unknown) => writeFileAtomic(path, new TextEncoder().encode(JSON.stringify(value, null, 2)));

/** Einrichtungscode: gut abzutippen, ohne verwechselbare Zeichen; 20 Zeichen ≈ 98 Bit. */
function newSetupCode(): string {
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  let s = '';
  while (s.length < 20) for (const b of randomBytes(32)) if (b < 248 && s.length < 20) s += alphabet[b % alphabet.length];
  return s.replace(/(.{5})(?=.)/g, '$1-');
}
const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export class Auth {
  private user: StoredUser | null = null;
  private sessions: StoredSession[] = [];
  /** Nur solange kein Passwort vergeben ist; gilt bis zum Neustart des Servers. */
  readonly setupCode: string | null = null;
  /** Passwortprüfungen nacheinander – jede braucht 128 MB Arbeitsspeicher. */
  private queue: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private readonly failures = new Map<string, { count: number; until: number }>();

  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {
    const account = join(dir, ACCOUNT_FILE);
    if (existsSync(account)) {
      const f = JSON.parse(readFileSync(account, 'utf8')) as AccountFile;
      const u = f.users?.[0];
      if (f.version !== 1 || !u?.hash || !u.salt || !u.scrypt) throw new Error(`${account} ist beschädigt. Zum Zurücksetzen den Server einmal mit --passwort-zuruecksetzen starten.`);
      this.user = u;
      try {
        this.sessions = (JSON.parse(readFileSync(join(dir, SESSION_FILE), 'utf8')) as { sessions: StoredSession[] }).sessions.filter((s) => typeof s.hash === 'string');
      } catch {
        this.sessions = []; // fehlt oder unlesbar: neu anmelden
      }
    } else this.setupCode = newSetupCode();
  }

  get needsSetup(): boolean {
    return !this.user;
  }

  /** Passwort und alle Sitzungen verwerfen; die Daten bleiben. Danach ist die Einrichtung mit neuem Code nötig. */
  static reset(dir: string): void {
    for (const f of [ACCOUNT_FILE, SESSION_FILE]) rmSync(join(dir, f), { force: true });
  }

  private serial<T>(fn: () => Promise<T>): Promise<Result<T>> {
    if (this.queued >= 10) return Promise.resolve(err(forgeError('auth.busy', 'Zu viele Anmeldeversuche gleichzeitig – bitte kurz warten')));
    this.queued++;
    const run = this.queue.then(fn).finally(() => this.queued--);
    this.queue = run.catch(() => {});
    return run.then((v) => ok(v));
  }

  /** Nach fünf Fehlversuchen wächst die Wartezeit je Absender: 30 s, 60 s … höchstens 15 min. */
  private locked(from: string): Result<never> | null {
    const f = this.failures.get(from);
    const left = f ? f.until - this.now() : 0;
    return left > 0 ? err(forgeError('auth.locked', `Zu viele Fehlversuche – bitte ${Math.ceil(left / 1000)} Sekunden warten`, { details: { seconds: Math.ceil(left / 1000) } })) : null;
  }
  private fail(from: string): void {
    const count = (this.failures.get(from)?.count ?? 0) + 1;
    if (this.failures.size > 1000 && !this.failures.has(from)) this.failures.delete(this.failures.keys().next().value!);
    this.failures.set(from, { count, until: count < 5 ? 0 : this.now() + Math.min(30_000 * 2 ** (count - 5), 900_000) });
  }

  private async setPassword(password: string): Promise<void> {
    const salt = randomBytes(16).toString('hex');
    const hash = (await derive(password, salt, SCRYPT)).toString('hex');
    const user: StoredUser = { id: this.user?.id ?? 'local', salt, hash, scrypt: SCRYPT, createdAt: this.user?.createdAt ?? new Date(this.now()).toISOString() };
    save(join(this.dir, ACCOUNT_FILE), { version: 1, users: [user] } satisfies AccountFile);
    this.user = user;
  }

  private weak(password: string): Result<never> | null {
    if (password.length < MIN_PASSWORD) return err(forgeError('auth.password_weak', `Das Passwort braucht mindestens ${MIN_PASSWORD} Zeichen`));
    if (password.length > MAX_PASSWORD) return err(forgeError('auth.password_weak', 'Das Passwort ist zu lang'));
    return null;
  }

  async setup(code: string, password: string, from: string): Promise<Result<string>> {
    const stop = this.locked(from);
    if (stop) return stop;
    if (this.user || !this.setupCode) return err(forgeError('auth.already_setup', 'Der Server ist schon eingerichtet – bitte anmelden'));
    if (!same(sha(normalizeCode(code)), sha(normalizeCode(this.setupCode)))) {
      this.fail(from);
      return err(forgeError('auth.setup_code', 'Der Einrichtungscode stimmt nicht. Er steht im Fenster bzw. Protokoll des Servers.'));
    }
    const weak = this.weak(password);
    if (weak) return weak;
    const r = await this.serial(async () => {
      if (this.user) return false; // zweite Einrichtung zur selben Zeit
      await this.setPassword(password);
      return true;
    });
    if (!r.ok) return r;
    return r.value ? ok(this.startSession()) : err(forgeError('auth.already_setup', 'Der Server ist schon eingerichtet – bitte anmelden'));
  }

  private async verify(password: string, from: string): Promise<Result<true>> {
    const wrong = () => {
      this.fail(from);
      return err(forgeError('auth.password_wrong', 'Das Passwort stimmt nicht'));
    };
    const stop = this.locked(from);
    if (stop) return stop;
    if (!this.user) return err(forgeError('auth.setup_needed', 'Der Server ist noch nicht eingerichtet'));
    if (password.length > MAX_PASSWORD) return wrong();
    const r = await this.serial(async () => {
      // Sperre erneut prüfen: Parallele Versuche dürfen sie nicht umgehen
      const late = this.locked(from);
      if (late) return late;
      const u = this.user!;
      return timingSafeEqual(await derive(password, u.salt, u.scrypt), Buffer.from(u.hash, 'hex')) ? ok(true as const) : wrong();
    });
    if (!r.ok) return r;
    if (r.value.ok) this.failures.delete(from);
    return r.value;
  }

  async login(password: string, from: string): Promise<Result<string>> {
    const v = await this.verify(password, from);
    return v.ok ? ok(this.startSession()) : v;
  }

  /** Passwort ändern meldet alle anderen Geräte ab. */
  async changePassword(token: string, current: string, next: string, from: string): Promise<Result<null>> {
    const weak = this.weak(next);
    if (weak) return weak;
    const v = await this.verify(current, from);
    if (!v.ok) return v;
    const r = await this.serial(() => this.setPassword(next));
    if (!r.ok) return r;
    const h = sha(token);
    this.sessions = this.sessions.filter((s) => s.hash === h);
    this.saveSessions();
    return ok(null);
  }

  private startSession(): string {
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    this.sessions = [{ hash: sha(token), userId: this.user!.id, createdAt: t, seenAt: t }, ...this.sessions.filter((s) => this.valid(s))].slice(0, MAX_SESSIONS);
    this.saveSessions();
    return token;
  }
  private saveSessions(): void {
    save(join(this.dir, SESSION_FILE), { version: 1, sessions: this.sessions });
  }
  private valid(s: StoredSession): boolean {
    const t = this.now();
    return t - s.seenAt < SESSION_IDLE_MS && t - s.createdAt < SESSION_MAX_MS;
  }

  /** Gültige Sitzung: wer, und unter welcher Kennung (ihr Hash – der Schlüssel selbst bleibt beim Gerät). */
  session(token: string | null): { id: string; userId: string } | null {
    if (!token || !this.user) return null;
    const h = sha(token);
    const s = this.sessions.find((x) => x.hash === h);
    if (!s || !this.valid(s)) return null;
    if (this.now() - s.seenAt > 3_600_000) {
      s.seenAt = this.now();
      this.saveSessions();
    }
    return { id: s.hash, userId: s.userId };
  }

  check(token: string | null): boolean {
    return this.session(token) !== null;
  }

  logout(token: string): void {
    const h = sha(token);
    this.sessions = this.sessions.filter((s) => s.hash !== h);
    this.saveSessions();
  }
}
