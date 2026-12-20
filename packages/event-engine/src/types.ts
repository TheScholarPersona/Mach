/**
 * Grundbegriffe der Ablaufsteuerung (EVENTFLOW-Experiment, ADR-0101).
 *
 * Alle Zeiten sind ganze Minuten ab Mitternacht des Veranstaltungstags in der Zeitzone der Veranstaltung („Lauf-Ursprung“).
 * Werte über 1440 liegen am Folgetag. Umrechnung in UTC-Zeitpunkte: time.ts.
 */

/** Zustand eines Arbeitsauftrags. „Bereit“ wird abgeleitet (readiness in orders.ts), nicht gespeichert. */
export type OrderState = 'planned' | 'active' | 'done' | 'hold' | 'cancelled' | 'requested';

export interface Activity {
  /** Stabile ID (Tie-Break, Ausgabe). */
  id: string;
  title: string;
  /** Geplante Dauer in Minuten (≥ 1). */
  minutes: number;
  /** Kürzeste zulässige Dauer; fehlt sie, darf nicht gekürzt werden. Kürzen braucht Zustimmung. */
  minMinutes?: number | null;
  /** Benötigte Ressourcen (je eine Einheit). */
  resources: readonly string[];
  /** Vorgänger: Beginn frühestens nach deren Ende plus `lag`. */
  after: readonly string[];
  /** Übergangszeit nach den Vorgängern (Minuten). */
  lag?: number;
  /** Fester Beginn = veröffentlichter Beginn; wird nie gelockert. */
  fixed: boolean;
  /** Darf entfallen (braucht Zustimmung). */
  optional: boolean;
  /** Veröffentlichter Beginn (aktuelle Anweisung); null bei neuen Anfragen. */
  published: number | null;
  state: OrderState;
  actualStart?: number | null;
  actualEnd?: number | null;
  /** Prognostiziertes Ende eines laufenden Auftrags. */
  forecastEnd?: number | null;
  earliest?: number | null;
  latestEnd?: number | null;
  /** Ort (Zone) für Wegzeiten mobiler Ressourcen. */
  zone?: string | null;
}

export interface Resource {
  id: string;
  name?: string;
  /** Gleichzeitig nutzbare Einheiten; Personen haben 1. */
  capacity: number;
}

/** Wegzeit zwischen zwei Orten (für Ressourcen mit Kapazität 1). */
export interface Transfer {
  from: string;
  to: string;
  minutes: number;
}

export interface Problem {
  /** Jetzt (Serveruhr bzw. simulierte Uhr im Probelauf). */
  now: number;
  /** Ende des Veranstaltungsfensters. */
  horizon: number;
  activities: readonly Activity[];
  resources: readonly Resource[];
  transfers?: readonly Transfer[];
  /** Angefragte Einträge, die in diesem Vorschlag enthalten sein müssen. */
  include?: readonly string[];
  /** Erlaubt, Programmpunkte vor ihren veröffentlichten Beginn zu ziehen (Standard: nein – niemand wird früher gebraucht als angewiesen). */
  allowEarlier?: boolean;
}

/** Warum ein Programmpunkt genau dann beginnt. */
export type Reason =
  | { kind: 'frozen' }
  | { kind: 'fixed' }
  | { kind: 'now' }
  | { kind: 'published' }
  | { kind: 'earliest' }
  | { kind: 'pred'; id: string; lag: number }
  | { kind: 'resource'; resource: string; id: string }
  | { kind: 'travel'; resource: string; id: string; minutes: number };

export interface Slot {
  id: string;
  present: boolean;
  start: number;
  end: number;
  /** Gekürzt um Minuten (0 = volle Dauer). */
  shortenedBy: number;
  reason: Reason;
}

/** Rangfolge (lexikografisch): entfallen, gekürzte Minuten, verschobene veröffentlichte Punkte, Summe der Verschiebung, Ende. */
export type Score = readonly [number, number, number, number, number];

export interface Schedule {
  slots: Record<string, Slot>;
  score: Score;
}

export type ConflictCode = 'cycle' | 'missed_fixed' | 'fixed_late' | 'deadline' | 'missing_path' | 'capacity' | 'unknown_ref';

export interface Conflict {
  code: ConflictCode;
  /** Betroffener Programmpunkt. */
  id: string | null;
  /** Beteiligte Punkte, z. B. die Kette bis zum Konflikt. */
  chain: string[];
  /** Fester bzw. zulässiger Beginn und frühest möglicher Beginn (Minuten), wenn bekannt. */
  required: number | null;
  earliest: number | null;
  detail?: string;
}

export type SolveResult =
  | { status: 'optimal' | 'feasible'; schedules: Schedule[]; nodes: number }
  | { status: 'infeasible'; conflicts: Conflict[]; nodes: number }
  | { status: 'unknown'; nodes: number };

export interface Violation {
  code: string;
  ids: string[];
  message: string;
}
