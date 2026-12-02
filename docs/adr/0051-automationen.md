# ADR-0051: Eingebaute Automationen (Wenn … dann …)

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** mittel (Teil des Definitionsformats v1; gespeicherte Automationen müssen lesbar bleiben, ADR-0049)

## Kontext

ADR-0020 sieht eine eingebaute Automation Engine vor, die lokal und offline läuft, Teil der App-Definition ist und optional Node-RED per Webhook aufruft.
Im Schema war `automations[]` dafür reserviert. Der Anwender wünscht Automationen (Stabilisierung, Mehrfachbearbeitung, Automationen).

## Entscheidung

1. [FEST] **Teil der App-Definition** (`automations[]`, Präfix `aut`), normativ im JSON-Schema, semantisch geprüft (`automationProblems`), im Studio als Entwurf
   bearbeitet und erst **nach dem Veröffentlichen** wirksam. Damit sind Automationen in Vorlagen (IDs werden mit neu vergeben) und Backups enthalten.
   Feld-IDs stehen in Listen (`values: [{ fieldId, … }]`), nie als Objektschlüssel – sonst griffe die ID-Neuvergabe nicht.
2. [EMPFEHLUNG] **Auslöser:** Eintrag angelegt · Eintrag geändert (optional nur bei bestimmten Feldern) · zeitgesteuert (stündlich oder täglich um HH:MM).
   **Bedingung:** Filter-AST wie in Ansichten, inkl. relativer Datumswerte (ADR-0034); bei „geändert“ wird nur beim **Übergang** ausgelöst
   (vorher nicht erfüllt, jetzt erfüllt). Zeitgesteuerte Automationen **brauchen** eine Bedingung und bearbeiten alle passenden Einträge (höchstens 500 je Lauf).
3. [EMPFEHLUNG] **Aktionen (bis zu 10):** Felder setzen · Eintrag anlegen (auch in einer anderen Tabelle) · Webhook (POST, Eintrag als JSON).
   Wertquellen: fester Wert (JSON-Form des Feldtyps), Feld des auslösenden Eintrags, „heute“, „jetzt“, Verweis auf den auslösenden Eintrag.
   Datei- und Bildfelder sind ausgenommen. Webhooks nur an **freigegebene Adressen** (ADR-0046), ohne eigene Kopfzeilen – keine Geheimnisse in Definitionen;
   Node-RED läuft lokal (`http://localhost:1880`), dort sind keine Zugangsdaten nötig.
4. [FEST] **Ausführung im Dienst nach dem Commit:** Jede Datenänderung einer Aktion ist ein eigener Command (Prüfung, Transaktion, Journal) mit dem Akteur
   `automation:<id>` und der Herkunft `automation`. **Keine Schleifen:** Nur Änderungen mit Herkunft `ui` oder `integration` lösen aus – nie Automationen selbst,
   Importe, Migrationen oder Wiederherstellungen. Der Ablauf läuft in einer eigenen Warteschlange; die Oberfläche wartet nach dem Speichern höchstens 3 s darauf.
5. [EMPFEHLUNG] **Protokoll** der letzten 200 Läufe in den Arbeitsbereich-Einstellungen (Zeit, Automation, Eintrag, Erfolg, Meldung, Transaktionen).
   Ein Lauf lässt sich über seine Transaktionen in umgekehrter Reihenfolge **zurücknehmen**. Bei einem Fehler bleiben die vorherigen Aktionen bestehen
   (wie bei Automationsdiensten üblich) und sind im Protokoll sichtbar.
6. [ANNAHME] **Zeitsteuerung nur bei geöffnetem FORGE:** Der Worker prüft beim Start und jede Minute. Verpasste Läufe werden beim nächsten Öffnen **einmal**
   nachgeholt. Für Abläufe bei geschlossenem FORGE bleibt Node-RED (über die REST-API des Relays, ADR-0047) der Weg.

## Folgen

- Das Definitionsschema v1 wird um die bisher nur reservierte Struktur ergänzt; bestehende Definitionen ändern sich nicht.
- [OFFEN] Weitere Aktionen (E-Mail, Benachrichtigung in FORGE, Werte rechnen) und Auslöser (gelöscht, Datum erreicht) sind Ergänzungen.
- [OFFEN] Ein Feld, das eine Automation verwendet, lässt sich erst archivieren, wenn die Automation angepasst ist (Validierungsfehler im Entwurf).
