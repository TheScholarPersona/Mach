/**
 * Unabhängiger Prüfer: prüft einen Plan gegen alle harten Regeln, ohne Code des Planers zu nutzen.
 * Grundlage jeder Freigabe – auch für Pläne, die nicht vom Planer stammen (z. B. von Hand geändert).
 */
import type { Activity, Problem, Slot, Violation } from './types.ts';

export function validatePlan(problem: Problem, slots: Readonly<Record<string, Slot>>): Violation[] {
  const v: Violation[] = [];
  const include = new Set(problem.include ?? []);
  const inPlan = (a: Activity) => a.state !== 'cancelled' && (a.state !== 'requested' || include.has(a.id));
  const acts = problem.activities.filter(inPlan);
  const byId = new Map(acts.map((a) => [a.id, a]));
  const present = (id: string) => slots[id]?.present === true;

  for (const a of acts) {
    const s = slots[a.id];
    if (!s) {
      v.push({ code: 'missing', ids: [a.id], message: `${a.id}: kein Eintrag im Plan` });
      continue;
    }
    const mandatory = !a.optional || a.state === 'requested';
    if (!s.present) {
      if (mandatory) v.push({ code: 'dropped_mandatory', ids: [a.id], message: `${a.id}: Pflichtpunkt fehlt` });
      if (a.state === 'active' || a.state === 'done') v.push({ code: 'dropped_started', ids: [a.id], message: `${a.id}: begonnener Punkt fehlt` });
      continue;
    }
    if (a.state === 'done') {
      if (s.start !== a.actualStart || s.end !== a.actualEnd) v.push({ code: 'actual_changed', ids: [a.id], message: `${a.id}: Ist-Zeiten verändert` });
      continue;
    }
    if (a.state === 'active') {
      if (s.start !== a.actualStart) v.push({ code: 'actual_changed', ids: [a.id], message: `${a.id}: Ist-Beginn verändert` });
      const forecast = Math.max(a.forecastEnd ?? (a.actualStart ?? 0) + a.minutes, problem.now);
      if (s.end < forecast) v.push({ code: 'forecast_cut', ids: [a.id], message: `${a.id}: endet vor der Prognose` });
      continue;
    }
    const dur = s.end - s.start;
    const min = a.minMinutes ?? a.minutes;
    if (dur > a.minutes || dur < min || dur < 1) v.push({ code: 'duration', ids: [a.id], message: `${a.id}: Dauer ${dur} außerhalb ${min}–${a.minutes}` });
    if (s.start < problem.now) v.push({ code: 'backdated', ids: [a.id], message: `${a.id}: beginnt vor jetzt` });
    if (a.earliest != null && s.start < a.earliest) v.push({ code: 'earliest', ids: [a.id], message: `${a.id}: vor dem frühesten Beginn` });
    if (a.fixed && a.published != null && s.start !== a.published) v.push({ code: 'fixed', ids: [a.id], message: `${a.id}: fester Beginn verändert` });
    if (!problem.allowEarlier && a.published != null && s.start < a.published) v.push({ code: 'earlier', ids: [a.id], message: `${a.id}: früher als angewiesen` });
    if (s.end > problem.horizon) v.push({ code: 'horizon', ids: [a.id], message: `${a.id}: endet nach dem Veranstaltungsende` });
    if (a.latestEnd != null && s.end > a.latestEnd) v.push({ code: 'latest_end', ids: [a.id], message: `${a.id}: endet nach dem spätesten Ende` });
  }
  // Vorgänger
  for (const a of acts) {
    if (!present(a.id)) continue;
    for (const p of a.after) {
      if (!byId.has(p)) continue;
      if (!present(p)) {
        v.push({ code: 'pred_absent', ids: [p, a.id], message: `${a.id}: Vorgänger ${p} fehlt` });
        continue;
      }
      if (a.state === 'active' || a.state === 'done') continue;
      if (slots[p]!.end + (a.lag ?? 0) > slots[a.id]!.start) v.push({ code: 'precedence', ids: [p, a.id], message: `${a.id}: beginnt vor Ende von ${p} (+${a.lag ?? 0})` });
    }
  }
  // Kapazität und Wegzeiten
  const travel = new Map((problem.transfers ?? []).map((t) => [`${t.from}|${t.to}`, t.minutes]));
  const way = (x: string | null | undefined, y: string | null | undefined) => (!x || !y || x === y ? 0 : (travel.get(`${x}|${y}`) ?? travel.get(`${y}|${x}`) ?? null));
  for (const r of problem.resources) {
    const users = acts.filter((a) => present(a.id) && a.resources.includes(r.id)).map((a) => ({ a, s: slots[a.id]! }));
    const events = users.flatMap(({ s }) => [[s.start, 1], [s.end, -1]] as [number, number][]);
    events.sort((x, y) => x[0] - y[0] || x[1] - y[1]); // Ende vor Beginn: halboffene Intervalle
    let load = 0;
    for (const [, d] of events) {
      load += d;
      if (load > Math.max(1, r.capacity)) {
        v.push({ code: 'capacity', ids: users.map((u) => u.a.id), message: `${r.id}: mehr als ${r.capacity} gleichzeitig` });
        break;
      }
    }
    if (r.capacity <= 1) {
      const seq = [...users].sort((x, y) => x.s.start - y.s.start);
      for (let i = 1; i < seq.length; i++) {
        const prev = seq[i - 1]!;
        const cur = seq[i]!;
        const t = way(prev.a.zone, cur.a.zone);
        if (t === null) v.push({ code: 'missing_path', ids: [prev.a.id, cur.a.id], message: `${r.id}: kein Weg von ${prev.a.zone} nach ${cur.a.zone}` });
        else if (prev.s.end + t > cur.s.start) v.push({ code: 'travel', ids: [prev.a.id, cur.a.id], message: `${r.id}: ${t} Min. Weg fehlen` });
      }
    }
  }
  return v;
}
