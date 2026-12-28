/**
 * Life OS – Cockpit (ADR-0059): Scorecard der zwölf Lebensbereiche, Fokus, Heute, Review-Rhythmus und Hinweise.
 * Nur Darstellung: Werte kommen fertig aus dem Dienst (lifeOs), Aktionen laufen über die übergebenen Rückrufe.
 */
import { formatTenths, type AreaScore, type Cadence, type LifeOsOverview, type AffirmationsView, type DayView, type Mean } from '@forge/app-service';
import { button, el } from './dom.ts';
import { dayCard, readDrafts, restoreFocus, type DayActions } from './lifeos-day.ts';
import { __ } from './i18n.ts';

export interface LifeOsActions extends DayActions {
  assess(areaId: string): void;
  checkHabit(habitId: string): Promise<void>;
  newReview(cadence: Cadence): void;
  /** Affirmationen (ADR-0103) */
  drawCard(): Promise<void>;
  setupAffirmations(): Promise<void>;
  /** Reiter mit der eingebetteten Karten-Seite, falls vorhanden. */
  openCards: (() => void) | null;
}

const LOCALE = 'de-DE';
// Rhythmus-Namen kommen deutsch aus dem Dienst; die Anzeige übersetzt nach Kennung (ADR-0068).
const CADENCE_LABEL: Record<Cadence, string> = { tag: __('Täglich'), woche: __('Wöchentlich'), monat: __('Monatlich'), quartal: __('Quartal'), jahr: __('Jährlich') };
const REVIEW_ARIA: Record<Cadence, string> = { tag: __('Tägliches Review anlegen'), woche: __('Wöchentliches Review anlegen'), monat: __('Monatliches Review anlegen'), quartal: __('Quartales Review anlegen'), jahr: __('Jährliches Review anlegen') };
const date = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: '2-digit' }) : '–');

function meanText(m: Mean): string {
  if (m.tenths === null) return __('unbewertet');
  return m.rated < m.total ? __('{wert} (unvollständig: {n} von {gesamt})', { wert: formatTenths(m.tenths), n: m.rated, gesamt: m.total }) : formatTenths(m.tenths);
}

function scoreBar(score: number | null): HTMLElement {
  const bar = el('div', 'lo-bar');
  const fill = el('span', 'lo-bar-fill');
  fill.style.width = `${score ?? 0}%`;
  if (score === null) bar.classList.add('lo-bar-empty');
  bar.append(fill);
  bar.setAttribute('aria-hidden', 'true');
  return bar;
}

function areaRow(a: AreaScore, actions: LifeOsActions): HTMLElement {
  const row = el('li', `lo-area${a.score === null ? ' unrated' : ''}`);
  row.dataset.areaId = a.id;
  const name = el('span', 'lo-area-name', a.name);
  const value = el('span', 'lo-area-score', a.score === null ? __('unbewertet') : String(a.score));
  value.title = a.date ? __('Letzte Bewertung am {datum}', { datum: date(a.date) }) : __('Noch keine Bewertung');
  const assess = button(a.due ? __('Bewerten') : __('Neu bewerten'), `ghost small${a.due ? ' lo-due' : ''}`, () => actions.assess(a.id), __('{name} bewerten', { name: a.name }));
  assess.dataset.role = 'lifeos-assess';
  row.append(name, scoreBar(a.score), value, assess);
  return row;
}

function card(title: string, role: string, ...children: (HTMLElement | null)[]): HTMLElement {
  const c = el('section', 'lo-card');
  c.dataset.role = role;
  c.append(el('h2', undefined, title), ...children.filter((x): x is HTMLElement => !!x));
  return c;
}

/** Schaltfläche, die während der Aktion gesperrt ist. */
function once(label: string, role: string, fn: () => Promise<void>): HTMLButtonElement {
  const b = button(label, 'primary', async () => {
    b.disabled = true;
    await fn().finally(() => (b.disabled = false));
  });
  b.dataset.role = role;
  return b;
}

/** Karte des Tages und Verlauf (ADR-0103): eigene Karte oder Einstieg in „Mein Tag“ (ADR-0111). */
function affirmationCard(a: AffirmationsView, actions: LifeOsActions): HTMLElement {
  if (a.state === 'missing') return card(__('Affirmationen'), 'lifeos-affirmations', el('p', 'meta', __('Jeden Tag eine Affirmationskarte im Cockpit, mit Verlauf. Dafür kommen zwei Tabellen in diese App: „Affirmationen“ und „Gezogene Karten“.')), once(__('Affirmationen einrichten'), 'lifeos-affirmations-setup', actions.setupAffirmations));
  const row = el('div', 'lo-actions');
  const body: HTMLElement[] = [];
  if (a.today) {
    const q = el('blockquote', 'lo-day-card', a.today.text);
    q.dataset.role = 'lifeos-day-card';
    body.push(q);
    if (a.today.category) body.push(el('p', 'meta lo-day-category', a.today.category));
  } else if (a.state === 'empty') body.push(el('p', 'meta', __('Noch keine aktive Karte. Trage Karten in „Affirmationen“ ein oder öffne deine eingebettete Karten-Seite – sie bringt ihre Karten mit.')));
  else {
    body.push(el('p', 'meta', __('Heute noch keine Karte gezogen.')));
    row.append(once(__('Tageskarte ziehen'), 'lifeos-draw', actions.drawCard));
  }
  if (actions.openCards) row.append(button(__('Karten öffnen'), 'ghost small', actions.openCards));
  if (a.state === 'empty') row.append(button(__('Affirmationen öffnen'), 'ghost small', () => actions.openTable('affirmationen')));
  row.append(button(__('Verlauf öffnen'), 'ghost small', () => actions.openTable('gezogene_karten')));
  body.push(row);
  if (a.recent.length) {
    const d = el('details', 'lo-history');
    d.dataset.role = 'lifeos-card-history';
    const ul = el('ul', 'lo-list');
    for (const r of a.recent) {
      const li = el('li');
      li.append(el('span', 'meta', date(r.date)), el('span', undefined, r.text));
      if (r.day) li.append(el('span', 'meta', __('Tageskarte')));
      ul.append(li);
    }
    d.append(el('summary', undefined, __('Zuletzt gezogen')), ul);
    body.push(d);
  }
  return card(__('Karte des Tages'), 'lifeos-affirmations', ...body);
}

export function renderLifeOs(root: HTMLElement, o: LifeOsOverview & { affirmations: AffirmationsView; day: DayView }, actions: LifeOsActions): void {
  const wrap = el('div', 'lifeos');
  wrap.dataset.role = 'lifeos';

  // Scorecard: vier Säulen mit je drei Bereichen; Zufriedenheit = letzte Bewertung
  const overall = el('p', 'lo-overall');
  overall.append(el('span', 'lo-overall-label', __('Gesamtzufriedenheit')), el('strong', undefined, meanText(o.overall)));
  const grid = el('div', 'lo-pillars');
  for (const p of o.pillars) {
    const box = el('div', 'lo-pillar');
    box.dataset.pillar = p.label;
    const head = el('div', 'lo-pillar-head');
    head.append(el('h3', undefined, p.label), el('span', 'lo-pillar-mean', meanText(p.mean)));
    const list = el('ul', 'lo-areas');
    for (const a of p.areas) list.append(areaRow(a, actions));
    box.append(head, list);
    grid.append(box);
  }
  const scorecard = card(__('Scorecard'), 'lifeos-scorecard', overall, grid, el('p', 'meta', __('Zufriedenheit je Bereich = letzte Bewertung (0–100). Säulen und Gesamt sind Mittelwerte; fehlende Bewertungen zählen nicht mit.')));

  // Fokus: aktive Jahres-Prioritäten mit Fortschritt und unterstützenden Gewohnheiten
  const prio = el('ul', 'lo-list');
  for (const g of o.priorities) {
    const li = el('li');
    li.append(el('strong', undefined, g.title), el('span', 'meta', g.habits === 1 ? __(' · Fortschritt {p} % · 1 unterstützende Gewohnheit', { p: g.progress ?? '–' }) : __(' · Fortschritt {p} % · {n} unterstützende Gewohnheiten', { p: g.progress ?? '–', n: g.habits })));
    prio.append(li);
  }
  if (!o.priorities.length) prio.append(el('li', 'meta', __('Noch keine aktive Jahres-Priorität. Wähle höchstens drei Ziele als Priorität.')));
  const warnings = el('ul', 'lo-warnings');
  for (const w of o.focusWarnings) warnings.append(el('li', undefined, w));
  const focus = card(__('Fokus · {n} von höchstens 3 Prioritäten', { n: o.priorities.length }), 'lifeos-focus', prio, o.focusWarnings.length ? warnings : null, button(__('Ziele öffnen'), 'ghost small', () => actions.openTable('ziele')));

  // Heute: Aufgaben und Gewohnheiten
  const tasks = el('ul', 'lo-list');
  for (const t of o.today.tasks) {
    const li = el('li', t.overdue ? 'lo-overdue' : '');
    const done = button(__('Erledigt'), 'ghost small', () => actions.completeTask(t.id), __('„{titel}“ erledigen', { titel: t.title }));
    done.dataset.role = 'lifeos-task-done';
    li.append(el('span', undefined, t.title), el('span', 'meta', t.due ? (t.overdue ? __(' · überfällig seit {datum}', { datum: date(t.due) }) : __(' · fällig {datum}', { datum: date(t.due) })) : ''), done);
    tasks.append(li);
  }
  if (!o.today.tasks.length) tasks.append(el('li', 'meta', __('Nichts fällig. Markiere Aufgaben als „Heute wichtig“.')));
  const habits = el('ul', 'lo-list');
  const per = { tag: __('heute'), woche: __('diese Woche'), monat: __('diesen Monat') } as const;
  for (const h of o.today.habits) {
    const li = el('li', h.complete ? 'lo-done' : '');
    li.dataset.habitId = h.id;
    const check = button(h.complete ? __('✓ Erledigt') : __('Abhaken'), `ghost small${h.complete ? '' : ' lo-due'}`, () => actions.checkHabit(h.id), __('„{name}“ abhaken', { name: h.name }));
    check.dataset.role = 'lifeos-habit-check';
    li.append(el('span', undefined, h.name), el('span', 'meta', __(' · {erledigt}/{ziel} {zeitraum} · Treue {treue} %', { erledigt: h.done, ziel: h.target, zeitraum: per[h.frequency], treue: h.adherence ?? '–' })), check);
    habits.append(li);
  }
  if (!o.today.habits.length) habits.append(el('li', 'meta', __('Noch keine aktive Gewohnheit.')));
  const today = card(__('Heute'), 'lifeos-today', el('h3', undefined, __('Aufgaben')), tasks, el('h3', undefined, __('Gewohnheiten')), habits);

  // Review-Rhythmus
  const rv = el('ul', 'lo-list');
  for (const r of o.reviews) {
    const li = el('li', r.due ? 'lo-review-due' : '');
    li.dataset.cadence = r.cadence;
    const b = button(r.due ? __('Review starten') : __('Neues Review'), `ghost small${r.due ? ' lo-due' : ''}`, () => actions.newReview(r.cadence), REVIEW_ARIA[r.cadence] ?? `${r.label}es Review anlegen`);
    b.dataset.role = 'lifeos-review';
    li.append(el('strong', undefined, CADENCE_LABEL[r.cadence] ?? r.label), el('span', 'meta', r.due ? __(' · zuletzt {datum} · fällig', { datum: date(r.last) }) : __(' · zuletzt {datum}', { datum: date(r.last) })), b);
    rv.append(li);
  }
  const reviews = card(__('Review-Rhythmus'), 'lifeos-reviews', rv);

  // Hinweise: Lücken und Abstimmung
  const hl = el('ul', 'lo-list');
  for (const h of o.hints) hl.append(el('li', undefined, h));
  if (!o.hints.length) hl.append(el('li', 'meta', __('Keine Auffälligkeiten – alles im Einklang.')));
  const hints = card(__('Hinweise'), 'lifeos-hints', hl, el('p', 'meta', __('Aus deinen Daten abgeleitet, ohne KI. Fortschritt vor Perfektion: nicht jede Lücke muss geschlossen werden.')));

  // Karte des Tages steht oben; das Angebot zum Einrichten drängt sich nicht vor
  const aff = affirmationCard(o.affirmations, actions);
  const rest = [scorecard, today, focus, reviews, hints];
  if (o.day.state === 'ready') {
    // „Mein Tag“ (ADR-0111): Affirmation als Einstieg; ungespeicherte Eingaben überstehen das Neuzeichnen (z. B. nach dem Abgleich)
    const drafts = readDrafts(root);
    const ready = o.affirmations.state !== 'missing';
    if (ready) aff.className = 'lo-day-affirmation';
    wrap.append(dayCard(o.day, ready ? aff : null, o.affirmations.today?.text ?? null, drafts, actions), ...rest);
    if (!ready) wrap.append(aff);
    root.replaceChildren(wrap);
    restoreFocus(root, drafts);
    return;
  }
  const offer = card(__('Mein Tag'), 'lifeos-day-offer', el('p', 'meta', __('Drei Fragen für jeden Tag: Was ist das Ziel? Was mache ich? Was nehme ich mir vor? Dazu deine Affirmation, abends ein kurzer Abschluss und ein Verlauf.')), once(__('Mein Tag einrichten'), 'lifeos-day-setup', actions.setupDay));
  if (o.affirmations.state === 'missing') wrap.append(offer, ...rest, aff);
  else wrap.append(aff, offer, ...rest);
  root.replaceChildren(wrap);
}
