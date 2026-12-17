# ADR-0070: Eingebettete Bilder in Markdown aus den Dateien des Eintrags anzeigen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-08
- **Umkehrkosten:** gering (nur Anzeige; gespeicherter Text bleibt unverändert)
- **Erweitert:** ADR-0030 (Markdown-Teilmenge: „Bilder“ waren [OFFEN]) und ADR-0067 (löst dort den [OFFEN]-Punkt `![[bild.png]]` in der Ansicht)

## Kontext

Notizen aus Obsidian betten Bilder als `![[bild.png]]` oder `![Text](attachments/bild.png)` ein. Beim Einlesen eines Vaults landen die
Bilder im Bildfeld des Eintrags (ADR-0067), im Inhalt standen sie aber nur als Text – genauer: als Wiki-Verweis auf eine Seite „bild.png“,
die es nie gibt. Fremde Bildadressen dürfen nicht geladen werden (Regel 10, keine externen Ressourcen).

## Entscheidung

1. [FEST] **Syntax:** Der Markdown-Parser kennt den Knoten `embed` für `![[Ziel]]`, `![[Ziel|Text]]`, `![[Ziel|300]]` bzw. `![[Ziel|300x200]]`
   (Breite in Pixeln, wie Obsidian) und für `![Text](relativer/pfad.png)`. Adressen mit Schema (`https:`, `data:` …) und absolute Pfade
   werden nie eingebettet; `![x](https://…)` bleibt wie bisher Text mit Link.
2. [FEST] **Quelle sind nur die Dateien des Eintrags:** Angezeigt wird die Datei aus einem Bild- oder Dateifeld desselben Eintrags, deren
   Name zum Ziel passt (ohne Ordner, Groß/klein und Unicode-Schreibweise egal). Bilder erscheinen als `<img src="blob:…">` aus der geprüften
   Dateiablage, andere Dateien als Knopf zum Betrachter; ohne passende Datei ein gekennzeichneter Platzhalter. Kein innerHTML.
3. [FEST] **Eingebettete Ziele sind keine Wiki-Verweise:** Sie zählen nicht als Verweis (Rückverweise, Mind, Umbenennen); beim Umbenennen
   einer Seite bleiben `![[…]]` unverändert.
4. [EMPFEHLUNG] Im Formular zählt die aktuelle Eingabe: Ein eben gewähltes, noch nicht gespeichertes Bild erscheint bereits in der Ansicht.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Bilder aus anderen Einträgen oder der ganzen Dateiablage suchen | mehrdeutig (gleiche Namen), langsam; Obsidian-Import legt die Bilder ohnehin beim Eintrag ab |
| Fremde Bildadressen laden | externe Ressource, verrät Nutzung; widerspricht Regel 10 |
| Text beim Einlesen in eine eigene Syntax umschreiben | ändert die Notiz; der Rückweg nach Obsidian bräuchte die Umkehrung |

## Folgen

- Bisherige `![[bild.png]]` erscheinen nicht mehr als fehlende Wiki-Seite; Rückverweise auf „Seiten“ wie `bild.png` entfallen.
- [OFFEN] Bilder per Ziehen in den Text einfügen (lädt ins Bildfeld und schreibt `![[name]]`) – mögliche Ergänzung.
