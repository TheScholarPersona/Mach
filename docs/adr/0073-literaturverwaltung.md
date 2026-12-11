# ADR-0073: Literaturverwaltung als Vorlage „Literatur“ mit BibTeX/RIS, APA-Verzeichnis und Zitaten [@schlüssel]

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-11
- **Umkehrkosten:** gering (Vorlage und Kennzeichen `x-cuong-literatur`; Zitate sind gewöhnlicher Markdown-Text)
- **Erweitert:** ADR-0026 (App-Vorlagen), ADR-0030 (Markdown und Wiki), ADR-0044 (JSON-Import), ADR-0054 (Kennzeichen für Fachvorlagen)

## Kontext

Gewünscht ist eine einfache Literaturverwaltung, um den Überblick über gelesene und zu lesende Quellen, Zitate und deren Verwendung zu
behalten – deutlich kleiner als Citavi oder Zotero, aber im Austausch mit ihnen. Notizen entstehen im Wiki (ADR-0030, ADR-0063); Quellen
sollen dort zitiert werden können. Eine eigene Anwendung neben CUONG OS würde Speicher, Sicherung und Suche doppeln.

## Entscheidung

1. [FEST] **Vorlage „Literatur“** (`schema/templates/literatur.forgetemplate.json`, Kennzeichen `x-cuong-literatur: 1`) mit den Tabellen
   Quellen, Personen, Zitate & Notizen und Projekte. Quellen haben Titel (Hauptfeld), Zitierschlüssel (eindeutig), Art, Autoren als Text
   „Nachname, Vorname; …“ (Reihenfolge zählt; ohne Komma = Organisation), Jahr, Status (Leseliste), Bewertung, bibliografische Angaben,
   Schlagworte, Zusammenfassung, Notizen (Markdown), PDF und n:m-Verknüpfungen zu Personen und Projekten. Felder werden über ihre
   Schlüssel gefunden; Ansichten, Formulare und Felder bleiben im Studio frei änderbar.
2. [FEST] **Einlesen von BibTeX und RIS** (`parseBibliography` in `@forge/app-service`, ohne neue Abhängigkeit): `@string`, Verkettung,
   LaTeX-Akzente, Namen „Vorname Nachname“ und Organisationen in Klammern; RIS mit den üblichen Kürzeln. Erst Vorschau, dann ein
   Import über den JSON-Import (ADR-0044) in **einer** Transaktion mit Journal und Rückgängig. Neue Personen entstehen aus den Autoren und
   werden verknüpft; optional wird ein Projekt zugeordnet.
3. [FEST] **Dubletten** werden nicht eingelesen: gleiche DOI, gleiche ISBN (ISBN-10 als ISBN-13 verglichen) oder gleicher Titel und Jahr
   (ohne Groß/klein, Akzente und Satzzeichen) – gegen vorhandene Quellen und innerhalb der Datei.
4. [FEST] **Zitierschlüssel**: aus der Datei übernommen, wenn gültig und frei, sonst Nachname des ersten Autors + Jahr (+ a, b, …).
5. [FEST] **Literaturverzeichnis im Stil APA 7 mit deutschen Begriffen** (Hrsg., Aufl., S., o. J.) für markierte Quellen, die eines Projekts
   oder alle; sortiert nach erstem Namen, Jahr, Titel; kopierbar als Text oder Markdown (*kursiv*), speicherbar als .md. Export als BibTeX
   und RIS; fehlende Zitierschlüssel werden dabei vorgeschlagen, aber nicht gespeichert.
6. [FEST] **Zitate im Markdown** in der Schreibweise von Pandoc: `[@schlüssel]`, `[@schlüssel, S. 12]`, `[@a; @b]` – in jedem
   Markdown-Feld jeder App. Die Ansicht zeigt „(Ahrens, 2017, S. 12)“ und öffnet per Klick die Quelle; nicht gefundene Schlüssel sind
   gekennzeichnet. Aufgelöst wird gegen die Quellen aller Literatur-Apps des Arbeitsbereichs (bei gleichem Schlüssel die erste App).
   Die Quelle zeigt „Zitiert in“ mit allen Einträgen, die sie zitieren.
7. [EMPFEHLUNG] Zitate nutzen bewusst nicht `[[…]]`: Wiki-Verweise bleiben innerhalb einer Tabelle (ADR-0030) und legen fehlende Seiten an;
   `[@…]` ist mit Pandoc und Obsidian-Plugins austauschbar und bleibt in exportierten Markdown-Dateien lesbar.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Eigene Anwendung neben den Apps | zweite Navigation, eigener Speicher, eigene Sicherung |
| Fremde Bibliothek für BibTeX/RIS und Zitierstile (citeproc) | groß; Hunderte Stile sind für den Überblick nicht nötig; Lizenz- und Größenprüfung für die Einzeldatei |
| Daten per DOI aus dem Internet holen (Crossref) | bräuchte Netzzugriff auf einen fremden Dienst; als Option später möglich |
| Autoren nur als Verknüpfung zu Personen | n:m hat keine Reihenfolge; die Reihenfolge der Autoren gehört zum Zitat |
| Zitate als `[[schlüssel]]` | kollidiert mit Seitenverweisen und „Seite anlegen“ |

## Folgen

- Die Personen-Verknüpfung wird beim Einlesen gesetzt; beim Bearbeiten der Autoren von Hand bleibt sie, wie sie ist.
- Die Auflösung der Zitate liest die Quellen bei jeder Anzeige; bei sehr vielen Quellen ist das zu messen.
- [OFFEN] Weitere Zitierstile (z. B. DIN ISO 690, Harvard), Abruf per DOI/ISBN, Anmerkungen im PDF, Word-Erweiterung.
- [OFFEN] Verzeichnis „nur zitierte Quellen“ einer Seite oder eines Projekts.
