/**
 * Life OS – „Mein Tag“ im Cockpit (ADR-0111): Affirmation, Ziel des Tages, Aufgaben (Fokus der Planung), Vorsatz, Abendabschluss, Verlauf.
 * Nur Darstellung. Ungespeicherte Eingaben tragen `data-draft` und `data-dirty` und werden beim Neuzeichnen übernommen.
 */
import { FOCUS_MAX, type DayEntry, type DayHandoverInput, type DayInput, type DayResult, type DayView, type PlanRef } from '@forge/app-service';
import { button, el } from './dom.ts';
import { __ } from './i18n.ts';

export interface DayActions {
  openTable(key: string): void;
  completeTask(taskId: string): Promise<void>;
  setupDay(): Promise<void>;
  /** Speichert ohne neu zu zeichnen; true = gespeichert. */
  saveDay(input: DayInput): Promise<boolean>;
  setDayFocus(day: string, refs: PlanRef[]): Promise<void>;
  /** Neue Aufgabe für heute, gleich im Fokus; true = angelegt. */
  addDayTask(day: string, title: string, refs: PlanRef[]): Promise<boolean>;
  completeRef(ref: PlanRef): Promise<void>;
  refreshDay(): Promise<void>;
  /** AI Handover mit fertigen Aufträgen; `evening` wählt „Tag auswerten“ vor. */
  handoverDay(input: DayHandoverInput, evening: boolean, before: DayEntry | null): void;
}

type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export interface DayDrafts {
  values: Map<string, string>;
  focused: string | null;
  caret: number | null;
  /** Vom Anwender auf- oder zugeklappte Bereiche. */
  open: Map<string, boolean>;
}

const LOCALE = 'de-DE';
const RESULT: Record<DayResult, string> = { ja: __('Ja'), teilweise: __('Teilweise'), nein: __('Nein') };
const day = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE, o);
const short = (iso: string) => day(iso, { weekday: 'short', day: '2-digit', month: '2-digit' });

export function readDrafts(root: HTMLElement): DayDrafts {
  const values = new Map<string, string>();
  for (const x of root.querySelectorAll<Input>('[data-draft][data-dirty]')) if (!(x instanceof HTMLInputElement && x.type === 'radio' && !x.checked)) values.set(x.dataset.draft!, x.value);
  const a = document.activeElement;
  const typing = a instanceof HTMLElement && root.contains(a) && a.dataset.draft ? a : null;
  const open = new Map<string, boolean>();
  for (const d of root.querySelectorAll<HTMLDetailsElement>('details[data-keep]')) open.set(d.dataset.keep!, d.open);
  return { values, focused: typing?.dataset.draft ?? null, caret: typing instanceof HTMLInputElement && typing.type === 'text' ? typing.selectionStart : typing instanceof HTMLTextAreaElement ? typing.selectionStart : null, open };
}

/** Entwürfe von Ziel, Vorsatz und Abschluss verwerfen (eine übernommene KI-Antwort hat den Tag geändert). */
export function dropDayDrafts(root: HTMLElement): void {
  for (const x of root.querySelectorAll<HTMLElement>(':is([data-role="lifeos-day-form"], [data-role="lifeos-day-close-form"]) [data-dirty]')) delete x.dataset.dirty;
}

export function restoreFocus(root: HTMLElement, d: DayDrafts): void {
  if (!d.focused) return;
  const all = [...root.querySelectorAll<Input>(`[data-draft="${d.focused}"]`)];
  const x = all.find((i) => i instanceof HTMLInputElement && i.checked) ?? all[0];
  x?.focus({ preventScroll: true });
  if (d.caret !== null && (x instanceof HTMLTextAreaElement || (x instanceof HTMLInputElement && x.type === 'text'))) x.setSelectionRange(d.caret, d.caret);
}

/** Eingabe mit Entwurf: ein ungespeicherter Wert geht dem gespeicherten vor. */
function draft<T extends Input>(x: T, key: string, stored: string, drafts: DayDrafts): T {
  x.dataset.draft = key;
  x.value = drafts.values.get(key) ?? stored;
  if (drafts.values.has(key)) x.dataset.dirty = '1';
  x.addEventListener('input', () => (x.dataset.dirty = '1'));
  return x;
}

function labelled(text: string, x: Input, hint?: string): HTMLElement {
  const l = el('label', 'lo-day-field');
  l.append(el('span', 'lo-day-question', text), x);
  if (hint) x.setAttribute('placeholder', hint);
  return l;
}

/** Formular, das beim Speichern gesperrt ist; nach Erfolg gelten seine Eingaben als gespeichert. */
function form(role: string, label: string, save: () => Promise<boolean>, actions: DayActions, ...children: HTMLElement[]): HTMLFormElement {
  const f = el('form', 'lo-day-form');
  f.dataset.role = role;
  const b = el('button', 'primary', label);
  b.type = 'submit';
  f.append(...children, b);
  let busy = false;
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const controls = [...f.querySelectorAll<Input | HTMLButtonElement>('input, select, textarea, button')];
    // Erst lesen, dann sperren
    const done = save();
    for (const c of controls) c.disabled = true;
    void done
      .then(async (ok) => {
        if (!ok) return;
        // Auch in einem inzwischen neu gezeichneten Formular (Abgleich während des Speicherns)
        for (const c of [...controls, ...document.querySelectorAll<HTMLElement>(`form[data-role="${role}"] [data-dirty]`)]) delete c.dataset.dirty;
        for (const d of f.closest('[data-role="lifeos-day"]')?.querySelectorAll<HTMLElement>('details[data-keep="close"]') ?? []) if (d.contains(f)) delete d.dataset.keep;
        await actions.refreshDay();
      })
      .finally(() => {
        busy = false;
        for (const c of controls) c.disabled = false;
      });
  });
  return f;
}

function planForm(o: Extract<DayView, { state: 'ready' }>, drafts: DayDrafts, actions: DayActions): HTMLElement {
  const e = o.entry;
  const goal = draft(el('input'), 'goal', e?.goal ?? '', drafts);
  goal.type = 'text';
  goal.required = true;
  goal.dataset.role = 'lifeos-day-goal';
  const link = el('select');
  link.append(new Option(__('– ohne Verknüpfung –'), ''), ...o.goals.map((g) => new Option(g.title, g.id)));
  draft(link, 'goalId', e?.goalId ?? '', drafts);
  const intention = draft(el('input'), 'intention', e?.intention ?? '', drafts);
  intention.type = 'text';
  intention.dataset.role = 'lifeos-day-intention';
  return form(
    'lifeos-day-form',
    e ? __('Speichern') : __('Tag beginnen'),
    () => actions.saveDay({ goal: goal.value, intention: intention.value, ...(o.goals.length ? { goalId: link.value || null } : {}) }),
    actions,
    labelled(__('Was ist das Ziel des heutigen Tages?'), goal, __('Dann war es ein guter Tag: …')),
    ...(o.goals.length ? [labelled(__('Zahlt ein auf'), link)] : []),
    labelled(__('Was nehme ich mir vor?'), intention, __('Haltung oder Verhalten, keine Aufgabe')),
  );
}

function planText(e: DayEntry, goals: { id: string; title: string }[], edit: () => void): HTMLElement {
  const box = el('div', 'lo-day-plan');
  const goal = el('p', 'lo-day-goal', e.goal);
  goal.dataset.role = 'lifeos-day-goal-text';
  box.append(el('h3', undefined, __('Ziel des Tages')), goal);
  const link = goals.find((g) => g.id === e.goalId);
  if (link) box.append(el('p', 'meta', __('Zahlt ein auf: {ziel}', { ziel: link.title })));
  if (e.intention) {
    const i = el('p', 'lo-day-intention', e.intention);
    i.dataset.role = 'lifeos-day-intention-text';
    box.append(el('h3', undefined, __('Vorsatz')), i);
  }
  const b = button(__('Ändern'), 'ghost small', edit, __('Ziel und Vorsatz ändern'));
  b.dataset.role = 'lifeos-day-edit';
  box.append(b);
  return box;
}

function todo(o: Extract<DayView, { state: 'ready' }>, drafts: DayDrafts, actions: DayActions): HTMLElement {
  const box = el('div', 'lo-day-todo');
  box.dataset.role = 'lifeos-day-todo';
  box.append(el('h3', undefined, __('Was mache ich? ({n} von {max})', { n: o.focus.length, max: FOCUS_MAX })));
  const list = el('ul', 'lo-list');
  for (const x of o.focus) {
    const li = el('li', x.done ? 'lo-done' : '');
    li.dataset.recordId = x.recordId;
    li.append(el('span', undefined, x.label));
    const acts = el('div', 'lo-day-acts');
    if (x.canComplete && !x.done) {
      const b = button(__('Erledigt'), 'ghost small', () => (x.own ? actions.completeTask(x.recordId) : actions.completeRef(x)), __('„{titel}“ erledigen', { titel: x.label }));
      b.dataset.role = 'lifeos-day-done';
      acts.append(b);
    }
    if (!x.done) acts.append(button(__('Entfernen'), 'ghost small', () => actions.setDayFocus(o.today, o.focus.filter((f) => f !== x)), __('„{titel}“ aus dem Tag entfernen', { titel: x.label })));
    li.append(acts);
    list.append(li);
  }
  if (!o.focus.length) list.append(el('li', 'meta', __('Wähle höchstens drei Aufgaben. Sie stehen auch in der Planung im Fokus.')));
  box.append(list);
  if (o.focus.length < FOCUS_MAX) {
    if (o.suggestions.length) {
      const sug = el('ul', 'lo-list lo-day-suggestions');
      for (const s of o.suggestions) {
        const li = el('li');
        const b = button(__('Übernehmen'), 'ghost small', () => actions.setDayFocus(o.today, [...o.focus, s]), __('„{titel}“ für heute übernehmen', { titel: s.label }));
        b.dataset.role = 'lifeos-day-take';
        li.append(el('span', undefined, s.label), ...(s.openFrom ? [el('span', 'meta', __('noch offen von {tag}', { tag: short(s.openFrom) }))] : []), b);
        sug.append(li);
      }
      box.append(el('h4', undefined, __('Vorschläge')), sug);
    }
    const title = draft(el('input'), 'task', '', drafts);
    title.type = 'text';
    title.required = true;
    title.placeholder = __('Neue Aufgabe für heute …');
    title.setAttribute('aria-label', __('Neue Aufgabe für heute'));
    const f = form('lifeos-day-task', __('Hinzufügen'), () => actions.addDayTask(o.today, title.value.trim(), o.focus), actions, title);
    f.classList.add('lo-day-row');
    f.querySelector('button')!.className = 'ghost';
    box.append(f);
  }
  if (o.events.length) {
    const ev = el('ul', 'lo-list');
    ev.dataset.role = 'lifeos-day-events';
    for (const e of o.events) {
      const li = el('li');
      li.append(el('span', 'meta', e.time ?? __('ganztägig')), el('span', undefined, e.label));
      ev.append(li);
    }
    box.append(el('h4', undefined, __('Termine')), ev);
  }
  return box;
}

function closing(e: DayEntry, drafts: DayDrafts, actions: DayActions): HTMLElement {
  const box = el('div', 'lo-day-closing');
  if (e.result) {
    const p = el('p', 'lo-day-result');
    p.dataset.role = 'lifeos-day-result';
    p.append(el('strong', undefined, __('Ziel erreicht: {ergebnis}', { ergebnis: RESULT[e.result] })), ...(e.review ? [el('span', undefined, ` · ${e.review}`)] : []));
    box.append(p);
  }
  const d = el('details', 'lo-history');
  d.dataset.role = 'lifeos-day-close';
  d.dataset.keep = 'close';
  d.open = drafts.open.get('close') ?? (!e.result && new Date().getHours() >= 17);
  const set = el('fieldset', 'lo-day-results');
  set.append(el('legend', 'lo-day-question', __('Habe ich das Ziel erreicht?')));
  const chosen = drafts.values.get('result') ?? e.result;
  const radios = (Object.keys(RESULT) as DayResult[]).map((r) => {
    const x = el('input');
    x.type = 'radio';
    x.name = 'lifeos-day-result';
    x.value = r;
    x.required = true;
    x.checked = chosen === r;
    x.dataset.draft = 'result';
    if (x.checked && drafts.values.has('result')) x.dataset.dirty = '1';
    x.addEventListener('input', () => (x.dataset.dirty = '1'));
    const l = el('label', 'chip');
    l.append(x, el('span', undefined, RESULT[r]));
    set.append(l);
    return x;
  });
  const review = draft(el('textarea'), 'review', e.review ?? '', drafts);
  review.rows = 2;
  d.append(
    el('summary', undefined, e.result ? __('Abschluss ändern') : __('Tag abschließen')),
    form('lifeos-day-close-form', e.result ? __('Speichern') : __('Tag abschließen'), () => actions.saveDay({ result: (radios.find((r) => r.checked)?.value as DayResult | undefined) ?? null, review: review.value }), actions, set, labelled(__('Was nehme ich mit?'), review)),
  );
  box.append(d);
  return box;
}

function history(o: Extract<DayView, { state: 'ready' }>, drafts: DayDrafts, actions: DayActions): HTMLElement | null {
  if (!o.recent.length && !o.closed) return null;
  const d = el('details', 'lo-history');
  d.dataset.role = 'lifeos-day-history';
  d.dataset.keep = 'history';
  d.open = drafts.open.get('history') ?? false;
  const ul = el('ul', 'lo-list');
  for (const r of o.recent) {
    const li = el('li');
    li.append(el('span', 'meta', short(r.date)), el('span', undefined, r.goal), el('span', 'meta', r.result ? __('Erreicht: {ergebnis}', { ergebnis: RESULT[r.result] }) : __('nicht abgeschlossen')));
    ul.append(li);
  }
  d.append(el('summary', undefined, __('Verlauf · Ziel erreicht an {n} von {gesamt} abgeschlossenen Tagen (30 Tage)', { n: o.reached, gesamt: o.closed })), ul, button(__('Alle Tage öffnen'), 'ghost small', () => actions.openTable('tage')));
  return d;
}

export function dayCard(o: Extract<DayView, { state: 'ready' }>, affirmation: HTMLElement | null, cardText: string | null, drafts: DayDrafts, actions: DayActions): HTMLElement {
  const c = el('section', 'lo-card lo-day');
  c.dataset.role = 'lifeos-day';
  c.append(el('h2', undefined, __('Mein Tag · {datum}', { datum: day(o.today, { weekday: 'long', day: 'numeric', month: 'long' }) })));
  const left = el('div', 'lo-day-left');
  const editing = !o.entry || ['goal', 'goalId', 'intention'].some((k) => drafts.values.has(k));
  const showForm = () => left.replaceChildren(planForm(o, drafts, actions));
  if (editing) showForm();
  else left.append(planText(o.entry!, o.goals, () => { showForm(); left.querySelector<HTMLInputElement>('[data-role="lifeos-day-goal"]')?.focus(); }));
  if (affirmation && cardText) {
    // Die gezogene Affirmation mit einem Klick als Vorsatz: in das offene Formular, sonst direkt speichern
    const take = button(__('Als Vorsatz übernehmen'), 'ghost small', async () => {
      const input = left.querySelector<HTMLInputElement>('[data-role="lifeos-day-intention"]');
      if (input) {
        input.value = cardText;
        input.dataset.dirty = '1';
        return void input.focus();
      }
      take.disabled = true;
      if (await actions.saveDay({ intention: cardText })) await actions.refreshDay();
      take.disabled = false;
    });
    take.dataset.role = 'lifeos-day-use-card';
    if (o.entry?.intention !== cardText) affirmation.querySelector('.lo-actions')?.prepend(take);
  }
  // Stand beim Klick, mit noch ungespeicherten Eingaben
  const ai = button(__('AI Handover …'), 'ghost small', () => {
    const typed = (role: string) => left.querySelector<HTMLInputElement>(`input[data-role="${role}"]`)?.value;
    const goal = typed('lifeos-day-goal') ?? o.entry?.goal ?? '';
    actions.handoverDay({ today: o.today, affirmation: cardText, goal, intention: typed('lifeos-day-intention') ?? o.entry?.intention ?? '', focus: o.focus, events: o.events }, !!o.entry && (!!o.entry.result || new Date().getHours() >= 17), o.entry);
  }, __('AI Handover: Tag planen oder auswerten'));
  ai.dataset.role = 'lifeos-day-ai';
  const foot = el('div', 'lo-actions lo-day-foot');
  foot.append(ai);
  const grid = el('div', 'lo-day-grid');
  grid.append(left, todo(o, drafts, actions));
  c.append(...(affirmation ? [affirmation] : []), grid, foot);
  if (o.entry) c.append(closing(o.entry, drafts, actions));
  const h = history(o, drafts, actions);
  if (h) c.append(h);
  return c;
}
