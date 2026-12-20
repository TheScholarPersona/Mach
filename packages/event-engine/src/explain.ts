/**
 * Erklärungen und Anweisungen: Vergleich Plan ↔ veröffentlichter Stand, Puffer vor festen Punkten,
 * eine Anweisung je Empfänger, Programmpunkt und Revision (EVENTFLOW RESOURCE_MANAGEMENT „Staff response“).
 * Liefert strukturierte Daten; Texte und Übersetzung macht die Oberfläche.
 */
import type { Activity, Problem, Reason, Schedule } from './types.ts';

export type ChangeKind = 'moved' | 'added' | 'dropped' | 'shortened' | 'kept_fixed' | 'unchanged';

export interface Change {
  id: string;
  title: string;
  kind: ChangeKind;
  from: number | null;
  to: number | null;
  /** Verschiebung in Minuten (positiv = später). */
  delta: number;
  shortenedBy: number;
  reason: Reason;
  resources: string[];
  /** Braucht ausdrückliche Zustimmung (entfällt oder gekürzt). */
  needsConsent: boolean;
}

export interface FixedSlack {
  id: string;
  title: string;
  start: number;
  /** Minuten zwischen dem Ende des davor liegenden Punkts (gleiche Ressource oder Vorgänger) und dem festen Beginn. */
  slack: number;
  before: string | null;
}

export interface PlanComparison {
  changes: Change[];
  fixed: FixedSlack[];
  /** Ende des letzten Punkts. */
  end: number;
}

export function comparePlan(problem: Problem, schedule: Schedule): PlanComparison {
  const changes: Change[] = [];
  const acts = problem.activities.filter((a) => schedule.slots[a.id]);
  for (const a of acts) {
    const s = schedule.slots[a.id]!;
    if (a.state === 'done' || a.state === 'active') continue;
    let kind: ChangeKind;
    if (!s.present) kind = 'dropped';
    else if (a.published == null) kind = 'added';
    else if (s.start !== a.published) kind = 'moved';
    else if (s.shortenedBy > 0) kind = 'shortened';
    else kind = a.fixed ? 'kept_fixed' : 'unchanged';
    changes.push({
      id: a.id,
      title: a.title,
      kind,
      from: a.published,
      to: s.present ? s.start : null,
      delta: s.present && a.published != null ? s.start - a.published : 0,
      shortenedBy: s.shortenedBy,
      reason: s.reason,
      resources: [...a.resources],
      needsConsent: kind === 'dropped' || s.shortenedBy > 0,
    });
  }
  const order = (c: Change) => c.to ?? c.from ?? 0;
  changes.sort((x, y) => order(x) - order(y) || (x.id < y.id ? -1 : 1));
  const fixed: FixedSlack[] = [];
  for (const a of acts.filter((x) => x.fixed && schedule.slots[x.id]!.present)) {
    const s = schedule.slots[a.id]!;
    let prevEnd = -Infinity;
    let before: string | null = null;
    for (const b of acts) {
      const t = schedule.slots[b.id]!;
      if (b.id === a.id || !t.present || t.end > s.start) continue;
      const related = a.after.includes(b.id) || b.resources.some((r) => a.resources.includes(r));
      if (related && t.end > prevEnd) {
        prevEnd = t.end;
        before = b.id;
      }
    }
    fixed.push({ id: a.id, title: a.title, start: s.start, slack: before ? s.start - prevEnd : 0, before });
  }
  const end = Math.max(0, ...Object.values(schedule.slots).filter((s) => s.present).map((s) => s.end));
  return { changes, fixed, end };
}

export interface Instruction {
  recipient: string;
  activityId: string;
  title: string;
  from: number | null;
  to: number | null;
}

/** Eine Anweisung je Empfänger (Ressource) und geändertem Programmpunkt. */
export function instructionsFor(cmp: PlanComparison, activities: readonly Activity[]): Instruction[] {
  const out: Instruction[] = [];
  const byId = new Map(activities.map((a) => [a.id, a]));
  for (const c of cmp.changes) {
    if (c.kind === 'unchanged' || c.kind === 'kept_fixed') continue;
    for (const r of [...new Set(byId.get(c.id)?.resources ?? [])].sort()) out.push({ recipient: r, activityId: c.id, title: c.title, from: c.from, to: c.to });
  }
  return out;
}
