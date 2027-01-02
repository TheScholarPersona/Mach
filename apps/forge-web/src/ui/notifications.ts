/**
 * Mitteilungen im Server-Betrieb (ADR-0115): Bereich unter „Daten & Sicherung“, Anmeldung dieses Geräts beim Push-Dienst seines
 * Browsers und der Sprung zur gemeldeten Stelle. Was wann gemeldet wird, entscheidet der Server; er verschickt auch.
 */
import { EVENT_LEADS, OFFLINE_WORKER_FILE, parseTargetHash, type NotifySettings, type NotifyTarget } from '@forge/app-service';
import { SERVER_PATHS, type PushDevice, type PushRegistered, type PushRegistration, type PushState } from '@forge/rpc';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, confirmBox, el, onSettled, toast } from './dom.ts';
import { __, lang } from './i18n.ts';
import { post } from './server.ts';

/** Kennung dieses Geräts beim Server. */
const DEVICE_KEY = 'cuong.mitteilungen.geraet';
/** iPad meldet sich als Mac, hat aber einen Touchscreen. */
const APPLE_MOBILE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ================= Dieses Gerät =================

/** Was hier noch im Weg steht, mit dem nächsten Schritt; null = Mitteilungen lassen sich einschalten. */
function obstacle(): string | null {
  if (!window.isSecureContext) return __('Mitteilungen brauchen eine verschlüsselte Verbindung. Bitte den Server über https öffnen, zum Beispiel mit „tailscale serve“. Auf dem Rechner, auf dem der Server läuft, genügt http://localhost:{port}.', { port: location.port || '80' });
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    if (!APPLE_MOBILE) return __('Dieser Browser kann hier keine Mitteilungen empfangen. Es geht mit aktuellen Versionen von Safari, Chrome, Edge und Firefox, nicht im privaten Fenster.');
    return matchMedia('(display-mode: standalone)').matches
      ? __('Bitte das Symbol von CUONG OS löschen, in Safari neu zum Home-Bildschirm hinzufügen und dort anmelden. Nötig ist iOS oder iPadOS 16.4 oder neuer.')
      : __('Auf iPhone und iPad gibt es Mitteilungen nur vom Home-Bildschirm aus: In Safari auf „Teilen“ und „Zum Home-Bildschirm“ tippen, CUONG OS von dort öffnen, anmelden und hier einschalten.');
  }
  if (Notification.permission !== 'denied') return null;
  return APPLE_MOBILE
    ? __('Mitteilungen sind gesperrt. Bitte in den Einstellungen des Geräts unter „Mitteilungen“ für CUONG OS erlauben. Fehlt der Eintrag dort, das Symbol vom Home-Bildschirm löschen und neu anlegen.')
    : __('Mitteilungen sind für diese Adresse gesperrt. Bitte in den Einstellungen des Browsers erlauben und die Seite neu laden.');
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (APPLE_MOBILE) return /iPhone|iPod/.test(ua) ? 'iPhone' : 'iPad';
  const system = ([['Android', /Android/], ['Mac', /Mac OS X/], ['Windows', /Windows/], ['Linux', /Linux|CrOS/]] as const).find(([, re]) => re.test(ua))?.[0] ?? __('Gerät');
  const browser = ([['Edge', /Edg/], ['Firefox', /Firefox\//], ['Chrome', /Chrome\//], ['Safari', /Safari\//]] as const).find(([, re]) => re.test(ua))?.[0];
  return browser ? `${system} · ${browser}` : system;
}

const fromBase64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toBase64Url = (b: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(b ?? new ArrayBuffer(0)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Empfang beim Push-Dienst des Browsers; `rekeyed`: Der Server hat inzwischen einen anderen Schlüssel, der alte Empfang galt nicht mehr. */
async function subscribe(publicKey: string): Promise<{ sub: PushSubscription; rekeyed: boolean }> {
  await navigator.serviceWorker.register(`/${OFFLINE_WORKER_FILE}`, { scope: '/', updateViaCache: 'none' });
  const { pushManager } = await navigator.serviceWorker.ready;
  const old = await pushManager.getSubscription();
  if (old && toBase64Url(old.options.applicationServerKey) === publicKey) return { sub: old, rekeyed: false };
  await old?.unsubscribe();
  return { sub: await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(publicKey) }), rekeyed: !!old };
}

const register = (id: string | null, sub: PushSubscription) =>
  post<PushRegistered>(SERVER_PATHS.pushDevice, { id, name: deviceName(), lang: lang(), endpoint: sub.endpoint, p256dh: toBase64Url(sub.getKey('p256dh')), auth: toBase64Url(sub.getKey('auth')) } satisfies PushRegistration);

/** Empfang auf diesem Gerät beenden; der Service Worker wird dann nicht mehr gebraucht. */
async function forget(): Promise<void> {
  localStorage.removeItem(DEVICE_KEY);
  const reg = await navigator.serviceWorker.getRegistration('/');
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
  await reg?.unregister();
}

/** Liefert den Grund, falls es nicht geklappt hat. */
async function switchOn(publicKey: string): Promise<string | null> {
  // Zuerst und noch im Klick fragen – später zeigt Safari die Frage nicht mehr
  if ((await Notification.requestPermission()) !== 'granted') return obstacle() ?? __('Ohne Ihre Erlaubnis kann der Browser keine Mitteilungen zeigen.');
  try {
    const r = await register(null, (await subscribe(publicKey)).sub);
    if (!r.ok) return r.error.message;
    localStorage.setItem(DEVICE_KEY, r.id!);
    return null;
  } catch (e) {
    return __('Der Browser konnte sich nicht für Mitteilungen anmelden: {reason}', { reason: (e as Error).message });
  }
}

const pushState = async (): Promise<PushState> => {
  const r = await fetch(SERVER_PATHS.push, { cache: 'no-store', credentials: 'same-origin' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as PushState;
};

/**
 * Bei jedem Start: Empfangsadresse, Sprache und Anmeldung dieses Geräts auffrischen. Das setzt auch eine ruhende Zustellung fort.
 * Scheitert es (z. B. ohne Netz), bleibt der bisherige Stand.
 */
export async function resumeNotifications(): Promise<void> {
  const id = localStorage.getItem(DEVICE_KEY);
  if (!id || !('serviceWorker' in navigator)) return;
  // Erlaubnis im Browser entzogen: Dann kommt hier nichts mehr an
  if (obstacle() || Notification.permission !== 'granted') {
    if ((await post(SERVER_PATHS.pushRemove, { id })).ok) await forget();
    return;
  }
  const { sub, rekeyed } = await subscribe((await pushState()).publicKey);
  const r = await register(rekeyed ? null : id, sub);
  if (!r.ok) return;
  if (r.id) localStorage.setItem(DEVICE_KEY, r.id);
  else await forget(); // von einem anderen Gerät aus entfernt
}

// ================= Angetippt =================

/**
 * In der offenen Seite meldet der Service Worker das Ziel. Es kommt in die Adresse, dann gilt es auch nach einer Anmeldung noch.
 * Nur aus der Seite selbst aufrufen: Im abgeschotteten Rahmen der HTML-Apps wirft schon der Zugriff auf `serviceWorker`.
 */
export function listenForTaps(): void {
  navigator.serviceWorker?.addEventListener('message', (e: MessageEvent<{ cuongZiel?: unknown } | null>) => {
    const hash = String(e.data?.cuongZiel ?? '');
    if (parseTargetHash(hash)) location.replace(hash);
  });
}

/** Führt zur Stelle, die die Adresse nennt, jetzt und bei jedem Wechsel. Liefert true, wenn schon die Startadresse ein Ziel enthielt. */
export async function followNotifications(open: (t: NotifyTarget) => Promise<void>): Promise<boolean> {
  const follow = async (hash: string): Promise<boolean> => {
    const t = parseTargetHash(hash);
    if (!t) return false;
    // Diese Seite muss ohnehin neu laden; das Ziel gilt dann danach
    const reloading = !!document.querySelector('[data-role="database-switched"]');
    // Sonst erledigt – stünde das Ziel weiter in der Adresse, führte jedes Neuladen wieder dorthin
    history.replaceState(null, '', location.pathname + location.search + (reloading ? hash : ''));
    if (reloading) return false;
    if (document.querySelector('dialog[open][data-touched], [data-dirty]') && !(await confirmBox(__('Ungespeicherte Änderungen verwerfen?'), __('Beim Öffnen der Mitteilung wird das offene Formular geschlossen.'), __('Verwerfen')))) return false;
    // Eine Anmeldung bleibt stehen: Die Seite darunter wartet auf sie
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) if (!d.querySelector('[data-role="server-login"]')) d.close();
    await open(t);
    return true;
  };
  document.addEventListener('input', (e) => (e.target as Element).closest('dialog')?.setAttribute('data-touched', ''), true);
  document.addEventListener('close', (e) => (e.target as Element).removeAttribute('data-touched'), true);
  window.addEventListener('hashchange', () => void follow(location.hash));
  return follow(location.hash);
}

// ================= Bereich „Mitteilungen“ =================

const LEAD_LABEL: Record<(typeof EVENT_LEADS)[number], string> = {
  0: __('zum Beginn'), 5: __('5 Minuten vorher'), 10: __('10 Minuten vorher'), 15: __('15 Minuten vorher'), 30: __('30 Minuten vorher'),
  60: __('1 Stunde vorher'), 120: __('2 Stunden vorher'), 1440: __('1 Tag vorher'),
};
type Switch = { [K in keyof NotifySettings]: NotifySettings[K] extends boolean ? K : never }[keyof NotifySettings];
type Time = 'overviewAt' | 'quietFrom' | 'quietTo';

/** Werte für alle Geräte; jede Änderung wird sofort gespeichert. */
function settingsBox(s: NotifySettings, apple: { event: boolean; reminder: boolean }): HTMLElement {
  const box = el('div', 'notify-settings');
  box.dataset.role = 'notify-settings';
  const status = el('p', 'meta');
  status.setAttribute('role', 'status');
  // Nacheinander, sonst könnte eine ältere Eingabe die neuere überholen
  let queue: Promise<void> = Promise.resolve();
  const save = (patch: Partial<NotifySettings>, revert: () => void) => {
    queue = queue.then(async () => {
      const r = await post(SERVER_PATHS.pushSettings, patch);
      status.textContent = r.ok ? __('Gespeichert. Gilt für alle Geräte.') : '';
      if (r.ok) return void Object.assign(s, patch);
      toast(r.error.message, 'bad');
      revert();
    });
  };
  const row = (key: Switch, label: string, controls: (Node | string)[] = [], help = '') => {
    const line = el('div', 'notify-row');
    const extra = el('div', 'notify-extra');
    extra.append(...controls);
    const on = Object.assign(el('input'), { type: 'checkbox', name: key });
    const show = (v: boolean) => {
      on.checked = v;
      for (const c of extra.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) c.disabled = !v;
    };
    show(s[key]);
    on.addEventListener('change', () => {
      show(on.checked);
      save({ [key]: on.checked }, () => show(s[key]));
    });
    const check = el('label', 'check');
    check.append(on, el('span', 'field-label', label));
    line.append(check);
    if (controls.length) line.append(extra);
    if (help) line.append(el('p', 'field-help', help));
    box.append(line);
  };
  const time = (key: Time, label: string) => {
    const i = Object.assign(el('input'), { type: 'time', name: key, value: s[key] });
    i.setAttribute('aria-label', label);
    onSettled(i, (left) => {
      if (i.value && i.value !== s[key]) save({ [key]: i.value }, () => (i.value = s[key]));
      else if (left) i.value = s[key];
    });
    return i;
  };
  const lead = el('select');
  lead.name = 'eventLead';
  lead.setAttribute('aria-label', __('Wann an Termine erinnern'));
  for (const m of EVENT_LEADS) lead.append(Object.assign(el('option', undefined, LEAD_LABEL[m]), { value: String(m) }));
  lead.value = String(s.eventLead);
  lead.addEventListener('change', () => save({ eventLead: Number(lead.value) }, () => (lead.value = String(s.eventLead))));

  row('events', __('Termine'), [lead]);
  if (apple.event) row('appleEvents', __('Auch Termine aus Apple Kalender'));
  row('tasks', __('Aufgaben mit Uhrzeit'), [], __('Aufgaben ohne Uhrzeit stehen in der Tagesübersicht.'));
  if (apple.reminder) row('appleReminders', __('Auch Aufgaben aus Apple Erinnerungen'), [], __('Meist unnötig: Apple erinnert selbst daran.'));
  row('notices', __('Hinweise und Freigaben aus Automationen'));
  row('overview', __('Tagesübersicht'), [time('overviewAt', __('Uhrzeit der Tagesübersicht'))]);
  row('quiet', __('Ruhezeit'), [time('quietFrom', __('Ruhezeit ab')), __('bis'), time('quietTo', __('Ruhezeit bis'))], __('Hinweise und Verspätetes warten bis zum Ende. Was eine eigene Uhrzeit hat, kommt pünktlich.'));
  row('private', __('Ohne Inhalt'), [], __('Auf dem Sperrbildschirm stehen dann nur Art, Zahl und Uhrzeit, keine Titel.'));
  box.append(status);
  return box;
}

function deviceState(d: PushDevice): { text: string; bad: boolean } {
  if (d.paused) return { text: __('Pausiert. Bitte CUONG OS auf diesem Gerät öffnen und anmelden.'), bad: true };
  if (d.error) return { text: d.error, bad: true };
  const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  return { text: d.lastOkAt ? __('Zuletzt verschickt: {date}', { date: when(d.lastOkAt) }) : __('Eingeschaltet am {date}, noch nichts verschickt', { date: when(d.addedAt) }), bad: false };
}

export async function notificationsPanel(api: ForgeApi): Promise<HTMLElement> {
  const panel = el('section', 'data-panel notify-panel');
  panel.dataset.role = 'notify-panel';
  const { links } = await api.appleSettings();
  const has = (kind: 'event' | 'reminder') => links.some((l) => l.kind === kind);
  const here = el('div', 'notify-here');
  // Bleibt beim Auffrischen stehen: Dort könnte gerade jemand tippen
  let settings: HTMLElement | null = null;
  const devices = el('div');
  panel.append(
    el('h2', undefined, __('Mitteilungen')),
    el('p', 'muted', __('Der Server meldet Termine, Aufgaben und Hinweise auf Ihren Geräten, auch wenn CUONG OS geschlossen ist. Der Rechner mit dem Server muss dafür wach und mit dem Internet verbunden sein.')),
    here,
    devices,
  );
  const own = (s: PushState) => s.devices.find((d) => d.id === localStorage.getItem(DEVICE_KEY));

  const reload = async (focus = '') => {
    draw(await pushState());
    if (focus) panel.querySelector<HTMLElement>(`[data-role="${focus}"]`)?.focus();
  };

  function drawHere(s: PushState): void {
    const mine = own(s);
    const error = el('p', 'form-error');
    error.setAttribute('role', 'alert');
    const action = (label: string, cls: string, role: string, run: () => Promise<string | null>, next: string) => {
      const b = button(label, cls, async () => {
        b.disabled = true;
        error.textContent = (await run()) ?? '';
        b.disabled = false;
        if (!error.textContent) await reload(next);
      });
      b.dataset.role = role;
      return b;
    };
    const buttons = el('div', 'diag-actions');
    const hint = mine ? null : obstacle();
    if (mine) {
      const test = button(__('Testmitteilung senden'), 'primary', async () => {
        const r = await post(SERVER_PATHS.pushTest, { id: mine.id });
        if (!r.ok) return toast(r.error.message, 'bad');
        toast(__('Kommt in 10 Sekunden. Zum Prüfen das Gerät jetzt sperren.'));
        setTimeout(() => void (panel.isConnected && reload()), 13_000);
      });
      test.dataset.role = 'notify-test';
      const off = async () => {
        const r = await post(SERVER_PATHS.pushRemove, { id: mine.id });
        if (!r.ok) return r.error.message;
        await forget();
        return null;
      };
      buttons.append(test, action(__('Auf diesem Gerät ausschalten'), 'ghost', 'notify-off', off, 'notify-on'));
    } else if (!hint) buttons.append(action(__('Auf diesem Gerät einschalten'), 'primary', 'notify-on', () => switchOn(s.publicKey), 'notify-test'));
    here.replaceChildren(...(hint ? [el('p', 'notice-text', hint)] : []), buttons, error);
    if (s.problem) here.append(el('p', 'warn-text', __('Zuletzt ließ sich nicht alles ermitteln: {reason}', { reason: s.problem })));
  }

  function drawDevices(s: PushState): void {
    const mine = own(s);
    const list = el('ul', 'notify-devices');
    for (const d of s.devices) {
      const li = el('li', 'snapshot-row');
      li.dataset.role = 'notify-device';
      const st = deviceState(d);
      const text = el('div');
      text.append(el('strong', undefined, d === mine ? __('{name} (dieses Gerät)', { name: d.name }) : d.name), el('p', st.bad ? 'warn-text' : 'muted', st.text));
      li.append(text);
      if (d !== mine)
        li.append(
          button(__('Entfernen'), 'ghost small', async () => {
            if (!(await confirmBox(__('„{name}“ entfernen?', { name: d.name }), __('Dort kommen dann keine Mitteilungen mehr an, bis sie auf dem Gerät wieder eingeschaltet werden.'), __('Entfernen')))) return;
            const r = await post(SERVER_PATHS.pushRemove, { id: d.id });
            if (!r.ok) return toast(r.error.message, 'bad');
            await reload();
          }),
        );
      list.append(li);
    }
    const now = new Intl.DateTimeFormat('de-DE', { timeStyle: 'short', timeZone: s.timeZone }).format(new Date(s.now));
    devices.replaceChildren(
      el('h3', undefined, __('Geräte')),
      list,
      el('p', 'meta', __('Uhrzeiten gelten nach der Uhr des Servers: {time}, Zeitzone {zone}. Der Text ist bis zum Gerät verschlüsselt; zugestellt wird er über den Hersteller des Browsers, auf iPhone und Mac also über Apple.', { time: now, zone: s.timeZone })),
    );
  }

  /** Werte und Liste gibt es erst, wenn mindestens ein Gerät etwas davon hat. */
  function draw(s: PushState): void {
    drawHere(s);
    if (!s.devices.length) {
      settings?.remove();
      settings = null;
      return devices.replaceChildren();
    }
    if (!settings) here.after((settings = settingsBox(s.settings, { event: has('event'), reminder: has('reminder') })));
    drawDevices(s);
  }

  const first = await pushState();
  if (own(first)?.paused) {
    // Das Auffrischen beim Start hat hier nicht geklappt: noch einmal versuchen
    await resumeNotifications().catch(() => {});
    await reload();
  } else draw(first);
  return panel;
}
