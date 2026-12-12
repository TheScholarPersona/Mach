# Stage 02 – Beschreiben

## Inputs
- Layer 4: Liste aus Stage 01; der betroffene Bereich `catalog/features/<bereich>.yaml`.
- Layer 3: `catalog/catalog.yaml` (Bereiche, Gruppen, `owns`), Regeln 1 und 5 in [docs/feature-katalog.md](../../../../feature-katalog.md),
  die ADR der Funktion.
- Nicht laden: andere Bereiche, Testcode (kommt erst in Stage 03).

## Ablauf
- **Zuständigkeit:** Neue Methode, Seite oder Command in `owns` **genau eines** Bereichs in `catalog/catalog.yaml` eintragen.
- **Bestehendes Feature erweitern** statt ein neues anlegen, wenn die Fähigkeit für den Anwender dieselbe ist.
- **Neues Feature:**
  - `id` (`<bereich>.<name>`, nie wiederverwenden), `title`, `group`, `summary` in der Sprache des Anwenders;
  - `usage` je Bedienweg (`oberflaeche`, `studio`, `api`, `dateien`, `entwicklung`);
  - `rules`;
  - `technical`: `components`, `api`, `routes`, `commands`. Die Methode gehört auch hier hinein.
- **Akzeptanzkriterien:** mindestens eines der Art `effekt` (was ändert sich beobachtbar?). Jede Regel mit Fehlercode wird ein
  Kriterium der Art `regel` mit `code`.
- Entfernte Funktion: Feature löschen; die ID wird nie neu vergeben.

## Outputs
- Geänderte `catalog/features/<bereich>.yaml` und ggf. `catalog/catalog.yaml`.

## Verify
- Die Zusammenfassung beschreibt den Nutzen, nicht die Umsetzung.
- Jedes Kriterium ist prüfbar (Aktion → beobachtbarer Effekt).

## Review Gate
- Neuer Bereich oder neue Gruppe: Zuschnitt mit dem Anwender abstimmen. Sonst weiter zu Stage 03.
