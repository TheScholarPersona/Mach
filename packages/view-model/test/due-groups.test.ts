import { describe, expect, it } from 'vitest';
import { dueGroups } from '../src/index.ts';

const items = (bucket: 'overdue' | 'today' | 'soon', n: number) => Array.from({ length: n }, (_, i) => ({ bucket, id: `${bucket}-${i}` }));
const ORDER = ['overdue', 'today', 'soon'] as const;

describe('Fällige Einträge auf der Startseite (ADR-0109)', () => {
  it('zeigt je Gruppe höchstens sechs Einträge und nennt die Gesamtzahl', () => {
    const g = dueGroups([...items('soon', 2), ...items('overdue', 200)], ORDER, 6);
    expect(g.map((x) => [x.bucket, x.total, x.items.length])).toEqual([['overdue', 200, 6], ['soon', 2, 2]]);
    expect(g[0]!.items[0]!.id).toBe('overdue-0');
  });

  it('kündigt keinen einzelnen Rest an, sondern zeigt ihn', () => {
    expect(dueGroups(items('today', 7), ORDER, 6)[0]!.items).toHaveLength(7);
    expect(dueGroups(items('today', 8), ORDER, 6)[0]!.items).toHaveLength(6);
    expect(dueGroups([], ORDER, 6)).toEqual([]);
  });
});
