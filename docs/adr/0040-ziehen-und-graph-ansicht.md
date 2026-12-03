# ADR-0040: Ziehen in Kalender und Zeitleiste, Graph-Ansicht einer Tabelle

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Umkehrkosten:** gering (nur Ansichtslogik und Oberfläche; der Ansichtstyp `graph` stand schon im Schema)

## Kontext

Der Feature-Katalog (ADR-0038) führte gegenüber Studio 3.0 die Lücke „Graph-Ansicht und Ziehen in Kalender/Zeitleiste“. Der Anwender hat sie als nächsten Schritt gewählt.

## Entscheidung

1. [FEST] **Ziehen ändert Daten nur über den normalen Command** `record.update` mit erwarteter Version – also Transaktion, Journal, Ereignis und „Rückgängig“ wie bei jeder Änderung (CLAUDE.md Regel 7).
2. [EMPFEHLUNG] **Rechnen im View-Model** (`packages/view-model/src/drag-graph.ts`, rein und getestet): Verschieben um ganze Tage; Zeitpunkte behalten die Uhrzeit; Beginn und Ende gleich weit;
   nur Ende ziehen: nie vor den Beginn; Systemfelder (angelegt/geändert) nicht ziehbar.
3. [EMPFEHLUNG] **Zeiger-Ereignisse statt HTML-Drag-and-drop:** funktionieren mit Maus, Stift und Finger gleich (iPhone/iPad), ab 6 px Bewegung; der Zeiger wird beim Drücken gebunden,
   der Klick direkt nach dem Ziehen öffnet nichts. **Tastatur:** Alt + ← → (Tag), Alt + ↑ ↓ (Woche).
4. [EMPFEHLUNG] **Graph-Ansicht = Ansichtstyp `graph`** ohne Konfiguration: Einträge der Tabelle (mit Filter und Sortierung der Ansicht) als Knoten, n:1-Verknüpfungen als Kanten, Ziele in anderen
   Tabellen als eigene Knoten; Layout mit dem vorhandenen deterministischen Kräfte-Layout (ADR-0032), Zeichnung als SVG per `createElementNS`.

## Folgen

- Semantik und Studio kennen `graph` als darstellbaren Typ (keine Warnung „als Tabelle angezeigt“ mehr).
- [OFFEN] Rückwärts-Verknüpfungen (wer verweist auf diesen Eintrag?) und n:m zeigt die Graph-Ansicht nicht; dafür gibt es den Wissensgraph „Mind“.
- [ANNAHME] Auf Touch-Geräten verhindert `touch-action: none` auf ziehbaren Einträgen das Scrollen, wenn die Geste genau auf dem Eintrag beginnt; Scrollen über freie Flächen bleibt möglich. Gerätetest offen.
