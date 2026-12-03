# ADR-0042: Datenbrücke für HTML-Apps (`window.forge`)

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Umkehrkosten:** gering (Freigaben liegen in den Einstellungen der HTML-App; ohne Freigabe ändert sich nichts)

## Kontext

Bei K1 (ADR-0035) hat der Anwender „Einbetten + Datenbrücke“ gewählt; die Brücke folgt jetzt (K2b). HTML-Apps laufen isoliert in einer opaken Sandbox ohne Netz.
Sie sollen ausgewählte FORGE-Daten lesen und – wenn erlaubt – ändern können, ohne die Sicherheitsgrenze aufzuweichen.

## Entscheidung

1. [FEST] **Freigabe je Tabelle durch den Anwender** (Designer): kein Zugriff (Standard), „Lesen“ oder „Lesen und schreiben“. Gespeichert in den Einstellungen der HTML-App
   (`_forge_html_app.settings.grants`, keine Plattform-Migration), Änderung im Journal (`html.grant`, ohne Daten). Teil jedes Backups.
2. [FEST] **Durchsetzung im Dienst, nicht in der Oberfläche:** `htmlBridge(id, call)` prüft Form und Grenzen des Aufrufs (fremde Eingabe), die Freigabe und den Abgelöst-Status.
   Ausführung über die normalen Commands und Abfragen – Transaktion, Journal, Ereignisse, „Rückgängig“ – als Akteur `html:<ID>` mit Rolle `user` (nie Strukturänderungen).
3. [EMPFEHLUNG] **Schnittstelle im Runner:** `window.forge.tables() / list(tabelle, { search, filter, limit ≤ 500, offset }) / get / create / update(…, { version }) / remove` – alle asynchron,
   per Nachricht an das einbettende FORGE-Fenster; Fehler als `Error` mit `code` (z. B. `bridge.not_granted`, `bridge.read_only`, `record.version_conflict`).
4. [EMPFEHLUNG] **Werteformat:** Werte nach Feldschlüssel (auch Bezeichnung oder ID beim Schreiben); Auswahl als Bezeichnung; Datum `JJJJ-MM-TT`; [FEST] Beträge/Dezimalzahlen als
   exakter Text („1234.50“). Zahlen für Beträge werden über ihren Text übernommen (kürzeste Darstellung), deutsche Schreibweise („9.999,50“) ist erlaubt – gerechnet wird nie in Gleitkomma.
   Berechnete Felder sind lesbar, nicht schreibbar.

## Folgen

- Netzwerk bleibt „nie“ (ADR-0035); die Brücke ist der einzige Weg aus der Sandbox zu FORGE-Daten.
- [OFFEN] Ereignisse („Daten haben sich geändert“) an die HTML-App, Verknüpfungen auflösen (Namen statt IDs) und Dateifelder über die Brücke folgen bei Bedarf.
- [ANNAHME] Eine HTML-App mit Schreibrecht kann im Rahmen der Freigabe beliebig viele Einträge ändern oder löschen; Schutz bieten Journal, „Rückgängig“, Papierkorb und Schnappschüsse.
