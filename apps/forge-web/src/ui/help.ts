/**
 * Kurze Hilfe in der App (Stufe S1c): die wichtigsten Abläufe auf einer Seite, aufklappbar, ohne Netz.
 * Reiner Text über textContent – kein innerHTML (Projektregel 4).
 */
import { el } from './dom.ts';
import { __ } from './i18n.ts';
import { pageHead } from './motif.ts';

/** [Überschrift, Absätze bzw. Listenpunkte (beginnen mit „• “)] */
const TOPICS: readonly (readonly [string, readonly string[]])[] = [
  [__('Wo liegen meine Daten?'), [
    __('Alle Daten liegen nur in diesem Browser – genauer: im Speicher dieser Adresse (OPFS). Es gibt keinen Server und keine Anmeldung.'),
    __('Oben rechts zeigt „OPFS · dauerhaft“, dass gespeichert wird. Steht dort „Nur Arbeitsspeicher“, gehen Änderungen beim Schließen verloren (z. B. bei Öffnen per Doppelklick).'),
    __('CUONG OS schickt nichts ins Internet. Verbindungen nach außen gibt es nur zu Adressen, die Sie unter „Integrationen“ freigeben.'),
    __('Ausnahme: Öffnen Sie CUONG OS über den Anwendungsserver, liegen alle Daten zentral dort. Oben rechts steht dann „Server · zentral“.'),
  ]],
  [__('Anwendungsserver'), [
    __('• Der Anwendungsserver (cuong-os-server.mjs) hält eine gemeinsame Datenbank für alle Ihre Geräte, z. B. auf einem Mac mini. Die Anleitung liegt im Release: anwendungsserver.md.'),
    __('• Beim ersten Öffnen legen Sie mit dem Einrichtungscode ein Passwort fest. Danach melden Sie sich auf jedem Gerät damit an.'),
    __('• Vorhandene Daten übernehmen: im bisherigen CUONG OS „Backup“ erstellen und auf dem Server unter „Daten & Sicherung“ mit „Aus Datei öffnen …“ laden.'),
    __('• Ändern zwei Geräte denselben Eintrag gleichzeitig, lehnt CUONG OS die zweite Änderung ab, statt die erste zu überschreiben. Änderungen anderer Geräte erscheinen nach dem Neuladen oder Seitenwechsel.'),
    __('• Ohne Verbindung zum Server lässt sich nicht arbeiten. Wer offline arbeiten will, nutzt CUONG OS im Browser mit der Synchronisation.'),
  ]],
  [__('Mitteilungen'), [
    __('• Mitteilungen gibt es nur mit dem Anwendungsserver. Er meldet Termine, Aufgaben mit Uhrzeit, Hinweise aus Automationen und jeden Morgen eine Tagesübersicht, auch wenn CUONG OS geschlossen ist.'),
    __('• Einschalten unter „Daten & Sicherung → Mitteilungen“, auf jedem Gerät einzeln. Die Adresse des Servers muss dafür mit https beginnen, z. B. über „tailscale serve“.'),
    __('• iPhone und iPad: CUONG OS in Safari über „Teilen → Zum Home-Bildschirm“ ablegen, von dort öffnen, anmelden und dann einschalten. Nötig ist iOS oder iPadOS 16.4 oder neuer.'),
    __('• Einzeln gemeldet wird nur, was eine Uhrzeit hat. Termine und Aufgaben mit bloßem Datum stehen in der Tagesübersicht.'),
    __('• Kommt nichts an, „Testmitteilung senden“ antippen. Ein Fehler beim Versand steht danach in der Liste der Geräte.'),
  ]],
  [__('Sichern und wiederherstellen'), [
    __('• „Backup“ oben rechts erstellt eine Datei mit allen Apps, Einträgen, Dateien und dem Verlauf. Auf iPhone und iPad: „In Dateien sichern“.'),
    __('• Unter „Daten & Sicherung“ lassen sich Backups mit Passwort oder Schlüssel verschlüsseln. Ohne Passwort ist ein verschlüsseltes Backup nicht lesbar.'),
    __('• „Backup wiederherstellen“ prüft die Datei vollständig, bevor sie den aktuellen Stand ersetzt; vorher wird der bisherige Stand gesichert.'),
    __('• Schnappschüsse entstehen automatisch vor Veröffentlichungen und vor dem Löschen einer App.'),
  ]],
  [__('Mehrere Datenbanken'), [
    __('• Unter „Daten & Sicherung → Datenbanken“ lassen sich getrennte Datenbanken anlegen, z. B. „Privat“ und „Firma“. Der Name der geöffneten steht oben in der Seitenleiste.'),
    __('• „Öffnen“ wechselt die Datenbank; CUONG OS lädt dabei neu. Jede Datenbank hat eigene Apps, Dateien, Schnappschüsse und Einstellungen.'),
    __('• „Aus Datei öffnen …“ legt eine Backup-Datei als neue Datenbank an – die geöffnete bleibt unverändert. „Speichern unter …“ sichert die geöffnete als Datei mit ihrem Namen.'),
    __('• „Als SQLite-Datei speichern …“ legt die gesamte geöffnete Datenbank als eine .sqlite3-Datei ab – mit allen Anhängen und Bildern. Sie ist mit jedem SQLite-Werkzeug lesbar und über „Aus Datei öffnen …“ vollständig wieder ladbar. Bei eingeschaltetem Backup-Schutz nur „Speichern unter …“.'),
    __('• Löschen entfernt eine Datenbank endgültig aus dem Browser; vorher am besten als Datei speichern.'),
    __('• Per Doppelklick geöffnet oder im privaten Fenster gibt es keinen dauerhaften Speicher: Dann gibt es nur eine Datenbank, und auch ihr Name gilt nur bis zum Schließen. Für dauerhaftes Speichern CUONG OS über eine Adresse (http/https) öffnen.'),
  ]],
  [__('Apple Kalender, Erinnerungen und Kontakte'), [
    __('• Auf dem Mac „node cuong-os-apple.mjs --check“ ausführen (nur lesen) und den Zugriff auf Kalender, Erinnerungen und Kontakte erlauben; danach „node cuong-os-apple.mjs“ starten und geöffnet lassen. Es braucht Node.js.'),
    __('• Unter „Integrationen → Apple Kalender, Erinnerungen & Kontakte“ Adresse und Schlüssel eintragen und Kalender, Listen oder Adressbücher verbinden. Ohne eigene Wahl entstehen die Apps „Kalender & Erinnerungen“ (auch unter Kalender, Aufgaben und Planung sichtbar) und „Kontakte“.'),
    __('• Abgeglichen wird alle fünf Minuten, solange CUONG OS sichtbar ist, und auf Knopfdruck. Wurde dasselbe Feld auf beiden Seiten geändert, gilt die spätere Änderung; der überschriebene Wert steht im letzten Abgleich.'),
    __('• Mit dem Anwendungsserver läuft der Abgleich auch bei geschlossenem CUONG OS. Das Hilfsprogramm muss dann auf demselben Mac laufen wie der Server.'),
    __('• Terminserien und Termine mit Teilnehmern werden nur gelesen – sonst verschickte der Mac Einladungen oder Absagen. Mehr als zehn Löschungen auf einmal brauchen deine Bestätigung.'),
    __('• Kontakte: Name, Firma, Geburtstag sowie die erste Telefonnummer und E-Mail-Adresse. Weitere Nummern bleiben bei Apple unberührt; Notizen gibt der Mac nicht frei, sie bleiben nur hier.'),
    __('• Den Abgleich nur auf einem Gerät einschalten; andere Geräte bekommen die Einträge über die Synchronisation.'),
  ]],
  [__('Synchronisation zwischen Geräten'), [
    __('• Mit einem eigenen Sync-Server lassen sich Mac und iPhone (oder mehrere Rechner) abgleichen: auf einem Rechner im eigenen Netz „node cuong-os-sync.mjs“ starten, z. B. auf einem Mac mini, über Tailscale erreichbar mit „tailscale serve“.'),
    __('• Unter „Daten & Sicherung → Synchronisation zwischen Geräten“ Adresse, Raum (z. B. „familie“) und den beim Start ausgegebenen Zugangsschlüssel eintragen; die Adresse vorher unter „Netz-Freigaben“ erlauben. Auf weiteren Geräten am besten eine neue, leere Datenbank verwenden.'),
    __('• Abgeglichen werden Apps, Einträge und Dateien – alle 30 Sekunden, beim Öffnen und auf Knopfdruck. Offline Geändertes wird nachgeholt.'),
    __('• Wird dasselbe Feld auf zwei Geräten geändert, gilt die spätere Änderung; der überschriebene Wert erscheint unter „Konflikte“. Gelöschtes bleibt gelöscht und ist im Papierkorb wiederherstellbar.'),
    __('• Zeitgesteuerte Automationen laufen nur auf dem Gerät, bei dem das Häkchen gesetzt ist. HTML-Apps, Vorlagen und Einstellungen bleiben auf dem jeweiligen Gerät. Die Daten liegen unverschlüsselt auf dem Server – nur im eigenen Netz betreiben.'),
    __('• „Diesen Wert übernehmen“ bei einem Konflikt schreibt den überschriebenen Wert als neue Änderung zurück – rückgängig machbar und auf allen Geräten.'),
    __('• „Systemzustand“ warnt, wenn ein Gerät länger als einen Tag nicht abgleichen konnte, Änderungen anderer Geräte noch nicht anwendbar sind oder Konflikte offen sind.'),
    __('• Dauerbetrieb auf dem Mac mini: Anleitung „sync-server-mac-mini.md“ mit launchd-Datei; der Zugangsschlüssel bleibt dann über Neustarts gleich. Backups von Geräten und vom Datenordner des Servers lassen sich zurückspielen, ohne dass etwas doppelt kommt oder verloren geht.'),
    __('• „Aus Datei öffnen …“ legt eine eigene Datenbank mit eigener Geräte-Kennung an; die Synchronisation ist dort zunächst aus.'),
  ]],
  [__('Befehlsmenü'), [
    __('• Cmd+K (Mac) bzw. Strg+K öffnet das Befehlsmenü, auf dem iPhone die Lupe oben: Orte, Apps, Tabellen, Befehle und Einträge aus allen Apps finden – mit ↑↓ wählen, Enter ausführen, Esc schließen.'),
    __('• „+ Titel“ legt einen Eintrag sofort an, „+ Tabelle: Titel“ wählt die Tabelle (z. B. „+ Aufgaben: Steuer machen“). Braucht die Tabelle mehr Angaben, öffnet sich das Formular mit dem Titel.'),
  ]],
  [__('Startseite: der Tag als Stadt'), [
    __('• Oben auf der Startseite steht Ihr Tag als Stadt („Skyline“): Jeder Termin und jede Aufgabe mit Uhrzeit ist ein Haus. Je länger es dauert, desto breiter ist es; was im Fokus steht, ragt heraus. Freie Zeit ist Park und freier Himmel.'),
    __('• Aufgaben „Noch ohne Uhrzeit“ antippen: CUONG OS baut ein Haus in die nächste Lücke. Ziehen, Beginn oder Dauer verschieben es, „Uhrzeit entfernen“ reißt es ab. Die Fälligkeit ändert sich dadurch nicht; die Planung zeigt die Uhrzeit mit an.'),
    __('• Über der Stadt wechseln Sie zu den nächsten drei Tagen, etwa um abends schon den nächsten Tag zu planen. Am Handy schieben Sie die Stadt mit dem Finger.'),
    __('• „Tag abspielen“ oder der Zeitregler zeigt den Tag im Licht jeder Uhrzeit, „Jetzt“ führt zurück. Erledigt heißt Licht aus, und nachts steht jedes dunkle Haus als Stern am Himmel.'),
    __('• Mit der Tastatur: Pfeiltasten wechseln von Haus zu Haus, Pos1 und Ende springen zum ersten und letzten. Ist im Gerät „Bewegung reduzieren“ eingeschaltet, springt das Bild zwischen Morgen und Abend, statt abzuspielen.'),
  ]],
  [__('Startseite: Favoriten und Fälliges'), [
    __('• Der Stern neben dem App-Namen merkt die Tabelle oder das Dashboard, der Stern im Formular den Eintrag. Favoriten stehen auf der Startseite und zuerst im Befehlsmenü.'),
    __('• „Startseite anpassen“ wählt die Tabellen für „Fällig“ (Datumsfeld, optional Erledigt-Feld) und welche Karten in welcher Reihenfolge erscheinen. Der Haken erledigt einen Eintrag, „Rückgängig“ im Hinweis nimmt es zurück.'),
    __('• Diese Einstellungen gelten nur auf diesem Gerät; sie sind im Backup enthalten, werden aber nicht synchronisiert.'),
    __('• „Aufgaben“ in der Seitenleiste zeigt alle offenen Einträge dieser Tabellen aus allen Apps – auch später und ohne Datum. „Neue Aufgabe …“ legt mit optionalem Datum an, der Haken erledigt.'),
    __('• „Planung“ zeigt Tag oder Woche über alle Apps: bis zu drei Einträge im Fokus (Stern), Termine, Aufgaben je Tag, Überfälliges und Aufgaben ohne Datum. „Heute“ plant ein, „Morgen“ oder ein Datum verschiebt – mit Rückgängig. Der Fokus gilt auf diesem Gerät.'),
    __('• „Jahr“ in der Planung zeigt Ziele nach Quartal mit Fortschritt und je Monat erledigte von geplanten Aufgaben. „Zielquellen wählen“ legt fest, welche Tabellen Ziele oder Meilensteine enthalten; ein Monat öffnet seine Woche.'),
    __('• „Kalender“ in der Seitenleiste zeigt einen Monat mit den Einträgen aller Apps; ein Tag listet darunter seine Einträge. Ohne eigene Wahl gelten die Aufgabenquellen, „Kalender anpassen“ wählt Tabellen mit Beginn und optional Ende.'),
    __('• „Dokumente“ in der Seitenleiste listet alle Dateien und Bilder aus allen Apps. Suche nach Dateiname oder Eintrag, Filter nach Art und App; ein Klick zeigt die Datei, der Pfeil öffnet den Eintrag.'),
  ]],
  [__('Einträge bearbeiten'), [
    __('• „+ Neu“ legt einen Eintrag an; ein Klick auf eine Zeile öffnet ihn. Pflichtfelder sind markiert.'),
    __('• „Direkt bearbeiten“ ändert Zellen in der Tabelle: Klick oder Enter öffnet die Zelle, Enter speichert, Tab springt weiter, Esc verwirft. Langtext, Verknüpfungen und Dateien bleiben im Formular (↗ am Zeilenende).'),
    __('• Zahlen und Beträge wie gewohnt eingeben, z. B. „1.234,56 €“. Gespeichert wird exakt, ohne Rundungsfehler.'),
    __('• Löschen verschiebt in den Papierkorb; dort lässt sich ein Eintrag wiederherstellen.'),
    __('• Mehrere Einträge gemeinsam ändern: links in der Liste markieren, dann „Bearbeiten …“ – ein Feld setzen oder leeren, in den Papierkorb legen; im Papierkorb gemeinsam wiederherstellen. Vorher zeigt CUONG OS, was sich ändert.'),
    __('• Fast jede Änderung lässt sich über „Rückgängig“ in der Meldung unten zurücknehmen – auch ein ganzer Import.'),
    __('• Lange Listen zeigen zuerst 500 Einträge und laden beim Scrollen ans Ende weitere nach.'),
  ]],
  [__('Import und Export'), [
    __('• „Export …“ in einer App: JSON (zum Wiedereinlesen), Markdown (z. B. für Obsidian) oder CSV (für Excel und Numbers) – für die Ansicht, markierte Einträge, die Tabelle oder die ganze App.'),
    __('• „Import …“ liest JSON oder CSV mit Vorschau: nur hinzufügen, hinzufügen und aktualisieren oder abgleichen (entfernt, was in der Datei fehlt – erst nach Bestätigung).'),
    __('• Dateien und Bilder gehen per CSV nicht mit; dafür JSON oder das Backup verwenden.'),
    __('• „Export … → SharePoint-Paket (.zip)“ macht aus jeder Tabelle eine SharePoint-Liste: Das Skript im Paket legt Listen, Spalten, Einträge, Verknüpfungen und Anlagen mit deiner Anmeldung an (PowerShell 7 und PnP.PowerShell, Anleitung in README.md). Erneut ausführen aktualisiert statt zu verdoppeln.'),
  ]],
  [__('Apps gestalten (Studio)'), [
    __('• „Neue App“ startet aus einer Vorlage, einer Vorlagendatei oder leer. „Studio“ oben rechts öffnet Felder, Ansichten, Formular und Dashboards.'),
    __('• Vorlage „Life OS“: zwölf Lebensbereiche, Visionen, Journal, Experimente, Ziele, Gewohnheiten und Reviews. Der erste Reiter „Cockpit“ zeigt die Zufriedenheit je Bereich aus der letzten Bewertung, Fokus-Warnungen und was heute ansteht. „Mein Tag“ hält Tagesziel, Aufgaben und Vorsatz fest, dazu Affirmation und Abendabschluss.'),
    __('• Änderungen im Studio sind ein Entwurf, bis Sie „Veröffentlichen“ wählen. Vorher zeigt CUONG OS, was mit den vorhandenen Daten geschieht.'),
    __('• Felder werden archiviert statt gelöscht; ihre Werte bleiben erhalten.'),
    __('• Feldtyp „Zusammenfassung“ fasst verknüpfte Einträge zusammen – z. B. Anzahl der Aufgaben, Summe der Beträge, letztes Datum oder „alle erledigt“. Die Spalte lässt sich sortieren und filtern; Einträge im Papierkorb zählen nicht.'),
    __('• „Neue App mit KI“ (Nexus) entwirft eine App aus Ihrer Beschreibung – mit der lokalen KI oder über „Auftrag kopieren“ und eine eingefügte Antwort einer beliebigen KI. CUONG OS prüft den Entwurf, zeigt vorher, was entsteht, und sendet keine Daten. „Mit KI ergänzen …“ im Studio fügt nur hinzu; Vorhandenes bleibt unverändert.'),
    __('• „Automationen“: Wenn ein Eintrag angelegt oder geändert wird (oder täglich/stündlich) und eine Bedingung zutrifft, dann Felder setzen, einen Eintrag anlegen oder einen Webhook senden (z. B. an Node-RED). Sie laufen, solange CUONG OS offen ist; das Protokoll zeigt jeden Lauf mit „Rückgängig“.'),
    __('• „Datum erreicht“ löst z. B. 3 Tage vor „Fällig“ aus; als Quelle „berechnet (Formel)“ rechnet Werte wie DATEADD([Fällig]; 7); „+ Hinweis“ legt eine Meldung unter „Hinweise“ oben in der Kopfzeile ab – „Öffnen“ springt zum Eintrag.'),
    __('• „Probelauf“ zeigt vor dem Veröffentlichen, was eine Automation jetzt bewirken würde: welche Einträge sie trifft, welche Werte sich ändern, welche Einträge entstehen und ob ein Webhook freigegeben ist. Dabei wird nichts geändert und nichts gesendet.'),
    __('• „Vor dem Ausführen bestätigen (Freigabe)“: Die Automation wartet, bis Sie den Lauf unter „Hinweise“ (Glocke oben) freigeben oder verwerfen. Freigegeben wird mit den aktuellen Werten.'),
  ]],
  [__('KI-Agenten und REST-API'), [
    __('• Unter „Integrationen → REST-API“ das Relay eintragen und je Tabelle wählen: nur lesen, Ändern als Vorschlag oder lesen und schreiben.'),
    __('• Agenten lesen die Beschreibung unter /api/openapi.json und nennen sich mit der Kopfzeile „X-Agent“; im Verlauf steht dann „api:<name>“.'),
    __('• Vorschläge erscheinen unter „Integrationen“ mit Begründung. „Freigeben“ führt sie aus (mit Rückgängig), „Ablehnen“ verwirft sie.'),
    __('• Läuft das Relay? Im Browser seine Adresse öffnen (z. B. http://127.0.0.1:8787/): Die Statusseite zeigt, ob CUONG OS verbunden ist, und prüft den Zugangsschlüssel. /api direkt im Browser antwortet mit 401, weil die Adressleiste keinen Schlüssel mitschickt.'),
    __('• Lokale KI mit MCP (z. B. LM Studio): Auf der Statusseite des Relays steht der Eintrag für mcp.json. Das Modell liest dann freigegebene Tabellen, schlägt Änderungen vor (immer zur Freigabe unter „Integrationen“) und prüft App-Entwürfe, die man unter „Neue App mit KI“ einfügt.'),
    __('• Neue Apps über MCP: „KI darf neue Apps vorschlagen“ einschalten. Die KI prüft ihren Entwurf und reicht ihn ein; unter „Integrationen“ siehst du Tabellen, Felder und Hinweise (z. B. Webhooks) und legst die App mit „Freigeben“ an. MCP bietet außerdem Ressourcen (Tabellen, Anleitung) und Prompts („App entwerfen“, „Daten auswerten“, „Einträge pflegen“).'),
    __('• Bestehende Apps ergänzen: Ist eine Tabelle der App für die REST-API freigegeben und „KI darf neue Apps vorschlagen“ eingeschaltet, schlägt die KI neue Tabellen, Felder, Ansichten oder Automationen vor. Vorhandenes wird dabei nie geändert oder gelöscht; „Freigeben“ veröffentlicht die Ergänzung als neue Revision.'),
  ]],
  [__('Wiki in Markdown'), [
    __('• Eine Wiki-Seite ist ein einziger Markdown-Text: oben zwischen „---“ die Eigenschaften (z. B. „bereich: Projekt“), dann „# Titel“, darunter der Inhalt.'),
    __('• Verweise auf andere Tabellen und Apps: [[Tabelle/Titel]] und [[App/Tabelle/Titel]], z. B. [[CRM/Kontakte/Anna Müller]]. Der Eintrag zeigt Rückverweise aus allen Apps; beim Umbenennen werden auch diese Verweise mitgeändert. „Systemzustand → Verweise prüfen“ listet Verweise, deren Ziel fehlt.'),
    __('• „Als Felder bearbeiten“ zeigt wieder das Formular, „Als Dokument bearbeiten“ den Text – die Wahl gilt je Tabelle.'),
    __('• „Export … → Markdown-Ordner (.zip)“ gibt jede Seite als .md-Datei aus, z. B. für Obsidian. „Import …“ nimmt .md-Dateien oder eine .zip wieder auf, mit Vorschau und Rückgängig.'),
  ]],
  [__('Obsidian'), [
    __('• „Export … → Markdown-Ordner (.zip)“ und die .zip im Vault entpacken. Verknüpfungen stehen als [[Name]] im Kopf, Dateien und Bilder im Ordner „attachments“.'),
    __('• „Unterordner nach“ legt die Notizen in Ordner, z. B. nach „Bereich“. Beim Einlesen füllt der Ordner das Feld, wenn die Eigenschaft fehlt.'),
    __('• Zurück: den Vault als .zip komprimieren (Dateien-App oder Finder) und unter „Import …“ wählen. Eingebettete Bilder (![[bild.png]]) kommen ins Bildfeld; die Vorschau zeigt vorher alles.'),
    __('• „In Obsidian öffnen“ im Eintrag springt zur Notiz. Beim ersten Mal den Namen des Vaults und den Ordner im Vault angeben – das gilt nur auf diesem Gerät.'),
    __('• Das geht auch mit Tabellen ohne Markdown-Feld, z. B. Kontakten.'),
    __('• In Chrome oder Edge verbindet „Ordner …“ die Tabelle direkt mit einem Ordner (z. B. dem Vault): Änderungen gehen alle 30 Sekunden in beide Richtungen, Konflikte entscheidest du selbst. Gilt nur auf diesem Gerät.'),
    __('• Eingebettete Bilder wie ![[bild.png]] zeigt die Ansicht aus dem Bild- oder Dateifeld des Eintrags an, wenn dort eine Datei mit diesem Namen liegt; ![[bild.png|300]] legt die Breite fest.'),
  ]],
  [__('Sprache / Language'), [
    __('• Unten in der Seitenleiste „Deutsch“ oder „English“ wählen; die Seite lädt neu in der gewählten Sprache. Die Wahl gilt nur auf diesem Gerät.'),
    __('• Übersetzt ist die gesamte Oberfläche einschließlich dieser Hilfe. Namen und Inhalte Ihrer Apps bleiben, wie sie sind; einzelne Meldungen aus dem Kern erscheinen noch deutsch. Zahlen und Datum bleiben deutsch formatiert.'),
    __('• Choose “English” at the bottom of the sidebar; the page reloads. Names of your apps, tables and records are never translated.'),
  ]],
  [__('AI Handover'), [
    __('• „AI Handover …“ in der Tabelle (oder „AI Handover“ im Kopf der App) erzeugt ein Markdown-Dokument für ein Sprachmodell: Auftrag, Kontext, Datenmodell, Regeln, Daten und Antwortformat.'),
    __('• Tabellen, Ansicht (Filter und Sortierung), Felder, Abschnitte und Höchstzahl der Einträge lassen sich anpassen. Platzhalter im Auftrag: {{app}}, {{tabelle}}, {{datum}}, {{anzahl}}.'),
    __('• „Kopieren“ legt den Text in die Zwischenablage, „Als .md speichern“ als Datei. „Als Vorlage speichern“ legt die Einstellungen in der App ab – sie reisen mit Export und Backup.'),
    __('• Die Daten verlassen CUONG OS erst beim Kopieren oder Speichern. Vorher in der Vorschau prüfen, was enthalten ist.'),
    __('• Rückweg: Unter „Abschnitte“ „Änderungen zurückgeben“ einschalten. Die Antwort des Sprachmodells über „Antwort übernehmen …“ einfügen und „Prüfen“ – übernommen wird nur, was Sie auswählen, sofort mit Rückgängig oder als Vorschlag zur Freigabe unter „Integrationen“.'),
    __('• Lokale KI: Unter „Integrationen → Lokale KI“ LM Studio oder Ollama eintragen und einschalten. Im AI Handover erscheint dann „An lokale KI senden“ – die Antwort öffnet direkt „Antwort übernehmen“. In LM Studio den Server starten und „Enable CORS“ einschalten; das Modell braucht genug Kontextlänge für das Handover.'),
    __('• „Assistent“ in der Seitenleiste beantwortet Fragen zu den eigenen Daten mit der lokalen KI: erst „Quellen suchen“, dann prüfen, was gesendet wird, dann „Fragen“. Verweise wie [1] öffnen den Eintrag. Der Assistent ändert nichts.'),
  ]],
  [__('Literatur'), [
    __('Über „Neue App“ die Vorlage „Literatur“ verwenden: Quellen mit Leseliste, Zitate & Notizen, Projekte und Personen.'),
    __('• „BibTeX/RIS …“ in „Quellen“ liest einen Export aus Zotero, Citavi oder Google Scholar ein. Die Vorschau zeigt, was schon vorhanden ist (gleiche DOI, ISBN oder gleicher Titel und Jahr).'),
    __('• „Literaturverzeichnis …“ erzeugt das Verzeichnis im Stil APA für markierte Quellen, ein Projekt oder alle – zum Kopieren oder als BibTeX/RIS.'),
    __('• Zitieren in jedem Markdown-Feld, z. B. im Wiki: [@ahrens2017] oder [@ahrens2017, S. 12]. Die Ansicht zeigt (Ahrens, 2017, S. 12); ein Klick öffnet die Quelle, dort steht „Zitiert in“.'),
    __('• Autoren als „Nachname, Vorname“, mehrere mit Semikolon. Ohne Komma gilt der Name als Organisation.'),
  ]],
  [__('ICM-Workflow'), [
    __('Über „Neue App“ die Vorlage „ICM-Workflow“ verwenden: wiederholbare Arbeitsabläufe nach der Interpretable Context Methodology – Workflows mit Stages, Läufe, Freigaben und Verbesserungen.'),
    __('• Jede Stage beschreibt Inputs, Ablauf, Outputs und Prüfung; „Freigabe nötig“ heißt: danach stoppen, bis ein Mensch freigibt.'),
    __('• Im Eintrag eines Workflows erzeugt „Stage-Contracts …“ die Dateien CONTEXT.md für einen Agenten wie Claude Code – zum Kopieren, Speichern oder (Chrome/Edge) direkt in einen Ordner. Von Hand geänderte Dateien werden erst nach „Ersetzen“ überschrieben.'),
    __('• Läufe zeigen den Stand (Geplant bis Freigegeben, Blockiert, Veraltet); wiederkehrende Fehler kommen unter „Verbesserungen“ und ändern die Stage, nicht nur das Ergebnis.'),
  ]],
  [__('Persönliches CRM'), [
    __('Über „Neue App“ die Vorlage „Persönliches CRM“ verwenden. Auf „Heute“ reicht ein Anzeigename für den ersten Kontakt.'),
    __('„Kontakt festhalten“ speichert ein Gespräch. Für eine Folgeerinnerung im selben Formular Datum und Anlass angeben.'),
    __('Im Profil stehen Gespräche und offene Erinnerungen. In den CRM-Einstellungen finden Sie Gruppen, Archiv und den Export der persönlichen Daten.'),
  ]],
  [__('Bedienung mit Tastatur'), [
    __('• Tabulator wechselt zwischen Bedienelementen, Eingabe oder Leertaste löst sie aus, Escape schließt Dialoge.'),
    __('• In Kalender und Zeitleiste verschieben Alt + ← / → einen Eintrag um einen Tag, Alt + ↑ / ↓ um eine Woche.'),
  ]],
  [__('Auf iPhone und iPad'), [
    __('• In Safari öffnen und „Teilen → Zum Home-Bildschirm“ wählen; dann startet CUONG OS wie eine App.'),
    __('• Liegt cuong-os-sw.js neben cuong-os.html, startet CUONG OS nach dem ersten Öffnen auch ohne Netz. Ob das bereit ist, zeigt „Systemzustand → Offline-Start“.'),
    __('• Regelmäßig ein Backup in iCloud Drive sichern – Safari kann Browserdaten von Websites löschen, die lange nicht geöffnet wurden.'),
  ]],
];

export function renderHelpPage(root: HTMLElement): void {
  const head = pageHead('page-head');
  head.append(el('p', 'eyebrow', __('System')), el('h1', 'page-title', __('Hilfe')), el('p', 'muted', __('Die wichtigsten Abläufe in Kürze. CUONG OS arbeitet vollständig offline.')));
  const list = el('div', 'help-topics');
  list.dataset.role = 'help';
  TOPICS.forEach(([title, lines], i) => {
    const d = el('details', 'help-topic');
    if (i === 0) d.open = true;
    d.append(el('summary', undefined, title));
    let ul: HTMLUListElement | null = null;
    for (const line of lines) {
      if (line.startsWith('• ')) {
        if (!ul) d.append((ul = el('ul')));
        ul.append(el('li', undefined, line.slice(2)));
      } else {
        ul = null;
        d.append(el('p', undefined, line));
      }
    }
    list.append(d);
  });
  root.replaceChildren(head, list);
}
