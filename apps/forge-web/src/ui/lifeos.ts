/**
 * Life OS – Cockpit (ADR-0059): Scorecard der zwölf Lebensbereiche, Fokus, Heute, Review-Rhythmus und Hinweise.
 * Nur Darstellung: Werte kommen fertig aus dem Dienst (lifeOs), Aktionen laufen über die übergebenen Rückrufe.
 */
import { formatTenths, type AreaScore, type Cadence, type LifeOsOverview, type Mean } from '@forge/app-service';
import { button, el } from './dom.ts';

export interface LifeOsActions {
  assess(areaId: string): void;
  completeTask(taskId: string): Promise<void>;
  checkHabit(habitId: string): Promise<void>;
  newReview(cadence: Cadence): void;
  openTable(key: string): void;
}

const LOCALE = 'de-DE';
const date = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: '2-digit' }) : '–');

function meanText(m: Mean): string {
  if (m.tenths === null) return 'unbewertet';
  return m.rated < m.total ? `${formatTenths(m.tenths)} (unvollständig: ${m.rated} von ${m.total})` : formatTenths(m.tenths);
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
  const value = el('span', 'lo-area-score', a.score === null ? 'unbewertet' : String(a.score));
  value.title = a.date ? `Letzte Bewertung am ${date(a.date)}` : 'Noch keine Bewertung';
  const assess = button(a.due ? 'Bewerten' : 'Neu bewerten', `ghost small${a.due ? ' lo-due' : ''}`, () => actions.assess(a.id), `${a.name} bewerten`);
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

export function renderLifeOs(root: HTMLElement, o: LifeOsOverview, actions: LifeOsActions): void {
  const wrap = el('div', 'lifeos');
  wrap.dataset.role = 'lifeos';

  // Scorecard: vier Säulen mit je drei Bereichen; Zufriedenheit = letzte Bewertung
  const overall = el('p', 'lo-overall');
  overall.append(el('span', 'lo-overall-label', 'Gesamtzufriedenheit'), el('strong', undefined, meanText(o.overall)));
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
  const scorecard = card('Scorecard', 'lifeos-scorecard', overall, grid, el('p', 'meta', 'Zufriedenheit je Bereich = letzte Bewertung (0–100). Säulen und Gesamt sind Mittelwerte; fehlende Bewertungen zählen nicht mit.'));

  // Fokus: aktive Jahres-Prioritäten mit Fortschritt und unterstützenden Gewohnheiten
  const prio = el('ul', 'lo-list');
  for (const g of o.priorities) {
    const li = el('li');
    li.append(el('strong', undefined, g.title), el('span', 'meta', ` · Fortschritt ${g.progress ?? '–'} % · ${g.habits} unterstützende Gewohnheit${g.habits === 1 ? '' : 'en'}`));
    prio.append(li);
  }
  if (!o.priorities.length) prio.append(el('li', 'meta', 'Noch keine aktive Jahres-Priorität. Wähle höchstens drei Ziele als Priorität.'));
  const warnings = el('ul', 'lo-warnings');
  for (const w of o.focusWarnings) warnings.append(el('li', undefined, w));
  const focus = card(`Fokus · ${o.priorities.length} von höchstens 3 Prioritäten`, 'lifeos-focus', prio, o.focusWarnings.length ? warnings : null, button('Ziele öffnen', 'ghost small', () => actions.openTable('ziele')));

  // Heute: Aufgaben und Gewohnheiten
  const tasks = el('ul', 'lo-list');
  for (const t of o.today.tasks) {
    const li = el('li', t.overdue ? 'lo-overdue' : '');
    const done = button('Erledigt', 'ghost small', () => actions.completeTask(t.id), `„${t.title}“ erledigen`);
    done.dataset.role = 'lifeos-task-done';
    li.append(el('span', undefined, t.title), el('span', 'meta', t.due ? (t.overdue ? ` · überfällig seit ${date(t.due)}` : ` · fällig ${date(t.due)}`) : ''), done);
    tasks.append(li);
  }
  if (!o.today.tasks.length) tasks.append(el('li', 'meta', 'Nichts fällig. Markiere Aufgaben als „Heute wichtig“.'));
  const habits = el('ul', 'lo-list');
  const per = { tag: 'heute', woche: 'diese Woche', monat: 'diesen Monat' } as const;
  for (const h of o.today.habits) {
    const li = el('li', h.complete ? 'lo-done' : '');
    li.dataset.habitId = h.id;
    const check = button(h.complete ? '✓ Erledigt' : 'Abhaken', `ghost small${h.complete ? '' : ' lo-due'}`, () => actions.checkHabit(h.id), `„${h.name}“ abhaken`);
    check.dataset.role = 'lifeos-habit-check';
    li.append(el('span', undefined, h.name), el('span', 'meta', ` · ${h.done}/${h.target} ${per[h.frequency]} · Treue ${h.adherence ?? '–'} %`), check);
    habits.append(li);
  }
  if (!o.today.habits.length) habits.append(el('li', 'meta', 'Noch keine aktive Gewohnheit.'));
  const today = card('Heute', 'lifeos-today', el('h3', undefined, 'Aufgaben'), tasks, el('h3', undefined, 'Gewohnheiten'), habits);

  // Review-Rhythmus
  const rv = el('ul', 'lo-list');
  for (const r of o.reviews) {
    const li = el('li', r.due ? 'lo-review-due' : '');
    li.dataset.cadence = r.cadence;
    const b = button(r.due ? 'Review starten' : 'Neues Review', `ghost small${r.due ? ' lo-due' : ''}`, () => actions.newReview(r.cadence), `${r.label}es Review anlegen`);
    b.dataset.role = 'lifeos-review';
    li.append(el('strong', undefined, r.label), el('span', 'meta', ` · zuletzt ${date(r.last)}${r.due ? ' · fällig' : ''}`), b);
    rv.append(li);
  }
  const reviews = card('Review-Rhythmus', 'lifeos-reviews', rv);

  // Hinweise: Lücken und Abstimmung
  const hl = el('ul', 'lo-list');
  for (const h of o.hints) hl.append(el('li', undefined, h));
  if (!o.hints.length) hl.append(el('li', 'meta', 'Keine Auffälligkeiten – alles im Einklang.'));
  const hints = card('Hinweise', 'lifeos-hints', hl, el('p', 'meta', 'Aus deinen Daten abgeleitet, ohne KI. Fortschritt vor Perfektion: nicht jede Lücke muss geschlossen werden.'));

  wrap.append(scorecard, today, focus, reviews, hints);
  root.replaceChildren(wrap);
}
