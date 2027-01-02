# CUONG OS – Entwicklungsroadmap 2027

**Stand: 2. Januar 2027 · verbindlich nach [ADR-0114](adr/0114-versionsplan-2027-drei-spruenge.md).** Monate sind Richtwerte, keine
Veröffentlichungstermine. Vorher galt [ADR-0099](adr/0099-versionsplan-2027.md) („erst verlässlich, dann iPhone und Alltag“), gewählt
aus vier [Roadmap-Varianten](roadmap-varianten/README.md).

CUONG OS soll ein persönliches, selbst betriebenes Betriebssystem sein: Wissen, Projekte, Beziehungen und Entscheidungen an einem Ort,
mit eigenen Apps und optionaler KI. 2027 kommen drei Sprünge dazu. Grundlage ist der Anwendungsserver
([ADR-0113](adr/0113-anwendungsserver-mit-zentraler-sqlite.md)).

## Auf einen Blick

| Version | Richtwert | Schwerpunkt |
| --- | --- | --- |
| **0.7** | Januar | Gerätetest auf echten Geräten, jetzt mit Anwendungsserver |
| **0.8** | Februar | **Sprung: CUONG OS arbeitet auch, wenn es geschlossen ist** |
| **0.9** | März | Härtung |
| **1.0** | Ende März | Freigabe |
| **1.1** | April–Juni | **Sprung: Ein Eingang für alles**, bedienbar mit dem Daumen |
| **1.2** | Juli–September | **Sprung: Mehrere Personen** |
| **1.3** | Oktober–November | Planung im Alltag |
| **2.0** | Ende 2027 | Rund ums Jahr |

## Ausgangslage

- [FEST] **In `main`:**
  - Nexus und Studio, persönliches Wiki, Projekte, CRM und Life OS; mehrere lokale SQLite-Datenbanken; Import und Export.
  - KI-Antworten prüfen und übernehmen, lokale KI über LM Studio oder Ollama, KI-Entwürfe für Apps, MCP, Assistent mit Quellen
    (ADR-0069, ADR-0076 bis ADR-0081, ADR-0091).
  - Synchronisation zwischen Geräten über einen eigenen Sync-Server (ADR-0082, ADR-0083), ohne Ende-zu-Ende-Verschlüsselung.
  - Befehlsmenü, Favoriten und „Fällig“, Direktbearbeitung, Zusammenfassungen, Aufgaben, Kalender und Dokumente zentral
    (ADR-0084 bis ADR-0090).
  - Automationen mit Probelauf und Freigaben (ADR-0092, ADR-0093), Verweise über Tabellen und Apps (ADR-0094).
  - SharePoint-Paket, Planung für Tag, Woche und Jahr, Offline-Start (ADR-0095 bis ADR-0098).
  - HTML-App als Reiter, Erscheinungsbild nach dem Corporate Design, Abgleich mit Apple Kalender, Erinnerungen und Kontakten,
    „Mein Tag“ mit Affirmation und AI Handover (ADR-0102 bis ADR-0112).
  - Anwendungsserver mit zentraler SQLite-Datenbank, Stufe 1 (ADR-0113), und darauf Mitteilungen und Apple-Abgleich bei geschlossenem
    CUONG OS (ADR-0115).
- [FEST] **Im Entwicklungsbranch, noch nicht in `main`:** Skyline, der Tag als Stadt auf der Startseite (ADR-0116).
- [OFFEN] **Noch nicht nachgewiesen:**
  - Manueller Gesamttest auf iPhone, iPad und Mac, einschließlich Anwendungsserver.
  - Durchgängiger Wiederherstellungstest auf den Zielgeräten.
  - Kalter Offline-Start auf dem iPhone (ADR-0098).
  - Sync im Alltag: iPhone und Mac über einen Mac mini im Tailscale-Netz, auch nach Offline-Arbeit.

## Teil A: Bis 1.0 [FEST]

Neue Funktionen kommen vor 1.0 nur dazu, wenn sie zu 0.8 gehören, ein Freigabekriterium erfüllen oder einen Befund beheben (ADR-0114).
Einzige Ausnahme, auf ausdrücklichen Wunsch: Skyline mit Zeitblöcken ([ADR-0116](adr/0116-skyline-startseite.md)).

### 0.7 – Gerätetest (Januar)

Gerätetest nach [Checkliste 0.7](geraetetest-0.7.md), zuerst Teil G (Anwendungsserver). Befunde als Issues oder in `docs/feedback/`, dann
beheben. Ohne diesen Test stützen sich alle Sprünge auf Ungeprüftes.

### 0.8 – CUONG OS arbeitet auch, wenn es geschlossen ist (Februar)

- **Stand [FEST]:** Umgesetzt nach [ADR-0115](adr/0115-arbeitet-auch-geschlossen.md), automatisch geprüft mit Chromium. Der Nachweis auf
  echten Geräten steht aus ([Checkliste](geraetetest-0.7.md), Teil H).
- **Inhalt:**
  - Mitteilungen auf iPhone, iPad und Mac für fällige Aufgaben, Termine und Hinweise aus Automationen; je Gerät einschaltbar, mit Ruhezeit.
  - Der Server gleicht Apple Kalender, Erinnerungen und Kontakte selbst ab.
  - Morgens liegt eine Tagesübersicht bereit: Termine, Fälliges, Fokus und Ziel des Tages.
- **Fertig, wenn:**
  - eine fällige Aufgabe sich auf einem echten iPhone meldet, während CUONG OS überall geschlossen ist – genau einmal, auch nach einem
    Neustart des Servers,
  - eine Änderung in Apple Kalender ohne geöffnete Seite nach spätestens zehn Minuten in CUONG OS steht,
  - die Tagesübersicht zur eingestellten Zeit vorliegt.
- **Rückfalllösung [EMPFEHLUNG]:** Kommen Mitteilungen auf dem iPhone nicht zuverlässig an, folgt ein Kalender-Abo, das Apple selbst meldet.

### 0.9 – Härtung (März)

Updates mit alten Datenbanken (Kompatibilitäts-Fixtures, ADR-0049), Integritätsprüfung beim Start, Ausfall und Neustart des Servers,
Zurückspielen seiner Backups. Benutzerhandbuch und Aktualisierungsanleitung. Feature-Katalog nur mit nachgewiesenen Funktionen.

### 1.0 – Freigabe (Ende März)

Wenn die Kriterien unten erfüllt sind. Verschiebt sich 1.0, verschiebt sich Teil B mit.

## Teil B: Nach 1.0

Reihenfolge [FEST], Inhalte im Einzelnen [EMPFEHLUNG].

### 1.1 – Ein Eingang für alles (April–Juni)

- **Heute:** Dateien kommen einzeln über Dateifelder und Importe herein. Der Inhalt von PDFs ist nicht durchsuchbar (ADR-0028). Vom iPhone
  lässt sich nichts an CUONG OS teilen.
- **Danach:**
  - Ein Ort für Fotos, PDFs, E-Mails, Sprachnotizen, Texte und Links: hochladen, hineinziehen oder vom iPhone über einen Kurzbefehl teilen.
  - Der Server liest Text aus PDFs und Fotos; er wird durchsuchbar.
  - CUONG OS schlägt App, Tabelle und Felder vor. Eingetragen wird erst nach Bestätigung. Ohne KI bleiben Annehmen, Suchen und Zuordnen
    von Hand möglich; Vorschläge nutzen die vorhandene lokale KI (ADR-0076).
  - Bedienung mit dem Daumen: Leiste unten mit Start, Heute, Erfassen, Suchen und Mehr; Schnellerfassen mit Datumserkennung („morgen“,
    „fr“, „24.12.“). Grundlage ist der Vergleich von vier Bedienkonzepten vom Dezember 2026.
- **Fertig, wenn:**
  - ein auf dem iPhone geteiltes PDF ohne Umweg über den Mac im Eingang liegt und sein Text auffindbar ist,
  - jeder übernommene Vorschlag im Verlauf steht und sich rückgängig machen lässt,
  - nichts ohne Bestätigung eingetragen wird.
- **Vorher zu entscheiden (ADR) [OFFEN]:** Weg für E-Mails (weitergeleitete Datei oder Abruf eines Postfachs); Sprache in Text auf dem Mac
  oder auf dem iPhone; Bibliothek für PDF-Text; Erfassen ohne Verbindung.

### 1.2 – Mehrere Personen (Juli–September)

- **Heute:** ein Passwort, eine Kennung, alle Rechte für alle Geräte.
- **Danach:**
  - Jede Person meldet sich selbst an. Einladen mit Code, einzelne Personen sperren.
  - Rechte je App: nicht sichtbar, lesen, bearbeiten, gestalten.
  - Favoriten, Mitteilungen, Hinweise und Sprache gehören der Person.
  - Der Verlauf nennt, wer etwas geändert hat. Änderungen anderer erscheinen ohne Neuladen.
- **Fertig, wenn:**
  - zwei Personen mit verschiedenen Rechten gleichzeitig arbeiten,
  - ein unerlaubter Aufruf im Kern scheitert, nicht nur in der Oberfläche ausgeblendet ist,
  - eine gesperrte Person sofort keinen Zugriff mehr hat,
  - Einträge und Verlauf aus der Zeit davor unverändert lesbar bleiben.
- **Vorher zu entscheiden (ADR) [OFFEN]:** eine Datenbank mit Rechten je App oder je Person eine eigene neben einer gemeinsamen; in wessen
  Namen Automationen laufen; erweitertes Bedrohungsmodell ([Dokument 07](architecture/07-sicherheit.md)).
- **Vorbereitung ab 0.8 [EMPFEHLUNG]:** Ziele für Mitteilungen, Erinnerungen und Inhalte im Eingang tragen von Anfang an die Kennung einer
  Person. So muss 1.2 nichts nachträglich zuordnen.

### 1.3 – Planung im Alltag (Oktober–November)

Wochenrückblick und Gewohnheiten als Haken (baut auf ADR-0096 und ADR-0097 auf). Zeitblöcke gibt es seit ADR-0116; offen ist die
Mitteilung zu Beginn eines Zeitblocks.

### 2.0 – Rund ums Jahr (Ende 2027)

Jahresrückblick. HTML-Apps, Vorlagen und Einstellungen zwischen Geräten synchronisieren (ADR-0082, offene Punkte).

## Zurückgestellt, ohne Termin [FEST]

Was gebaut ist, bleibt erhalten und gepflegt: Relay, REST-API, Webhooks, MCP, lokale KI, KI-Assistent, SharePoint-Paket, Sync-Server.
Ein zurückgestellter Punkt kommt nur über ein neues ADR in den Plan.

- **Ende-zu-Ende-Verschlüsselung des Syncs** (bisher 0.8): Entwurf [ADR-0100](adr/0100-sync-ende-zu-ende-verschluesselung.md) bleibt
  bestehen. Bis dahin speichert der Sync-Server im Klartext.
- **KI-Ausbau** (Variante C): KI, die erledigt statt nur antwortet; Suche nach Bedeutung; Zusammenfassungen; KI-Schritte in Automationen.
- **Offline-Arbeit mit dem Anwendungsserver** (Stufe 3 in ADR-0113).
- **Integrationen** (Variante D): `forge-cli`, Node-RED-Baustein, Integrations-API auf dem Sync-Server, SharePoint in beide Richtungen.
- **Datenmodell:** Feldtypen Autonummer, Adresse und Geo mit Kartenansicht (melden „geplant nach 1.0“).
- **Auswertungen** über alle Apps.

## Nächste Arbeitspakete

1. Gerätetest nach [Checkliste 0.7](geraetetest-0.7.md), zuerst Teil G; Befunde als Issues oder in `docs/feedback/`.
2. Anwendungsserver und diesen Plan (ADR-0113, ADR-0114) nach `main` bringen.
3. Mitteilungen (ADR-0115) auf iPhone und Mac nachweisen, Teil H der Checkliste; danach gilt 0.8 als fertig.
4. Liste der Härtungspunkte für 0.9 aus den Befunden ableiten.

## Freigabekriterien für 1.0

- Bestehende Datenbanken lassen sich nach einem Update öffnen; Datensätze, Anhänge und Verweise bleiben erhalten (Kompatibilitäts-Fixtures, ADR-0049).
- Ein externes, verschlüsseltes Backup lässt sich in einer getrennten Datenbank wiederherstellen. Nach erneutem Öffnen werden Inhalte, Anhänge und Rückverweise geprüft.
- **HTML-Datei ohne Server:** Die Kernabläufe funktionieren offline auf den vorgesehenen Geräten; der kalte Offline-Start auf dem iPhone ist nachgewiesen (ADR-0098, Gerätetest Punkt 7). Chromium-Tests ersetzen keinen Safari- oder iPhone-Test.
- **Anwendungsserver:** Einrichtung, Ausfall, Neustart und Zurückspielen eines Backups sind auf einem echten Mac mit iPhone nachgewiesen (Gerätetest Teil G).
- **Hintergrundarbeit:** Eine Mitteilung kommt bei überall geschlossenem CUONG OS genau einmal an.
- **Synchronisation:**
  - Zwei Geräte gleichen sich nach Offline-Arbeit ab, ohne stillen Datenverlust; überschriebene Werte erscheinen in der Konfliktliste.
  - Ein Plattform-Update mit Sync-Daten läuft durch.
  - Der Datenordner des Sync-Servers ist Teil des Backup-Konzepts.
  - Ende-zu-Ende-Verschlüsselung ist kein Kriterium mehr (ADR-0114).
- Keine bekannten kritischen Datenverlustfehler. Single-File-HTML, Aktualisierungsanleitung und Benutzerhandbuch sind geprüft.
- Die wichtigen Anwendungsfälle sind mit überprüfbaren Abnahmekriterien im Feature-Katalog belegt (ADR-0038). Der Umfang der deutschen und englischen Oberfläche ist dokumentiert.

## Architekturprinzipien

- [FEST] Local-first und SQLite bleiben gesetzt. Der Anwendungsserver (ADR-0113) ist eine zusätzliche Betriebsart mit demselben Kern.
- [FEST] Die eigenständige HTML-Datei bleibt verfügbar (ADR-0021). Was nur mit Server geht, nimmt ihr nichts weg. Neue Apps nutzen die vorhandene Runtime und Studio-Struktur.
- [FEST] SQLite, Markdown, CSV und JSON halten Daten portabel.
- [FEST] Kritische Änderungen sind nachvollziehbar (Journal) und rückgängig zu machen.
- [FEST] Rechte prüft der Kern, nicht die Oberfläche.
- [FEST] Der Sync-Server bleibt austauschbar und ohne Fachlogik (ADR-0082); jede Erweiterung braucht ein ADR.
- [FEST] Die Kernfunktionen bleiben ohne KI nutzbar. Datenzugriff und Schreibaktionen der KI bleiben unter persönlicher Kontrolle (Freigaben, Vorschläge).
- [FEST] Fahrzeug- und Immobilienverwaltung sind keine Produktfunktionen (ADR-0056).
