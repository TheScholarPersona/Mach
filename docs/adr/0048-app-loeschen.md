# ADR-0048: Apps endgültig löschen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** gering (Funktion lässt sich entfernen; gelöschte Apps kommen über den Schnappschuss zurück)

## Kontext

Der Anwender möchte Apps löschen können. Bisher ließen sich nur Einträge, Felder und Tabellen (über Archivieren) entfernen; eine App blieb mit allen Daten bestehen.

## Entscheidung

1. [FEST] **Bestätigung durch den Namen** der App und nur im Studio (Designer); ohne exakten Namen kein Löschen (`command.confirm`).
2. [FEST] **Vorher ein Schnappschuss** der ganzen Datenbank („Vor dem Löschen der App …“, wie vor Veröffentlichungen). Zurück kommt eine gelöschte App über „Daten & Sicherung → Schnappschüsse“;
   Rückgängig über das Journal ist ausdrücklich nicht vorgesehen (`undo.not_supported`).
3. [FEST] **Vollständig in einer Transaktion:** Datentabellen aller Revisionen und des Entwurfs, Verknüpfungstabellen, Suchindex mit Triggern, Views, Revisionen, Entwurf, Migrationsprotokoll
   und **alle Journal-Einträge der App** (sie enthalten Werte – nach dem Löschen sollen keine Daten zurückbleiben). Fremdschlüssel werden für die Transaktion aufgeschoben
   (`PRAGMA defer_foreign_keys`), damit die Reihenfolge der Tabellen keine Rolle spielt. Im Journal bleibt ein Vermerk `app.delete` ohne `app_id` und ohne Daten (Name, Key, Anzahl).
4. [EMPFEHLUNG] **Verweise bereinigen:** Freigaben von HTML-Apps (mit Journal), Freigaben der REST-API und Verbindungen auf diese App werden entfernt. Dateien, auf die nichts mehr verweist,
   räumt das bestehende Aufräumen nach der Karenzzeit weg (ADR-0027).

## Folgen

- Key und IDs der App sind danach frei; dieselbe Vorlage lässt sich erneut installieren.
- [OFFEN] Ein „Papierkorb für Apps“ (archivieren statt löschen) wäre eine Ergänzung; heute erfüllt der Schnappschuss diese Rolle.
- [ANNAHME] Schnappschüsse sind begrenzt (die letzten 5) – nach vielen Veröffentlichungen fällt der Schnappschuss vor dem Löschen heraus; für Dauerhaftes gilt das Backup.
