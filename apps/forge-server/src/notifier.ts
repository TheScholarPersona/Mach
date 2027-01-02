/**
 * Mitteilungen verschicken (ADR-0115). Was wann zu melden ist, entscheidet der Kern (`dueNotifications`); hier steht, an welche
 * Geräte es geht, was bei Fehlern geschieht und dass nichts doppelt ankommt oder verloren geht.
 * Alles liegt in `mitteilungen.json` neben den Datenbanken – nicht darin, damit Empfangsadressen nicht in Backups geraten.
 */
import { createHash, randomBytes, type JsonWebKey } from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '@forge/adapter-node';
import { heldBack, notificationText, readNotifySettings, targetHash, type NotifyKind, type NotifyLang, type NotifySettings, type SessionService } from '@forge/app-service';
import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { PushRegistration, PushState } from '@forge/rpc';
import { encryptPush, isPushService, sendPush, Vapid } from './web-push.ts';

const FILE = 'mitteilungen.json';
const MINUTE = 60_000;
/** Wartezeiten nach Fehlern; danach bleibt es bei der letzten. */
const RETRY_MINUTES = [1, 2, 4, 8, 15];
/** So lange bleibt ein Anlass vermerkt – länger als der Kern etwas nachholt (24 Stunden). */
const HANDLED_MS = 3 * 24 * 60 * MINUTE;
const MAX_DEVICES = 20;
const MAX_QUEUE = 200;

interface Device {
  id: string;
  name: string;
  lang: NotifyLang;
  /** Adresse, unter der das Gerät CUONG OS öffnet; dorthin führt das Antippen. */
  origin: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  /** Anmeldung des Geräts; null = die Zustellung ruht bis zur nächsten. */
  session: string | null;
  addedAt: number;
  lastOkAt: number | null;
  error: string | null;
}

interface Pending {
  device: string;
  kind: NotifyKind | 'test';
  topic: string;
  /** Fertige Nachricht als JSON. */
  payload: string;
  dueAt: number;
  expiresAt: number;
  tries: number;
  nextAt: number;
}

interface Person {
  settings: NotifySettings;
  /** Seit wann Mitteilungen ankommen; was vorher fällig war, wird nicht nachgeholt. */
  since: number;
  devices: Device[];
  /** Gemeldete Anlässe mit Zeitpunkt. */
  handled: Record<string, number>;
  queue: Pending[];
}

interface StateFile {
  version: 1;
  vapid: JsonWebKey;
  /** Nach Kennung der Person (ADR-0114: ab 1.2 mehrere). */
  people: Record<string, Person>;
}

export interface NotifierOptions {
  /** Kontaktadresse für die Push-Dienste, `https:` oder `mailto:`. */
  contact: string;
  /** Weiterer erlaubter Push-Dienst (Herkunft). */
  pushService?: string | null;
  due(settings: NotifySettings, since: number, known: (key: string) => boolean): ReturnType<SessionService['dueNotifications']>;
  now?: () => number;
  /** Abstand der Testmitteilung: Zeit, das Gerät zu sperren. */
  testDelayMs?: number;
}

export class Notifier {
  private readonly path: string;
  private readonly state: StateFile;
  private readonly vapid: Vapid;
  private readonly now: () => number;
  /** Versand nacheinander – zwei gleichzeitige Durchgänge verschickten dieselbe Nachricht zweimal. */
  private running: Promise<unknown> = Promise.resolve();
  private problem: string | null = null;

  constructor(
    dir: string,
    private readonly opts: NotifierOptions,
  ) {
    this.path = join(dir, FILE);
    this.now = opts.now ?? Date.now;
    this.state = this.load();
    this.vapid = new Vapid(this.state.vapid, opts.contact, this.now);
  }

  private load(): StateFile {
    if (existsSync(this.path)) {
      try {
        const s = JSON.parse(readFileSync(this.path, 'utf8')) as StateFile;
        if (s.version !== 1 || typeof s.vapid?.d !== 'string' || typeof s.people !== 'object') throw new Error('unbekannter Aufbau');
        for (const p of Object.values(s.people)) p.settings = readNotifySettings(p.settings);
        return s;
      } catch (e) {
        // Mitteilungen sind ersetzbar, der Server soll deshalb nicht stehen bleiben; Geräte melden sich beim nächsten Öffnen neu an
        const aside = `${this.path}.unlesbar`;
        renameSync(this.path, aside);
        console.error(`Mitteilungen: ${this.path} ist unlesbar (${(e as Error).message}) und liegt jetzt unter ${aside}.`);
      }
    }
    const fresh: StateFile = { version: 1, vapid: Vapid.newKey(), people: {} };
    this.save(fresh);
    return fresh;
  }

  private save(state = this.state): void {
    writeFileAtomic(this.path, new TextEncoder().encode(JSON.stringify(state)));
  }

  private person(userId: string): Person {
    return (this.state.people[userId] ??= { settings: readNotifySettings(null), since: this.now(), devices: [], handled: {}, queue: [] });
  }

  view(userId: string): PushState {
    const p = this.person(userId);
    const iso = (ms: number) => new Date(ms).toISOString();
    return {
      publicKey: this.vapid.publicKey,
      settings: p.settings,
      devices: p.devices.map((d) => ({ id: d.id, name: d.name, paused: !d.session, addedAt: iso(d.addedAt), lastOkAt: d.lastOkAt === null ? null : iso(d.lastOkAt), error: d.error })),
      now: iso(this.now()),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      problem: this.problem,
    };
  }

  /**
   * Gerät einschalten (ohne Kennung) oder beim Öffnen auffrischen: neue Empfangsadresse, Sprache und Anmeldung.
   * Liefert die Kennung, oder null, wenn das Gerät inzwischen entfernt wurde.
   */
  register(userId: string, session: string, origin: string, r: PushRegistration): Result<string | null> {
    if (!isPushService(r.endpoint, this.opts.pushService)) return err(forgeError('push.service', 'Den Push-Dienst dieses Browsers kennt der Server nicht'));
    try {
      encryptPush('', r);
    } catch {
      return err(forgeError('push.keys', 'Die Anmeldung des Browsers ist unvollständig – bitte erneut einschalten'));
    }
    const p = this.person(userId);
    const before = JSON.stringify(p.devices);
    const wasActive = p.devices.some((d) => d.session);
    let d = p.devices.find((x) => x.id === r.id);
    if (!d) {
      if (r.id) return ok(null);
      if (p.devices.length >= MAX_DEVICES) return err(forgeError('push.devices', `Höchstens ${MAX_DEVICES} Geräte – bitte zuerst eines entfernen`));
      d = { id: randomBytes(12).toString('base64url'), addedAt: this.now(), lastOkAt: null, error: null, ...this.fields(r), origin, session };
      // Derselbe Browser ohne seine Kennung (z. B. nach gelöschten Browserdaten) ersetzt seinen alten Eintrag
      p.devices = [...p.devices.filter((x) => x.endpoint !== r.endpoint), d];
    } else Object.assign(d, { ...(d.endpoint === r.endpoint ? {} : { error: null }), ...this.fields(r), origin, session });
    if (!wasActive) p.since = this.now();
    if (JSON.stringify(p.devices) !== before) this.save();
    return ok(d.id);
  }

  private fields(r: PushRegistration): Pick<Device, 'name' | 'lang' | 'endpoint' | 'p256dh' | 'auth'> {
    return { name: r.name, lang: r.lang, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth };
  }

  remove(userId: string, id: string): void {
    const p = this.person(userId);
    const d = p.devices.find((x) => x.id === id);
    if (!d) return;
    this.silence(p, d);
    p.devices = p.devices.filter((x) => x !== d);
    this.save();
  }

  setSettings(userId: string, raw: unknown): void {
    const p = this.person(userId);
    p.settings = readNotifySettings(raw, p.settings);
    this.save();
  }

  /** Abgemeldet, Passwort geändert oder zurückgesetzt: Die Zustellung ruht, bis sich das Gerät wieder anmeldet. */
  pause(affected: (session: string) => boolean): void {
    let changed = false;
    for (const p of Object.values(this.state.people)) {
      for (const d of p.devices) {
        if (!d.session || !affected(d.session)) continue;
        this.silence(p, d);
        changed = true;
      }
    }
    if (changed) this.save();
  }

  private silence(p: Person, d: Device): void {
    d.session = null;
    p.queue = p.queue.filter((m) => m.device !== d.id);
  }

  /** Testmitteilung nur an dieses Gerät, auch in der Ruhezeit. */
  test(userId: string, id: string): Result<null> {
    const p = this.person(userId);
    const d = p.devices.find((x) => x.id === id && x.session);
    if (!d) return err(forgeError('push.device', 'Auf diesem Gerät sind Mitteilungen nicht eingeschaltet'));
    setTimeout(() => {
      if (!d.session) return;
      const now = this.now();
      const at = new Intl.DateTimeFormat(d.lang === 'en' ? 'en-GB' : 'de-DE', { timeStyle: 'medium' }).format(now);
      const text = d.lang === 'en' ? { title: 'Notifications work', body: `Sent by your server at ${at}` } : { title: 'Mitteilungen funktionieren', body: `Vom Server gesendet um ${at} Uhr` };
      p.queue.push({ device: d.id, kind: 'test', ...this.message(d, `test:${now}`, text, '#ziel=settings'), dueAt: now, expiresAt: now + 2 * MINUTE, tries: 0, nextAt: now });
      void this.serial(() => this.deliver(p));
    }, this.opts.testDelayMs ?? 10_000).unref();
    return ok(null);
  }

  /** Deklarative Mitteilung: Safari ab 18.4 zeigt sie ohne unser Zutun, alle anderen Browser über den Service Worker. */
  private message(d: Device, key: string, text: { title: string; body: string }, hash: string): Pick<Pending, 'topic' | 'payload'> {
    const topic = createHash('sha256').update(key).digest('base64url').slice(0, 32);
    return { topic, payload: JSON.stringify({ web_push: 8030, notification: { ...text, navigate: `${d.origin}/${hash}`, tag: topic, lang: d.lang } }) };
  }

  private serial(run: () => Promise<void>): Promise<void> {
    const next = this.running.then(run).catch((e: unknown) => console.error(`Mitteilungen: ${(e as Error)?.message ?? e}`));
    this.running = next;
    return next;
  }

  /** Jede Minute: Fälliges einreihen, Wartendes verschicken. Wirft nie. */
  tick(): Promise<void> {
    return this.serial(async () => {
      for (const p of Object.values(this.state.people)) {
        p.queue = p.queue.filter((m) => m.expiresAt > this.now());
        if (p.devices.some((d) => d.session)) await this.collect(p);
        await this.deliver(p);
      }
    });
  }

  private async collect(p: Person): Promise<void> {
    const { messages, problem } = await this.opts.due(p.settings, p.since, (key) => Object.hasOwn(p.handled, key)).catch((e: unknown) => ({ messages: [], problem: (e as Error)?.message ?? String(e) }));
    if (problem && problem !== this.problem) console.error(`Mitteilungen: ${problem}`);
    this.problem = problem;
    if (!messages.length) return;
    const now = this.now();
    for (const m of messages) {
      for (const key of m.keys) p.handled[key] = now;
      for (const d of p.devices) {
        if (!d.session) continue;
        const text = notificationText(m, { lang: d.lang, private: p.settings.private, now });
        p.queue.push({ device: d.id, kind: m.kind, ...this.message(d, m.keys.join('\n'), text, targetHash(m.target)), dueAt: m.dueAt, expiresAt: m.expiresAt, tries: 0, nextAt: now });
      }
    }
    p.queue = p.queue.slice(-MAX_QUEUE);
    for (const [key, at] of Object.entries(p.handled)) if (at < now - HANDLED_MS) delete p.handled[key];
    // Erst vermerken, dann verschicken: So kommt nach einem Neustart nichts doppelt und nichts fehlt
    this.save();
  }

  private async deliver(p: Person): Promise<void> {
    await Promise.all(p.devices.map(async (d) => {
      while (d.session) {
        const now = this.now();
        const m = p.queue.find((x) => x.device === d.id && x.nextAt <= now && x.expiresAt > now && (x.kind === 'test' || !heldBack(p.settings, x.kind, x.dueAt, now)));
        if (!m) return;
        const { endpoint } = d;
        const r = await sendPush(m.payload, d, { vapid: this.vapid, ttlSeconds: (m.expiresAt - now) / 1000, topic: m.topic });
        if (r.status === 'gone' && d.endpoint !== endpoint) continue; // gerade neu angemeldet: an die neue Adresse
        if (r.status === 'failed') {
          // Zehn Sekunden weniger, weil nur zur vollen Minute geprüft wird
          const wait = RETRY_MINUTES[Math.min(m.tries++, RETRY_MINUTES.length - 1)]! * MINUTE - 10_000;
          m.nextAt = now + Math.max(wait, r.retryAfterMs);
          d.error = r.reason;
        } else {
          p.queue = p.queue.filter((x) => x !== m);
          if (r.status === 'ok') Object.assign(d, { lastOkAt: now, error: null });
          else if (r.status === 'refused') d.error = r.reason;
          else this.silence(p, d);
        }
        this.save();
        if (r.status === 'failed') return; // Die übrigen warten auf den nächsten Durchgang
      }
    }));
  }
}
