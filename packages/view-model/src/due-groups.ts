/** Fällige Einträge für die Startseite (ADR-0109): je Gruppe die ersten, der Rest als Zahl. */
export interface DueGroup<T, B extends string = string> {
  bucket: B;
  /** Alle Einträge der Gruppe, auch die nicht gezeigten. */
  total: number;
  items: T[];
}

/** Ein einzelner überzähliger Eintrag wird gezeigt statt angekündigt; leere Gruppen entfallen. */
export function dueGroups<B extends string, T extends { bucket: B }>(items: readonly T[], order: readonly B[], limit: number): DueGroup<T, B>[] {
  return order.flatMap((bucket) => {
    const all = items.filter((i) => i.bucket === bucket);
    return all.length ? [{ bucket, total: all.length, items: all.length <= limit + 1 ? all : all.slice(0, limit) }] : [];
  });
}
