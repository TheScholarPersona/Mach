# CUONG OS – Vorschau als einzelne HTML-Datei

`cuong-os.html` ist der reproduzierbare Build aus `apps/forge-web` (`pnpm build`); Prüfsumme in `SHA256SUMS`.

**Umstieg von `forge.html`:** Die Datei heißt seit ADR-0053 `cuong-os.html`. Die Daten liegen im Browserspeicher der **Adresse (Herkunft)**,
nicht der Datei – unter derselben Adresse (z. B. `http://localhost:3000/` oder derselbe Webspace) sind nach dem Umstieg alle Daten da.
Zur Sicherheit vorher ein Backup erstellen. Die alte `forge.html` danach löschen und das Home-Bildschirm-Symbol neu anlegen.

**Version 0.6.0** – Versionszählung nach erreichtem Umfang (ADR-0056; Plan nach ADR-0114: 0.7 Gerätetest, 0.8 Mitteilungen und Abgleich auch bei geschlossenem CUONG OS, 0.9 Härtung, 1.0 Ende März 2027, danach ein Eingang für alles und mehrere Personen). Seit 0.1.0 gilt die Stabilitätszusage: Backups, Exporte und Vorlagen dieser Version bleiben in allen späteren
Versionen lesbar (ADR-0049). Eine Kurzhilfe steht in CUONG OS unter „Hilfe“. Gerätetest für iPhone, iPad und Mac: `docs/geraetetest-0.7.md`.

**So nutzen:**
- **MacBook:** im Ordner `npx serve release` ausführen und `http://localhost:3000/cuong-os.html` in Safari öffnen.
- **iPhone/iPad:** `cuong-os.html` und `cuong-os-sw.js` gemeinsam in denselben Ordner eines HTTPS-Webspace legen (z. B. per `tailscale serve` auf dem Mac mini, siehe `sync-server-mac-mini.md`), in Safari öffnen, „Teilen → Zum Home-Bildschirm“. Mit `cuong-os-sw.js` startet CUONG OS danach auch ohne Netz.
- Per Doppelklick (`file://`) läuft CUONG OS nur im Arbeitsspeicher – Daten gehen beim Schließen verloren.

**Sicherung:** Oben rechts „Backup“ oder in der Seitenleiste „Daten & Sicherung“ → „Backup erstellen“. Auf iPhone/iPad öffnet sich
der Teilen-Dialog → „In Dateien sichern“ (z. B. iCloud Drive). Die Daten liegen sonst nur im Browserspeicher
**dieser Adresse**. Unter „Backup-Verschlüsselung“ lassen sich Backups mit **Passwort** oder **Schlüssel** verschlüsseln
(Format age, `.forgebackup.age`). Passwort bzw. Schlüssel sicher aufbewahren – ohne sie ist ein Backup nicht lesbar.

**Apple Kalender, Erinnerungen und Kontakte (ADR-0106, ADR-0108):** Auf dem Mac mit Node.js (18 oder neuer) im Ordner `release` zuerst
`node cuong-os-apple.mjs --check` ausführen: Das liest nur, fragt nach dem Zugriff und zeigt Kalender, Listen und Adressbücher. Danach
`node cuong-os-apple.mjs` starten und geöffnet lassen. In CUONG OS unter „Integrationen → Apple Kalender, Erinnerungen & Kontakte“ Adresse
(`http://127.0.0.1:8790`) und Schlüssel eintragen, Kalender, Listen und Adressbücher verbinden, „Vorschau“ ansehen, „Jetzt abgleichen“. Danach läuft der
Abgleich alle fünf Minuten, solange CUONG OS auf diesem Mac geöffnet ist (mit dem Anwendungsserver immer); das iPhone gleicht über iCloud mit. Terminserien und Termine mit
Teilnehmern werden nur gelesen; von Kontakten gehen Name, Firma, Geburtstag, erste Telefonnummer und E-Mail hin und her. Vor dem ersten Abgleich ein Backup erstellen. **Noch nicht auf einem echten Mac geprüft.**
Zum Ausprobieren ohne echte Daten: `node cuong-os-apple.mjs --demo`.

**Anwendungsserver mit zentraler Datenbank (ADR-0113):** Statt je Gerät eine eigene Datenbank zu führen, kann CUONG OS auf einem Rechner im eigenen
Netz laufen; alle Geräte arbeiten dann mit derselben SQLite-Datenbank. `cuong-os-server.mjs` und `cuong-os.html` in einen Ordner legen,
`node cuong-os-server.mjs` starten (Node 22.13 oder neuer), die angezeigte Adresse öffnen und mit dem Einrichtungscode ein Passwort festlegen.
Vorhandene Daten kommen per Backup und „Aus Datei öffnen …“ hinüber. Dauerbetrieb auf dem Mac mini, https über Tailscale, Sicherung und Update:
`anwendungsserver.md` mit `cuong-os-server.plist`. Ohne Verbindung zum Server ist keine Arbeit möglich; wer offline arbeiten will, nutzt weiter
die HTML-Datei mit der Synchronisation. **Noch nicht auf einem echten Mac oder iPhone geprüft.**

**Mitteilungen bei geschlossenem CUONG OS (ADR-0115):** Mit dem Anwendungsserver kommen Termine, Aufgaben mit Uhrzeit, Hinweise aus Automationen
und morgens eine Tagesübersicht als Mitteilung auf iPhone, iPad und Mac, auch wenn CUONG OS überall geschlossen ist. Einschalten auf jedem
Gerät unter „Daten & Sicherung → Mitteilungen“; dort stehen auch Ruhezeit, Uhrzeiten und „Ohne Inhalt“ für den Sperrbildschirm. Nötig sind
https (z. B. `tailscale serve`) und auf dem iPhone CUONG OS auf dem Home-Bildschirm. Auch der Abgleich mit Apple läuft dann auf dem Server.
Anleitung: `anwendungsserver.md`, Abschnitt 5. **Noch nicht auf einem echten iPhone oder Mac geprüft.**

**Skyline auf der Startseite (ADR-0116):** Der Tag ist eine Stadt: Jeder Termin und jede Aufgabe mit Uhrzeit ist ein Haus, freie Zeit ist Himmel, das
Licht folgt der Uhr. Breite heißt Dauer, die Bauform folgt dem Kalender oder Lebensbereich, Häuser im Fokus sind am höchsten. Aufgaben ohne Uhrzeit
stehen darunter: Antippen plant sie mit 30 Minuten in die nächste Lücke ein. Eingeplante Häuser lassen sich ziehen; Beginn und Dauer stehen auch als
Felder da. „Erledigt, Licht aus“ löscht die Fenster, nachts steht dafür ein Stern am Himmel. Himmel oder Regler ziehen ändert die Uhrzeit, „Jetzt“ führt
zurück, „Tag abspielen“ lässt den Tag laufen. Woraus die Stadt entsteht, bestimmen die Quellen unter „Kalender“ und „Aufgaben“. Zeitblöcke ändern die
Fälligkeit nicht; mit dem Anwendungsserver gelten sie auf allen Geräten, sonst auf dem jeweiligen Gerät. **Noch nicht auf einem echten iPhone oder Mac geprüft.**

**Synchronisation zwischen Geräten (ADR-0082):** `node cuong-os-sync.mjs` auf einem Rechner im eigenen Netz starten (Node 18 oder neuer,
z. B. Mac mini; Optionen `--port 8788`, `--data <Ordner>`; Schlüssel aus `FORGE_SYNC_TOKEN` oder beim Start ausgegeben). Über Tailscale
erreichbar machen, z. B. mit `tailscale serve --bg --https=8789 8788`. In CUONG OS die Adresse unter „Integrationen → Netz-Freigaben“
erlauben und unter „Daten & Sicherung → Synchronisation zwischen Geräten“ Adresse, Raum (z. B. `familie`) und Schlüssel eintragen.
Weitere Geräte am besten mit einer neuen, leeren Datenbank beitreten lassen. Abgeglichen werden Apps, Einträge und Dateien (alle 30 s,
beim Öffnen, auf Knopfdruck, auch nach Offline-Arbeit). Gleichzeitige Änderungen am selben Feld: die spätere gilt, der überschriebene Wert
steht unter „Konflikte“. HTML-Apps, Vorlagen und Einstellungen bleiben je Gerät. Die Daten liegen unverschlüsselt im Datenordner des Servers –
nur im eigenen Netz betreiben und den Ordner mitsichern.

**Synchronisation im Alltag (ADR-0083):** Für den Dauerbetrieb auf dem Mac mini `cuong-os-sync.plist` (launchd: startet beim Anmelden,
startet nach einem Absturz neu) und die Anleitung `sync-server-mac-mini.md` (Tailscale mit https, Datenordner sichern und zurückspielen).
Ohne `FORGE_SYNC_TOKEN` legt der Server den Schlüssel einmal in `<Datenordner>/zugangsschluessel.txt` ab; er bleibt über Neustarts gleich.
„Systemzustand“ warnt, wenn länger als einen Tag kein Abgleich gelang, Änderungen anderer Geräte noch nicht anwendbar sind oder Konflikte offen
sind. Bei einem Konflikt schreibt „Diesen Wert übernehmen“ den überschriebenen Wert als neue Änderung zurück (rückgängig machbar, auf allen Geräten).
Backups lassen sich gefahrlos zurückspielen: Ein Gerät holt danach alles vom Server nach; einen zurückgesetzten Server-Datenordner erkennen die
Geräte und laden alles erneut hoch. „Aus Datei öffnen …“ gibt der Kopie eine eigene Geräte-Kennung und schaltet die Synchronisation dort aus.

**Befehlsmenü (ADR-0084):** Cmd+K (Mac) bzw. Strg+K öffnet überall ein Menü, auf dem iPhone die Lupe oben. Es findet Orte, Apps, Tabellen,
Dashboards, Befehle (Backup, Jetzt synchronisieren, Neue App …) und Einträge aus allen Apps; ↑↓, Enter, Esc. „+ Titel“ oder
„+ Tabelle: Titel“ legt einen Eintrag sofort an (rückgängig machbar); braucht die Tabelle mehr, öffnet sich das Formular mit dem Titel.

**Nexus persönlich (ADR-0085):** Der Stern neben dem App-Namen merkt Tabelle oder Dashboard, der Stern im Formular einen Eintrag;
Favoriten stehen auf der Startseite und zuerst im Befehlsmenü. „Startseite anpassen“ wählt Tabellen für „Fällig“ (Überfälliges, heute,
nächste 7 Tage aus allen Apps, direkt abhakbar mit Rückgängig) und welche Karten in welcher Reihenfolge erscheinen. Ungelesene
Hinweise aus Automationen zeigt eine eigene Karte. Diese Einstellungen gelten pro Gerät, sind im Backup enthalten und werden nicht synchronisiert.

**Direkt bearbeiten (ADR-0086):** In der Tabellenansicht schaltet „Direkt bearbeiten“ die Zellen frei: Klick, Enter oder F2 öffnet
die Zelle, Enter speichert und geht eine Zeile tiefer, Tab springt weiter, Esc verwirft; Ja/Nein schaltet per Klick um. Jede Änderung ist
rückgängig zu machen. Langtext, Verknüpfungen und Dateien bleiben im Formular (↗ am Zeilenende). Am Ende legt eine Eingabezeile neue Einträge an.

**Zusammenfassungen (ADR-0087):** Im Studio gibt es den Feldtyp „Zusammenfassung“. Er fasst verknüpfte Einträge zusammen: Anzahl,
Anzahl ausgefüllt, Summe, Minimum, Maximum, Anzahl „Ja“, „alle Ja“ und „mindestens ein Ja“ – über eine Verknüpfung aus einer anderen
Tabelle oder über mehrere Einträge (n:m). Der Wert wird beim Anzeigen in der Datenbank berechnet, steht mit Σ im Formular, lässt sich
in der Tabelle sortieren und in Ansichten filtern. Einträge im Papierkorb zählen nicht.

**Aufgaben (ADR-0088):** Die Seite „Aufgaben“ in der Seitenleiste (oder „Alle Aufgaben“ in der Karte „Fällig“) zeigt alle offenen
Einträge der unter „Startseite anpassen“ gewählten Tabellen aus allen Apps: überfällig, heute, nächste 7 Tage, später und ohne Datum.
„Neue Aufgabe …“ legt mit optionalem Datum an, der Haken erledigt (mit Rückgängig), bei mehreren Apps filtert eine Auswahl.

**Kalender (ADR-0089):** Die Seite „Kalender“ in der Seitenleiste zeigt einen Monat mit Terminen, Fälligem und mehrtägigen
Einträgen aus allen Apps; ein Tag listet darunter seine Einträge (auf dem iPhone stehen im Raster nur Punkte). Ohne eigene Wahl
gelten die Aufgabenquellen; „Kalender anpassen“ wählt Tabellen mit Beginn und optional Ende, „Wie Aufgabenquellen“ setzt zurück.

**Dokumente (ADR-0090):** Die Seite „Dokumente“ in der Seitenleiste listet alle Dateien und Bilder aus den Datei- und Bildfeldern
aller Apps, neueste Einträge zuerst. Gesucht wird in Dateiname und Titel des Eintrags; Filter nach Art (Bilder, PDF, Text, Office,
Andere) und App. Ein Klick zeigt die Datei im Betrachter, der Pfeil öffnet den Eintrag.

**Assistent (ADR-0091):** Die Seite „Assistent“ beantwortet Fragen zu den eigenen Daten mit der lokalen KI (LM Studio oder Ollama,
„Integrationen → Lokale KI“). „Quellen suchen“ findet passende Einträge und zeigt den Text, der gesendet würde – noch ohne Anfrage
an die KI. „Fragen“ sendet nur die angehakten Einträge; die Antwort belegt Aussagen mit [1], [2] …, ein Klick öffnet den Eintrag.
Nichts wird gespeichert oder geändert.

**Probelauf für Automationen (ADR-0092):** Im Studio unter „Automationen“ zeigt „Probelauf“ je Automation, was sie jetzt
bewirken würde – auch im Entwurf vor dem Veröffentlichen. Zeitgesteuert: alle passenden Einträge; „Datum erreicht“: die Einträge
von heute; angelegt/geändert: die letzten 20 Einträge, die die Bedingung erfüllen. Je Eintrag: Feld alt → neu, neue Einträge,
Webhook freigegeben oder nicht, und woran der echte Lauf scheitern würde. Nichts wird geändert, kein Webhook gesendet.

**Freigaben für Automationen (ADR-0093):** Mit dem Häkchen „Vor dem Ausführen bestätigen (Freigabe)“ wirkt eine Automation
nicht sofort: Der Lauf wartet unter „Hinweise“ (Glocke oben) auf „Freigeben“ oder „Verwerfen“. Freigegeben wird mit den dann
aktuellen Werten; Einträge, auf die die Bedingung nicht mehr zutrifft, entfallen. Beides steht im Protokoll, „Jetzt ausführen“
im Studio wirkt weiter sofort.

**Verweise über Tabellen und Apps (ADR-0094):** In Markdown-Feldern zeigen jetzt auch [[Tabelle/Titel]] und
[[App/Tabelle/Titel]] auf Einträge, z. B. [[CRM/Kontakte/Anna Müller|Anna]]. Ein Klick springt in die andere App; fehlt das Ziel,
lässt es sich dort anlegen. Am Ziel stehen die Rückverweise aus allen Apps, beim Umbenennen werden sie mitgeändert.
„Systemzustand → Verweise prüfen“ listet Verweise, deren Ziel es nicht gibt.

**SharePoint-Paket (ADR-0095):** „Export … → SharePoint-Paket (.zip)“ überführt eine ganze App nach SharePoint Online: jede
Tabelle wird eine Liste, Verknüpfungen werden Lookups, Auswahlfelder Auswahlspalten, Dateien Anlagen. Der Dialog nennt vorab, was
in SharePoint anders ist (z. B. Formeln als feste Werte, Beträge zusätzlich exakt als Text). Im Paket liegt ein PowerShell-Skript
(PnP.PowerShell), das du mit deiner eigenen Anmeldung ausführst; erneut ausgeführt aktualisiert es die Einträge über „ForgeId“.

**Planung (ADR-0096):** Die neue Seite „Planung“ zeigt Tag oder Woche über alle Apps. Im Fokus stehen bis zu drei Einträge
(Stern an einer Aufgabe), darunter Termine, die fälligen Aufgaben des Tages, Überfälliges und Aufgaben ohne Datum. „Heute“ plant
eine Aufgabe ein, „Morgen“ oder ein Datum verschiebt sie; beides lässt sich rückgängig machen. Die Woche zeigt sieben Tage
nebeneinander (auf dem iPhone untereinander) und „erledigt von geplant“.

**Jahresplanung (ADR-0097):** In der Planung zeigt „Jahr“ die vier Quartale mit ihren Zielen und Fortschrittsbalken sowie je Monat, wie viele Aufgaben erledigt von geplant sind. „Zielquellen wählen“ schlägt Tabellen mit Zielen oder Meilensteinen vor (Zieltermin, Fortschritt, Status „Erreicht“). Ein Klick auf einen Monat öffnet seine Woche.

**Offline-Start (ADR-0098):** Die Begleitdatei `cuong-os-sw.js` gehört in denselben Ordner wie `cuong-os.html`. Nach dem ersten Öffnen mit Netz liegt die Seite als Kopie im Browser, und CUONG OS startet auch ohne Verbindung, etwa auf dem iPhone unterwegs. Mit Netz kommt bei jedem Start die aktuelle Datei; Updates also wie bisher durch Ersetzen von `cuong-os.html`. Ob alles bereit ist, zeigt „Systemzustand → Offline-Start“. Ohne die Datei läuft alles wie bisher, nur eben nicht ohne Netz.
 In jeder App „Export …“ – als JSON (zum Wiedereinlesen), Markdown (Tabelle oder Abschnitte, optional
mit YAML-Kopf für Obsidian) oder CSV; Umfang: aktuelle Ansicht, markierte Einträge, ganze Tabelle oder App. „Import …“ liest JSON oder CSV
(auch aus Excel/Numbers; Verknüpfungen über Namen) mit Vorschau ein (nur hinzufügen, hinzufügen und aktualisieren, Abgleich) – als Ganzes rückgängig zu machen.

**Persönliches CRM:** Unter „Neue App“ die Vorlage „Persönliches CRM“ verwenden. In ihrer Ansicht „Heute“ Kontakte hinzufügen, Gespräche festhalten und Erinnerungen erstellen. Unter „Einstellungen“ die eigenen CRM-Daten als JSON exportieren.

**Mehrere Einträge gemeinsam ändern:** Einträge links in der Liste markieren → „Bearbeiten (n) …“: ein Feld setzen oder leeren,
in den Papierkorb legen; im Papierkorb gemeinsam wiederherstellen. Mit Vorschau, als Ganzes rückgängig.

**Life OS:** „Neue App“ → Vorlage „Life OS“: zwölf Lebensbereiche in vier Säulen, Bewertungen, Visionen, Odyssey-Pläne, Journal (Good Times mit AEIOU),
Experimente, Ziele, Projekte, Aufgaben, Gewohnheiten mit Abhakliste, Reviews und Scorecard. Erster Reiter „Cockpit“: Zufriedenheit je Bereich aus der
letzten Bewertung (Säulen, gesamt), Fokus-Warnungen, Heute mit Abhaken, Review-Rhythmus und Hinweise. Beschreibung: `docs/produkt/life-os.md`.

**Automationen:** Im Studio unter „Automationen“: Wenn ein Eintrag angelegt oder geändert wird (oder täglich/stündlich) und eine
Bedingung zutrifft, dann Felder setzen, einen Eintrag anlegen oder einen Webhook senden (z. B. an Node-RED unter `http://localhost:1880`).
Wirksam nach dem Veröffentlichen; laufen, solange CUONG OS geöffnet ist. Protokoll mit „Rückgängig“ je Lauf.

**Mehrere Datenbanken (ADR-0061):** Unter „Daten & Sicherung → Datenbanken“ getrennte Datenbanken anlegen, öffnen (CUONG OS lädt neu),
umbenennen und löschen. „Aus Datei öffnen …“ legt eine Backup-Datei als neue Datenbank an; „Speichern unter …“ sichert die geöffnete als Datei
mit ihrem Namen (z. B. in iCloud Drive). Der Name der geöffneten Datenbank steht oben in der Seitenleiste.

**SQLite-Datei (ADR-0064/0065):** „Datenbanken“ → „Als SQLite-Datei speichern …“ legt die gesamte Datenbank als eine `.sqlite3` ab –
mit allen Anhängen und Bildern, lesbar mit jedem SQLite-Werkzeug und über „Aus Datei öffnen …“ vollständig wieder ladbar (fremde
SQLite-Dateien werden abgelehnt). Bei eingeschaltetem Backup-Schutz nicht verfügbar.

**Sprache / Language (ADR-0068):** Unten in der Seitenleiste zwischen Deutsch und English umschalten; die Seite lädt neu.
Übersetzt sind Seitenleiste, Kopfzeile, „Daten & Sicherung“ (Etappe 1) Datenansichten und Formulare (Etappe 2), Import/Export, Nexus, Zeitstrahl und Mind (Etappe 3) Studio, Integrationen, HTML-Apps, Systemzustand, Dashboards und Vorlagen (Etappe 4) sowie Hilfe, persönliches CRM und Life-OS-Cockpit (Etappe 5). Noch deutsch: einzelne Meldungen aus dem Kern (z. B. Prüfmeldungen, Life-OS-Hinweise) und alles, was als Daten gespeichert wird. Zahlen und Datum bleiben deutsch.

**Obsidian (ADR-0067):** Der Markdown-Ordner passt zu Obsidian – Verknüpfungen als `[[Name]]`, Dateien und Bilder unter `attachments/`,
Unterordner nach einem Feld (z. B. „Bereich“), auch Tabellen ohne Markdown-Feld als Notizen. Ein Vault als .zip lässt sich mit
eingebetteten Bildern einlesen. „In Obsidian öffnen“ im Eintrag springt direkt zur Notiz.
Eingebettete Bilder (`![[bild.png]]`, ADR-0070) zeigt die Markdown-Ansicht direkt aus dem Bildfeld des Eintrags an.

**Ordner verbinden (ADR-0072, Chrome/Edge):** „Ordner …“ in der Werkzeugleiste einer Notiz- oder Wiki-Tabelle verbindet sie direkt mit
einem Ordner, z. B. dem Obsidian-Vault. CUONG OS gleicht alle 30 Sekunden und beim Zurückkehren ins Fenster in beide Richtungen ab;
wurden Datei und Eintrag beide geändert, entscheidest du im Dialog. Umbenennen in Obsidian bleibt derselbe Eintrag (`forge_id`).
Die Verbindung gilt nur auf diesem Gerät; Safari und iPhone nutzen weiter Export/Import als .zip.

**ICM-Workflow (ADR-0075):** Neue Vorlage „ICM-Workflow“ – Workflows mit nummerierten Stages (Inputs, Ablauf, Outputs, Prüfung,
Freigabe), Läufe als Kanban, Freigaben und Verbesserungen. „Stage-Contracts …“ im Eintrag eines Workflows erzeugt die
`CONTEXT.md`-Dateien für Agenten wie Claude Code: kopieren, als .md speichern oder in Chrome/Edge direkt in einen Ordner schreiben –
von Hand geänderte Dateien werden erst nach „Ersetzen“ überschrieben. Lücken (fehlende Inputs/Outputs, doppelte Nummern) zeigt der Dialog.

**Literatur (ADR-0073):** Neue Vorlage „Literatur“ – Quellen mit Leseliste, Zitate & Notizen, Projekte und Personen. „BibTeX/RIS …“
liest Exporte aus Zotero, Citavi oder Google Scholar ein (Vorschau, vorhandene Quellen werden erkannt, rückgängig machbar);
„Literaturverzeichnis …“ erzeugt das Verzeichnis im Stil APA (deutsch) oder BibTeX/RIS. In jedem Markdown-Feld zitiert
`[@schlüssel]` bzw. `[@schlüssel, S. 12]` eine Quelle – die Ansicht zeigt „(Ahrens, 2017, S. 12)“, ein Klick öffnet die Quelle mit „Zitiert in“.

**Automationen (ADR-0071):** Neuer Auslöser „Datum erreicht“ (z. B. 3 Tage vor „Fällig“, einmal am Tag ab einer Uhrzeit; verpasste
Tage werden bis 31 nachgeholt), Wertquelle „berechnet (Formel)“ (z. B. `DATEADD([Fällig]; 7)`) und die Aktion „Hinweis“: Die Meldung
erscheint oben unter „Hinweise“ mit der Zahl der ungelesenen; „Öffnen“ springt zum Eintrag.

**Wiki in Markdown (ADR-0063):** Wiki-Seiten öffnen als ein Markdown-Text – YAML-Kopf für Eigenschaften, „# Titel“, Inhalt.
„Als Felder bearbeiten“ schaltet zurück. Export „Markdown-Ordner (.zip)“ und Import von .md-Dateien bzw. .zip (z. B. Obsidian-Vault)
mit Vorschau, Zuordnung über ID oder Titel und Rückgängig.

**AI Handover (ADR-0062):** In jeder Tabelle „AI Handover …“, im Kopf der App „AI Handover“: ein Markdown-Dokument mit Auftrag, Kontext,
Datenmodell, Regeln, Daten und Antwortformat zum Kopieren in ein Sprachmodell. Tabellen, Ansicht, Felder, Abschnitte, Auftrag und Antwortformat
sind anpassbar; „Als Vorlage speichern“ legt die Einstellungen in der App-Definition ab.
**Rückweg (ADR-0069):** Mit dem Abschnitt „Änderungen zurückgeben“ antwortet das Sprachmodell mit einem JSON-Block; „Antwort übernehmen …“
prüft jede Änderung gegen die App und übernimmt nur die ausgewählten – sofort (mit Rückgängig) oder als Vorschläge zur Freigabe unter „Integrationen“.

**Lokale KI (ADR-0076):** Unter „Integrationen → Lokale KI“ LM Studio (`http://localhost:1234`) oder Ollama (`http://localhost:11434`)
eintragen, „Verbindung testen“, einschalten, speichern. Im AI Handover sendet „An lokale KI senden“ das Dokument an das Modell; die Antwort
öffnet „Antwort übernehmen“ und wird geprüft. In LM Studio: Modell laden, unter „Developer“ den Server starten, „Enable CORS“ einschalten
und die Kontextlänge so wählen, dass das Handover hineinpasst. Es verlassen keine Daten den Rechner.

**KI-Entwurf für Apps (ADR-0078):** Im Nexus „Neue App mit KI“ wählen und die App in eigenen Worten beschreiben. „Mit lokaler KI entwerfen“
nutzt die lokale KI (Probleme gehen automatisch bis zu dreimal zur Korrektur zurück); ohne lokale KI „Auftrag kopieren“, in einen KI-Chat
einfügen und die Antwort unter „Antwort einer KI einfügen“ prüfen. Die Vorschau zeigt Tabellen, Felder, Verknüpfungen, Ansichten,
Automationen und Dashboards; Webhooks müssen eigens bestätigt werden. Im Studio ergänzt „Mit KI ergänzen …“ eine App, ohne Vorhandenes
zu ändern – danach wie gewohnt veröffentlichen. Gesendet wird nur die Struktur, nie Daten. Für den Entwurf eignen sich Modelle ab etwa
14 Milliarden Parametern mit mindestens 8 000 Token Kontextlänge besser als sehr kleine Modelle.

**Integrationen:** Seite „Integrationen“ – Netz-Freigaben (ab Werk nur localhost; neue Freigaben gelten nach dem Neuladen) und
REST-Verbindungen, die JSON von Diensten abrufen und mit Vorschau in eine Tabelle übernehmen. Ohne Freigabe bleibt CUONG OS offline.
Eigene REST-API: `node cuong-os-relay.mjs` starten (Node 18 oder neuer; gibt Adresse und Zugangsschlüssel aus), in CUONG OS unter
„Integrationen → REST-API“ eintragen, Tabellen freigeben, einschalten. **Statusseite (ADR-0077):** die Adresse des Relays im Browser
(`http://127.0.0.1:8787/`) zeigt, ob das Relay läuft und CUONG OS verbunden ist, und testet den Zugangsschlüssel. Dann z. B.
`curl -H "Authorization: Bearer <Schlüssel>" http://127.0.0.1:8787/api/fahrzeuge` – funktioniert, solange CUONG OS geöffnet ist.

**KI-Agenten (ADR-0060):** Je Tabelle „Nur lesen“, „Lesen, Ändern als Vorschlag“ oder „Lesen und schreiben“ wählen. Agenten lesen die
Beschreibung unter `GET /api/openapi.json`, suchen mit `GET /api/_search?q=…` und nennen sich mit der Kopfzeile `X-Agent` (Begründung: `X-Reason`).
Änderungen auf Vorschlags-Tabellen antworten mit 202 und erscheinen unter „Integrationen → Vorschläge von Agenten“ zum Freigeben oder Ablehnen;
den Status sieht der Agent unter `GET /api/_proposals/<id>`. Beispiel:
`curl -H "Authorization: Bearer <Schlüssel>" -H "X-Agent: mein-agent" http://127.0.0.1:8787/api/openapi.json`

**MCP für lokale KI (ADR-0079):** Das Relay bietet unter `http://127.0.0.1:8787/mcp` einen MCP-Server an. In LM Studio unter
„Program → Install → Edit mcp.json“ den Eintrag von der Statusseite des Relays übernehmen und `<Schlüssel>` ersetzen. Das Modell sieht nur
freigegebene Tabellen, liest und sucht, schlägt Änderungen vor (immer zur Freigabe unter „Integrationen“, auch bei Schreibfreigabe) und
prüft App-Entwürfe, die man dann unter „Neue App mit KI“ einfügt. Programme ohne HTTP: `FORGE_RELAY_TOKEN=<Schlüssel> node cuong-os-relay.mjs --mcp-stdio`.
CUONG OS muss dabei geöffnet und mit dem Relay verbunden sein. **Neue Apps über MCP (ADR-0080):** unter „Integrationen → REST-API“
„KI darf neue Apps vorschlagen“ einschalten. Die KI prüft ihren Entwurf und reicht ihn mit `app_entwurf_vorschlagen` ein; unter „Integrationen“
zeigt der Vorschlag Tabellen, Felder und Hinweise (z. B. Webhooks), „Freigeben“ legt die App an. Dazu gibt es Ressourcen
(`cuong-os://tabellen`, `cuong-os://tabelle/<schlüssel>`, Anleitung) und Prompts („App entwerfen“, „Daten auswerten“, „Einträge pflegen“).
**Bestehende Apps ergänzen (ADR-0081):** Ist eine Tabelle der App freigegeben, liest die KI mit `app_struktur_lesen` ihren Aufbau und
schlägt mit `app_ergaenzung_vorschlagen` neue Tabellen, Felder, Ansichten oder Automationen vor (Prompt „App ergänzen“). Vorhandenes wird nie
geändert oder gelöscht; „Freigeben“ veröffentlicht die Ergänzung als neue Revision. Hat sich die App inzwischen geändert oder ist im Studio
ein Entwurf offen, wird nicht ausgeführt.

**HTML-Apps:** In der Seitenleiste „HTML einlesen“ nimmt eigene interaktive HTML-Dateien auf. Sie laufen isoliert (kein Zugriff
auf CUONG-OS-Daten, kein Internet); ihr gespeicherter Zustand (localStorage) liegt in CUONG OS und ist Teil des Backups.
Dafür muss CUONG OS über http(s) oder localhost geöffnet sein (nicht per Doppelklick/file://).
Apps aus mehreren Dateien: HTML-Datei samt Skripten, Stilen und Bildern gemeinsam wählen (am Desktop auch „Ordner einlesen“); fehlende Dateien
oder heruntergeladene Bibliotheken später über „Dateien ergänzen …“. Probleme beim Ausführen zeigt CUONG OS mit Abhilfe an.
„Datenzugriff …“ gibt einzelne CUONG-OS-Tabellen frei; die HTML-App erreicht sie dann über `window.forge` (list, get, create, update, remove).

**Vorschau-Status:** Datenmodell kann sich bis 0.1 noch ändern; Backups bleiben lesbar (offenes Format: SQLite + JSON).

**Studio:** Unter „Beziehungen“ lassen sich Zuordnungen mit Vorschau lösen oder auf eine andere Tabelle umstellen. „Tabelle aus CSV importieren“ übernimmt eine lokale Datei als neue Texttabelle. Beide Vorgänge werden zusammen mit dem Entwurf veröffentlicht. [Bedienung](../docs/README.md#beziehungen-und-csv-im-studio).
