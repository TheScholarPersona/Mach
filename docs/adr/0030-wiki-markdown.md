# ADR-0030: Wiki – Markdown-Teilmenge als Syntaxbaum, Seitenverweise über Titel

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0021](0021-single-file-build.md) (Einzeldatei, CSP), [ADR-0025](0025-volltextsuche-fts5.md) (Volltextsuche), [ADR-0026](0026-app-vorlagen.md) (Vorlagen)
- **Umkehrkosten:** gering

## Kontext

Studio 3.0 hat ein „Personal Wiki“ (Paritätsliste Zeile 16). Gebraucht werden formatierte Seiten, Verweise zwischen Seiten und die Frage „wer verweist hierher?“.
Das Schema kennt seit 0.1 den Feldtyp `long_text` mit `options.format: "markdown"`. Bisher wurde er nur als Klartext angezeigt.
Die Darstellung darf die Sicherheitsregeln nicht aufweichen: kein `innerHTML` mit Daten (Regel 4), strikte CSP, keine Skripte aus Inhalten.

## Entscheidung

1. [FEST] **Kein neuer Feldtyp und keine Schemaänderung.** Ein Wiki ist eine gewöhnliche App, deren Tabelle ein Markdown-Feld hat.
   Verweise `[[Titel]]` und `[[Titel|Text]]` zielen auf das **Hauptfeld derselben Tabelle**. Die eingebaute Vorlage „Wiki“ liefert eine solche App mit Beispielseiten.
2. [FEST] **Markdown wird im reinen Kern geparst** (`@forge/view-model/markdown.ts`, ohne DOM) zu einem Syntaxbaum, die Oberfläche baut daraus DOM-Knoten über `textContent`.
   HTML im Text bleibt Text. Links nur `http(s):` und `mailto:`; alles andere wird als Text gezeigt. Länge und Verschachtelung sind begrenzt (property-getestet: wirft nie, nur sichere Links).
3. [EMPFEHLUNG] **Eigene Teilmenge statt Bibliothek** (markdown-it, marked u. a.): Überschriften, Absätze, Listen mit Einrückung, Aufgaben, Zitate, Code, Trennlinie, fett/kursiv/durchgestrichen, Links.
   Begründung: Bibliotheken erzeugen HTML-Text (Widerspruch zu Regel 4) und bringen 30–100 KB in die Einzeldatei. Tabellen, Bilder und Fußnoten sind [OFFEN].
4. [EMPFEHLUNG] **Verweise über den Titel, nicht über die ID.** Der Text bleibt für Menschen und andere Werkzeuge lesbar (Export als Markdown funktioniert ohne FORGE).
   Vergleich ohne Groß/klein und Leerraum. Bei gleichen Titeln gewinnt der älteste Eintrag (Empfehlung: Titel eindeutig, wie in der Vorlage).
   Fehlende Seiten werden markiert und lassen sich per Klick mit vorbelegtem Titel anlegen.
5. [EMPFEHLUNG] **Umbenennen:** Ändert sich der Titel einer Seite, bietet FORGE an, die Verweise anderer Seiten mitzuändern.
   Jede Seite wird über einen eigenen `record.update`-Command geändert (Journal, Rückgängig je Seite, Versionsprüfung). Konflikte werden gezählt, nie überschrieben.
   Code (`` `…` ``, Codeblöcke) und Anzeigetexte bleiben unverändert.
6. [EMPFEHLUNG] **Rückverweise** werden bei Bedarf abgefragt (Teilstringsuche im Markdown-Feld, dann genaue Prüfung über den Parser) statt in einer Verweistabelle gespeichert.
   Der Volltextindex (ADR-0025) deckt Markdown-Felder bereits ab.
7. [FEST] Die Wiki-Logik liegt in `app-service` (für Oberfläche, später Server und Node-RED gleich). Dafür darf `app-service` das reine Paket `view-model` importieren (Dokument 05 §2).

## Folgen

- Rückverweise kosten eine Abfrage je geöffneter Seite. Bei sehr großen Wikis (≫ 10 000 Seiten) ist eine abgeleitete Verweistabelle zu prüfen – [OFFEN].
- Verweise über App- oder Tabellengrenzen hinweg (`[[App/Seite]]`) sind nicht vorgesehen – [OFFEN].
- Das Mitändern beim Umbenennen ist nicht atomar über alle Seiten; bricht es ab, bleiben einzelne alte Verweise als „fehlende Seite“ sichtbar und lassen sich erneut anpassen.
- „Knowledge Timeline“ und Wissensgraph (Zeilen 16/17) bauen auf denselben Verweisen auf (Stufen G2/G3).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Neuer Feldtyp `wiki_page` | Schemaänderung ohne Mehrwert; Markdown-Feld gibt es bereits |
| Verweise per ID (`[[tbl_…/rec_…]]`) | Text für Menschen unlesbar, Export ohne FORGE wertlos; Umbenennen ist mit Mitändern gelöst |
| Markdown-Bibliothek mit HTML-Ausgabe und Sanitizer | `innerHTML` mit Daten (Regel 4), zusätzliche Größe und Angriffsfläche |
| Gespeicherte Verweistabelle | Zusätzliche Struktur, die bei jedem Schreiben gepflegt werden muss; für persönliche Wikis unnötig |
