# Lasttest und Messwerte (Stabilisierung 0.1)

[FEST] Der Lasttest läuft über den echten Dienst (`ForgeService`) mit der Beispiel-App „Fahrzeugverwaltung“ und ist **nicht** Teil von `pnpm run verify` (Laufzeit ≈ 30 s):

```sh
FORGE_BENCH=1 FORGE_BENCH_N=50000 pnpm vitest run packages/app-service/test/load.bench.test.ts
```

## Messwerte (50 000 Fahrzeuge, Node 22, SQLite-WASM im Arbeitsspeicher)

| Vorgang | vorher | nach Stufe S1 |
|---|---:|---:|
| Import-Vorschau (Plan und Prüfung aller Zeilen) | – | 0,9 s |
| Import (eine Transaktion, mit Journal und Suchindex) | 19 s | 12 s |
| Erste Seite (500, sortiert nach Kennzeichen) | – | 40 ms |
| Nachladen (Seite bei Versatz 25 000) | – | 125 ms |
| Volltextsuche „tesla“ | – | 30 ms |
| Filter Hersteller = Kia | – | 30 ms |
| Suche über alle Apps | – | 15 ms |
| Dashboard mit 3 Widgets (Anzahl, Summe, Balken) | – | 50 ms |
| JSON-Export der Tabelle | 5,8 s | 2,1 s |
| CSV-Export der Tabelle | 15 s | 3,0 s |
| Nexus (Kennzahlen, zuletzt bearbeitet) | – | 70 ms |

## Was geändert wurde

- **Nachladen in Listen:** Tabelle, Galerie und Kanban zeigen 500 Einträge und laden beim Scrollen ans Ende (oder per „Weitere laden“) die nächste Seite. Die Zählung lautet „500 von 50.000 Einträge“.
- **Intl-Formatierer zwischenspeichern** (`packages/field-types/src/intl-cache.ts`, `numberSymbols` in foundation). Bisher entstand je Wert ein neuer `Intl.NumberFormat` bzw. `Intl.DateTimeFormat`; das prägte die Exportzeit.
- **Exporte lesen in Seiten zu 5 000** statt 500 Einträgen.
- **Import ohne Rücklesen:** Beim Massenimport liest `createRecord` den gerade geschriebenen Datensatz nicht erneut (`reload: false`).

## Einordnung

- [ANNAHME] Im Browser mit OPFS (Worker, synchrones Dateihandle) sind Schreibvorgänge 2- bis 4-mal langsamer als im Arbeitsspeicher; Abfragen ändern sich kaum. Ein Import von 50 000 Zeilen dauert dort also etwa 30–50 s. Er läuft im Worker, die Oberfläche bleibt bedienbar.
- [EMPFEHLUNG] Für Tabellen bis etwa 50 000 Einträge sind Liste, Suche, Filter und Dashboard ohne weitere Optimierung flüssig (< 150 ms).
- [OFFEN] Der Import kostet etwa 240 µs je Zeile: Einfügen, FTS-Trigger, Journal und je Anweisung ein `exec` ohne vorbereitete Anweisung. Ein Cache für vorbereitete Anweisungen im Adapter würde hier helfen. Er lohnt sich erst, wenn regelmäßig sehr große Importe vorkommen.
- [OFFEN] Die Messung auf iPhone und iPad steht noch aus (Gerätetest-Checkliste, Stufe 0.1).

## Lasttest „Alltag“ (neun Apps, langes Journal)

[FEST] Misst die Aufrufe, die beim Öffnen der Seiten laufen; ebenfalls nicht Teil von `pnpm run verify`:

```sh
FORGE_BENCH=1 pnpm vitest run --silent=false --reporter=verbose packages/app-service/test/everyday.bench.test.ts
```

Stand 28.12.2026 (rund 28 500 Einträge, 68 600 Journal-Einträge, Node, im Arbeitsspeicher, Median): Nexus 140 ms, Systemzustand 338 ms, Planung 32 ms,
Life OS 24 ms, Aufgaben 18 ms, Kalender 13 ms, erste Listenseite 10 ms, Suche 8 ms. Im Browser mit OPFS dauert die Startseite 817 ms.

Stand 02.01.2027, derselbe Test auf einem langsameren Rechner: Skyline (ADR-0116) 56 ms, zum Vergleich Nexus 226 ms und Planung 58 ms. Mit 20 000 Terminen
und 20 000 Aufgaben braucht die Skyline 60 bis 75 ms.

- [EMPFEHLUNG] Die Startseite führt bei jedem Öffnen die vollständige Integritätsprüfung aus und liest das ganze Journal. Beides lässt sich vermeiden; das ist der erste Schritt des geplanten Umbaus.
