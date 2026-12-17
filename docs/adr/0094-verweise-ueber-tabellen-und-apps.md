# ADR-0094: Verweise im Markdown über Tabellen und Apps

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Schreibweise, Prüfliste), [FEST] (kein neues Speicherformat, Präfix nur bei vorhandenem Namen)
- **Datum:** 2026-12-17
- **Umkehrkosten:** gering (Auflösung beim Lesen; Verweise bleiben Text im Markdown, kein Schema, keine Migration)
- **Baut auf:** ADR-0030 (Wiki, [[Titel]] in derselben Tabelle), ADR-0063 (Seite als Dokument), ADR-0066 (App-Verweise
  außerhalb des Markdowns), ADR-0067 (Obsidian), Roadmap 2027, Etappe 0.9 („Verweise im Markdown, erkennbare ungültige Ziele“;
  „am CRM-Kontakt sind Projekte, Entscheidungen und Zusagen direkt auffindbar“).

## Kontext

[[Titel]] zeigt bisher nur auf Seiten derselben Tabelle. Wer im Wiki über ein Treffen schreibt, kann den Kontakt im CRM oder das
Dokument im Tresor nicht im Text verlinken; dafür gibt es nur die App-Verweise neben dem Text (ADR-0066). Ein Verweis, dessen Ziel
umbenannt oder gelöscht wurde, fällt nur auf, wenn man die Seite öffnet.

## Entscheidung

1. [FEST] **Schreibweise:** `[[Tabelle/Titel]]` (andere Tabelle derselben App) und `[[App/Tabelle/Titel]]` (andere App), mit
   Anzeigetext wie bisher: `[[CRM/Kontakte/Anna Müller|Anna]]`. Vergleich ohne Groß/klein und Leerraum.
   - Ein Präfix zählt nur, wenn es eine vorhandene, nicht archivierte Tabelle bzw. App und Tabelle benennt
     (`linkCandidates`). Sonst ist der ganze Text der Titel in derselben Tabelle; Titel wie „Q1/2027“ bleiben möglich.
   - Reihenfolge: Tabelle der eigenen App, dann App/Tabelle, zuletzt der ganze Text in derselben Tabelle.
   - [ANNAHME] Der Schrägstrich passt zu Obsidian, wo [[Ordner/Seite]] einen Pfad meint; die Markdown-Ordner aus ADR-0063/0067
     legen Tabellen aber nicht als Ordner mit diesen Namen ab, dort lösen solche Verweise also nicht von selbst auf.
2. [FEST] **Auflösen beim Lesen:** `wikiResolve` liefert zu jedem Ziel App, Tabelle, Eintrag und Titel. Gespeichert wird nur der
   Text; es gibt keinen Index und kein neues Format.
3. [EMPFEHLUNG] **Oberfläche:**
   - Ein Klick auf ein Ziel in einer anderen Tabelle oder App öffnet den Eintrag dort.
   - Fehlt das Ziel und nennt das Präfix eine Tabelle (`wikiLinkPlace`), bietet CUONG OS „„Titel“ in „App › Tabelle“
     anlegen?“ an und öffnet dort ein neues Formular mit dem Titel.
   - Rückverweise (`wikiBacklinks`) kommen aus Markdown-Feldern aller Apps, mit Ort („Wissen › Seiten“). Tabellen ohne eigene
     Markdown-Felder (z. B. CRM-Kontakte) zeigen das Feld „Rückverweise“, sobald es welche gibt.
4. [FEST] **Umbenennen:** Das Mitändern (ADR-0030) erfasst jetzt auch `[[Tabelle/Titel]]` und `[[App/Tabelle/Titel]]` in anderen
   Tabellen und Apps und wird für jede Tabelle angeboten, nicht nur für Wiki-Tabellen. Jede Seite ist ein eigener Command mit
   Journal und Rückgängig.
5. [EMPFEHLUNG] **Prüfliste:** „Systemzustand → Verweise prüfen“ (`wikiBrokenLinks`) listet Verweise ohne Ziel mit Seite, App,
   Tabelle und „Öffnen“. Je Tabelle höchstens 2000 Einträge, insgesamt höchstens 500 Treffer; `truncated` sagt, ob es mehr gibt.
   Die Liste läuft nur auf Knopfdruck, nicht bei jedem Öffnen der Seite.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Verweise über IDs (`[[rec:…]]`) | robust gegen Umbenennen, aber unlesbar und nicht mit Obsidian verträglich; Umbenennen ändert Titelverweise ohnehin mit |
| Eigene Schreibweise mit Doppelpunkt (`[[Kontakte:Anna]]`) | kollidiert mit Titeln wie „ADR: …“; „/“ ist in Titeln seltener und entspricht Pfaden |
| Index der Verweise in einer Tabelle | schneller bei sehr vielen Seiten, aber neues Speicherformat und Migration; [OFFEN], falls die Suche zu langsam wird |

## Folgen

- Positiv: Wiki, CRM, Projekte und Dokumente lassen sich im Text verbinden; am Kontakt ist sichtbar, wo er erwähnt wird.
  Kaputte Verweise werden auffindbar.
- Negativ: Rückverweise und Umbenennen durchsuchen alle Markdown-Felder aller Apps (je Tabelle bis 2000 Treffer der Textsuche).
  Wird eine Tabelle oder App umbenannt, zeigen Verweise mit dem alten Namen ins Leere; die Prüfliste findet sie.
- [OFFEN] Mitändern beim Umbenennen von Tabellen und Apps; Wissensgraph (ADR-0032) mit Kanten über Apps; eigene Ansicht der
  Rückverweise in der CRM-Oberfläche; Vorschläge beim Tippen von [[.

## Prüfung

- `packages/app-service/test/wiki-links.test.ts`: Kandidaten, Auflösen über Apps, Rückverweise mit Ort, Umbenennen über Apps mit
  Anzeigetext, Prüfliste.
- `packages/app-service/test/wiki.test.ts`: bisheriges Verhalten in derselben Tabelle (Ziele tragen jetzt App und Tabelle).
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0094“: Sprung in den Tresor, Rückverweis dort, Prüfliste mit „Öffnen“, fehlendes
  Ziel im Tresor anlegen.
