# ADR-0114: Versionsplan 2027 – drei Sprünge auf dem Anwendungsserver

- **Status:** Akzeptiert
- **Kategorie:** [FEST] (Auswahl, Reihenfolge, Zurückgestelltes) / [EMPFEHLUNG] (Zuordnung zu Versionen, Monate als Richtwerte)
- **Datum:** 2027-01-02
- **Löst ab:** ADR-0099 Punkte 1 bis 4 (Versionsplan, Zurückgestelltes, Freigabekriterien). ADR-0099 Punkt 5 (Meldungen im Code nennen keine Version) gilt weiter.
- **Umkehrkosten:** gering (Planung und Dokumente; kein Code, kein Datenformat)

## Kontext

ADR-0099 hat Arbeiten bei geschlossener App zurückgestellt, weil der Sync-Server dafür Klartext bräuchte. Mit dem Anwendungsserver (ADR-0113) entfällt dieses Hindernis: Er hält die Daten ohnehin und läuft durchgehend.

Vier mögliche Sprünge standen zur Wahl:

1. CUONG OS arbeitet auch, wenn es geschlossen ist.
2. Ein Eingang für alles.
3. KI, die erledigt statt nur antwortet.
4. Mehrere Personen.

Der Anwender hat am 2027-01-02 gewählt: **1, 2 und 4.** Zum selben Vorschlag gehörte, die Ende-zu-Ende-Verschlüsselung des Syncs hinter 1.0 zu verschieben.

Stand im Code, geprüft am 2027-01-02:

- Zeitgesteuerte Automationen laufen im Kern jede Minute, auf dem Server also durchgehend. Apple-Abgleich, Synchronisation und Ordnerabgleich laufen nur in einer geöffneten Seite. Mitteilungen des Betriebssystems zeigt nur das CRM, ebenfalls nur bei geöffneter Seite.
- Dateien kommen über Dateifelder und Importe herein. Für geteilte Inhalte, E-Mails und gesprochene Notizen gibt es keinen Weg. Der Inhalt von PDFs ist nicht durchsuchbar (ADR-0028).
- Jede Anmeldung am Server arbeitet als `user:local` mit allen Rechten. Favoriten, Hinweise und weitere Einstellungen gelten für alle.

## Entscheidung

1. [FEST] **Drei Sprünge in dieser Reihenfolge:** „Arbeitet auch geschlossen“, „Ein Eingang für alles“, „Mehrere Personen“. Jeder bekommt vor dem Code ein eigenes ADR. Inhalt und Abnahme beschreibt die [Roadmap 2027](../roadmap-2027.md).

2. [EMPFEHLUNG] **Versionen:**

   | Version | Richtwert | Inhalt |
   | --- | --- | --- |
   | **0.7** | Januar 2027 | Gerätetest, jetzt mit Anwendungsserver (`docs/geraetetest-0.7.md`, Teil G); Befunde beheben |
   | **0.8** | Februar | **Arbeitet auch geschlossen:** Mitteilungen auf dem iPhone, Apple-Abgleich auf dem Server, vorbereitete Tagesübersicht |
   | **0.9** | März | Härtung wie in ADR-0099, zusätzlich Server und Hintergrundarbeit |
   | **1.0** | Ende März | Freigabe nach Punkt 4 |
   | **1.1** | April–Juni | **Ein Eingang für alles:** Foto, PDF, E-Mail und Sprachnotiz annehmen, lesen, App und Felder vorschlagen, bestätigen. Dazu die Bedienung mit dem Daumen, mit „Erfassen“ in der Leiste unten |
   | **1.2** | Juli–September | **Mehrere Personen:** eigene Anmeldung, Rechte je App, persönliche Einstellungen, Namen im Verlauf, Änderungen sofort sichtbar |
   | **1.3** | Oktober–November | Planung im Alltag: Wochenrückblick, Gewohnheiten als Haken, Zeitblöcke |
   | **2.0** | Ende 2027 | Jahresrückblick; HTML-Apps, Vorlagen und Einstellungen synchronisieren |

3. [FEST] **Bis 1.0 sonst nur Verlässlichkeit.** Neue Funktionen kommen vor 1.0 nur dazu, wenn sie zu 0.8 gehören, ein Freigabekriterium erfüllen oder einen Befund beheben.

4. [FEST] **Freigabekriterien für 1.0:**
   - Bestehende Datenbanken öffnen nach einem Update mit allen Datensätzen, Anhängen und Verweisen (ADR-0049).
   - Ein verschlüsseltes Backup lässt sich in einer getrennten Datenbank wiederherstellen.
   - Zwei Geräte gleichen sich nach Offline-Arbeit ab, ohne stillen Datenverlust. Der Datenordner des Sync-Servers ist Teil des Backup-Konzepts. **Entfallen:** die Ende-zu-Ende-Verschlüsselung des Syncs.
   - Der kalte Offline-Start der HTML-Datei auf dem iPhone ist nachgewiesen (ADR-0098).
   - **Neu:** Der Anwendungsserver ist auf einem echten Mac mit iPhone nachgewiesen, einschließlich Ausfall, Neustart und Zurückspielen eines Backups.
   - **Neu:** Eine Mitteilung kommt bei überall geschlossenem CUONG OS genau einmal an.
   - Es gibt keine bekannten kritischen Datenverlustfehler.
   - Benutzerhandbuch und Aktualisierungsanleitung sind geprüft.
   - Die Kernabläufe sind im Feature-Katalog mit Nachweisen belegt (ADR-0038).

5. [FEST] **Zurückgestellt, ohne Termin.** Was gebaut ist, bleibt erhalten und gepflegt. Ein zurückgestellter Punkt kommt nur über ein neues ADR in den Plan.
   - **Neu:** Ende-zu-Ende-Verschlüsselung des Syncs. ADR-0100 bleibt als Entwurf bestehen.
   - KI-Ausbau: Suche nach Bedeutung, Zusammenfassungen, KI-Schritte in Automationen und der nicht gewählte Sprung „KI, die erledigt“. Vorschläge im Eingang dürfen die vorhandene lokale KI nutzen (ADR-0076), tragen aber nie ohne Bestätigung etwas ein und sind abschaltbar.
   - Offline-Arbeit mit dem Anwendungsserver (Stufe 3 in ADR-0113).
   - Integrationen: `forge-cli`, Node-RED-Baustein, Integrations-API auf dem Sync-Server, SharePoint in beide Richtungen.
   - Feldtypen Autonummer, Adresse und Geo; Auswertungen über alle Apps.

   Nicht mehr zurückgestellt sind Automationen bei geschlossener App: Der Anwendungsserver führt sie aus.

6. [EMPFEHLUNG] **Personen von Anfang an mitdenken.** Neue Daten aus 0.8 und 1.1 (Ziele für Mitteilungen, Erinnerungen, Inhalte im Eingang) tragen die Kennung einer Person, auch solange es nur eine gibt. Sonst müsste 1.2 sie nachträglich zuordnen.

7. [FEST] **Ohne Server bleibt alles Vorhandene nutzbar.** Hintergrundarbeit und mehrere Personen gibt es nur mit dem Anwendungsserver. Welche Teile des Eingangs auch in der HTML-Datei allein gehen, klärt dessen ADR. Der Sync-Server bekommt weiterhin keine Fachlogik (ADR-0082).

## Voraussetzungen, geprüft am 2027-01-02

| Aussage | Stand |
| --- | --- |
| Mitteilungen (Web Push) gehen auf dem iPhone ab iOS 16.4, nur für Web-Apps auf dem Home-Bildschirm. Das Manifest braucht einen eigenen Wert für `display`; CUONG OS hat noch kein Manifest. Ab iOS 18.4 geht die Anmeldung auch ohne Service Worker. | [FEST] MDN-Kompatibilitätsdaten (`@mdn/browser-compat-data` 8.1.14) |
| Safari bietet Web-Apps nicht im Teilen-Menü an (`share_target` fehlt). Der Weg führt über einen Kurzbefehl. | [FEST] dieselbe Quelle |
| Ein Kurzbefehl kann eine geteilte Datei per POST an den Server schicken. | [ANNAHME] nach einem Suchtreffer zur [Apple-Anleitung](https://support.apple.com/guide/shortcuts/request-your-first-api-apd58d46713f/ios); die Seite selbst war nicht abrufbar |
| Der Mac erkennt deutschen Text in Bildern auf dem Gerät (Vision). | [ANNAHME] laut Dokumentation von [ocrmypdf-appleocr](https://pypi.org/project/ocrmypdf-appleocr/); der Aufruf aus einem eigenen Hilfsprogramm ist nicht erprobt |
| Text aus PDFs lesen vorhandene Bibliotheken: `unpdf` (MIT, 2,5 MB entpackt) oder `pdfjs-dist` (Apache-2.0, 37,6 MB entpackt). Sie kämen in den Server, nicht in die HTML-Datei. | [FEST] npm-Angaben; Auswahl [OFFEN] |

## Alternativen

| Alternative | Warum nicht |
|---|---|
| „KI, die erledigt“ statt „Mehrere Personen“ | nicht gewählt; Freigaben, Verlauf und Rückgängig als Grundlage bleiben, der Sprung kann später folgen |
| „Mehrere Personen“ zuerst | am schwersten nachzurüsten, nützt im Alltag aber erst, wenn andere mitarbeiten; Punkt 6 hält das Nachrüsten klein |
| Alle Sprünge erst nach 1.0 | der Februar ist durch die verschobene Verschlüsselung frei, und die Härtung in 0.9 prüft die Hintergrundarbeit gleich mit |
| Verschlüsselten Sync in 0.8 lassen | schützt Daten auf einem Server, der sie nicht lesen soll; der Anwendungsserver muss sie lesen können (ADR-0113) |
| Mitteilungen über den Sync-Server (Vorschlag in ADR-0099) | bräuchte dort Klartext und Fachlogik, gegen ADR-0082 |

## Konsequenzen

- Der Sync-Server speichert weiterhin im Klartext. Sein Datenordner ist genauso zu schützen wie die Datenbank selbst.
- 1.1 wird größer als bisher geplant, weil Eingang und Daumenbedienung zusammengehören. „Planung im Alltag“ rückt auf Oktober.
- Das Bedrohungsmodell in Dokument 07 geht von einer Person aus. Es wird vor dem Code von 1.2 erweitert.
- [OFFEN] ADR zu 1.2: eine Datenbank mit Rechten je App, oder je Person eine eigene neben einer gemeinsamen.

## Überprüfung

- Nach dem Gerätetest: Kommen Mitteilungen auf dem echten iPhone nicht zuverlässig an, tritt in 0.8 ein Kalender-Abo an ihre Stelle.
- Vor 1.2: Arbeitet dann keine zweite Person mit, wird die Reihenfolge neu bewertet.
