/** Typisiertes Ergebnis statt Ausnahmen an Modulgrenzen (siehe docs/architecture/01-systemarchitektur.md §6). */
export type Result<T, E = ForgeError> = { ok: true; value: T } | { ok: false; error: E };

/** Stabile, dokumentierte Fehlercodes. Codes werden nie umbenannt, nur ergänzt. */
export interface ForgeError {
  code: string;
  message: string;
  /** JSON-Pointer auf die betroffene Stelle, falls zutreffend. */
  path?: string;
  details?: Record<string, unknown>;
}

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E = ForgeError>(error: E): Result<never, E> => ({ ok: false, error });
export const forgeError = (code: string, message: string, extra?: Omit<ForgeError, 'code' | 'message'>): ForgeError => ({
  code,
  message,
  ...extra,
});

/** Wirft bei Fehlern – nur für Tests und Stellen, an denen ein Fehler ein Programmierfehler ist. */
export function unwrap<T>(r: Result<T, ForgeError>): T {
  if (r.ok) return r.value;
  throw new Error(`${r.error.code}: ${r.error.message}`);
}
