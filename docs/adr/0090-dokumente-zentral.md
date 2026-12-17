# ADR-0090: Dokumente zentral

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung), [FEST] (nur lesen, Quellen)
- **Datum:** 2026-12-15
- **Umkehrkosten:** gering (eine Seite und eine Dienstmethode; kein Schema, keine Migration, keine Einstellung)
- **Baut auf:** ADR-0027 (Datei- und Bildfelder), ADR-0028 (Dokumententresor), Roadmap 2027, Arbeitspaket 10
  („Dokumentenverwaltung weiterentwickeln“).

## Kontext

Dateien liegen in Datei- und Bildfeldern vieler Apps: im Dokumententresor, als Fotos, als Anhänge in CRM, Projekten und Wiki.
Gefunden werden sie bisher nur in ihrer App, über die Tabellensuche (Dateinamen im Suchindex, ADR-0028). Wer „den Mietvertrag“
oder „das Foto vom Unfall“ sucht, muss wissen, in welcher App er liegt. Die Roadmap nennt Dokumente als Teil des getesteten Kerns
für 1.0; Arbeitspaket 10 ist nur als Überschrift beschrieben.

## Entscheidung

1. [FEST] **Quelle sind alle Datei- und Bildfelder aller Apps.** Es gibt keine Einstellung und keine eigene Ablage.
   - Ausgenommen sind Einträge im Papierkorb, archivierte Tabellen und archivierte Felder.
   - Je Tabelle höchstens 1000 Einträge mit Dateien, insgesamt höchstens 2000 Dateien in der Liste, sonst ein Hinweis
     (`truncated`).
2. [FEST] **`documents({ text, kind, appId })`** liest nur und liefert je Datei App, Tabelle, Eintrag, Feld, Name, Größe,
   MIME-Typ, Art und Änderungszeit des Eintrags, neueste Einträge zuerst.
   - Art (`docKind`): Bilder, PDF, Text, Office, Andere – aus MIME-Typ, bei allgemeinem Typ aus der Endung.
   - Suche (`docMatches`): alle Wörter im Dateinamen oder im Titel des Eintrags, ohne Groß-/Kleinschreibung und Akzente.
   - Zähler je Art (ohne den Art-Filter) und je App (ohne den App-Filter), damit die Filter zeigen, was sie bringen.
   - Summe: verschiedene Dateien nach Inhalt (SHA-256) und deren Größe; eine Datei in zwei Einträgen zählt einmal.
   - Geprüft: `documents.kind` (unbekannte Art), `documents.text` (Suchtext über 200 Zeichen).
3. [EMPFEHLUNG] **Seite „Dokumente“** in der Seitenleiste und im Befehlsmenü.
   - Suchfeld (verzögert), Arten mit Anzahl, Auswahl der App bei mehreren Apps.
   - Je Datei Vorschaubild bzw. Endung, Name, Größe, Eintrag, Tabelle, App und Datum.
   - Ein Klick öffnet den vorhandenen Betrachter (ADR-0028: Bilder, Text bis 2 MB, sonst „Öffnen / Teilen“); der Pfeil öffnet
     den Eintrag in seiner App. Ändern, Ersetzen und Fassungen bleiben im Eintrag.
   - Suche, Art und App gelten bis zum Neuladen.

## Folgen

- Positiv: Jede Datei ist in einem Schritt auffindbar, ohne neue Datenstruktur und ohne Schreibwege. Journal, Sync,
  Versionen und Aufräumen bleiben unverändert.
- Negativ: Die Liste wird bei jedem Aufruf neu aus allen Tabellen gelesen; bei sehr vielen Dateien greift die Obergrenze.
  Ordnung (Ordner, Schlagworte) kommt aus den Feldern der Quelltabellen, nicht aus der Seite.
- [OFFEN] Weiter offen aus ADR-0028: PDF-Anzeige in der App und Volltext aus PDFs. Ebenfalls nicht Teil dieses Schritts:
  Hochladen auf der Seite, Mehrfachauswahl zum Herunterladen als ZIP, Fristen („gültig bis“) über alle Apps.

## Prüfung

- `packages/app-service/test/documents-overview.test.ts`:
  - Art aus MIME-Typ und Endung, Suche ohne Akzente, Prüfung der Anfrage;
  - Dateien aus zwei Tabellen, Papierkorb ausgenommen, Summe ohne doppelte Dateien, Filter nach Art und App,
    Suche nach Dateiname und Eintrag, `documents.kind` und `documents.text`.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0090“: Dateien aus Fahrzeug-App und Dokumententresor, Filter „Bilder“,
  Suche nach dem Eintrag, Vorschau, Eintrag öffnen.
