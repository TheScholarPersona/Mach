# ADR-0031: Zeitstrahl und Verlauf direkt aus dem Journal

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0010](0010-aenderungsjournal-und-sync-vorbereitung.md) (Journal), [ADR-0028](0028-dokumententresor.md) (Versionen aus dem Journal), [ADR-0030](0030-wiki-markdown.md) (Wiki)
- **Umkehrkosten:** gering

## Kontext

Studio 3.0 hat eine „Knowledge Timeline“ (Paritätsliste Zeile 16): chronologisch sehen, was man wann notiert und geändert hat.
FORGE schreibt jede Datenänderung in derselben Transaktion ins Journal (Regel 7), mit Zeitstempel (HLC), Akteur, App, Tabelle, Eintrag
und – bei Änderungen – den Werten vorher und nachher. Diese Information ist also schon vollständig vorhanden.

## Entscheidung

1. [FEST] **Keine neue Struktur.** Zeitstrahl und Verlauf sind reine Lesefunktionen über `_forge_journal` (SQL in `data-engine/timeline.ts`).
2. [EMPFEHLUNG] **Zeitstrahl** (eigene Seite, über alle Apps): Anlegen, Ändern (mit Feldnamen), Papierkorb, Wiederherstellen, endgültiges Löschen und Veröffentlichungen,
   neueste zuerst, nach lokalem Kalendertag gruppiert, filterbar nach App und Art, seitenweise („Ältere anzeigen“ über die Journal-Position).
   Mehrere Änderungen desselben Eintrags innerhalb von 30 Minuten werden zu einer Zeile zusammengefasst (Zähler, Zeitspanne, alle Felder).
   Titel sind die **aktuellen** Anzeigenamen; der heutige Zustand (lebt, im Papierkorb, endgültig gelöscht) wird angezeigt, nur lebende Einträge sind anklickbar.
3. [EMPFEHLUNG] **Verlauf eines Eintrags** („Verlauf …“ im Formular): jede Änderung mit Feld, Wert vorher und nachher, formatiert wie in der Oberfläche
   (Beträge, Verknüpfungen mit Namen, Dateinamen, Markdown als Klartext).
4. [FEST] Rückgängig-Markierungen (`tx.undo`) und Verknüpfungseinträge erscheinen nicht als eigene Zeilen; das Rückgängigmachen selbst steht als Änderung im Zeitstrahl.
5. [EMPFEHLUNG] Gruppierung und Zusammenfassung sind rein und getestet (`view-model/timeline.ts`); Zeitzone wird übergeben.

## Folgen

- Der Zeitstrahl reicht so weit zurück wie das Journal. Wird das Journal später für den Sync kompaktiert, ist eine Aufbewahrungsregel nötig – [OFFEN] (gleiche Frage wie bei den Dokumentversionen, ADR-0028).
- Titel gelöschter Einträge bleiben sichtbar, solange der Eintrag im Papierkorb liegt; nach endgültigem Löschen steht „(endgültig gelöscht)“. Inhalte bleiben im Journal (für Rückgängig) – das ist bei der Datenschutz-Löschung zu bedenken – [OFFEN].
- Filter nach Zeitraum und Volltext im Zeitstrahl sind nicht umgesetzt – [OFFEN].

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Eigene Aktivitätstabelle | Doppelte Wahrheit neben dem Journal |
| Zeitstrahl nur für Wiki-Seiten | Studio 3.0 zeigt Wissen app-übergreifend; das Journal macht es ohne Mehraufwand für alle Apps möglich |
