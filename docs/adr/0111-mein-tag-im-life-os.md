# ADR-0111: „Mein Tag“ im Life-OS-Cockpit

- **Status:** Akzeptiert (ergänzt 0059, 0096 und 0103)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-28
- **Umkehrkosten:** gering (eine gewöhnliche Tabelle; ohne sie bleibt das Cockpit wie bisher)

## Kontext

Der Anwender wünscht einen Tagesplaner in Life OS mit drei Fragen: Was ist das Ziel des heutigen Tages, was mache ich, was nehme ich mir vor?
Die Affirmationen sollen dazugehören. Bisher zeigt das Cockpit fällige Aufgaben und Gewohnheiten, aber kein Tagesziel, keinen Vorsatz und keinen Abschluss.
Der Fokus „höchstens drei“ steht nur in der Planung (ADR-0096).

[FEST] ADR-0099 sieht bis 1.0 nur Verlässlichkeit vor. Dieser Schritt ist eine vom Anwender ausdrücklich gewünschte Ausnahme.

## Entscheidung

1. [FEST] **Daten:** Eine Tabelle „Tage“ in der App: Ziel des Tages, Datum, Zahlt ein auf (Ziel), Vorsatz, Erreicht (Ja/Teilweise/Nein), Rückblick. Keine Plattform-Migration, keine Änderung am Schema.
2. [FEST] **Einrichten wie bei den Affirmationen** (ADR-0103): „Mein Tag einrichten“ veröffentlicht rein additiv mit Schnappschuss. Fehlen die Affirmationen, kommen sie im selben Schritt dazu. Die Vorlage und bestehende Tabellen bleiben unverändert; deshalb hat „Ziele“ kein Rückwärtsfeld.
3. [FEST] **Ein Eintrag je Tag** (lokales Datum). Legen zwei Geräte vor dem Abgleich je einen an, gilt der zuerst angelegte; beide bleiben in der Tabelle. Jede Eingabe ist ein normaler Command mit Journal und „Rückgängig“.
4. [FEST] **Eine Auswahl von Aufgaben:** „Was mache ich?“ ist der Fokus des Tages aus der Planung, nicht eine zweite Liste. Vorgeschlagen werden offene Aufgaben aus dem letzten geplanten Tag, dann wichtige und fällige.
5. [EMPFEHLUNG] **Affirmation als Einstieg:** Die Tageskarte steht oben in „Mein Tag“ und lässt sich als Vorsatz übernehmen. Der Vorsatz ist eine Kopie des Textes.
6. [EMPFEHLUNG] **Abendabschluss zählt als tägliches Review.** So entsteht keine doppelte Pflicht. Ab 17 Uhr ist der Abschluss aufgeklappt.
7. [FEST] **Eingaben bleiben erhalten**, wenn das Cockpit neu gezeichnet wird, zum Beispiel nach einem Abgleich.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Aufgaben des Tages als Verknüpfung in „Tage“ | zwei Listen neben dem Fokus der Planung, die auseinanderlaufen |
| Tägliches Review um Felder erweitern | ein Review blickt zurück; Ziel und Vorsatz entstehen morgens, und bestehende Apps müssten umgebaut werden |
| Tabelle in die Vorlage aufnehmen | bestehende Life-OS-Apps übernehmen Änderungen an der Vorlage nicht |

## Folgen

- Die Dienst-API wächst um `lifeOsSetupDay(appId)` und `lifeOsSaveDay(appId, input)`. `lifeOs(appId)` liefert zusätzlich `day`.
- [FEST] Der Fokus gilt je Gerät (ADR-0096) und wird nicht abgeglichen. Ziel, Vorsatz, Abschluss und Verlauf schon.
- [ANNAHME] Drei Aufgaben und ein Satz je Frage reichen für den Alltag.
- [OFFEN] Nicht gebaut: Uhrzeiten als Tagesablauf, Wochenübersicht im wöchentlichen Review, Fokus über Geräte hinweg.
