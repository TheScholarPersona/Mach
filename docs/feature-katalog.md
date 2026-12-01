# Feature-Katalog

Geprüfte Übersicht aller FORGE-Funktionen – fachlich (was kann man tun?) und technisch (welche Bestandteile, welche Nachweise?).
Entscheidung und Regeln: [ADR-0038](adr/0038-feature-katalog.md). Ansicht: `pnpm catalog:build` → `catalog/dist/feature-katalog.html` (auch CI-Artefakt „feature-katalog“).

## Aufbau

```
catalog/
  catalog.yaml                 Bereiche, Gruppen, Zuständigkeiten (owns), Vergleichssystem, Ausnahmen
  features/<bereich>.yaml      Features (einzige Quelle)
  review.yaml                  Prüfbestand (optional): gleiches Format + state, reason
  comparisons/studio-3.0.yaml  Lücken gegenüber FORGE Studio 3.0
tools/feature-catalog/         Prüfwerkzeug (Erkennung, Schema, Berichte, Testkörper, Analyse, Ansicht, CLI) + Tests
```

**Bestandteile** (automatisch erkannt, `node tools/feature-catalog/cli.mjs discover`):
`api` = Methoden der Dienst-Schnittstelle `ForgeApi` · `commands` = Command-Arten · `events` = Ereignisarten · `routes` = Seiten der Oberfläche (`app:data`, `app:studio`, `nexus` …).
Jeder Bestandteil gehört genau einem Bereich (`owns`) und ist in einem katalogisierten Bereich einem Feature zugeordnet.

**Bedienwege:** `oberflaeche`, `studio`, `api` (Dienst-Schnittstelle), `dateien` (Backup, Vorlagen, HTML, CSV), `entwicklung`.

**Nachweisarten:** `unit`, `integration`, `property` (Vitest, `packages/*/test`) und `e2e` (Prüfungen in `tests/e2e/forge-web.e2e.mjs`; Testname = Meldung der Prüfung ohne „[light]/[dark]“ – sie gilt nur als bestanden, wenn sie in beiden Durchläufen bestand).

## Regeln (Kurzfassung)

1. Jedes Feature hat Akzeptanzkriterien – mindestens eines der Art `effekt`; jede Regel mit Fehlercode erscheint als Kriterium der Art `regel` mit `code`.
2. Jeder Nachweis nennt unter `covers`, welche Kriterien er prüft. Ein Feature ist **nachgewiesen**, wenn jedes Kriterium einen im letzten Lauf bestandenen Nachweis hat.
3. Ein Test zählt nur, wenn er die Fähigkeit auslöst und einen Effekt bzw. die Regel zusichert – nicht nur Status oder „lädt“. Die statische Prüfung meldet Tests ohne Zusicherung (Fehler),
   mit reiner Statusprüfung und ohne Bezug zum Feature (Warnungen – Review nötig). Bei Regeln mit `code` muss der Code im Test vorkommen.
4. Wer einen Nachweis einträgt, liest den Testcode (Kriterium → auslösende Aktion → Zusicherung).
5. Die Prüfung legt nie selbst Features an. Übersprungene Tests zählen nie als bestanden.

Prüfcodes: `SCHEMA`, `UNOWNED`, `UNASSIGNED` (Fehler in katalogisierten, Hinweis in offenen Bereichen), `UNKNOWN_API/COMMAND/EVENT/ROUTE/COMPONENT/TEST/DEPENDENCY/AREA/GROUP`,
`EVIDENCE_MISSING`, `ACCEPTANCE_MISSING`, `RULE_WITHOUT_ACCEPTANCE`, `EVIDENCE_UNLINKED`, `ACCEPTANCE_UNCOVERED`, `EVIDENCE_NO_ASSERTION`, `RULE_CODE_NOT_ASSERTED`,
`EVIDENCE_FAILED`, `EVIDENCE_SKIPPED`, `EVIDENCE_NOT_RUN`, `COMPARISON_MISSING`, `DUPLICATE_ID` (Fehler) sowie `EVIDENCE_STATUS_ONLY`, `EVIDENCE_UNRELATED` (Warnungen).

## Befehle

| Befehl | Wirkung |
|---|---|
| `pnpm test` | Vitest, schreibt `reports/vitest-junit.xml` |
| `pnpm e2e` | Browser-Prüfungen, schreibt `reports/e2e-junit.xml` |
| `pnpm catalog:check` | Katalog gegen Code und Berichte prüfen (`--hints` zeigt auch Hinweise) |
| `pnpm catalog:build` | prüfen und Ansicht + `catalog.json` nach `catalog/dist/` schreiben (Teil von `pnpm run verify`) |
| `node tools/feature-catalog/cli.mjs check` | nur statisch (ohne Berichte) |

## Pflege

- Neue Funktion → Feature mit Kriterien und Nachweisen; neue Methode/Seite/Command → einem Bereich (`owns`) und einem Feature zuordnen oder begründete Ausnahme.
- Test oder E2E-Meldung umbenannt → Nachweis anpassen (`UNKNOWN_TEST`). Funktion entfernt → Feature löschen, ID nie wiederverwenden.
- Ohne passenden Test → Prüfbestand (`review.yaml`) mit Grund, statt eines Scheinnachweises.
- Bereich vollständig → `status: katalogisiert`. Alle Bereiche eingestuft → `comparisons[studio-3.0].complete: true`; dann ersetzt der Reiter „Vergleich“ die Paritätsliste.

## Stand (2026-12-01)

Zuschnitt vom Anwender bestätigt. Katalogisiert: **Wissen** (7 Features), **Sicherung** (5), **Katalog** (4), **Daten** (4), **Verknüpfungen** (3), **Studio** (2), **Formeln** (4), **Ansichten** (6), **Dashboards** (3), **Suche** (3), **Betrieb** (3) – alle 44 nachgewiesen, ohne Warnungen. Offen sind noch Dokumente, Vorlagen und HTML-Apps.
Schritt 1 (Daten, Verknüpfungen, Studio, Formeln): Die Bezugsprüfung (N4) liest jetzt auch die Hilfsfunktionen der Testdatei mit, die ein Test verwendet (z. B. `run(…)` → `parseFormula`/`evaluateFormula`) – [FEST] nur für den Bezug, Zusicherungen zählen weiterhin nur im Testkörper. Integrationstests, die ein Feature über Commands oder Abfragen prüfen, nennen diese unter `technical` (z. B. Löschregeln → `record.delete`, Formeln über Verknüpfungen → `query`, `getRecord`).
Schritt 2 (Ansichten, Dashboards, Suche, Betrieb): Vier E2E-Prüfungen hatten Meldungen mit wechselndem Inhalt (Selbsttest, dauerhafte Speicherung, Netzwerkanfragen, Konsolenfehler) und taugten nicht als Nachweis. [FEST] Sie haben jetzt feste Meldungen; die Einzelheiten stehen weiter im Log bzw. in den Einzelprüfungen des Selbsttests.
Beim Bereich Sicherung nachgeschärft: Der Test „beschädigte SQLite-Datei“ sicherte nur `ok === false` zu und prüft jetzt auch Meldung und fehlende Freigabe.
Befund beim Pilot: Eine E2E-Prüfung („Filter ‚Angelegt‘ wirkt nicht“) lief nur im Fehlerfall – vom Werkzeug als „kam im Testlauf nicht vor“ erkannt und korrigiert.
