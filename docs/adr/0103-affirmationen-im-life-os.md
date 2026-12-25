# ADR-0103: Affirmationen im Life-OS-Cockpit

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-25
- **Umkehrkosten:** gering (zwei gewöhnliche Tabellen; ohne sie bleibt das Cockpit wie bisher)

## Kontext

Der Anwender hat eine eigene HTML-Seite mit 50 Affirmationskarten in drei Sprachen und möchte sie in Life OS nutzen.
Er hat dafür zwei Funktionen gewählt: **Tageskarte im Cockpit** und **Verlauf** der gezogenen Karten. Favoriten, Notizen und eine gespeicherte Spracheinstellung hat er nicht gewählt.

[FEST] ADR-0099 sieht bis 1.0 nur Verlässlichkeit vor. Dieser Schritt ist eine vom Anwender ausdrücklich gewünschte Ausnahme.

## Entscheidung

1. [FEST] **Daten:** Karten und Verlauf sind Tabellen der App, „Affirmationen“ und „Gezogene Karten“. Es gibt keine Plattform-Migration und keine Änderung am Schema. Der Verlauf speichert den Text beim Ziehen und dazu einen Verweis auf die Karte. Wird die Karte gelöscht, bleibt der Verlauf lesbar.
2. [FEST] **Einrichten statt Vorlage:** Die Tabellen kommen über „Affirmationen einrichten“ im Cockpit in die App. Die Vorlage „Life OS“ bleibt unverändert. Grund: Bestehende Life-OS-Apps übernehmen Änderungen an der Vorlage nicht, und nicht jeder möchte Affirmationen. Das Einrichten ist eine rein additive Veröffentlichung mit Schnappschuss. Nur der Designer darf es, und ein offener Studio-Entwurf sperrt es.
3. [FEST] **Tageskarte:** Es gibt eine je Tag (lokales Datum). Gezogen wird zufällig unter den aktiven Karten, die am seltensten Tageskarte waren. Ziehen ist ein normaler Command mit Journal und „Rückgängig“. Ziehen zwei Geräte vor dem Abgleich je eine Karte, gilt die zuerst gezogene; beide stehen im Verlauf.
4. [FEST] **Kein mitgelieferter Inhalt:** Die Karten gehören dem Anwender. Er trägt sie ein, oder seine eingebettete HTML-Seite (ADR-0102) legt sie über `window.forge` an. `cuong-os.html` wächst deshalb nicht um Bilder und Schriften der Seite.
5. [EMPFEHLUNG] **Vertrag für die HTML-Seite:** Sie liest `affirmationen`. Bewusst gezogene Karten schreibt sie nach `gezogene_karten`: die erste des Tages mit Art „Tageskarte“, weitere mit „Gezogen“. Damit zeigen Seite und Cockpit dieselbe Tageskarte.

## Folgen

- Die Dienst-API wächst um `lifeOsSetupAffirmations(appId)` und `lifeOsDrawCard(appId)`. `lifeOs(appId)` liefert zusätzlich `affirmations`.
- [ANNAHME] Das Cockpit erkennt die Karten-Seite daran, dass „Affirmation“ im Namen der HTML-App oder des Reiters steht. Sonst fehlt nur der Knopf „Karten öffnen“.
- [ANNAHME] Die Tageskarte erscheint in der Sprache, in der zuletzt gezogen wurde.
- [ANNAHME] HTML-Apps werden nicht synchronisiert (ADR-0082), Karten und Verlauf schon. Öffnet man die Seite auf einem zweiten Gerät vor dem ersten Abgleich, legt sie die Karten dort noch einmal an.
- [OFFEN] Nicht gebaut: Favoriten, Notizen, Erinnerungen, gespeicherte Spracheinstellung.
