# ADR-0086: Direktbearbeitung in der Tabelle

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung), [FEST] (Zellenänderung als gewöhnlicher Command)
- **Datum:** 2026-12-14
- **Umkehrkosten:** gering (Oberfläche und eine Dienstmethode; kein Schema, keine Migration)
- **Baut auf:** ADR-0084 (Schnellanlage), Roadmap 2027, Arbeitspaket 6 („Tabellenbearbeitung verbessern“).

## Kontext

In der Tabellenansicht führte jede Änderung über das Formular: Zeile öffnen, Feld suchen, speichern, schließen. Für
kurze Korrekturen über viele Einträge (Status, Datum, Betrag) ist das umständlich. Ein Klick auf eine Zeile öffnet das
Formular; das soll für alle bleiben, die so arbeiten.

## Entscheidung

1. [EMPFEHLUNG] **Eigener Modus „Direkt bearbeiten“** in der Werkzeugleiste der Tabellenansicht (nicht im Papierkorb,
   nicht in Galerie, Kanban, Kalender, Zeitleiste und Graph).
   - Ist er aus, bleibt alles wie bisher: Ein Klick auf eine Zeile öffnet das Formular.
   - Ist er an, öffnet ein Klick auf eine bearbeitbare Zelle den Editor in der Zelle. Das Formular erreicht man über ↗
     am Zeilenende.
   - Der Zustand gilt pro Browser (`localStorage`, mit Fehlerbehandlung) und ist Bedienkomfort, keine Fachdaten.
2. [FEST] **Nur einzeilige Feldarten** (`packages/app-service/src/cell-edit.ts`, `INLINE_TYPES`): Text, Zahlen, Betrag,
   Prozent, Datum, Uhrzeit, Zeitpunkt, Ja/Nein, Auswahl, E-Mail, Telefon, URL.
   - Langtext, Mehrfachauswahl, Verknüpfungen, Dateien, Bilder, Adresse und Geo bleiben im Formular.
   - Ebenso berechnete Felder und Rückseiten von Verknüpfungen.
   - Der Dienst prüft das selbst und lehnt sonst mit `cell.not_editable` ab.
3. [FEST] **Speichern als gewöhnliches `record.update`** (`updateCell`) mit erwarteter Version: Journal, Rückgängig,
   Synchronisation und Automationen wie bei jeder Änderung.
   - Bei `record.version_conflict` zeigt die Oberfläche einen Hinweis und lädt neu; es wird nichts überschrieben.
   - Pflichtfelder und Prüfregeln gelten unverändert. Fehler stehen in der Zelle, der Editor bleibt offen.
4. [EMPFEHLUNG] **Tastatur wie in einer Tabellenkalkulation:**
   - Enter oder F2 öffnet die Zelle.
   - Enter speichert und geht eine Zeile tiefer, Tab bzw. Umschalt+Tab speichert und springt zur nächsten bzw. vorigen
     bearbeitbaren Zelle (`nextCell`).
   - Esc verwirft die Eingabe; Verlassen der Zelle speichert.
   - Ja/Nein schaltet mit Klick oder Leertaste direkt um.
5. [EMPFEHLUNG] **Neue Zeile am Tabellenende:** Titel eingeben, Enter legt über die Schnellanlage (ADR-0084) an. Braucht die
   Tabelle mehr, öffnet sich das Formular mit dem Titel.

## Folgen

- Positiv: Kurze Änderungen über viele Einträge gehen ohne Formular, mit denselben Prüfungen und Rückgängig.
- Negativ: Auf dem iPhone bleibt die breite Tabelle seitlich scrollbar; das Formular ist dort weiterhin bequemer.
- [OFFEN] Einfügen aus der Zwischenablage über mehrere Zellen, Auswahl von Verknüpfungen in der Zelle und Pfeiltasten
  zwischen Zellen ohne Bearbeitung sind nicht Teil dieses Schritts.

## Prüfung

- `packages/app-service/test/cell-edit.test.ts`: Feldarten, Tab-Reihenfolge, Dienst mit Rückgängig, `cell.not_editable`,
  `record.version_conflict`, Pflichtfeld.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0086: Direktbearbeitung“: Modus ein und aus, Zelle ändern, Rückgängig, Esc,
  neue Zeile, Öffnen im Formular.
