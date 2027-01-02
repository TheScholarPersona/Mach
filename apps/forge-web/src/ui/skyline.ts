/**
 * Skyline (ADR-0116): der Tag als Stadt, oberster Teil der Startseite. Jeder Termin und jede Aufgabe mit Uhrzeit ist ein Haus,
 * freie Zeit ist Park und Himmel. Die Uhr bestimmt das Licht; Erledigtes macht die Lichter aus und steht nachts als Stern am
 * Himmel. Aufgaben ohne Platz bekommen mit einem Tippen einen Zeitblock in der nächsten Lücke.
 */
import type { SkylineDay, SkylineHouse, SkylineOverview, SkylineWaiting } from '@forge/app-service';
import { DAY_END, freeMinutes, nextGap, sunTimes } from '@forge/view-model';
import type { ForgeApi } from '../worker/protocol.ts';
import { openCalendarCustomize } from './calendar.ts';
import { button, el, toast, type ToastAction } from './dom.ts';
import { __, lang } from './i18n.ts';
import { icon } from './icons.ts';
import type { NexusTarget } from './nexus.ts';
import { clock, QUAY, SkylineScene, WATER, type SceneItem } from './skyline-scene.ts';

/** Wochentag und Monat sind Wortlaut und folgen der Sprache (ADR-0068). */
const WORDS = lang() === 'en' ? 'en-GB' : 'de-DE';
const TASK_MINUTES = 30;
const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];
/** „Tag abspielen“: so viele Minuten je Sekunde. Bei reduzierter Bewegung springt das Bild zwischen Morgen und Abend. */
const PACE = 70;
const MORNING = 510;
const EVENING = 1260;
/** Stellt das Programm selbst neu, holt es beim nächsten Blick auf die Seite den aktuellen Stand. */
const STALE_MS = 30_000;
/** So lange nach der letzten Ziffer gilt eine getippte Uhrzeit. */
const TYPED_MS = 900;

const words = (day: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(WORDS, o).format(new Date(`${day}T12:00:00`));
const two = (n: number) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const localMinute = (d = new Date()) => d.getHours() * 60 + d.getMinutes();

function span(minutes: number): string {
  const h = Math.floor(minutes / 60), min = Math.round(minutes % 60);
  return [h ? __('{n} Std.', { n: h }) : '', min || !h ? __('{n} Min.', { n: min }) : ''].filter(Boolean).join(' ');
}

/** Sonne an diesem Tag in der Zeitzone dieses Geräts. */
function sunOn(day: string) {
  const at = (d: string) => -new Date(`${d}T12:00:00`).getTimezoneOffset();
  const year = day.slice(0, 4);
  return sunTimes(day, at(day), Math.min(at(`${year}-01-01`), at(`${year}-07-01`)));
}

export interface SkylineHost {
  api: ForgeApi;
  open(t: NexusTarget): void;
  page(kind: 'tasks' | 'calendar'): void;
  /** Aufgabentabellen wählen. */
  customize(): void;
  /** Eine Aufgabe wurde erledigt oder wieder geöffnet: übrige Karten nachführen. */
  changed(): Promise<void>;
}

/** `search` ist das Suchfeld der Startseite; es steht in der Bedienung unter der Stadt. */
export async function skyline(host: SkylineHost, search: HTMLElement): Promise<{ element: HTMLElement; refresh(): Promise<void> }> {
  const { api } = host;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let data: SkylineOverview = await api.skyline();
  let loaded = Date.now();
  let index = 0;
  let selected: string | null = null;
  /** Gezeigte Uhrzeit; `live` = sie folgt der Uhr. */
  let minute = localMinute();
  let live = true;
  let playing = 0;

  const root = el('section', 'skyline');
  root.dataset.role = 'skyline';
  root.setAttribute('aria-label', __('Skyline: der Tag als Stadt'));
  const name = el('h1', 'sky-day');
  const line = el('p', 'sky-line');
  line.dataset.role = 'sky-free';
  const notes = el('div', 'sky-notes');
  const title = el('div', 'sky-title');
  title.append(name, line, notes);
  const days = el('div', 'sky-days');
  days.setAttribute('role', 'group');
  days.setAttribute('aria-label', __('Tag wählen'));
  const head = el('div', 'sky-head');
  head.append(title, days);

  const range = el('input', 'sky-range');
  range.type = 'range';
  range.max = '1439';
  range.step = '5';
  range.dataset.role = 'sky-time';
  range.setAttribute('aria-label', __('Tageszeit'));
  const time = el('span', 'sky-clock');
  time.setAttribute('aria-hidden', 'true');
  const rail = el('div', 'sky-rail');
  rail.append(range, time);
  const play = button('', 'sky-button sky-play', () => (playing ? halt() : run()));
  play.dataset.role = 'sky-play';
  const back = button(__('Jetzt'), 'sky-button', () => goLive());
  back.dataset.role = 'sky-now';

  const card = el('div', 'sky-card');
  card.dataset.role = 'sky-card';
  const tools = el('div', 'sky-tools');
  tools.append(play, back, search);
  const wait = el('div', 'sky-wait');
  const more = el('div', 'sky-more');
  more.append(tools, wait);
  const foot = el('div', 'sky-foot');
  foot.append(card, more);

  const day = (): SkylineDay => data.days[index]!;
  const house = (): SkylineHouse | undefined => day().houses.find((h) => h.recordId === selected);
  const isToday = () => index === 0;

  let arranged = false;
  const scene = new SkylineScene({
    head: () => ({ name, title, days }),
    ground: (width, narrow) => {
      root.classList.toggle('narrow', narrow);
      root.classList.toggle('mid', !narrow && width < 1100);
      if (narrow !== arranged) {
        arranged = narrow;
        keeping(() => {
          // Am Handy stehen Abspielen und Zeitregler in einer Zeile, die Suche ganz unten
          if (narrow) {
            rail.prepend(play, back);
            foot.append(search);
          } else tools.append(play, back, search);
        });
      }
      return narrow ? rail.offsetTop - QUAY - WATER.narrow : foot.offsetTop - QUAY - WATER.wide;
    },
    describe: (x) => describe(day().houses.find((h) => h.recordId === x.id)!),
    picked: (id) => select(id),
    moved: (id, start) => {
      const h = day().houses.find((x) => x.recordId === id)!;
      select(id);
      void setBlock(h, { at: clock(start), minutes: h.end - h.start });
    },
    dragged: (m) => {
      halt();
      setMinute(m, false);
    },
    placed: (v) => {
      for (const [k, x] of Object.entries(v)) rail.style.setProperty(`--${k}`, `${x}px`);
    },
  });
  root.append(head, scene.element, rail, foot);

  /** Zeichnet neu, ohne dass die Tastatur ihren Platz verliert. */
  function keeping(draw: () => void): void {
    const held = root.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    draw();
    if (!held || document.activeElement === held) return;
    const { role, recordId, day: on } = held.dataset;
    const same = role && `[data-role="${role}"]${recordId ? `[data-record-id="${CSS.escape(recordId)}"]` : ''}${on ? `[data-day="${on}"]` : ''}:not(:disabled)`;
    (held.isConnected ? held : ((same && root.querySelector<HTMLElement>(same)) || card.querySelector<HTMLElement>('[data-role="sky-open"]')))?.focus({ preventScroll: true });
  }

  /** Zeichnet einen Teil nur neu, wenn sich sein Inhalt geändert hat: Wer dort gerade tippt oder drückt, verliert nichts. */
  const drawn = new Map<HTMLElement, string>();
  function once(part: HTMLElement, content: unknown, draw: () => void): void {
    const key = JSON.stringify(content);
    if (drawn.get(part) === key) return;
    drawn.set(part, key);
    draw();
  }

  /** „09:00 bis 10:00“; ein angenommenes Ende wird nicht genannt. */
  const when = (h: SkylineHouse) => (h.openEnd ? __('{time} Uhr', { time: clock(h.start) }) : __('{from} bis {to}', { from: clock(h.start), to: h.end === 1440 ? '24:00' : clock(h.end) }));
  const facts = (h: SkylineHouse) => [h.group, h.focus === null ? '' : __('im Fokus'), h.done ? __('erledigt') : ''].filter(Boolean);
  const describe = (h: SkylineHouse) => [h.label, when(h), ...facts(h)].join(', ');

  /** Erst was ansteht: das nächste offene Haus, sonst das letzte. */
  function preferred(): string | null {
    const open = day().houses.filter((h) => !h.done);
    const next = isToday() ? open.find((h) => h.end > localMinute()) : open[0];
    return (next ?? day().houses.at(-1))?.recordId ?? null;
  }

  function select(id: string): void {
    selected = id;
    scene.select(id, true);
    keeping(drawCard);
  }

  // ---------------- Uhrzeit ----------------

  /** `follow`: Am Handy zeigt das Bild wieder auf die Uhrzeit statt auf das gewählte Haus. */
  function setMinute(m: number, now: boolean, follow = true): void {
    live = now;
    minute = m;
    scene.time(m, follow);
    drawTime();
    drawLine();
  }
  function goLive(): void {
    halt();
    if (!isToday()) go(0);
    setMinute(localMinute(), true);
    play.focus({ preventScroll: true });
  }
  let playShown = '';
  function drawTime(): void {
    range.min = String(scene.from);
    range.value = String(minute);
    range.setAttribute('aria-valuetext', __('{time} Uhr', { time: clock(minute) }));
    time.textContent = clock(minute);
    back.hidden = live && isToday();
    scene.mark(isToday() && !live ? localMinute() : null);
    const label = playing ? __('Anhalten') : !calm.matches ? __('Tag abspielen') : minute < EVENING ? __('Abend zeigen') : __('Morgen zeigen');
    if (label === playShown) return;
    playShown = label;
    play.replaceChildren(icon(playing ? 'pause' : 'play'), el('span', 'label', label));
  }
  function run(): void {
    if (calm.matches) return setMinute(minute < EVENING ? EVENING : MORNING, false);
    const from = minute > 1410 ? Math.max(scene.from, MORNING - 120) : minute;
    let start = 0;
    const step = (t: number) => {
      if (!root.isConnected) return halt();
      start ||= t;
      const m = Math.min(1439, from + ((t - start) / 1000) * PACE);
      playing = m < 1439 ? requestAnimationFrame(step) : 0;
      setMinute(m, false);
    };
    playing = requestAnimationFrame(step);
    drawTime();
  }
  function halt(): void {
    if (!playing) return;
    cancelAnimationFrame(playing);
    playing = 0;
    drawTime();
  }
  range.addEventListener('input', () => {
    halt();
    setMinute(Number(range.value), false);
  });

  // ---------------- Kopf, Karte, Aufgaben ohne Platz ----------------

  function drawLine(): void {
    const d = day();
    const open = d.waiting.some((w) => w.focus || (w.due !== null && w.due <= d.day));
    const date = words(d.day, { day: 'numeric', month: 'long', year: 'numeric' });
    const free = freeMinutes(d.houses, isToday() ? minute : 0);
    line.textContent =
      isToday() && scene.allOff && !open && minute > sunOn(d.day).set ? __('Alle Lichter sind aus. Oben steht das Sternbild dieses Tages.')
      : !isToday() ? __('{date}, {span} freier Himmel', { date, span: span(free) })
      : free ? __('{date}, noch {span} freier Himmel', { date, span: span(free) })
      : date;
  }

  const action = (label: string, role: string, run: () => unknown, cls = '') => {
    const b = button(label, cls || 'sky-button', run);
    b.dataset.role = role;
    return b;
  };

  function drawHead(): void {
    const d = day();
    const { cockpit, today } = data;
    once(head, [today, index, cockpit, d.goal, d.allDay], () => {
      name.textContent = words(d.day, { weekday: 'long' });
      days.replaceChildren(
        ...data.days.map((x, i) => {
          const b = action(i ? words(x.day, { weekday: 'short' }) : __('Heute'), 'sky-day', () => go(i), 'sky-day-button');
          b.dataset.day = x.day;
          b.setAttribute('aria-pressed', String(i === index));
          if (i) b.setAttribute('aria-label', words(x.day, { weekday: 'long', day: 'numeric', month: 'long' }));
          return b;
        }),
      );
      notes.replaceChildren();
      if (cockpit && (d.goal || isToday())) notes.append(action(d.goal ? __('Ziel: {goal}', { goal: d.goal }) : __('Ziel des Tages festlegen'), 'sky-goal', () => host.open({ appId: cockpit }), 'sky-note'));
      if (!d.allDay.length) return;
      const p = el('p', 'sky-all-day', __('Ganztägig:'));
      d.allDay.slice(0, 3).forEach((e) => {
        const b = action(e.label, 'sky-all-day', () => host.open(e), 'sky-note');
        b.dataset.recordId = e.recordId;
        p.append(' ', b);
      });
      if (d.allDay.length > 3) p.append(` ${__('und {n} weitere', { n: d.allDay.length - 3 })}`);
      notes.append(p);
    });
    drawLine();
  }

  function drawCard(): void {
    const h = house();
    if (!h) return once(card, data.sources, drawEmpty);
    const edit = h.block && !h.done;
    const minutes = h.end - h.start;
    // Beginn, Dauer und Nachbarn stellt das Programm an Ort und Stelle nach: Ein Feld, in das gerade jemand tippt, darf nicht neu entstehen
    once(card, [day().day, h.recordId, h.label, facts(h), h.canComplete, edit ? minutes : when(h), day().houses.length > 1], () => drawHouse(h, edit));
    const part = <T extends HTMLElement>(role: string) => card.querySelector<T>(`[data-role="${role}"]`);
    for (const [role, n] of [['sky-prev', -1], ['sky-next', 1]] as const) {
      const b = part<HTMLButtonElement>(role);
      if (b) b.disabled = !neighbour(n);
    }
    const at = part<HTMLInputElement>('sky-at');
    if (at && at !== document.activeElement) at.value = clock(h.start);
    const length = part<HTMLSelectElement>('sky-minutes');
    if (length) length.value = String(minutes);
  }

  function drawEmpty(): void {
    const { calendars, tasks } = data.sources;
    const acts = el('div', 'sky-acts');
    if (!calendars) acts.append(action(__('Kalender wählen'), 'sky-calendars', () => openCalendarCustomize(api, () => refresh())));
    if (!tasks) acts.append(action(__('Aufgaben wählen'), 'sky-tasks', () => host.customize()));
    if (calendars) acts.append(action(__('Kalender öffnen'), 'sky-open', () => host.page('calendar')));
    card.replaceChildren(
      el('h2', undefined, calendars || tasks ? __('Hier steht noch nichts') : __('Noch ist hier nur Himmel')),
      el('p', 'sky-meta', calendars || tasks ? __('An diesem Tag hat noch kein Termin und keine Aufgabe eine Uhrzeit.') : __('Jeder Termin und jede Aufgabe mit Uhrzeit wird zu einem Haus. Wählen Sie, aus welchen Tabellen die Stadt entsteht.')),
      acts,
    );
  }

  const neighbour = (n: number): SkylineHouse | undefined => day().houses[day().houses.findIndex((x) => x.recordId === selected) + n];

  function drawHouse(h: SkylineHouse, edit: boolean): void {
    const top = el('div', 'sky-card-head');
    if (edit) top.append(...blockFields(h), el('p', 'sky-meta', facts(h).join(', ')));
    else top.append(el('p', 'sky-meta', [when(h), ...facts(h)].join(', ')));
    if (day().houses.length > 1) {
      const step = (n: number, role: string, label: string, text: string) => {
        const b = button(text, 'sky-step', () => select(neighbour(n)!.recordId), label);
        b.dataset.role = role;
        return b;
      };
      const steps = el('div', 'sky-steps');
      steps.append(step(-1, 'sky-prev', __('Vorheriges Haus'), '‹'), step(1, 'sky-next', __('Nächstes Haus'), '›'));
      top.append(steps);
    }
    const acts = el('div', 'sky-acts');
    if (h.canComplete && !h.done) acts.append(action(__('Erledigt, Licht aus'), 'sky-complete', () => complete(h), 'sky-button main'));
    acts.append(action(__('Öffnen'), 'sky-open', () => host.open({ appId: h.appId, tableId: h.tableId, recordId: h.recordId })));
    if (edit) acts.append(action(__('Uhrzeit entfernen'), 'sky-remove', () => remove(house() ?? h)));
    card.replaceChildren(top, el('h2', undefined, h.label), acts);
  }

  /** Beginn und Dauer eines selbst eingeplanten Hauses – dasselbe geht mit Ziehen. Die Werte setzt drawCard. */
  function blockFields(h: SkylineHouse): HTMLElement[] {
    const on = day().day;
    const now = () => data.days.find((d) => d.day === on)?.houses.find((x) => x.recordId === h.recordId) ?? h;
    const at = el('input', 'sky-field');
    at.type = 'time';
    at.step = '300';
    at.dataset.role = 'sky-at';
    at.setAttribute('aria-label', __('Beginn'));
    // Beim Tippen meldet das Feld jede Ziffer als Änderung. Übernommen wird nach einer Pause, mit der Eingabetaste oder beim Verlassen
    let pause: ReturnType<typeof setTimeout> | undefined;
    const take = (): boolean => {
      clearTimeout(pause);
      const { start, end } = now();
      const next = Math.min(at.valueAsNumber / 60_000, 1440 - (end - start));
      const changed = next >= 0 && next !== start;
      if (changed) void setBlock(h, { at: clock(next), minutes: end - start }, on);
      return changed;
    };
    at.addEventListener('change', () => {
      clearTimeout(pause);
      pause = setTimeout(take, TYPED_MS);
    });
    at.addEventListener('keydown', (e) => void (e.key === 'Enter' && take()));
    at.addEventListener('blur', () => {
      if (!take()) at.value = clock(now().start);
    });
    const minutes = el('select', 'sky-field');
    minutes.dataset.role = 'sky-minutes';
    minutes.setAttribute('aria-label', __('Dauer'));
    for (const n of [...new Set([...DURATIONS, h.end - h.start])].sort((a, b) => a - b)) minutes.append(new Option(span(n), String(n)));
    minutes.addEventListener('change', () => void setBlock(h, { at: clock(now().start), minutes: Number(minutes.value) }, on));
    return [at, minutes];
  }

  function drawWait(): void {
    const d = day();
    once(wait, [data.today, d.day, d.waiting, d.moreWaiting], () => {
      // Wer weiter hinten in der Reihe antippt, bleibt dort
      const scrolled = wait.dataset.day === d.day ? (wait.querySelector('.sky-chips')?.scrollLeft ?? 0) : 0;
      wait.dataset.day = d.day;
      wait.replaceChildren();
      wait.hidden = !d.waiting.length;
      if (!d.waiting.length) return;
      wait.append(el('p', 'sky-meta', __('Noch ohne Uhrzeit: Antippen baut ein Haus.')));
      const row = el('div', 'sky-chips');
      for (const w of d.waiting) {
        const b = action('', 'sky-plan', () => plan(w), w.focus ? 'sky-chip focus' : 'sky-chip');
        b.dataset.recordId = w.recordId;
        b.append(el('b', undefined, w.label), el('span', undefined, dueText(w, d.day)));
        row.append(b);
      }
      if (d.moreWaiting) row.append(action(__('Alle Aufgaben'), 'sky-all-tasks', () => host.page('tasks'), 'sky-chip'));
      wait.append(row);
      row.scrollLeft = scrolled;
    });
  }
  function dueText(w: SkylineWaiting, d: string): string {
    if (w.focus) return __('im Fokus');
    if (!w.due) return __('ohne Datum');
    if (w.due === d) return isToday() ? __('heute fällig') : __('an diesem Tag fällig');
    const late = Math.round((Date.parse(data.today) - Date.parse(w.due)) / 86_400_000);
    return late < 1 ? __('fällig am {date}', { date: words(w.due, { weekday: 'long' }) }) : late === 1 ? __('seit gestern fällig') : __('seit {n} Tagen fällig', { n: late });
  }

  // ---------------- Ändern ----------------

  /** Meldungen stehen über der Bedienung, nicht auf ihr: So lassen sich mehrere Aufgaben nacheinander antippen. */
  function say(text: string, kind: 'ok' | 'bad', action?: ToastAction): void {
    const parts = (arranged ? [wait] : [card, more]).map((x) => x.getBoundingClientRect()).filter((r) => r.height);
    const top = Math.min(...parts.map((r) => r.top));
    const covered = top < innerHeight && parts.some((r) => r.bottom > innerHeight - 90);
    toast(text, kind, action, covered ? innerHeight - top + 6 : 0);
  }

  async function complete(h: SkylineHouse): Promise<void> {
    const r = await api.completeDue(h.appId, h.tableId, h.recordId);
    if (!r.ok) return void say(r.error.message, 'bad');
    const again = async () => void (await Promise.all([refresh(), host.changed()]));
    await again();
    say(__('„{title}“ erledigt', { title: h.label }), 'ok', {
      label: __('Rückgängig'),
      run: async () => {
        const u = await api.undo(r.value.txId);
        if (!u.ok) return void say(u.error.message, 'bad');
        await again();
      },
    });
  }

  async function setBlock(x: { appId: string; tableId: string; recordId: string }, block: { at: string; minutes: number } | null, on = day().day): Promise<boolean> {
    const r = await api.setPlanBlock(on, { appId: x.appId, tableId: x.tableId, recordId: x.recordId }, block);
    if (!r.ok) say(r.error.message, 'bad');
    await refresh();
    return r.ok;
  }

  async function plan(w: SkylineWaiting): Promise<void> {
    const on = day().day;
    const gap = nextGap(day().houses, TASK_MINUTES, isToday() ? localMinute() : null);
    if (!gap) return void say(isToday() ? __('Heute ist bis {time} Uhr keine Lücke mehr frei.', { time: clock(DAY_END) }) : __('An diesem Tag ist keine Lücke mehr frei.'), 'bad');
    selected = w.recordId;
    if (!(await setBlock(w, { at: clock(gap.start), minutes: gap.minutes }, on))) return;
    scene.enter(w.recordId);
    say(__('„{title}“ steht jetzt um {time} Uhr', { title: w.label, time: clock(gap.start) }), 'ok', { label: __('Rückgängig'), run: async () => void (await setBlock(w, null, on)) });
  }

  async function remove(h: SkylineHouse): Promise<void> {
    const on = day().day;
    if (!(await setBlock(h, null, on))) return;
    say(__('„{title}“ hat keine Uhrzeit mehr', { title: h.label }), 'ok', { label: __('Rückgängig'), run: async () => void (await setBlock(h, { at: clock(h.start), minutes: h.end - h.start }, on)) });
  }

  // ---------------- Tage und Nachladen ----------------

  const items = (d: SkylineDay): SceneItem[] => d.houses.map((h) => ({ id: h.recordId, label: h.label, start: h.start, end: h.end, group: h.group, event: h.kind === 'event', focus: h.focus, done: h.done, movable: h.block && !h.done }));

  function paint(): void {
    if (!house()) selected = preferred();
    // Die Achse beginnt um 6 Uhr; was an diesem Tag früher liegt, schiebt ihren Anfang vor
    const first = Math.min(360, live ? localMinute() : 360, ...day().houses.map((h) => h.start));
    const from = Math.floor(first / 60) * 60;
    const moved = from !== scene.from;
    scene.from = from;
    if (live) minute = localMinute();
    keeping(() => {
      drawHead();
      drawCard();
      drawWait();
      scene.houses.setAttribute('aria-label', __('Termine und Aufgaben am {day}', { day: words(day().day, { weekday: 'long' }) }));
      scene.show(data.days.map((d) => ({ day: d.day, sun: sunOn(d.day), items: items(d), stars: d.stars })), index, selected);
      if (moved) scene.build(true);
    });
    setMinute(minute, live, false);
  }

  /** Heute gilt die Uhr. Ein anderer Tag steht noch bevor: Er beginnt am Morgen, spätestens mit seinem ersten Haus. */
  function go(i: number): void {
    halt();
    index = i;
    selected = null;
    live = !i;
    minute = i ? Math.min(MORNING, ...day().houses.map((h) => h.start)) : localMinute();
    paint();
    if (i) scene.select(selected, true);
  }

  let latest = 0;
  /** Neu laden; bei mehreren Anfragen zugleich zeichnet nur die letzte. */
  async function refresh(): Promise<void> {
    const mine = ++latest;
    const next = await api.skyline();
    if (mine !== latest) return;
    if (next.today !== data.today) {
      index = 0;
      live = true;
    }
    data = next;
    loaded = Date.now();
    paint();
  }
  /** Im Hintergrund: Ist der Server gerade nicht erreichbar, bleibt der letzte Stand stehen. */
  const quietly = () => void refresh().catch(() => {});

  // Die Uhr: folgt der Zeit, holt beim Tageswechsel und bei der Rückkehr auf die Seite den neuen Stand
  const tick = setInterval(() => {
    if (!root.isConnected) return void clearInterval(tick);
    if (localDay() !== data.today && Date.now() - loaded > STALE_MS) quietly();
    else if (live && !playing) setMinute(localMinute(), true, false);
    else if (isToday()) scene.mark(localMinute());
  }, 20_000);
  const seen = () => {
    if (!root.isConnected) document.removeEventListener('visibilitychange', seen);
    else if (document.visibilityState === 'visible' && Date.now() - loaded > STALE_MS) quietly();
  };
  document.addEventListener('visibilitychange', seen);

  paint();
  return { element: root, refresh };
}
