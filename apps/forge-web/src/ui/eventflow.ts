/**
 * EVENTFLOW – Leitstand (Experiment, ADR-0101). Drei Modi: Plan (Zeitleiste nach Ressource), Live (dunkle Leitstand-Ansicht)
 * und Mitwirkende (aktuelle und nächste Aufgabe einer Person, große Knöpfe). Vorschläge entstehen im Dienst (Planer aus
 * @forge/event-engine) und werden erst mit „Freigeben“ geschrieben; die Oberfläche rechnet nichts selbst.
 * Rollen sind hier nur Ansichten, keine Sicherheitsgrenze (offengelegte Einschränkung des Experiments).
 */
import type { Result } from '@forge/foundation';
import type { EventflowActInput, EventflowAlert, EventflowItemView, EventflowPlan, EventflowProposal, EventflowRequestInput, EventflowSnapshot, EventflowStoredProposal } from '@forge/app-service';
import { clock, type Conflict, type Reason } from '@forge/event-engine';
import { button, confirmBox, el } from './dom.ts';
import { __ } from './i18n.ts';

export interface EventflowApi {
  load(): Promise<Result<EventflowSnapshot>>;
  act(input: EventflowActInput): Promise<Result<unknown>>;
  request(input: EventflowRequestInput): Promise<Result<{ id: string }>>;
  propose(include: string[], pins: Record<string, number>): Promise<Result<EventflowProposal>>;
  /** Simulierte Uhr stellen (Minute) oder `null` = echte Uhr. */
  clock(minute: number | null): Promise<Result<unknown>>;
  approve(p: EventflowProposal, plan: EventflowPlan, consents: string[]): Promise<Result<{ revision: number; instructions: number }>>;
  acknowledge(instructionId: string): Promise<Result<unknown>>;
  demo(): Promise<Result<unknown>>;
  /** Vorschlag ablegen, damit ein anderes Gerät ihn freigeben kann. */
  save(p: EventflowProposal, plan: EventflowPlan): Promise<Result<{ id: string }>>;
  approveStored(id: string, consents: string[]): Promise<Result<{ revision: number; instructions: number }>>;
  discardStored(id: string): Promise<Result<unknown>>;
}

type Mode = 'plan' | 'live' | 'crew';

const STATE: Record<EventflowItemView['state'], string> = {
  planned: __('Geplant'),
  active: __('Läuft'),
  done: __('Erledigt'),
  hold: __('Angehalten'),
  cancelled: __('Abgesagt'),
  requested: __('Angefragt'),
};

const t = (m: number | null) => (m === null ? '–' : clock(m));
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

let mode: Mode = 'plan';
let crewResource: string | null = null;

/** Baut den Leitstand in `root` und lädt ihn bei jeder Aktion neu. */
export async function mountEventflow(root: HTMLElement, api: EventflowApi): Promise<void> {
  let proposal: EventflowProposal | null = null;
  let planIndex = 0;
  let message: { kind: 'ok' | 'warn'; text: string } | null = null;
  const include = new Set<string>();
  const consents = new Set<string>();
  /** Wünsche „nicht vor“ aus der Zeitleiste (Was-wäre-wenn), nur in dieser Ansicht. */
  const pins = new Map<string, number>();
  let selected: string | null = null;
  let snapshot: EventflowSnapshot | null = null;
  let lastJson = '';
  let dragging = false;
  let busy = false;
  let requestOpen = false;
  let playTimer: number | null = null;
  // Jede Einbindung bekommt eine Nummer; ältere Abfragen und Abspielen enden, sobald eine neuere läuft oder der Leitstand weg ist.
  const gen = String(Number(root.dataset.efGen ?? '0') + 1);
  root.dataset.efGen = gen;
  const alive = () => root.isConnected && root.dataset.efGen === gen && !!root.querySelector('[data-role^="eventflow"]');
  const stopPlay = () => {
    if (playTimer !== null) window.clearInterval(playTimer);
    playTimer = null;
  };

  const run = async (r: Promise<Result<unknown>>, ok?: string, keepProposal = false) => {
    busy = true;
    const x = await r.finally(() => (busy = false));
    message = x.ok ? (ok ? { kind: 'ok', text: ok } : null) : { kind: 'warn', text: x.error.message };
    if (x.ok && !keepProposal) proposal = null;
    await render();
  };

  /** Vorschlag mit den aktuellen Anfragen und Wünschen berechnen. */
  async function compute(): Promise<void> {
    const requests = new Set((snapshot?.items ?? []).filter((i) => i.state === 'requested').map((i) => i.id));
    busy = true;
    const x = await api.propose([...include].filter((id) => requests.has(id)), Object.fromEntries(pins)).finally(() => (busy = false));
    if (!x.ok) return run(Promise.resolve(x));
    proposal = x.value;
    planIndex = 0;
    consents.clear();
    message = null;
    draw();
  }

  async function render(): Promise<void> {
    const r = await api.load();
    if (r.ok) {
      snapshot = r.value;
      lastJson = JSON.stringify(r.value);
      draw();
      return;
    }
    snapshot = null;
    lastJson = '';
    stopPlay();
    {
      if (r.error.code === 'eventflow.no_event') {
        const box = el('div', 'ef-empty');
        box.dataset.role = 'eventflow-empty';
        box.append(
          el('h2', undefined, __('Leitstand')),
          el('p', undefined, __('Noch keine Veranstaltung. Lege eine in der Tabelle „Veranstaltung“ an oder lade das Beispiel (synthetische Personen, Probelauf mit simulierter Uhr).')),
        );
        const demo = button(__('Beispiel Hochzeit laden'), 'primary', () => run(api.demo()));
        demo.dataset.role = 'eventflow-demo';
        box.append(demo);
        root.replaceChildren(box);
        return;
      }
      root.replaceChildren(el('p', 'notice warn', r.error.message));
    }
  }

  function draw(): void {
    const s = snapshot;
    if (!s) return;
    const title = new Map(s.items.map((i) => [i.id, i.title]));
    const resName = new Map(s.resources.map((x) => [x.id, x.name]));
    const wrap = el('div', `eventflow ef-${mode}`);
    wrap.dataset.role = 'eventflow';
    wrap.dataset.mode = mode;
    wrap.append(header(s), ...(message ? [notice(message)] : []));
    if (mode === 'crew') wrap.append(crewView(s, title, resName));
    else {
      wrap.append(alertsView(s.alerts, title), decisionBar(s, title, resName));
      wrap.append(mode === 'plan' ? timeline(s, title) : liveBoard(s));
      wrap.append(programList(s, resName), requestForm(s), instructionsView(s, title, resName));
    }
    root.replaceChildren(wrap);
  }

  function notice(m: { kind: 'ok' | 'warn'; text: string }): HTMLElement {
    const p = el('p', `notice ${m.kind === 'ok' ? 'ok' : 'warn'}`, m.text);
    p.dataset.role = 'eventflow-message';
    p.setAttribute('role', m.kind === 'warn' ? 'alert' : 'status');
    return p;
  }

  function header(s: EventflowSnapshot): HTMLElement {
    const h = el('div', 'ef-head');
    const info = el('div', 'ef-title');
    info.append(el('h2', undefined, s.event.name || __('Veranstaltung')));
    const meta = el('p', 'muted');
    meta.dataset.role = 'eventflow-meta';
    meta.textContent = __('Jetzt {zeit} · Revision {rev} · Ende {ende}', { zeit: t(s.event.now), rev: s.event.revision, ende: t(s.event.end) }) + (s.event.simulated ? ` · ${__('Probelauf (simulierte Uhr)')}` : '');
    info.append(meta);
    const modes = el('div', 'ef-modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', __('Ansicht'));
    for (const [m, label] of [['plan', __('Plan')], ['live', __('Live')], ['crew', __('Mitwirkende')]] as const) {
      const b = button(label, `ghost small${mode === m ? ' active' : ''}`, () => {
        mode = m;
        draw();
      });
      b.dataset.mode = m;
      b.setAttribute('aria-pressed', String(mode === m));
      modes.append(b);
    }
    h.append(info, clockBar(s), modes);
    return h;
  }

  function clockBar(s: EventflowSnapshot): HTMLElement {
    const bar = el('div', 'ef-clock');
    bar.dataset.role = 'eventflow-clock';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', __('Uhr'));
    const set = (m: number | null) => run(api.clock(m), undefined, true);
    if (!s.event.simulated) {
      const b = button(__('Probelauf'), 'ghost small', () => set(Math.max(0, Math.min(1439, s.event.now))), __('Probelauf mit simulierter Uhr ab jetzt'));
      b.dataset.role = 'eventflow-sim';
      bar.append(b);
      return bar;
    }
    for (const m of [1, 5, 15]) {
      const b = button(`+${m}`, 'ghost small', () => set(Math.min(1439, s.event.now + m)), __('Uhr um {min} Min. vorstellen', { min: m }));
      b.dataset.role = `eventflow-clock-${m}`;
      bar.append(b);
    }
    const play = button(playTimer === null ? __('▶ Abspielen') : __('⏸ Pause'), 'ghost small', () => {
      if (playTimer !== null) {
        stopPlay();
        draw();
        return;
      }
      // 1 Minute je 2 Sekunden; endet mit dem Leitstand
      playTimer = window.setInterval(() => {
        if (!alive() || !snapshot) return stopPlay();
        if (busy || dragging) return;
        if (snapshot.event.now >= 1439) return stopPlay();
        void set(snapshot.event.now + 1);
      }, 2000);
      draw();
    });
    play.dataset.role = 'eventflow-play';
    play.setAttribute('aria-pressed', String(playTimer !== null));
    const real = button(__('Echte Uhr'), 'ghost small', () => {
      stopPlay();
      return set(null);
    }, __('Probelauf beenden, echte Uhr verwenden'));
    bar.append(play, real);
    return bar;
  }

  /** Countdown: läuft (noch/über Plan) oder beginnt bald (in/überfällig). */
  function countdown(i: EventflowItemView, now: number): { text: string; late: boolean } | null {
    if (i.state === 'active') {
      const d = (i.forecastEnd ?? (i.actualStart ?? 0) + i.minutes) - now;
      return d >= 0 ? { text: __('noch {min} Min.', { min: d }), late: false } : { text: __('{min} Min. über Plan', { min: -d }), late: true };
    }
    if (i.state === 'planned' && i.start !== null) {
      const d = i.start - now;
      if (d < 0) return { text: __('überfällig seit {min} Min.', { min: -d }), late: true };
      if (d <= 120) return { text: __('in {min} Min.', { min: d }), late: false };
    }
    return null;
  }

  function countdownEl(i: EventflowItemView, now: number): HTMLElement[] {
    const c = countdown(i, now);
    if (!c) return [];
    const x = el('span', `ef-countdown${c.late ? ' ef-late' : ''}`, c.text);
    x.dataset.role = 'eventflow-countdown';
    return [x];
  }

  function alertText(a: EventflowAlert, title: Map<string, string>): string {
    const name = title.get(a.ids[0] ?? '') ?? a.message;
    switch (a.kind) {
      case 'conflict':
        return a.message;
      case 'missed_fixed':
        return __('Fester Beginn verpasst: {punkt}', { punkt: name });
      case 'late_start':
        return __('Hätte schon beginnen sollen: {punkt}', { punkt: name });
      case 'pending_request':
        return __('Anfrage wartet auf einen Vorschlag: {punkt}', { punkt: name });
      case 'unscheduled':
        return __('Ohne Beginn: {punkt}', { punkt: name });
      case 'unacknowledged':
        return __('Anweisung nicht bestätigt: {punkt}', { punkt: a.message });
    }
  }

  function alertsView(alerts: EventflowAlert[], title: Map<string, string>): HTMLElement {
    const box = el('section', 'ef-card ef-alerts');
    box.dataset.role = 'eventflow-alerts';
    box.append(el('h3', undefined, __('Lage')));
    if (!alerts.length) {
      box.append(el('p', 'muted', __('Plan hält. Keine Warnungen.')));
      return box;
    }
    const ul = el('ul', 'ef-list');
    for (const a of alerts) {
      const li = el('li', `ef-alert ef-${a.kind}`, alertText(a, title));
      li.dataset.kind = a.kind;
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  function reasonText(r: Reason, title: Map<string, string>, resName: Map<string, string>): string {
    switch (r.kind) {
      case 'pred':
        return r.lag ? __('nach „{punkt}“ + {min} Min. Übergang', { punkt: title.get(r.id) ?? r.id, min: r.lag }) : __('nach „{punkt}“', { punkt: title.get(r.id) ?? r.id });
      case 'resource':
        return __('{wer} ist in „{punkt}“', { wer: resName.get(r.resource) ?? r.resource, punkt: title.get(r.id) ?? r.id });
      case 'travel':
        return __('{wer}: {min} Min. Weg von „{punkt}“', { wer: resName.get(r.resource) ?? r.resource, min: r.minutes, punkt: title.get(r.id) ?? r.id });
      case 'now':
        return __('frühestens jetzt');
      case 'fixed':
        return __('feste Zeit');
      case 'earliest':
        return __('frühester Beginn');
      case 'frozen':
        return __('läuft oder erledigt');
      case 'published':
        return __('veröffentlichte Zeit');
    }
  }

  function conflictText(c: Conflict, title: Map<string, string>): string {
    const name = title.get(c.id ?? '') ?? '';
    const chain = c.chain.map((x) => title.get(x) ?? x).join(' → ');
    switch (c.code) {
      case 'fixed_late':
        return __('{punkt} ist fest um {soll}, frühestens möglich {ist}. Kette: {kette}', { punkt: name, soll: t(c.required), ist: t(c.earliest), kette: chain });
      case 'missed_fixed':
        return __('Fester Beginn von {punkt} ({soll}) ist schon vorbei', { punkt: name, soll: t(c.required) });
      case 'deadline':
        return __('{punkt} endet nicht vor dem Veranstaltungsende oder seiner Frist', { punkt: name });
      case 'cycle':
        return __('Reihenfolge im Kreis: {kette}', { kette: chain });
      case 'missing_path':
        return __('Kein Weg zwischen den Orten für {punkt}', { punkt: name });
      case 'unknown_ref':
        return __('Unbekannte Ressource oder Programmpunkt bei {punkt}', { punkt: name });
      case 'capacity':
        return __('Nicht genug Zeit oder Personen für alle Pflichtpunkte');
    }
  }

  function decisionBar(s: EventflowSnapshot, title: Map<string, string>, resName: Map<string, string>): HTMLElement {
    const box = el('section', 'ef-card ef-decision');
    box.dataset.role = 'eventflow-decision';
    box.append(el('h3', undefined, __('Entscheidung')));
    if (s.stored.length) box.append(storedList(s));
    const requests = s.items.filter((i) => i.state === 'requested');
    if (requests.length) {
      const fs = el('fieldset', 'ef-include');
      fs.append(el('legend', undefined, __('Anfragen aufnehmen')));
      for (const q of requests) {
        const lab = el('label', 'ef-check');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = include.has(q.id) || !proposal;
        if (cb.checked) include.add(q.id);
        cb.dataset.role = 'eventflow-include';
        cb.addEventListener('change', () => (cb.checked ? include.add(q.id) : include.delete(q.id)));
        lab.append(cb, document.createTextNode(` ${q.title} (${q.minutes} ${__('Min.')})`));
        fs.append(lab);
      }
      box.append(fs);
    }
    if (pins.size) {
      const chips = el('div', 'ef-pins');
      chips.dataset.role = 'eventflow-pins';
      chips.append(el('span', 'muted', __('Wünsche:')));
      for (const [id, m] of pins) {
        const name = title.get(id) ?? id;
        const b = button(`${__('{punkt} nicht vor {zeit}', { punkt: name, zeit: t(m) })} ×`, 'ghost small ef-pin', async () => {
          pins.delete(id);
          if (proposal) await compute();
          else draw();
        }, __('Wunsch entfernen: {punkt}', { punkt: name }));
        chips.append(b);
      }
      box.append(chips);
    }
    const calc = button(__('Vorschlag berechnen'), 'primary', () => compute());
    calc.dataset.role = 'eventflow-propose';
    box.append(calc);
    if (!proposal) return box;
    const p = proposal;
    if (p.status === 'infeasible' || p.status === 'unknown') {
      const blk = el('div', 'ef-blocker');
      blk.dataset.role = 'eventflow-blocker';
      blk.setAttribute('role', 'alert');
      blk.append(el('strong', undefined, p.status === 'unknown' ? __('Kein Plan im Zeitbudget gefunden. Bitte erneut versuchen oder Anfragen weglassen.') : __('Kein zulässiger Plan')));
      const ul = el('ul', 'ef-list');
      for (const c of p.conflicts) ul.append(el('li', undefined, conflictText(c, title)));
      blk.append(ul, el('p', 'muted', __('Feste Zeiten verschiebt der Leitstand nie. Entscheide: Punkt kürzen, optional machen, absagen oder feste Zeit im Datensatz ändern.')));
      const drop = button(pins.size ? __('Verwerfen (Wünsche löschen)') : __('Verwerfen'), 'ghost', () => {
        proposal = null;
        message = null;
        pins.clear();
        draw();
      });
      box.append(blk, drop);
      return box;
    }
    if (p.plans.length > 1) {
      const alts = el('div', 'ef-modes');
      p.plans.forEach((_, i) => {
        const b = button(__('Alternative {n}', { n: i + 1 }), `ghost small${i === planIndex ? ' active' : ''}`, () => {
          planIndex = i;
          consents.clear();
          draw();
        });
        b.setAttribute('aria-pressed', String(i === planIndex));
        alts.append(b);
      });
      box.append(alts);
    }
    const plan = p.plans[planIndex]!;
    box.append(el('p', 'muted', p.optimal ? __('Bester Plan nach Rangfolge: nichts entfällt, wenig kürzen, wenig verschieben.') : __('Zulässiger Plan; das Zeitbudget reichte nicht für den Nachweis des besten.')));
    const changes = plan.comparison.changes.filter((c) => c.kind !== 'unchanged');
    const tbl = el('table', 'ef-table');
    tbl.dataset.role = 'eventflow-changes';
    const head = el('tr');
    for (const h of [__('Programmpunkt'), __('Vorher'), __('Nachher'), __('Δ Min.'), __('Grund')]) head.append(el('th', undefined, h));
    tbl.append(head);
    for (const c of changes) {
      const tr = el('tr', `ef-change ef-${c.kind}`);
      tr.dataset.itemId = c.id;
      tr.append(
        el('td', undefined, c.title),
        el('td', undefined, t(c.from)),
        el('td', 'ef-to', c.kind === 'dropped' ? __('entfällt') : t(c.to)),
        el('td', undefined, c.kind === 'kept_fixed' ? __('fest') : c.from === null ? __('neu') : signed(c.delta)),
        el('td', 'muted', c.kind === 'kept_fixed' ? __('feste Zeit') : reasonText(c.reason, title, resName)),
      );
      tbl.append(tr);
    }
    box.append(tbl);
    if (plan.comparison.fixed.length) {
      const ul = el('ul', 'ef-list ef-slack');
      ul.dataset.role = 'eventflow-slack';
      for (const f of plan.comparison.fixed) ul.append(el('li', undefined, __('{punkt} {zeit}: Puffer {min} Min.', { punkt: f.title, zeit: t(f.start), min: f.slack })));
      box.append(ul);
    }
    const needs = plan.comparison.changes.filter((c) => c.needsConsent);
    for (const c of needs) {
      const lab = el('label', 'ef-check');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = consents.has(c.id);
      cb.addEventListener('change', () => (cb.checked ? consents.add(c.id) : consents.delete(c.id)));
      lab.append(cb, document.createTextNode(` ${c.kind === 'dropped' ? __('Zustimmung: {punkt} entfällt', { punkt: c.title }) : __('Zustimmung: {punkt} um {min} Min. gekürzt', { punkt: c.title, min: c.shortenedBy })}`));
      box.append(lab);
    }
    const n = plan.instructions.length;
    box.append(el('p', 'muted', __('Freigabe schreibt Revision {rev} und {n} Anweisungen.', { rev: p.baseRevision + 1, n })));
    const row = el('div', 'ef-actions');
    const go = button(__('Freigeben'), 'primary', () => run(api.approve(p, plan, [...consents]), __('Revision {rev} freigegeben.', { rev: p.baseRevision + 1 })));
    go.dataset.role = 'eventflow-approve';
    const drop = button(__('Verwerfen'), 'ghost', () => {
      proposal = null;
      message = null;
      pins.clear();
      draw();
    });
    const save = button(__('Zur Freigabe ablegen'), 'ghost', () => run(api.save(p, plan).then((r) => { if (r.ok) pins.clear(); return r; }), __('Vorschlag abgelegt. Er lässt sich auf jedem verbundenen Gerät unter „Abgelegte Vorschläge“ freigeben.')), __('Vorschlag ablegen, damit ein anderes Gerät ihn freigeben kann'));
    save.dataset.role = 'eventflow-save';
    row.append(go, save, drop);
    box.append(row);
    return box;
  }

  /** Abgelegte Vorschläge (von diesem oder einem anderen Gerät): Änderungen, Zustimmungen, Freigeben oder Verwerfen. */
  function storedList(s: EventflowSnapshot): HTMLElement {
    const wrap = el('div', 'ef-stored-list');
    wrap.append(el('h4', undefined, __('Abgelegte Vorschläge')));
    for (const x of s.stored) wrap.append(storedCard(x));
    return wrap;
  }

  function storedCard(x: EventflowStoredProposal): HTMLElement {
    const c = el('div', `ef-stored${x.stale ? ' ef-stale' : ''}`);
    c.dataset.role = 'eventflow-stored';
    c.dataset.stale = x.stale ?? '';
    const head = el('div', 'ef-item-line');
    head.append(el('strong', undefined, x.title));
    const STALE: Record<NonNullable<EventflowStoredProposal['stale']>, string> = {
      revision: __('veraltet: inzwischen neue Revision'),
      facts: __('veraltet: neue Meldung seit dem Ablegen'),
      expired: __('abgelaufen'),
      broken: __('unlesbar'),
    };
    head.append(el('span', `ef-badge${x.stale ? ' ef-badge-stale' : ''}`, x.stale ? STALE[x.stale] : __('gültig bis {zeit}', { zeit: t(x.expires) })));
    c.append(head);
    const ul = el('ul', 'ef-list ef-stored-changes');
    for (const ch of x.changes) ul.append(el('li', undefined, `${ch.title}: ${ch.from === null ? __('neu') : t(ch.from)} → ${ch.to === null ? __('entfällt') : t(ch.to)}`));
    if (!x.changes.length) ul.append(el('li', 'muted', __('Keine Änderung der Zeiten')));
    c.append(ul);
    const agreed = new Set<string>();
    for (const ch of x.changes.filter((y) => y.needsConsent)) {
      const lab = el('label', 'ef-check');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.addEventListener('change', () => (cb.checked ? agreed.add(ch.id) : agreed.delete(ch.id)));
      lab.append(cb, document.createTextNode(` ${ch.to === null ? __('Zustimmung: {punkt} entfällt', { punkt: ch.title }) : __('Zustimmung: {punkt} um {min} Min. gekürzt', { punkt: ch.title, min: ch.shortenedBy })}`));
      c.append(lab);
    }
    const row = el('div', 'ef-actions');
    const go = button(__('Freigeben'), 'primary', () => run(api.approveStored(x.id, [...agreed]), __('Revision {rev} freigegeben.', { rev: x.baseRevision + 1 })), __('Abgelegten Vorschlag freigeben: {titel}', { titel: x.title }));
    go.dataset.role = 'eventflow-stored-approve';
    go.disabled = !!x.stale;
    const drop = button(__('Verwerfen'), 'ghost small', () => run(api.discardStored(x.id), undefined, true), __('Abgelegten Vorschlag verwerfen: {titel}', { titel: x.title }));
    drop.dataset.role = 'eventflow-stored-discard';
    row.append(go, drop);
    if (x.stale) row.append(el('span', 'muted', __('Bitte neu berechnen.')));
    c.append(row);
    return c;
  }

  function span(s: EventflowSnapshot): { from: number; to: number } {
    const starts = s.items.map((i) => i.actualStart ?? i.start).filter((x): x is number => x !== null);
    const from = Math.floor(Math.min(s.event.now, ...starts) / 60) * 60;
    const to = Math.max(s.event.end, ...s.items.map((i) => i.end ?? 0));
    return { from, to: Math.max(to, from + 60) };
  }

  const movable = (i: EventflowItemView) => !i.fixed && (i.state === 'planned' || i.state === 'hold');

  /** Wunsch „nicht vor“ setzen und den Vorschlag sofort neu rechnen (Was-wäre-wenn). */
  async function pin(id: string, minute: number): Promise<void> {
    const i = snapshot?.items.find((x) => x.id === id);
    if (!i || !movable(i)) return;
    const base = i.start ?? 0;
    if (minute <= base) pins.delete(id);
    else pins.set(id, minute);
    selected = id;
    await compute();
  }

  function timeline(s: EventflowSnapshot, title: Map<string, string>): HTMLElement {
    const box = el('section', 'ef-card ef-timeline');
    box.dataset.role = 'eventflow-timeline';
    box.append(el('h3', undefined, __('Zeitleiste nach Ressource')));
    box.append(el('p', 'muted ef-hint', __('Balken antippen für Details. Offene Punkte nach rechts ziehen (oder Pfeiltasten) = Wunsch „nicht vor“; der Vorschlag rechnet sofort.')));
    const { from, to } = span(s);
    const pct = (m: number) => `${(((m - from) / (to - from)) * 100).toFixed(2)}%`;
    const proposed = proposal?.plans[planIndex]?.slots ?? null;
    const grid = el('div', 'ef-grid');
    for (const r of s.resources) {
      const row = el('div', 'ef-row');
      row.append(el('span', 'ef-row-label', r.name));
      const lane = el('div', 'ef-lane');
      for (const i of s.items.filter((x) => x.resources.includes(r.id) && x.state !== 'cancelled')) {
        const slot = proposed?.[i.id];
        const start = slot ? (slot.present ? slot.start : null) : (i.actualStart ?? i.start);
        if (start === null) continue;
        const end = slot ? slot.end : i.state === 'done' ? (i.actualEnd ?? start + i.minutes) : i.state === 'active' ? Math.max(i.forecastEnd ?? start + i.minutes, s.event.now) : start + i.minutes;
        const can = movable(i);
        const bar = el('button', `ef-bar ef-${i.state}${i.fixed ? ' ef-fixed' : ''}${slot && slot.start !== i.start ? ' ef-moved' : ''}${selected === i.id ? ' ef-selected' : ''}${can ? ' ef-movable' : ''}${pins.has(i.id) ? ' ef-pinned' : ''}`);
        bar.type = 'button';
        bar.dataset.itemId = i.id;
        bar.style.left = pct(start);
        bar.style.width = pct(from + Math.max(1, end - start));
        bar.textContent = i.title;
        const label = `${title.get(i.id)} ${t(start)}–${t(end)}`;
        bar.title = label;
        bar.setAttribute('aria-label', can ? __('{text}. Pfeil rechts oder links verschiebt den Wunsch um 5 Min.', { text: label }) : label);
        bar.setAttribute('aria-pressed', String(selected === i.id));
        bar.addEventListener('click', (e) => {
          if (bar.dataset.dragged) {
            delete bar.dataset.dragged;
            e.preventDefault();
            return;
          }
          selected = selected === i.id ? null : i.id;
          draw();
        });
        if (can) {
          bar.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            const cur = pins.get(i.id) ?? start;
            void pin(i.id, cur + (e.key === 'ArrowRight' ? 5 : -5)).then(() => (root.querySelector(`.ef-bar[data-item-id="${i.id}"]`) as HTMLElement | null)?.focus());
          });
          let x0 = 0;
          let width = 1;
          let delta = 0;
          bar.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            x0 = e.clientX;
            width = lane.getBoundingClientRect().width || 1;
            delta = 0;
            dragging = true;
            bar.setPointerCapture(e.pointerId);
          });
          bar.addEventListener('pointermove', (e) => {
            if (!dragging || !bar.hasPointerCapture(e.pointerId)) return;
            const minutes = Math.max(0, Math.round((((e.clientX - x0) / width) * (to - from)) / 5) * 5);
            if (minutes === delta) return;
            delta = minutes;
            bar.style.transform = `translateX(${((delta / (to - from)) * width).toFixed(1)}px)`;
            bar.textContent = delta ? `${i.title} → ${t(start + delta)}` : i.title;
          });
          const done = (e: PointerEvent) => {
            if (!dragging) return;
            dragging = false;
            if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
            if (delta >= 5) {
              bar.dataset.dragged = '1';
              void pin(i.id, start + delta);
            }
          };
          bar.addEventListener('pointerup', done);
          bar.addEventListener('pointercancel', (e) => {
            dragging = false;
            if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
            draw();
          });
        }
        lane.append(bar);
      }
      const now = el('span', 'ef-now');
      now.style.left = pct(s.event.now);
      now.setAttribute('aria-hidden', 'true');
      lane.append(now);
      row.append(lane);
      grid.append(row);
    }
    box.append(grid, el('p', 'muted', `${t(from)} – ${t(to)}${proposed ? ` · ${__('zeigt den Vorschlag')}` : ''}`));
    const focus = s.items.find((i) => i.id === selected);
    if (focus) box.append(focusCard(s, focus));
    return box;
  }

  /** Details zum angetippten Balken: Zeiten, Countdown, Wunsch „nicht vor“ mit Stufen, Aktionen. */
  function focusCard(s: EventflowSnapshot, i: EventflowItemView): HTMLElement {
    const c = el('div', 'ef-focus');
    c.dataset.role = 'eventflow-focus';
    const head = el('div', 'ef-item-line');
    head.append(el('strong', undefined, i.title), el('span', 'ef-badge', STATE[i.state]), ...(i.fixed ? [el('span', 'ef-badge ef-badge-fixed', __('fest'))] : []), ...countdownEl(i, s.event.now));
    const close = button('×', 'ghost small', () => {
      selected = null;
      draw();
    }, __('Details schließen'));
    head.append(close);
    c.append(head, el('p', 'muted', `${t(i.actualStart ?? i.start)} · ${i.minutes} ${__('Min.')}${i.zone ? ` · ${i.zone}` : ''}`));
    if (movable(i)) {
      const want = pins.get(i.id) ?? null;
      const row = el('div', 'ef-actions');
      row.dataset.role = 'eventflow-pin';
      row.append(el('span', undefined, want === null ? __('Wunsch: wie geplant') : __('Wunsch: nicht vor {zeit}', { zeit: t(want) })));
      const base = want ?? i.start ?? 0;
      const minus = button('−5', 'ghost small', () => pin(i.id, base - 5), __('Wunsch 5 Min. früher: {punkt}', { punkt: i.title }));
      minus.disabled = want === null;
      const plus = button('+5', 'ghost small', () => pin(i.id, base + 5), __('Wunsch 5 Min. später: {punkt}', { punkt: i.title }));
      plus.dataset.role = 'eventflow-pin-plus';
      const plus15 = button('+15', 'ghost small', () => pin(i.id, base + 15), __('Wunsch 15 Min. später: {punkt}', { punkt: i.title }));
      row.append(minus, plus, plus15);
      if (want !== null)
        row.append(
          button(__('Wunsch entfernen'), 'ghost small', async () => {
            pins.delete(i.id);
            await compute();
          }),
        );
      c.append(row);
    }
    c.append(itemButtons(i));
    return c;
  }

  function liveBoard(s: EventflowSnapshot): HTMLElement {
    const box = el('section', 'ef-card ef-board');
    box.dataset.role = 'eventflow-live';
    const running = s.items.filter((i) => i.state === 'active');
    const next = s.items.filter((i) => i.state === 'planned' && i.start !== null).slice(0, 3);
    box.append(el('h3', undefined, __('Läuft')));
    if (!running.length) box.append(el('p', 'muted', __('Gerade läuft nichts.')));
    for (const i of running) {
      const end = i.forecastEnd ?? (i.actualStart ?? 0) + i.minutes;
      const p = el('p', 'ef-big', `${i.title} · ${__('bis {zeit}', { zeit: t(end) })} `);
      p.append(...countdownEl(i, s.event.now));
      box.append(p);
    }
    box.append(el('h3', undefined, __('Als Nächstes')));
    for (const i of next) {
      const p = el('p', 'ef-next', `${t(i.start)} ${i.title}${i.fixed ? ` · ${__('fest')}` : ''} `);
      p.append(...countdownEl(i, s.event.now));
      box.append(p);
    }
    return box;
  }

  function itemButtons(i: EventflowItemView, big = false): HTMLElement {
    const row = el('div', `ef-actions${big ? ' ef-big-actions' : ''}`);
    const cls = big ? 'primary' : 'ghost small';
    const act = (kind: EventflowActInput['kind'], label: string, extra: Partial<EventflowActInput> = {}, aria?: string) => {
      const b = button(label, cls, () => run(api.act({ kind, itemId: i.id, ...extra }), undefined, false), aria ?? `${label}: ${i.title}`);
      b.dataset.act = kind + (extra.minutes ? String(extra.minutes) : '');
      row.append(b);
    };
    if (i.state === 'planned' && i.ready) act('start', __('Start'));
    if (i.state === 'active') {
      for (const m of [5, 15, 30]) act('extend', `+${m}`, { minutes: m }, __('{punkt} um {min} Min. verlängern', { punkt: i.title, min: m }));
      const rest = el('input');
      rest.type = 'number';
      rest.min = '0';
      rest.max = '600';
      rest.inputMode = 'numeric';
      rest.className = 'ef-rest';
      rest.placeholder = __('Rest');
      rest.setAttribute('aria-label', __('Restzeit in Minuten für {punkt}', { punkt: i.title }));
      rest.dataset.role = 'eventflow-rest';
      const send = button(__('Rest melden'), cls, () => run(api.act({ kind: 'forecast', itemId: i.id, minutes: Number(rest.value) })), __('Restzeit melden: {punkt}', { punkt: i.title }));
      send.dataset.act = 'forecast';
      row.append(rest, send);
      act('complete', __('Fertig'));
    }
    if (!big && i.state === 'planned') act('hold', __('Anhalten'), { reason: __('Im Leitstand angehalten') });
    if (!big && i.state === 'hold') act('resume', __('Fortsetzen'));
    if (!big && (i.state === 'planned' || i.state === 'hold' || i.state === 'requested')) {
      const b = button(__('Absagen'), 'ghost small danger', async () => {
        if (await confirmBox(__('„{punkt}“ absagen?', { punkt: i.title }), __('Der Programmpunkt entfällt. Nachfolger sind danach nicht mehr an ihn gebunden.'), __('Absagen'))) await run(api.act({ kind: 'cancel', itemId: i.id, consent: true }));
      }, __('Absagen: {punkt}', { punkt: i.title }));
      row.append(b);
    }
    return row;
  }

  function programList(s: EventflowSnapshot, resName: Map<string, string>): HTMLElement {
    const box = el('section', 'ef-card ef-program');
    box.dataset.role = 'eventflow-program';
    box.append(el('h3', undefined, __('Programm')));
    const ul = el('ul', 'ef-list');
    for (const i of s.items) {
      const li = el('li', `ef-item ef-${i.state}`);
      li.dataset.itemId = i.id;
      li.dataset.state = i.state;
      const time = i.state === 'active' || i.state === 'done' ? `${t(i.actualStart)}–${t(i.state === 'done' ? i.actualEnd : (i.forecastEnd ?? (i.actualStart ?? 0) + i.minutes))}` : `${t(i.start)}`;
      const line = el('div', 'ef-item-line');
      line.append(el('span', 'ef-time', time), el('strong', undefined, i.title), el('span', 'ef-badge', STATE[i.state]), ...(i.fixed ? [el('span', 'ef-badge ef-badge-fixed', __('fest'))] : []), ...countdownEl(i, s.event.now));
      const sub = el('div', 'muted ef-sub', `${i.minutes} ${__('Min.')} · ${i.resources.map((r) => resName.get(r) ?? '?').join(', ') || __('ohne Ressource')}${i.zone ? ` · ${i.zone}` : ''}${i.baseline !== null && i.start !== null && i.baseline !== i.start ? ` · ${__('Basis {zeit}', { zeit: t(i.baseline) })}` : ''}`);
      li.append(line, sub, itemButtons(i));
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  function requestForm(s: EventflowSnapshot): HTMLElement {
    const box = el('details', 'ef-card ef-request');
    box.dataset.role = 'eventflow-request';
    box.open = requestOpen;
    box.addEventListener('toggle', () => (requestOpen = box.open));
    box.append(el('summary', undefined, __('Programmpunkt anfragen')));
    const form = el('form', 'ef-form');
    const field = (label: string, input: HTMLElement) => {
      const l = el('label', 'ef-field');
      l.append(el('span', undefined, label), input);
      return l;
    };
    const name = el('input');
    name.required = true;
    name.maxLength = 200;
    name.dataset.role = 'eventflow-request-title';
    const minutes = el('input');
    minutes.type = 'number';
    minutes.min = '1';
    minutes.max = '600';
    minutes.value = '10';
    minutes.dataset.role = 'eventflow-request-minutes';
    const pick = (role: string) => {
      const sel = el('select');
      sel.dataset.role = role;
      sel.append(el('option', undefined, '–'));
      (sel.firstChild as HTMLOptionElement).value = '';
      for (const i of s.items.filter((x) => x.state !== 'cancelled')) {
        const o = el('option', undefined, `${t(i.start)} ${i.title}`);
        o.value = i.id;
        sel.append(o);
      }
      return sel;
    };
    const after = pick('eventflow-request-after');
    const before = pick('eventflow-request-before');
    const who = el('fieldset', 'ef-include');
    who.append(el('legend', undefined, __('Wer ist beteiligt?')));
    const boxes = s.resources.map((r) => {
      const l = el('label', 'ef-check');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.value = r.id;
      l.append(cb, document.createTextNode(` ${r.name}`));
      who.append(l);
      return cb;
    });
    const place = el('input');
    place.maxLength = 200;
    place.dataset.role = 'eventflow-request-place';
    const known = el('datalist');
    known.id = 'ef-places';
    for (const z of [...new Set(s.items.map((i) => i.zone).filter((z): z is string => !!z))].sort()) {
      const o = el('option');
      o.value = z;
      known.append(o);
    }
    place.setAttribute('list', known.id);
    const optional = el('input');
    optional.type = 'checkbox';
    const optLabel = el('label', 'ef-check');
    optLabel.append(optional, document.createTextNode(` ${__('optional (darf entfallen)')}`));
    const send = el('button', 'primary', __('Anfrage senden'));
    send.type = 'submit';
    send.dataset.role = 'eventflow-request-send';
    form.append(field(__('Titel'), name), field(__('Dauer (Min.)'), minutes), field(__('Nach'), after), field(__('Vor'), before), field(__('Ort (optional)'), place), known, who, optLabel, send);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const input: EventflowRequestInput = {
        title: name.value,
        minutes: Number(minutes.value),
        resourceIds: boxes.filter((b) => b.checked).map((b) => b.value),
        afterIds: after.value ? [after.value] : [],
        beforeIds: before.value ? [before.value] : [],
        optional: optional.checked,
        ...(place.value.trim() ? { place: place.value.trim() } : {}),
      };
      void run(api.request(input), __('Anfrage gesendet. Sie wird erst mit einer Freigabe Teil des Plans.'));
    });
    box.append(form);
    return box;
  }

  function instructionsView(s: EventflowSnapshot, title: Map<string, string>, resName: Map<string, string>, only?: string): HTMLElement {
    const box = el('section', 'ef-card ef-instructions');
    box.dataset.role = 'eventflow-instructions';
    box.append(el('h3', undefined, __('Anweisungen')));
    const list = s.instructions.filter((i) => i.status !== 'superseded' && (!only || i.resource === only)).slice(0, 40);
    if (!list.length) box.append(el('p', 'muted', __('Keine Anweisungen.')));
    const ul = el('ul', 'ef-list');
    for (const i of list) {
      const li = el('li', `ef-instr ef-${i.status}`);
      li.dataset.status = i.status;
      const text = `${resName.get(i.resource ?? '') ?? '?'}: ${title.get(i.item ?? '') ?? i.title} ${t(i.from)} → ${i.to === null ? __('entfällt') : t(i.to)} (${__('Rev. {n}', { n: i.revision })})`;
      li.append(el('span', undefined, text));
      if (i.status === 'open') {
        const b = button(__('Bestätigen'), only ? 'primary' : 'ghost small', () => run(api.acknowledge(i.id), undefined, true), __('Anweisung bestätigen: {text}', { text }));
        b.dataset.role = 'eventflow-ack';
        li.append(b);
      } else li.append(el('span', 'ef-badge', __('bestätigt')));
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  function crewView(s: EventflowSnapshot, title: Map<string, string>, resName: Map<string, string>): HTMLElement {
    const box = el('div', 'ef-crew');
    box.dataset.role = 'eventflow-crew';
    if (!crewResource || !s.resources.some((r) => r.id === crewResource)) crewResource = s.resources[0]?.id ?? null;
    const sel = el('select');
    sel.setAttribute('aria-label', __('Ich bin'));
    sel.dataset.role = 'eventflow-crew-who';
    for (const r of s.resources) {
      const o = el('option', undefined, r.name);
      o.value = r.id;
      o.selected = r.id === crewResource;
      sel.append(o);
    }
    sel.addEventListener('change', () => {
      crewResource = sel.value;
      draw();
    });
    const who = el('label', 'ef-field');
    who.append(el('span', undefined, __('Ich bin')), sel);
    box.append(who);
    const mine = s.items.filter((i) => crewResource && i.resources.includes(crewResource) && i.state !== 'cancelled' && i.state !== 'done' && i.state !== 'requested');
    const current = mine.find((i) => i.state === 'active') ?? null;
    const next = mine.find((i) => i !== current && i.state === 'planned') ?? null;
    const card = (label: string, i: EventflowItemView | null) => {
      const c = el('section', 'ef-card ef-task');
      c.append(el('h3', undefined, label));
      if (!i) {
        c.append(el('p', 'muted', __('Nichts geplant.')));
        return c;
      }
      c.append(el('p', 'ef-big', i.title), el('p', 'muted', i.state === 'active' ? __('seit {zeit}, geplant bis {ende}', { zeit: t(i.actualStart), ende: t(i.forecastEnd ?? (i.actualStart ?? 0) + i.minutes) }) : __('Beginn {zeit}', { zeit: t(i.start) })));
      c.append(...countdownEl(i, s.event.now), itemButtons(i, true));
      return c;
    };
    box.append(card(__('Jetzt'), current), card(__('Als Nächstes'), next), instructionsView(s, title, resName, crewResource ?? undefined));
    return box;
  }

  await render();

  // Änderungen anderer Geräte oder Tabs (Sync) erscheinen von selbst: alle 10 s lokal nachsehen, nur bei Änderung neu zeichnen
  // und nie während einer Eingabe, eines Ziehens oder einer laufenden Aktion.
  const poll = window.setInterval(async () => {
    if (!alive()) {
      window.clearInterval(poll);
      stopPlay();
      return;
    }
    if (document.hidden || dragging || busy || requestOpen) return;
    const a = document.activeElement;
    if (a && root.contains(a) && a.matches('input, select, textarea')) return;
    const r = await api.load();
    if (!r.ok || !alive()) return;
    const j = JSON.stringify(r.value);
    if (j === lastJson) return;
    snapshot = r.value;
    lastJson = j;
    draw();
  }, 10_000);
}
