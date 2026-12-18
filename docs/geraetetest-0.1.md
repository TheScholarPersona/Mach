# Gerätetest FORGE 0.1 – Checkliste für iPhone, iPad und Mac

Playwright prüft FORGE nur in Chromium. Safari auf iPhone, iPad und Mac verhält sich bei Speicher, Dateien und Teilen-Dialog anders.
Diese Liste ist **einmal pro Release** auf echten Geräten abzuhaken (docs/architecture/10 §4). [OFFEN] Für 0.1 steht sie beim Anwender aus.

**Vorbereitung:** `release/cuong-os.html` über HTTPS bereitstellen (oder am Mac `npx serve release`), in Safari öffnen.
Ergebnis je Punkt notieren: ✅ / ❌ mit kurzer Beschreibung, Gerät und iOS-Version.

## A. Start und Speicher (Spike S2)

1. ☐ „Teilen → Zum Home-Bildschirm“, FORGE vom Home-Bildschirm starten. Oben rechts steht „OPFS · dauerhaft“.
2. ☐ „Systemzustand“: Selbsttest grün, Speicher dauerhaft gewährt (`persist()`), Speicherverbrauch angezeigt.
3. ☐ Fahrzeug anlegen, FORGE schließen, Gerät neu starten, FORGE öffnen: Eintrag vorhanden.
4. ☐ Flugmodus: FORGE starten, Eintrag ändern, neu laden – alles funktioniert ohne Netz.
5. ☐ Nach 14 Tagen ohne Nutzung: Daten der Home-Bildschirm-App noch vorhanden.

## B. Sichern und wiederherstellen (Spike S4b)

6. ☐ „Backup“ → Teilen-Dialog → „In Dateien sichern“ (iCloud Drive). Datei `*.forgebackup` liegt in der Dateien-App.
7. ☐ Backup-Verschlüsselung mit Passwort einschalten, Backup erstellen (`*.forgebackup.age`). Tab bricht nicht ab (scrypt braucht ≈ 256 MiB).
8. ☐ Auf einem **anderen** Gerät: „Backup wiederherstellen“ mit der Datei aus iCloud Drive; Passwort eingeben; Einträge und Fotos sind da.
9. ☐ `release/spikes/s4-geraetetest.html` öffnen, Test starten, Ergebnis kopieren und zurückmelden.

## C. Bedienung mit Finger

10. ☐ Liste mit vielen Einträgen: beim Scrollen ans Ende werden weitere geladen („500 von …“).
11. ☐ Kalender und Zeitleiste: Eintrag mit dem Finger auf einen anderen Tag ziehen; Seite scrollt dabei nicht mit.
12. ☐ Foto aufnehmen bzw. aus der Mediathek wählen („+ Foto hinzufügen“); Vorschau erscheint, Foto ist nach Neustart da.
13. ☐ Import: JSON- oder CSV-Datei aus der Dateien-App wählen; Vorschau, Import, Rückgängig.
14. ☐ Keine waagerechte Scrollleiste auf dem iPhone im Hochformat; alle Knöpfe gut treffbar.

## D. HTML-Apps (Spike S7b)

15. ☐ „HTML einlesen“: HTML-Datei samt Skripten und Bildern **gemeinsam** auswählen (Mehrfachauswahl in der Dateien-App).
16. ☐ Knopf in der HTML-App drücken, neu laden: Zustand bleibt erhalten; Hinweis „läuft isoliert ohne Internet“ sichtbar.

## F. Offline-Start (ADR-0098)

19. ☐ `cuong-os.html` und `cuong-os-sw.js` gemeinsam bereitstellen, vom Home-Bildschirm starten; „Systemzustand → Offline-Start“ zeigt „In Ordnung“. Dann Flugmodus (bzw. Tailscale aus), CUONG OS ganz schließen und neu starten: Die App öffnet sich mit allen Daten.

## E. Tastatur und VoiceOver (iPad mit Tastatur, Mac)

17. ☐ Mit Tabulator durch Nexus, Liste und Formular; der Fokus ist immer sichtbar; Escape schließt Dialoge.
18. ☐ Kalender: Alt + Pfeiltasten verschieben einen Eintrag.
19. ☐ VoiceOver-Stichprobe: Navigation, „+ Neu“, Formularfelder und Markier-Kästchen werden sinnvoll vorgelesen.

## Rückmeldung

Ergebnisse (auch Teilergebnisse) als Text zurückgeben. Bei ❌ bitte Bildschirmfoto und – falls angezeigt – den Inhalt von
„Systemzustand → Diagnose kopieren“ beilegen.
