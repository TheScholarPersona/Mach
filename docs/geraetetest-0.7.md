# Gerätetest 0.7 – Checkliste für iPhone, iPad, Mac und Mac mini

**Zweck:** Nachweis für 0.7 nach [ADR-0114](adr/0114-versionsplan-2027-drei-spruenge.md). Playwright prüft CUONG OS nur in Chromium. Safari auf iPhone, iPad
und Mac verhält sich bei Speicher, Dateien, Service Worker und Teilen-Dialog anders. Diese Liste ersetzt für 0.7 die ältere
[Checkliste 0.1](geraetetest-0.1.md) und ergänzt sie um Sync, Offline-Start und Alltag.

**Reihenfolge:** Für den Betrieb mit dem Anwendungsserver zuerst **Teil G**, danach E und F auf derselben Adresse. A bis D prüfen die HTML-Datei ohne
Anwendungsserver; sie bleiben Voraussetzung für 1.0, können aber später folgen.

**Aufwand:** Teil G etwa eine Stunde und ein Blick am nächsten Tag. Alles zusammen etwa drei Stunden, verteilt auf zwei Tage (Teil D braucht eine
Nacht Offline-Arbeit).
**Ergebnis je Punkt:** ✅ / ❌ mit kurzer Beschreibung, Gerät, Betriebssystem- und Safari-Version. Bei ❌ ein Bildschirmfoto und
„Systemzustand → Diagnose kopieren“ beilegen.

## A. Bereitstellen (Mac mini)

1. ☐ Sync-Server als Dienst nach [Anleitung](../release/sync-server-mac-mini.md) Abschnitte 1–3. `https://<mac-mini>.<tailnet>.ts.net:8789/_status` antwortet im Browser des iPhones.
2. ☐ CUONG OS über den Mac mini ausliefern (Anleitung, Abschnitt „CUONG OS selbst über den Mac mini ausliefern“): `cuong-os.html` **und** `cuong-os-sw.js` liegen im selben Ordner.
3. ☐ Prüfsummen der Release-Dateien stimmen (`shasum -a 256 -c SHA256SUMS` im Release-Ordner).

## B. Start, Speicher und Offline-Start

4. ☐ iPhone und iPad: Seite in Safari öffnen, „Teilen → Zum Home-Bildschirm“, vom Symbol starten. Oben rechts steht „OPFS · dauerhaft“.
5. ☐ „Systemzustand“: Selbsttest grün, Speicher dauerhaft gewährt, „Offline-Start“ zeigt „In Ordnung“.
6. ☐ Eintrag anlegen, CUONG OS schließen, Gerät neu starten, öffnen: Eintrag vorhanden.
7. ☐ **Kalter Offline-Start:** Flugmodus an (oder Tailscale aus), CUONG OS ganz schließen (App-Umschalter, nach oben wischen), vom Symbol starten. Die App öffnet sich mit allen Daten; Ändern und Neuladen funktionieren.
8. ☐ Auf dem Mac mini `cuong-os.html` durch eine neuere Version ersetzen (nächstes Release). Nach dem nächsten Start mit Netz zeigt das iPhone die neue Version (erkennbar an einer Änderung aus der Release-Notiz), ohne Neuinstallation.

## C. Sichern und wiederherstellen

9. ☐ iPhone: „Backup“ → Teilen-Dialog → „In Dateien sichern“ (iCloud Drive). Die Datei `*.forgebackup` liegt in der Dateien-App.
10. ☐ Verschlüsseltes Backup mit Passwort erstellen (`*.forgebackup.age`). Der Tab bricht nicht ab.
11. ☐ Auf dem **Mac** in einer **neuen, leeren Datenbank** das Backup vom iPhone wiederherstellen: Einträge, Fotos und Rückverweise sind da.
12. ☐ Server-Datenordner nach Anleitung Abschnitt 5 sichern und in einen leeren Ordner zurückspielen; Server damit starten; ein Gerät gleicht ohne Fehler ab.

## D. Synchronisation zwischen zwei Geräten

13. ☐ Mac: Datenbank mit einigen Apps, „Synchronisation“ einrichten (Adresse, Raum, Zugangsschlüssel). Die Adresse steht unter „Integrationen → Netz-Freigaben“.
14. ☐ iPhone: **neue, leere Datenbank**, derselbe Server und Raum: Apps, Einträge und Fotos kommen an.
15. ☐ Eintrag auf dem iPhone ändern: Er erscheint auf dem Mac innerhalb von etwa 30 Sekunden (oder sofort mit „Jetzt synchronisieren“).
16. ☐ **Offline-Arbeit:** iPhone im Flugmodus, auf beiden Geräten **verschiedene** Felder desselben Eintrags ändern, auf dem iPhone außerdem einen neuen Eintrag mit Foto anlegen. Flugmodus aus: Beide Änderungen und das Foto sind auf beiden Geräten.
17. ☐ **Konflikt:** Offline auf beiden Geräten **dasselbe** Feld unterschiedlich ändern. Nach dem Abgleich gilt die spätere Änderung; der überschriebene Wert steht unter „Synchronisation → Konflikte“ auf beiden Geräten. „Diesen Wert übernehmen“ funktioniert und kommt auf dem anderen Gerät an.
18. ☐ Im Studio auf dem Mac ein Feld hinzufügen und veröffentlichen: Das Feld erscheint auf dem iPhone.
19. ☐ Zeitgesteuerte Automationen laufen nur auf dem Gerät, auf dem der Schalter an ist.
20. ☐ Nach einer Nacht ohne Nutzung: iPhone öffnen, Abgleich läuft ohne Fehlermeldung.

## E. Alltag auf dem iPhone

21. ☐ Nexus: „Fällig“ und Favoriten zeigen das Erwartete; keine waagerechte Scrollleiste im Hochformat.
22. ☐ Befehlsmenü: Eintrag suchen und öffnen, Schnellanlage eines Eintrags.
23. ☐ „Planung“: Tag, Woche und Jahr umschalten; Aufgabe für morgen anlegen, in den Fokus nehmen, auf einen anderen Tag verschieben.
24. ☐ Kalender und Zeitleiste: Eintrag mit dem Finger auf einen anderen Tag ziehen; die Seite scrollt dabei nicht mit.
25. ☐ Foto aufnehmen („+ Foto hinzufügen“), Dokument aus der Dateien-App anhängen; beides ist nach Neustart und auf dem Mac da.
26. ☐ Import einer CSV-Datei aus der Dateien-App mit Vorschau und Rückgängig.
27. ☐ Alle Knöpfe sind mit dem Daumen gut treffbar. Notieren, was einhändig hakt – das ist die Grundlage für 1.1 (Bedienung mit dem Daumen).

## F. Mac und iPad mit Tastatur

28. ☐ Mit Tabulator durch Nexus, Liste und Formular; der Fokus ist immer sichtbar; Escape schließt Dialoge; ⌘K öffnet das Befehlsmenü.
29. ☐ VoiceOver-Stichprobe: Navigation, „+ Neu“, Formularfelder und Markier-Kästchen werden sinnvoll vorgelesen.

## G. Anwendungsserver (Mac mini, ADR-0113)

Nach der [Anleitung zum Anwendungsserver](../release/anwendungsserver.md). Vorher im bisherigen CUONG OS ein Backup erstellen.

30. ☐ Starten und einrichten (Abschnitt 1): Einrichtungscode eingeben, Passwort festlegen. Oben rechts steht „Server · zentral“.
31. ☐ Daten übernehmen (Abschnitt 2): Nach „Aus Datei öffnen …“ sind Einträge, Fotos und Rückverweise da.
32. ☐ Als Dienst einrichten (Abschnitt 3). Mac mini neu starten und anmelden: CUONG OS ist ohne weiteren Handgriff wieder erreichbar.
33. ☐ Zugang über Tailscale (Abschnitt 4): Anmelden auf iPhone, iPad und MacBook. Auf dem iPhone „Teilen → Zum Home-Bildschirm“, dann vom Symbol starten. **iOS-Version notieren** – Mitteilungen (Teil H) brauchen mindestens 16.4.
34. ☐ Eintrag mit Foto auf dem iPhone anlegen: Auf dem Mac ist er nach dem Neuladen da.
35. ☐ **Gleichzeitig ändern:** Denselben Eintrag auf zwei Geräten öffnen, erst auf dem einen, dann auf dem anderen speichern. Die zweite Änderung wird abgelehnt, die Eingabe bleibt stehen.
36. ☐ **Ausfall:** Auf dem iPhone ein Formular ausfüllen, Tailscale ausschalten, speichern. Ein Hinweis erscheint, die Eingabe bleibt. Nach dem Einschalten lässt sie sich speichern.
37. ☐ Am nächsten Tag: iPhone öffnen, die Anmeldung besteht noch. Im Ordner `server-daten/backups` liegt eine neue Datei.
38. ☐ **Zurückspielen:** Diese Datei über „Aus Datei öffnen …“ als eigene Datenbank laden: Inhalte und Fotos sind da. Danach die gewohnte Datenbank wieder öffnen.
39. ☐ Passwort ändern: Die anderen Geräte müssen sich neu anmelden.

## H. Mitteilungen bei geschlossenem CUONG OS (ADR-0115)

Nach Teil G und der [Anleitung](../release/anwendungsserver.md), Abschnitt 5. Der Mac mini bleibt wach und am Netz.

40. ☐ **iPhone:** CUONG OS vom Home-Bildschirm öffnen, „Daten & Sicherung → Mitteilungen → Auf diesem Gerät einschalten“, die Frage erlauben. Das Gerät steht danach in der Liste.
41. ☐ „Testmitteilung senden“ und das iPhone sofort sperren: Nach zehn Sekunden erscheint sie auf dem Sperrbildschirm. Antippen öffnet CUONG OS bei „Mitteilungen“.
42. ☐ **Mac:** In Safari einschalten und testen, auch mit geschlossenem Fenster.
43. ☐ **Termin:** In einer Tabelle mit Zeitpunktfeld, die unter „Kalender“ als Quelle gewählt ist (z. B. „Kalender & Erinnerungen“), einen Termin in 20 Minuten anlegen. CUONG OS überall schließen: 15 Minuten vorher kommt auf jedem Gerät **genau eine** Mitteilung. Antippen öffnet den Eintrag.
44. ☐ **Neustart:** Wie 43, den Dienst nach dem Anlegen neu starten: Die Mitteilung kommt trotzdem, und nur einmal.
45. ☐ **Tagesübersicht:** Am nächsten Morgen um 7 Uhr kommt sie an; Termine, Fälliges und Ziel des Tages stimmen.
46. ☐ **Apple:** Das Hilfsprogramm läuft auf dem Mac mini, der Abgleich ist eingeschaltet, CUONG OS ist überall geschlossen. Einen Termin auf dem iPhone in Apple Kalender ändern: Nach spätestens zehn Minuten steht er beim nächsten Öffnen in CUONG OS.
47. ☐ Auf dem iPhone abmelden: Dort kommt nichts mehr an, auf dem Mac schon. Nach dem Anmelden laufen Mitteilungen weiter.

## I. Skyline auf der Startseite (ADR-0116)

Vorher unter „Kalender“ und „Aufgaben“ je eine Quelle wählen.

48. ☐ **iPhone:** Startseite öffnen. Die Stadt zeigt den heutigen Tag und die richtige Uhrzeit; nichts ragt waagerecht aus dem Bild.
49. ☐ Mit dem Finger am Himmel und auf einem Termin nach links und rechts ziehen: Die Stadt folgt ohne Ruckeln. Nach oben und unten scrollt
    die Seite wie gewohnt.
50. ☐ Eine Aufgabe unter „Noch ohne Uhrzeit“ antippen und das neue Haus ziehen. Den Beginn im Feld ändern: Die Auswahl bleibt offen, bis Sie
    fertig sind. Dann „Erledigt, Licht aus“ und „Rückgängig“.
51. ☐ **Mac:** Maus und Tastatur: Haus ziehen, mit den Pfeiltasten von Haus zu Haus gehen, „Tag abspielen“. Mit VoiceOver werden Titel und Uhrzeit vorgelesen.
52. ☐ **Abends:** Nach Sonnenuntergang leuchten nur Häuser, in denen noch etwas aussteht.

## Rückmeldung

Ergebnisse, auch Teilergebnisse, als Text zurückgeben. Jedes ❌ wird ein Befund für 0.7. Wiederkehrende Ursachen kommen nach
[`docs/feedback/`](feedback/README.md). Prüfungen für den verschlüsselten Sync (in ADR-0100 noch „Teil G“ genannt) kommen erst mit
dessen Umsetzung dazu; sie ist zurückgestellt (ADR-0114).
