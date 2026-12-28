# ADR-0106: Abgleich mit Apple Kalender und Erinnerungen über ein Hilfsprogramm auf dem Mac

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Weg über EventKit), [FEST] (Regeln für Zusammenführen und Löschen)
- **Datum:** 2026-12-28
- **Umkehrkosten:** gering (Hilfsprogramm, ein Bereich unter „Integrationen“, eine Zuordnungstabelle)
- **Einordnung:** ADR-0099 stellt neue Integrationen bis 1.0 zurück. Der Anwender hat diese ausdrücklich beauftragt; ADR-0099 bleibt sonst unverändert.

## Kontext

Termine und Erinnerungen aus Apple Kalender und Erinnerungen sollen in CUONG OS stehen, und Änderungen sollen in beide Richtungen wirken.
CUONG OS läuft im Browser. Ein Browser hat keinen Zugriff auf diese Daten.

Geprüfte Wege:

| Weg | Ergebnis |
|---|---|
| CalDAV direkt zu iCloud | scheidet aus: Der Browser darf den Dienst nicht aufrufen (CORS), das App-Passwort läge in CUONG OS, und Erinnerungen gibt es dort seit iOS 13 nicht mehr |
| Datei-Austausch (.ics) | scheidet aus: nicht in beide Richtungen, keine stabilen Kennungen |
| Kurzbefehle auf dem iPhone | scheidet aus: keine verlässlichen Kennungen und Änderungszeiten |
| **EventKit auf dem Mac über ein Hilfsprogramm** | gewählt: beide Datenarten, stabile Kennungen, Änderungszeit je Eintrag, alle im Mac eingerichteten Konten; das iPhone gleicht über iCloud mit |

## Entscheidung

1. [EMPFEHLUNG] **Hilfsprogramm** `tools/forge-apple/apple-bridge.mjs`, ausgeliefert als `release/cuong-os-apple.mjs`.
   - Node ohne Abhängigkeiten. Es spricht EventKit über das eingebaute `osascript` an; Daten gehen über die Standardeingabe, nie in den Programmtext.
   - Es lauscht nur auf `127.0.0.1` und verlangt einen Zugangsschlüssel (Bearer). Es speichert keine Termine und ruft nichts im Internet auf.
   - `--check` liest nur und zeigt Zugriff, Kalender und Listen. `--demo` arbeitet mit erfundenen Daten im Arbeitsspeicher, auf jedem System.
   - Fehlt die Erlaubnis von macOS, antwortet es mit einem Fehler, nie mit einer leeren Liste. Eine leere Liste sähe wie „alles gelöscht“ aus.
2. [FEST] **CUONG OS plant, das Hilfsprogramm führt aus.** Die Planung ist reine Logik (`packages/app-service/src/apple-sync.ts`), der Durchgang steht in `apple-client.ts`. Netz nur über den HTTP-Port und die Netz-Freigaben.
3. [FEST] **Zuordnung** in der Plattformtabelle `_forge_external_link` (Migration 7): fremde Kennung, Eintrag und zuletzt abgeglichener Stand. Sie gehört zum Gerät und wird nicht synchronisiert.
4. [FEST] **Zusammenführen je Feld** gegen den zuletzt abgeglichenen Stand:
   - Nur eine Seite geändert: diese Änderung gilt. Verschiedene Felder geändert: beide gelten.
   - Dasselbe Feld auf beiden Seiten geändert: die spätere Änderung gilt; der überschriebene Wert steht im Bericht.
   - Eine Änderung schlägt eine Löschung; der Eintrag entsteht neu.
   - Erstes Verbinden: gleicher Titel und gleicher Tag gelten als derselbe Eintrag, damit nichts doppelt entsteht.
5. [FEST] **Löschen ist abgesichert:**
   - Fehlt ein bekannter Eintrag im Zeitfenster, wird er einzeln nachgeschlagen. Erst wenn es ihn nicht mehr gibt, geht er hier in den Papierkorb.
   - Mehr als zehn Löschungen in einem Durchgang brauchen eine Bestätigung; bis dahin ändert der Durchgang nichts.
   - Trennen und das Löschen der App lassen die Einträge bei Apple stehen.
6. [FEST] **Nur lesen:** Vorkommen von Terminserien und Termine mit Teilnehmern. Eine Änderung daran könnte Einladungen oder Absagen an andere Menschen verschicken. Dasselbe gilt für abonnierte Kalender.
7. [FEST] **Schreiben hier** in einer Transaktion je Verknüpfung mit Journal (Akteur `integration:apple`), also rückgängig machbar. Zuerst wird bei Apple geschrieben; bricht es danach ab, erkennt der nächste Durchgang die Einträge an Titel und Tag wieder.
8. [EMPFEHLUNG] **Ziel** ist ohne eigene Wahl die App „Kalender & Erinnerungen“ mit zwei Tabellen, die auch im Kalender, unter Aufgaben und in der Planung erscheinen. Eine vorhandene Tabelle ist möglich; mehrere Kalender in einer Tabelle brauchen ein Textfeld „Kalender“ bzw. „Liste“.
9. [EMPFEHLUNG] **Umfang:** Termine 30 Tage zurück und 365 Tage voraus, Vorkommen von Serien 90 Tage voraus; alle offenen Erinnerungen und die in den letzten 30 Tagen erledigten. Durchgang alle fünf Minuten bei sichtbarem Fenster und auf Knopfdruck.

## Folgen

- Der Abgleich läuft nur, wenn der Mac an ist, das Hilfsprogramm läuft und CUONG OS auf diesem Mac geöffnet ist.
- Er soll nur auf einem Gerät eingeschaltet sein. Andere Geräte erhalten die Einträge über die Synchronisation (ADR-0082). Aus einer Datei geöffnete Kopien schalten ihn aus.
- Ein reines Datumsfeld zeigt keine Uhrzeit. Beim Verschieben bleibt die Uhrzeit bei Apple erhalten.
- Das Feld „Kalender“ bzw. „Liste“ zeigt die Herkunft. Es bei einem abgeglichenen Eintrag zu ändern, verschiebt ihn bei Apple nicht [OFFEN].
- [ANNAHME] Das macOS-Skript ist gegen eine nachgebaute EventKit-Schnittstelle geprüft, **nicht auf einem echten Mac**. Offen sind vor allem die Abfrage der Erlaubnis und das Lesen der Erinnerungen über `osascript`. Erster Schritt auf dem Mac ist deshalb `--check`.
- [ANNAHME] Safari lässt eine über https geöffnete Seite nicht auf `http://127.0.0.1` zugreifen. Dann CUONG OS lokal über `http://localhost` öffnen oder Chrome verwenden.
