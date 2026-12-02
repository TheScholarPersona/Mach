# ADR-0050: Mehrfachbearbeitung markierter Einträge

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** gering (zusätzliche Dienst-Methode und Dialog; keine Format- oder Schemaänderung)

## Kontext

Viele Einträge einzeln zu ändern (z. B. 30 Fahrzeuge auf „Diesel“ setzen, abgelaufene Einträge in den Papierkorb legen) ist mühsam
und fehleranfällig. Markieren gibt es seit Stufe E6 (für den Export).

## Entscheidung

1. [EMPFEHLUNG] **Drei Aktionen** auf markierte Einträge einer Tabelle: **Feld setzen oder leeren**, **in den Papierkorb legen**,
   **wiederherstellen** (im Papierkorb). Nicht enthalten: endgültig löschen (bleibt bewusst Einzelaktion), Datei- und Bildfelder
   (brauchen je Eintrag eigene Dateien).
2. [FEST] **Erst Vorschau, dann eine Transaktion** (`bulkEdit(appId, tableId, ids, op, { dryRun })`): Die Vorschau zählt, was sich ändert,
   was den Wert schon hat und was übersprungen wird (z. B. schon im Papierkorb), und nennt Fehler je Eintrag. Mit Fehlern wird nichts geändert.
   Ausgeführt wird alles in **einer** Transaktion mit **einem** `txId` – „Rückgängig“ nimmt die ganze Aktion zurück (Projektregel 7).
3. [FEST] **Dieselben Prüfungen wie ein einzelner Command:** Feldprüfung (`validateValues`), Pflichtfelder lassen sich nicht leeren,
   Formel- und Systemfelder nicht setzen. Ein **eindeutiges** Feld kann nicht für mehrere Einträge denselben Wert bekommen.
   Beim Papierkorb gelten die Löschregeln der Verknüpfungen (`restrict` → Fehler in der Vorschau, `set_null`/`cascade` wie beim Einzeleintrag);
   Verweise zwischen markierten Einträgen blockieren nicht.
4. [EMPFEHLUNG] **Höchstens 5 000 Einträge** je Aktion (`MAX_BULK`); im Papierkorb ist Markieren jetzt ebenfalls möglich.

## Folgen

- Ändert jemand einen markierten Eintrag zwischen Vorschau und Ausführen, schlägt die Transaktion mit „zwischenzeitlich geändert“ fehl; nichts wird halb geändert.
- [OFFEN] Werte relativ ändern (z. B. „Preis + 5 %“) und Mehrfachbearbeitung per REST-API sind mögliche Ergänzungen.
