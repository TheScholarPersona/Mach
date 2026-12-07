# ADR-0068: Sprache der Oberfläche umschalten (Deutsch/Englisch)

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (nur Oberfläche; keine Änderung an Schema, Speicherung oder Kern)

## Kontext

Die Oberfläche war ausschließlich deutsch. Der Anwender möchte zwischen Deutsch und Englisch umschalten können und hat sich für eine
Einführung in Etappen entschieden; Zahlen- und Datumsformate bleiben deutsch. Die Oberfläche hat mehrere Tausend Texte; eine
Umstellung auf einmal wäre fehleranfällig und schwer zu prüfen.

## Entscheidung

1. [FEST] **Deutscher Text als Schlüssel:** Übersetzbare Texte stehen im Code als `__('Deutscher Text')` (`apps/forge-web/src/ui/i18n.ts`).
   Die Quelle bleibt lesbar; ohne Übersetzung erscheint der deutsche Text. Variable Teile als Platzhalter: `__('App „{name}“ angelegt', { name })`.
2. [FEST] **Ein Wörterbuch je Sprache:** `apps/forge-web/src/i18n/en.json` (Deutsch → Englisch, sortiert), beim Build in die eine Datei
   eingebettet (ADR-0021) – keine externe Ressource, kein Nachladen.
3. [FEST] **Prüfung in `pnpm lint`:** `tools/check-i18n.mjs` verlangt für jeden Schlüssel eine englische Übersetzung mit denselben
   Platzhaltern und meldet ungenutzte Einträge. In `__()` sind nur feste Zeichenketten erlaubt (keine Template-Strings, keine Variablen),
   damit der geprüfte Schlüssel dem zur Laufzeit entspricht.
4. [FEST] **Umschalten:** Auswahl „Deutsch / English“ unten in der Seitenleiste; die Wahl liegt gerätebezogen im Browser
   (`localStorage`, Schlüssel `cuong.lang`) und gilt nach dem automatischen Neuladen der Seite. So muss keine Ansicht live neu gezeichnet
   werden; `<html lang>` folgt der Wahl. Vorgabe ist Deutsch.
5. [FEST] **Formate bleiben deutsch:** Zahlen, Beträge und Datumsangaben werden unabhängig von der Sprache deutsch formatiert.
6. [FEST] **Kern unverändert:** Die Übersetzung lebt nur in der Oberfläche. Kern, Daten und Definitionen kennen keine Sprache;
   Namen von Apps, Tabellen, Feldern und Einträgen sind Inhalte des Anwenders und werden nicht übersetzt.
7. [EMPFEHLUNG] **Etappen:** Etappe 1 übersetzt die Hülle (Seitenleiste, Kopfzeile, Pfad), „Daten & Sicherung“ (Datenbanken,
   Backups, Verschlüsselung, Schnappschüsse, Diagnose), gemeinsame Dialoge und die Dateiauswahl. Folgende Etappen: Datenansichten
   und Formulare, Austausch, Nexus/Zeitstrahl/Mind, Studio, Integrationen, Hilfe, Vorlagen.

## Offene Punkte

- [OFFEN] Fehlermeldungen aus dem Kern (`error.message`) bleiben deutsch; denkbar ist eine Übersetzung über den Fehlercode in der Oberfläche.
- [OFFEN] Eingebaute Vorlagen (z. B. CRM) legen Apps mit deutschen Namen an; ob es englische Vorlagen geben soll, ist nicht entschieden.
- [OFFEN] Weitere Sprachen: der Mechanismus erlaubt sie (weiteres Wörterbuch, Eintrag in `LANGS`), geplant ist keine.

## Folgen

- Neue Texte der übersetzten Bereiche müssen mit `__()` und englischem Eintrag entstehen, sonst schlägt `pnpm lint` fehl.
- Bis alle Etappen abgeschlossen sind, ist die englische Oberfläche gemischt (nicht übersetzte Bereiche erscheinen deutsch).
- E2E-Tests laufen mit der Vorgabe Deutsch; ein eigener Ablauf prüft das Umschalten hin und zurück.
