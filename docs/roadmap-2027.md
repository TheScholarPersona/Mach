# CUONG OS – Entwicklungsroadmap 2027

**Stand: 16. Dezember 2026 · Planungsvorschlag, keine festen Veröffentlichungstermine.**
Verbindlich bleibt bis auf Weiteres der Versionsplan aus [ADR-0056](adr/0056-versionszaehlung-und-roadmap.md) und
[Dokument 11 §4.4](architecture/11-mvp-und-implementierungsreihenfolge.md). Die Versionsfolge unten gilt erst, wenn ein neues ADR
ihn ersetzt (siehe „Abgleich mit ADR-0056“).

CUONG OS soll ein persönliches, lokal betriebenes Betriebssystem sein: Wissen, Projekte, Beziehungen und Entscheidungen an einem Ort,
mit eigenen Apps und optionaler KI. Die nächste Stufe verbindet die vorhandenen Apps enger und macht den täglichen Einsatz auf mehreren
Geräten verlässlich.

## Ausgangslage

- [FEST] **In `main` (0.6.0, `2769004`):**
  - Nexus und Studio, persönliches Wiki, Projekte, CRM und Life OS.
  - App-Verweise und Rückverweise innerhalb derselben Datenbank.
  - Mehrere lokale SQLite-Datenbanken.
  - CSV-Import mit automatischen IDs.
  - SQLite-Export mit Anhängen.
  - Manueller Markdown-Austausch mit Obsidian.
- [FEST] **Im Entwicklungsbranch, PR #11 (`bd29dea`), CI grün, noch nicht gemergt:**
  - KI-Antworten prüfen und übernehmen (ADR-0069), lokale KI über LM Studio oder Ollama (ADR-0076).
  - KI-Entwürfe für Apps (ADR-0078).
  - Markdown-Bilder, lokaler Ordnerabgleich (ADR-0072), Literaturverwaltung (ADR-0073), neue Automationen, ICM-Workflows (ADR-0075).
  - Relay-Statusseite (ADR-0077).
  - MCP-Endpunkt für lokale KI mit Ressourcen und Prompts; KI schlägt neue Apps und Ergänzungen bestehender Apps vor, die der Designer
    freigibt (ADR-0079 bis ADR-0081).
  - **Synchronisation zwischen Geräten** über einen eigenen Sync-Server (`cuong-os-sync.mjs`, ADR-0082): Apps, Einträge und Dateien,
    feldweises Zusammenführen mit Konfliktliste. Damit ist der Inhalt von 0.8 nach ADR-0056 gebaut, **noch ohne Ende-zu-Ende-Verschlüsselung**.
- [FEST] **Seit dem 13. Dezember im selben Branch dazugekommen (PR #11, CI grün):**
  - Sync im Alltag (ADR-0083): Server als Dienst, Backup und Wiederherstellung synchronisierter Datenbanken und des Server-Datenordners.
  - Befehlsmenü mit Schnellanlage (ADR-0084), Nexus persönlich mit Favoriten und „Fällig“ (ADR-0085).
  - Direktbearbeitung in der Tabelle (ADR-0086), Zusammenfassungen (Rollups, ADR-0087).
  - Aufgaben zentral (ADR-0088), Kalender über alle Apps (ADR-0089), Dokumente zentral (ADR-0090).
  - KI-Assistent mit Quellen über die lokale KI (ADR-0091).
  - Automationen: Probelauf (ADR-0092) und Freigaben (ADR-0093) – Etappe 1.2 ohne Ausführung bei geschlossener App.
  - Verweise im Markdown über Tabellen und Apps mit Rückverweisen, Umbenennen und Prüfliste (ADR-0094) – Teil von Etappe 0.9.
- [FEST] **Nach PR #11 (main):**
  - SharePoint-Paket: Apps als Listen in SharePoint Online (ADR-0095).
  - Planung für Tag und Woche mit Fokus und Verschieben (ADR-0096) – erster Schritt aus Etappe 2.0.
  - Jahresplanung: Ziele nach Quartal mit Fortschritt, Aufgaben je Monat, Zielquellen mit Vorschlag (ADR-0097).
  - Offline-Start: Begleitdatei `cuong-os-sw.js` hält die Seite im Browser vor (ADR-0098); in Chromium nachgewiesen.
- [OFFEN] **Noch nicht nachgewiesen:**
  - Manueller Gesamttest der Änderungen aus PR #11.
  - Durchgängiger Wiederherstellungstest auf den Zielgeräten.
  - Kalter Offline-Start auf dem iPhone (umgesetzt mit ADR-0098; Gerätetest Punkt 19 steht aus).
  - Sync im Alltag: iPhone und Mac über einen Mac mini im Tailscale-Netz, auch nach Offline-Arbeit.
- Hinweis: Der Ordnerabgleich (ADR-0072) ist kein Gerätesync; dafür gibt es jetzt ADR-0082.

## Geplante Etappen [EMPFEHLUNG]

| Version | Richtwert | Schwerpunkt und Ergebnis |
| --- | --- | --- |
| **0.7** | Januar | **Konsolidierung.** PR #11 prüfen und mergen. Gerätetest (`docs/geraetetest-0.1.md`) und Sync-Test auf iPhone, Mac und Mac mini. Updates mit bestehenden Daten, SQLite-Integrität, Sicherung und Wiederherstellung (auch einer synchronisierten Datenbank) testen. Dokumentation und Feature-Katalog an die nachgewiesenen Funktionen anpassen. |
| **0.8** | Februar | **Alltag vereinfachen.** Vorhandene globale Suche (ADR-0025) zum Befehlsmenü ausbauen, Schnellanlage, Nexus-Dashboard um Favoriten, Aufgaben und Erinnerungen erweitern. Tabellenbearbeitung und mobile Bedienung gezielt verbessern. Sync-Befunde aus 0.7 beheben. |
| **0.9** | März | **Wissen vernetzen.** Vorhandene Verweise ausbauen: typisierte Beziehungen, Rollups und ausgewählte Felder aus verknüpften Datensätzen (Lücke aus Dokument 11 §4.3), Verweise im Markdown, erkennbare ungültige Ziele. Am CRM-Kontakt sind Projekte, Entscheidungen und Zusagen direkt auffindbar. Schemaänderungen nur über ADR und `schema/` (normativ); bei einem Monat Richtwert Umfang klein halten. |
| **1.0** | April | **Produktivfreigabe.** Nexus, Studio, Wiki, CRM, Projekte, Aufgaben, Kalender, Dokumente und Synchronisation als getesteter Kern. Erst freigeben, wenn die Kriterien unten erfüllt sind. |
| **1.1** | Mai–Juni | **Persönlicher KI-Assistent.** Auf lokaler KI und MCP aufbauen (ADR-0076, ADR-0079 bis ADR-0081): ausgewählte Daten appübergreifend durchsuchen, Antworten mit direkten Quellenverweisen. Schreibaktionen weiter nur als Vorschlag mit Bestätigung. |
| **1.2** | Juli–August | **Automationen und Workflows.** Vorhandene Auslöser ausbauen: Bedingungen, Vorschau, Freigaben, Protokoll. [OFFEN] Ausführung bei geschlossener App: naheliegender Ort ist der Sync-Server. Der wäre dann kein reiner Speicher mehr, bräuchte Zugriff auf Klartext-Daten und damit eine eigene Entscheidung, auch gegenüber Ende-zu-Ende-Verschlüsselung. |
| **1.3** | September–Oktober | **Auswertungen.** Appübergreifende Kennzahlen, Zeitreihen und Berichte für Projekte, Beziehungen, Aufgaben und persönliche Ziele. |
| **2.0** | Ende 2027 | **Integriertes persönliches Betriebssystem.** Tages-, Wochen- und Jahresplanung, optionale Desktop- und mobile Offline-Nutzung, Erweiterungsmöglichkeiten. **Ende-zu-Ende-Verschlüsselung des Syncs** und Synchronisation von HTML-Apps, Vorlagen und Einstellungen (ADR-0082, offene Punkte). |

## Abgleich mit ADR-0056 [OFFEN]

ADR-0056 legt fest:

| Version | Inhalt |
| --- | --- |
| 0.7 | Datenmodell vervollständigen |
| 0.8 | Synchronisation |
| 0.9 | Integrationen (`forge-cli`, Node-RED, Server-API) |
| 1.0 | KI |

Gegenüber dieser Roadmap:

- **Synchronisation** (0.8 nach ADR-0056) ist bereits gebaut (ADR-0082). Die Roadmap führt sie in 0.7 als Test und in 1.0 als Freigabe; nur die Verschlüsselung wandert nach 2.0.
- **KI** wandert von 1.0 nach 1.1. Viele Grundlagen sind schon da (lokale KI, MCP, KI-Entwürfe).
- **Integrationen** (`forge-cli`, Node-RED-Baustein) stehen in dieser Roadmap nicht mehr als eigene Etappe. Zu entscheiden ist, ob sie entfallen oder in 1.2 aufgehen.
- **Datenmodell** (Rollup, Autonummer, Adresse und Geo) wandert teilweise nach 0.9. Autonummer, Adresse und Geo sind hier nicht eingeplant.

Wird diese Versionsfolge gewählt, ersetzt ein neues ADR den Versionsplan aus ADR-0056 Punkt 1. Danach werden Dokument 11 §4.4,
Meldungen im Code („ab CUONG OS 0.7“) und `release/README.md` angepasst.

## Nächste Arbeitspakete

Stand 16. Dezember 2026: Pakete 4 bis 11 sind gebaut (ADR-0084 bis ADR-0091). Paket 3 ist automatisch geprüft (ADR-0049, ADR-0083);
offen ist der Nachweis auf den Zielgeräten. Offen sind damit nur Schritte, die Geräte und eine Entscheidung brauchen: 1, 2,
der Gerätenachweis aus 3 und der „Abgleich mit ADR-0056“.

1. PR #11 prüfen und mergen; bei Bedarf in überschaubaren Paketen.
2. Gerätetest und Sync-Test mit Mac mini, Mac und iPhone; Befunde als Issues bzw. in `docs/feedback/`.
3. Datenintegrität, Backup, Wiederherstellung und HTML-Update absichern, auch für synchronisierte Datenbanken und den Datenordner des Sync-Servers. – Automatisch geprüft: Backup und Wiederherstellung synchronisierter Datenbanken und des Server-Datenordners (ADR-0083), Öffnen älterer Datenbanken über die Kompatibilitäts-Fixtures (ADR-0049). [OFFEN] Nachweis auf den Zielgeräten.
4. Befehlsmenü auf der vorhandenen globalen Suche. – [FEST] erledigt (ADR-0084).
5. Nexus-Dashboard personalisieren. – [FEST] erledigt (ADR-0085).
6. Tabellenbearbeitung verbessern. – [FEST] erledigt (ADR-0086).
7. Verknüpfte Felder und Rollups ausbauen (mit ADR). – [FEST] erledigt (ADR-0087).
8. Aufgaben zentral sichtbar machen. – [FEST] erledigt (ADR-0088).
9. Einen appübergreifenden Kalender aufbauen. – [FEST] erledigt (ADR-0089).
10. Dokumentenverwaltung weiterentwickeln. – [FEST] erledigt (ADR-0090).
11. Den optionalen lokalen KI-Assistenten ausbauen. – [FEST] erledigt (ADR-0091).

## Freigabekriterien für 1.0

- Bestehende Datenbanken lassen sich nach einem Update öffnen; Datensätze, Anhänge und Verweise bleiben erhalten (Kompatibilitäts-Fixtures, ADR-0049).
- Ein externes, verschlüsseltes Backup lässt sich in einer getrennten Datenbank wiederherstellen. Nach erneutem Öffnen werden Inhalte, Anhänge und Rückverweise geprüft.
- Die Kernabläufe funktionieren offline auf den vorgesehenen Geräten. Chromium-Tests ersetzen keinen Safari- oder iPhone-Test.
- **Synchronisation:**
  - Zwei Geräte gleichen sich nach Offline-Arbeit ab, ohne stillen Datenverlust; überschriebene Werte erscheinen in der Konfliktliste.
  - Ein Plattform-Update mit Sync-Daten läuft durch.
  - Der Datenordner des Sync-Servers ist Teil des Backup-Konzepts.
- Keine bekannten kritischen Datenverlustfehler. Single-File-HTML, Aktualisierungsanleitung und Benutzerhandbuch sind geprüft.
- Die wichtigen Anwendungsfälle sind mit überprüfbaren Abnahmekriterien im Feature-Katalog belegt (ADR-0038). Der Umfang der deutschen und englischen Oberfläche ist dokumentiert.

## Architekturprinzipien

- [FEST] Local-first und SQLite bleiben gesetzt.
- [FEST] Die eigenständige HTML-Datei bleibt verfügbar (ADR-0021). Neue Apps nutzen die vorhandene Runtime und Studio-Struktur.
- [FEST] SQLite, Markdown, CSV und JSON halten Daten portabel.
- [FEST] Kritische Änderungen sind nachvollziehbar (Journal) und rückgängig zu machen.
- [FEST] Der Sync-Server bleibt austauschbar und ohne Fachlogik (ADR-0082); jede Erweiterung braucht ein ADR.
- [FEST] Die Kernfunktionen bleiben ohne KI nutzbar. Datenzugriff und Schreibaktionen der KI bleiben unter persönlicher Kontrolle (Freigaben, Vorschläge).
- [FEST] Fahrzeug- und Immobilienverwaltung sind keine Produktfunktionen (ADR-0056).
