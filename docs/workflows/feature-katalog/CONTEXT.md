# Workflow „Feature-Katalog“

Pflegt den geprüften Feature-Katalog (ADR-0038) als ICM-Pipeline (ADR-0074). Regeln und Prüfcodes stehen in
[docs/feature-katalog.md](../../feature-katalog.md); dieser Workflow sagt, **in welcher Reihenfolge** und **mit welchem Kontext**
gearbeitet wird. Er läuft als Teil von Stage 03 des [Funktionsschritts](../funktionsschritt/CONTEXT.md) oder allein, wenn
nur der Katalog gepflegt wird.

## Die fünf Kontextebenen am Katalog

| Ebene | Funktion | Dateien |
|---|---|---|
| 0 Identität | Regeln des Repositorys | `AGENTS.md` |
| 1 Routing | Wohin führt „Feature-Katalog“? | [docs/CONTEXT.md](../../CONTEXT.md) |
| 2 Stage-Contract | Was tue ich jetzt? | `stages/NN_*/CONTEXT.md` (diese Ordner) |
| 3 Referenzen (Factory) | stabile Regeln und Struktur | ADR-0038, [docs/feature-katalog.md](../../feature-katalog.md), `catalog/catalog.yaml`, `tools/feature-catalog/schema.mjs` |
| 4 Artefakte (Product) | was verarbeitet und erzeugt wird | `catalog/features/*.yaml`, `reports/*.xml`, `catalog/dist/catalog.json`, `catalog/dist/feature-katalog.html` |

## Pipeline

| Stage | Input | Arbeit | Output | Wer |
|---|---|---|---|---|
| [01 Erkennen](stages/01_erkennen/CONTEXT.md) | Code | Bestandteile finden (`discover`), Lücken melden | Liste neuer bzw. nicht zugeordneter Bestandteile | Skript |
| [02 Beschreiben](stages/02_beschreiben/CONTEXT.md) | Liste, `catalog.yaml` | Bereich zuordnen, Feature mit Kriterien beschreiben | `catalog/features/<bereich>.yaml` | Agent/Mensch |
| [03 Belegen](stages/03_belegen/CONTEXT.md) | Kriterien, Testcode | Nachweise eintragen, Tests ausführen | Nachweise, `reports/*.xml` | Agent + Tests |
| [04 Prüfen](stages/04_pruefen/CONTEXT.md) | YAML, Code, Berichte | `catalog:check` | Fehlerliste mit Rücksprungziel | Skript |
| [05 Veröffentlichen](stages/05_veroeffentlichen/CONTEXT.md) | geprüfter Katalog | `catalog:build`, Release-Datei | `feature-katalog.html` | Skript |

**Arbeitsteilung:** Mechanisches erledigen Skripte (01, 04, 05). Modell und Mensch arbeiten nur dort, wo es um Bedeutung geht (02, 03).
Jeder Übergang ist eine Datei, die man lesen und ändern kann.

## Freigaben und Rücksprünge

- Nach 02: Stimmen Zusammenfassung und Kriterien mit dem, was die Funktion für den Anwender tut? Bei neuen Bereichen fragt der Agent nach.
- Vor 05 in `release/`: nur mit grünem `pnpm run verify`.
- Meldet 04 Fehler, nennt die Tabelle in Stage 04 die Stage, in die zurückgesprungen wird. Ein geänderter Testname macht den
  Nachweis veraltet (`UNKNOWN_TEST`) – gewollt.
