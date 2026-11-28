# ADR-0007: Geld und Dezimalzahlen als skalierte Ganzzahlen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (keine Gleitkommafehler: [FEST], Handover §7)
- **Datum:** 2026-11-28
- **Umkehrkosten:** sehr hoch

## Entscheidung

- `currency`: INTEGER in der kleinsten Einheit (Cent); Währung (ISO 4217) und `scale` stehen in der Felddefinition.
- `decimal`, `percent`: INTEGER mit Pflichtoption `scale` (0–12); Prozent wird als Anteil gespeichert.
- In TypeScript eigener Typ `Decimal { units: bigint; scale: number }` für Rechnungen; Umwandlung in `number` nur zur Anzeige.
- Rundung: kaufmännisch (half-up) als Standard, Banker's Rounding (half-even) wählbar pro Formel-Funktion; in der Formelspezifikation (0.5) festgelegt.
- Wertebereich: ±9,22 × 10^18 Einheiten; bei `scale` 12 sind das ±9,2 Mio. – das Schema warnt bei großen Skalen.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| REAL (Gleitkomma) | Rundungsfehler bei Summen, nicht umkehrbar |
| TEXT-Dezimalstring | korrekt, aber SQL-Aggregation (`SUM`) unmöglich ohne Umwandlung |

## Konsequenzen

Eine nachträgliche Änderung von `scale` ist eine Typänderung (Migrationsplaner, verlustbehaftet bei Verkleinerung).
