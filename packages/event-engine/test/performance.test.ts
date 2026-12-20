import { describe, expect, it } from 'vitest';
import { solve, validatePlan, type Activity, type Problem } from '../src/index.ts';

/**
 * Leistungsziel aus dem Kit (ACCEPTANCE_CRITERIA): 50 Programmpunkte, 15 Ressourcen. Synthetisch und deterministisch
 * (linearer Kongruenzgenerator). Gemessen wird nur, dass innerhalb des Budgets ein geprüfter Plan entsteht.
 */
function synthetic(seed: number): Problem {
  let x = seed;
  const rnd = (n: number) => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x % n;
  };
  const resources = Array.from({ length: 15 }, (_, i) => ({ id: `r${String(i).padStart(2, '0')}`, capacity: i < 12 ? 1 : 2 }));
  const activities: Activity[] = [];
  let t = 600;
  for (let i = 0; i < 50; i++) {
    const id = `a${String(i).padStart(2, '0')}`;
    const minutes = 10 + rnd(4) * 5;
    const res = [...new Set([resources[rnd(15)]!.id, resources[rnd(15)]!.id])];
    const after = i > 3 && rnd(3) === 0 ? [`a${String(i - 1 - rnd(3)).padStart(2, '0')}`] : [];
    activities.push({ id, title: id, minutes, resources: res, after, fixed: i % 17 === 16, optional: false, published: t, state: 'planned' });
    t += 5 + rnd(3) * 5;
  }
  return { now: 600, horizon: 2000, activities, resources };
}

describe('Leistung (50 Punkte, 15 Ressourcen)', () => {
  it('liefert innerhalb von 3 s einen geprüften Plan oder ein klares Ergebnis', () => {
    for (const seed of [1, 2, 3]) {
      const p = synthetic(seed);
      const started = Date.now();
      const r = solve(p, { budgetMs: 2000 });
      expect(Date.now() - started).toBeLessThan(3000);
      expect(['optimal', 'feasible', 'infeasible', 'unknown']).toContain(r.status);
      if (r.status === 'optimal' || r.status === 'feasible') expect(validatePlan(p, r.schedules[0]!.slots)).toEqual([]);
    }
  }, 20_000);
});
