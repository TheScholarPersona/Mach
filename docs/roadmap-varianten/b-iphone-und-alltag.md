# Variante B – iPhone und Alltag

**Leitidee:** CUONG OS wird das Werkzeug, das man täglich in der Hand hat: schnell etwas festhalten, sehen, was heute ansteht,
erinnert werden – auch unterwegs ohne Netz. Der Schreibtisch bleibt wichtig, aber der Maßstab ist das iPhone.

Zurück zur [Übersicht](README.md).

## Für wen und wann [EMPFEHLUNG]

- Wenn Aufgaben, Planung, Notizen und Kontakte vor allem unterwegs entstehen.
- Wenn die vorhandenen Planungsseiten (ADR-0096, ADR-0097) und der Offline-Start (ADR-0098) im Alltag tragen sollen.

## Etappen

| Version | Richtwert | Inhalt |
| --- | --- | --- |
| **0.7** | Januar | Pflichtteil: `main`, Gerätetest, Sync im Tailscale-Netz. Zusätzlich ein Tagebuch der Reibungen auf dem iPhone (was dauert, was fehlt). |
| **0.8** | Februar | **Schnell erfassen:** Startbildschirm „Heute“ (Fokus, Termine, Fällig) als eigener Einstieg; Schnellanlage mit einem Feld und Ziel-App; Diktat über die iOS-Tastatur; Foto direkt als Dokument. Große Ziele für Finger, Gesten zum Erledigen und Verschieben. |
| **0.9** | März | **Erinnerungen:** Fällige Aufgaben und Termine als Mitteilung. [OFFEN] Auf dem iPhone geht das nur über Web Push einer Home-Bildschirm-App – also über einen Server, der sendet. Der Sync-Server wäre der Ort; er erfährt dann Zeitpunkt und Kurztext (eigenes ADR, abschaltbar). Ohne Push: Hinweise beim Öffnen und ein Kalender-Abo (`.ics`) für die iOS-Kalender-App. |
| **1.0** | April–Mai | Freigabe wie in `roadmap-2027.md`, mit Schwerpunkt auf iPhone-Abnahmekriterien: kalter Offline-Start, Erfassen ohne Netz, Abgleich nach Rückkehr. **Ende-zu-Ende-Verschlüsselung des Syncs** gehört hier dazu, weil das Telefon über fremde Netze synchronisiert. |
| **1.1** | Juni–Juli | **Teilen und Übergeben:** Text, Links und Dateien aus anderen Apps in CUONG OS bringen. [ANNAHME] Safari unterstützt kein Web Share Target; Weg über einen Kurzbefehl (Shortcuts), der die Seite mit Parametern öffnet, oder über die Dateien-App. |
| **1.2** | August–Oktober | **Planung im Alltag:** Wochenrückblick, Gewohnheiten aus Life OS als Haken im „Heute“, Zeitblöcke im Tag. Widgets sind ohne native App nicht möglich; dafür ein Kurzbefehl, der „Heute“ öffnet. |
| **2.0** | Ende 2027 | Jahresrückblick, Synchronisation von Einstellungen und Favoriten zwischen Geräten. |

## Was dafür wegfällt oder später kommt

- Studio-Ausbau und neue Feldtypen nur, wenn die Bedienung auf dem iPhone sie braucht.
- KI-Funktionen bleiben, wie sie sind (sie brauchen einen Rechner mit lokaler KI).
- Integrationen (`forge-cli`, Node-RED) entfallen in 2027.

## Risiken [ANNAHME]

- Safari setzt Grenzen (Speicher, Push, Teilen, Hintergrund); manches geht nur über Umwege.
- Jede Änderung braucht einen Handtest auf dem iPhone; Playwright prüft nur Chromium. Das verlangsamt den Takt.
- Push über den Sync-Server weicht die Regel „Server ohne Fachlogik“ auf.

## Nötige Entscheidungen [OFFEN]

- ADR „Versionsplan 2027“.
- ADR „Erinnerungen“: Web Push über den Sync-Server oder nur Kalender-Abo.
- ADR „Ende-zu-Ende-Verschlüsselung des Syncs“.

## Woran man Erfolg misst

- Neue Aufgabe oder Notiz auf dem iPhone in unter 5 Sekunden, auch im Flugmodus.
- Eine Woche lang mindestens einmal täglich genutzt, ohne Umweg über den Mac.
- Keine verpasste Fälligkeit, wenn Erinnerungen eingeschaltet sind.
