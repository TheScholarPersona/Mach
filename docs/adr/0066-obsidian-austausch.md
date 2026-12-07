# ADR-0066: Austausch mit Obsidian – Wikilinks, Anhänge, Unterordner, „In Obsidian öffnen“

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Erweitert:** ADR-0063 (Format und Zuordnung bleiben; löst dort die [OFFEN]-Punkte zu Bildern und Unterordnern)
- **Umkehrkosten:** gering (nur Austauschformat und Oberfläche; keine Änderung an Schema oder Speicherung)

## Kontext

Der Anwender nutzt Obsidian neben CUONG OS und hat sich für „Weg 2“ entschieden: den bestehenden Markdown-Ordner (ADR-0063)
Obsidian-gerecht machen, statt eines laufenden Abgleichs über das Relay. Bisher blieben Bilder als Text, Ordner wurden nicht abgebildet,
Verknüpfungen standen als bloßer Name im Kopf und nur Tabellen mit Markdown-Feld ließen sich ausgeben. Der Anwender arbeitet in Safari
auf iPhone, iPad und Mac; ein Ordner lässt sich dort nicht dauerhaft beschreiben (ADR-0061).

## Entscheidung

1. [FEST] **Verknüpfungen als Wikilinks:** Im Ordner-Export stehen Verknüpfungen als `"[[Name]]"` im YAML-Kopf (in Obsidian anklickbar).
   Beim Einlesen – und im Dokument-Editor – werden `[[Name]]` und `[[Name|Text]]` wieder zum Namen. Wikilinks im Inhalt bleiben Text,
   wie bisher (CUONG OS löst sie selbst auf, ADR-0030); Dateinamen entsprechen den Titeln, also finden sie sich auch in Obsidian.
2. [FEST] **Anhänge:** Datei- und Bildfelder erscheinen im Kopf als Links `[[attachments/name.ext]]`; die Inhalte liegen in der .zip unter
   `attachments/` (gleicher Name, anderer Inhalt → „name (2).ext“). Beim Einlesen werden Anhänge über den Pfad relativ zur Notiz, ab der
   Wurzel oder – wie in Obsidian – über einen eindeutigen Dateinamen gefunden. Im Inhalt eingebettete Dateien (`![[bild.png]]`,
   `![](pfad)`) kommen ins erste passende Datei- bzw. Bildfeld, das nicht im Kopf steht; der Text bleibt für Obsidian erhalten.
3. [FEST] **Vorschau ohne Seiteneffekt:** Die Vorschau berechnet nur Prüfsummen; erst beim Einlesen kommen Anhänge in die Dateiablage
   (inhaltsadressiert – nicht verwendete räumt die Bereinigung später ab). Fehlende verlinkte Anhänge werden gemeldet; ein gleichnamiger
   vorhandener Anhang des Eintrags bleibt.
4. [FEST] **Unterordner:** optional nach einem Text-, Auswahl- oder einfachen Verknüpfungsfeld (`document.folder_field` sonst).
   Beim Einlesen füllt der Ordner das Feld, wenn die Eigenschaft im Kopf fehlt. Die Wurzel eines Vaults (Ordner mit `.obsidian`, sonst
   ein gemeinsamer oberster Ordner mit weiteren Ordnern darunter) zählt nicht als Unterordner.
5. [FEST] **Notizen für alle Tabellen mit Text-Titel:** Der Ordner-Austausch braucht kein Markdown-Feld mehr (`noteLayout`); Text ohne
   Inhaltsfeld wird beim Einlesen übergangen und gemeldet. Der Dokument-Modus im Formular bleibt wie in ADR-0063.
6. [EMPFEHLUNG] **„In Obsidian öffnen“:** Knopf im Eintrag (bei Seiten oder wenn ein Vault eingetragen ist) öffnet
   `obsidian://open?vault=…&file=<Ordner im Vault>/<Unterordner>/<Titel>`. Vault-Name, Ordner im Vault und Unterordner-Feld sind
   gerätebezogen und liegen je Tabelle im Browser (localStorage), nicht in der App-Definition. Vorschlag ohne Einstellung:
   ein Feld namens „Ordner“ oder „Bereich“.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Laufender Abgleich über das Relay (Weg 3) | nur auf dem Mac mit laufendem Relay; Konfliktregeln nötig – später per eigenem ADR |
| Eigenes Obsidian-Plugin | zweite Codebasis; bringt gegenüber Weg 3 wenig |
| Anhänge in den .md-Dateien (Base64) | Obsidian zeigt sie nicht als Dateien; riesige Notizen |
| Vault-Einstellungen in der App-Definition | der Vault-Name ist je Gerät verschieden; die Definition reist mit Export und Backup |

## Folgen

- Der Standard-Export des Wikis legt Seiten jetzt in Unterordnern nach „Bereich“ ab (abwählbar). Ältere Exporte bleiben einlesbar.
- Bilder im Inhalt werden in CUONG OS weiter als Text angezeigt. [OFFEN] `![[bild.png]]` in der Markdown-Ansicht aus dem Bildfeld des Eintrags anzeigen.
- [OFFEN] Laufender Abgleich mit einem Vault über das Relay (Weg 3) – per eigenem ADR, falls der Handabgleich zu umständlich wird.
