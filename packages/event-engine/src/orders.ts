/**
 * Arbeitsaufträge: Zustandsübergänge mit Wächtern (EVENTFLOW DOMAIN_MODEL). Rein – Speichern und Sperren macht der Dienst
 * in einer Schreibtransaktion, in der er diese Prüfungen mit den Live-Daten wiederholt.
 *
 * Geplant → (bereit, abgeleitet) → Aktiv → Erledigt. Angehalten nur aus Geplant; Absagen nur offener Arbeit mit Zustimmung.
 * Erledigt und Abgesagt sind endgültig. Prognosen beenden nie einen Auftrag.
 */
import type { Activity, OrderState } from './types.ts';

export type OrderError =
  | 'not_ready'
  | 'not_active'
  | 'terminal'
  | 'resource_busy'
  | 'too_early'
  | 'invalid_minutes'
  | 'consent_required'
  | 'not_pending'
  | 'end_before_start';

export type Transition<T> = { ok: true; value: T } | { ok: false; error: OrderError; detail?: string };

const ok = <T>(value: T): Transition<T> => ({ ok: true, value });
const no = (error: OrderError, detail?: string): Transition<never> => ({ ok: false, error, ...(detail ? { detail } : {}) });

/** Wie viele Minuten vor dem veröffentlichten Beginn ein Start erlaubt ist [ANNAHME]. */
export const START_WINDOW_MINUTES = 30;

/** Bereit = geplant, alle (nicht abgesagten) Vorgänger erledigt. */
export function isReady(a: Activity, all: readonly Activity[]): boolean {
  if (a.state !== 'planned') return false;
  const byId = new Map(all.map((x) => [x.id, x]));
  return a.after.every((p) => {
    const x = byId.get(p);
    return !x || x.state === 'cancelled' || x.state === 'done';
  });
}

export interface StartContext {
  now: number;
  all: readonly Activity[];
  capacity: ReadonlyMap<string, number>;
}

/** Start: bereit, Startfenster offen, Ressourcen frei (laufende Aufträge zählen). */
export function startOrder(a: Activity, ctx: StartContext): Transition<{ state: OrderState; actualStart: number }> {
  if (a.state === 'done' || a.state === 'cancelled') return no('terminal');
  if (a.state === 'active') return no('not_ready', 'läuft bereits');
  if (!isReady(a, ctx.all)) return no('not_ready');
  if (a.published != null && ctx.now < a.published - START_WINDOW_MINUTES) return no('too_early');
  for (const r of a.resources) {
    const cap = ctx.capacity.get(r) ?? 1;
    const using = ctx.all.filter((x) => x.id !== a.id && x.state === 'active' && x.resources.includes(r)).length;
    if (using >= cap) return no('resource_busy', r);
  }
  return ok({ state: 'active', actualStart: ctx.now });
}

export function completeOrder(a: Activity, now: number): Transition<{ state: OrderState; actualEnd: number }> {
  if (a.state !== 'active' || a.actualStart == null) return no('not_active');
  if (now < a.actualStart) return no('end_before_start');
  return ok({ state: 'done', actualEnd: now });
}

/** Restminuten melden: Prognose = jetzt + Rest. */
export function forecastOrder(a: Activity, remainingMinutes: number, now: number): Transition<{ forecastEnd: number }> {
  if (a.state !== 'active' || a.actualStart == null) return no('not_active');
  if (!Number.isInteger(remainingMinutes) || remainingMinutes < 0 || remainingMinutes > 24 * 60) return no('invalid_minutes');
  return ok({ forecastEnd: now + remainingMinutes });
}

/** Verlängern um +5/+15/+30: auf die letzte Prognose (mindestens jetzt) aufschlagen. */
export function extendOrder(a: Activity, addMinutes: number, now: number): Transition<{ forecastEnd: number }> {
  if (a.state !== 'active' || a.actualStart == null) return no('not_active');
  if (!Number.isInteger(addMinutes) || addMinutes <= 0 || addMinutes > 24 * 60) return no('invalid_minutes');
  const base = Math.max(a.forecastEnd ?? a.actualStart + a.minutes, now);
  return ok({ forecastEnd: base + addMinutes });
}

export function holdOrder(a: Activity): Transition<{ state: OrderState }> {
  if (a.state !== 'planned') return no('not_pending');
  return ok({ state: 'hold' });
}

export function resumeOrder(a: Activity): Transition<{ state: OrderState }> {
  if (a.state !== 'hold') return no('not_pending');
  return ok({ state: 'planned' });
}

/** Absagen offener Arbeit: braucht Zustimmung; liefert die Nachfolger zur Prüfung der Abhängigkeiten. */
export function cancelOrder(a: Activity, all: readonly Activity[], consent: boolean): Transition<{ state: OrderState; dependents: string[] }> {
  if (a.state === 'done' || a.state === 'cancelled') return no('terminal');
  if (a.state === 'active') return no('not_pending', 'laufende Arbeit wird nie abgebrochen');
  if (!consent) return no('consent_required');
  return ok({ state: 'cancelled', dependents: all.filter((x) => x.after.includes(a.id) && x.state !== 'cancelled').map((x) => x.id) });
}
