# 10 – Teststrategie

## 1. Leitlinie

Getestet wird nach **Schaden bei Fehlern**, nicht nach Codezeilen. Höchste Priorität haben alle Pfade, die Daten schreiben, umwandeln, migrieren, exportieren oder wiederherstellen.

| Priorität | Bereich | Ziel |
|---|---|---|
| P0 | Migrationsplaner und -ausführung, Feldtyp-Codecs, Backup/Restore, Import/Export, Journal | Abdeckung der Zweige ≥ 95 %, Property-Tests, Fixtures aller Versionen |
| P1 | Validierung der Definitionen, Query-Compiler, Commands, Formel-Engine | ≥ 90 %, Property-Tests für Parser |
| P2 | UI-Renderer, Studio-Designer | Komponententests für Logik, E2E für Hauptabläufe |
| P3 | Optik, Animationen | manuelle Prüfung, visuelle Regressionstests optional |

## 2. Testebenen

| Ebene | Werkzeug | Läuft gegen | Beispiele |
|---|---|---|---|
| Unit | Vitest | reine Funktionen | Codecs (`parse`/`toSql`/`fromSql` Rundreise), Upgrader, HLC, ID-Format, Kanonisierung |
| Property-basiert | `fast-check` | reine Funktionen + SQLite | zufällige Definitionen sind entweder ungültig oder erzeugen ein gültiges Schema; Diff(a,b) angewendet auf a ergibt b; Export → Import ist Identität; Formel `print(parse(s))` ist stabil |
| Integration | Vitest + **echtes SQLite** (WASM in Node bzw. `better-sqlite3`) | `data-engine`, `app-service` | Migration auf echten Daten, Fremdschlüssel, Unique-Indizes, Transaktions-Rollback bei Fehlern mitten in einer Migration |
| Kompatibilität | Vitest + Fixtures | `tests/fixtures/` | Datenbanken und Definitionen jeder veröffentlichten Version werden geöffnet, migriert, geprüft |
| Single-File | Playwright + Skript | `dist/forge.html` | genau eine Pflichtdatei; Größenbudget; Start mit blockiertem Netzwerk ohne eine einzige Anfrage; bytegleicher Doppel-Build; CSP ohne Verstöße |
| E2E | Playwright (Chromium **und WebKit**) | gebaute `forge.html` | App anlegen → Tabelle → Felder → Datensätze → Export → neuer Workspace → Import → identisch |
| Persistenz | Playwright + manuelle Geräteprüfung | OPFS | Neuladen, Browser-Neustart, Speicher voll, zwei Tabs |
| Leistung | Vitest-Bench | `data-engine` | 100 000 Datensätze: Abfrage mit Filter + Sortierung < 100 ms auf MacBook; Scrollen ohne Ruckeln (virtuell) |
| Sicherheit | Vitest + Lint | Parser, Renderer | bösartige Labels (`"; DROP TABLE`, `<script>`), riesige Eingaben, ReDoS-Muster, CSV-Injection |
| Barrierefreiheit | eigene Prüfung im E2E nach jedem Klick (Stufe S1b, ohne Zusatzbibliothek); [OFFEN] `axe-core` als Ergänzung, falls die Abhängigkeit begründet wird | alle im Durchlauf erreichten Seiten und Dialoge | zugängliche Namen, Dialog- und Bildnamen, eindeutige IDs, `lang`, Zielgröße ≥ 24 px (WCAG 2.2 AA 2.5.8), sichtbarer Tastaturfokus |

**Hinweis [ANNAHME]:** Playwright-WebKit entspricht nicht exakt Safari auf iOS. Deshalb gibt es zusätzlich eine **manuelle Geräte-Checkliste** (iPhone, iPad, MacBook) pro Release, siehe §4.

## 3. Unveränderliche Fixtures

Für jede veröffentlichte Version gibt es Fixtures (Ablage seit 0.1, ADR-0049):

- `packages/definition/test/fixtures/vN/*.forge.json` – Definitionen im Format N,
- `packages/app-service/test/fixtures/compat-<forgeVersion>/` – Dateien, die genau diese Version geschrieben hat: Backup (enthält den
  Workspace als SQLite), verschlüsseltes Backup, `forge.data`, CSV, Vorlage; geprüft von `test/compat/compat-<forgeVersion>.test.ts`.

Fixtures werden beim Release erzeugt und danach **nie verändert oder gelöscht**. So wird Rückwärtskompatibilität über Jahre prüfbar.

## 4. Manuelle Geräte-Checkliste (pro Release)

Ausführliche Liste für 0.1: [Gerätetest 0.1](../geraetetest-0.1.md).

1. Installation als Home-Bildschirm-App auf iPhone und iPad.
2. Daten anlegen, App schließen, Gerät neu starten, Daten vorhanden.
3. Flugmodus: App starten, Daten lesen und ändern.
4. Backup über Teilen-Dialog in die Dateien-App, Restore auf einem anderen Gerät.
5. Status von `navigator.storage.persist()` und Speicherverbrauch prüfen.
6. Bedienung mit Tastatur (iPad mit Tastatur, MacBook) und VoiceOver-Stichprobe.

## 5. CI-Pipeline

```
gen:check (Validator aktuell) → lint (ESLint, Paketgrenzen, verbotene APIs) → typecheck → unit + property → integration (SQLite, ab Phase 2)
  → kompatibilität (fixtures) → build (forge.html) → single-file-prüfung → e2e (chromium; webkit offen) → audit (Schwachstellen; Lizenzen, Secrets offen)
```

Lokal: `pnpm run verify`. In GitHub Actions: `.github/workflows/ci.yml`. Ein Release wird nur aus einem grünen Lauf gebaut. Builds sind reproduzierbar (gepinnte Toolchain über `packageManager` und `.nvmrc`, Lockfile, keine Netzwerkzugriffe zur Laufzeit).
