# ADR-0115: Arbeitet auch geschlossen – Mitteilungen und Apple-Abgleich auf dem Server

- **Status:** Akzeptiert (ergänzt 0106 und 0113; Umsetzung von 0114, Version 0.8)
- **Kategorie:** [FEST] (Weg, Zustellung, Ablage) / [EMPFEHLUNG] (Vorgabewerte)
- **Datum:** 2027-01-02
- **Umkehrkosten:** gering (abschaltbar; eine eigene Datei im Datenordner, kein Datenbankformat betroffen)

## Kontext

ADR-0114 legt fest, dass CUONG OS ab 0.8 auch geschlossen arbeitet: Mitteilungen auf iPhone, iPad und Mac, der Apple-Abgleich auf dem
Server und eine vorbereitete Tagesübersicht. Vorher zu klären waren der Weg der Mitteilungen, der Text auf dem Sperrbildschirm, das
Manifest und wie Seite und Server nicht doppelt abgleichen.

## Entscheidung

1. [FEST] **Weg: Web Push, verschickt vom Anwendungsserver.** Der Inhalt ist vom Server bis zum Gerät verschlüsselt (RFC 8291). Der
   Push-Dienst des Browserherstellers (Apple, Google, Mozilla, Microsoft) sieht Zeitpunkt, Größe und Empfangsadresse, nicht den Text.
   Verschlüsselung und Signatur sind mit `node:crypto` selbst umgesetzt, ohne neue Abhängigkeit, und gegen das Beispiel aus RFC 8291 geprüft.

2. [FEST] **Ein Format für alle Browser.** Die Nachricht ist eine „deklarative“ Mitteilung (JSON mit Titel, Text und Zieladresse). Safari ab
   18.4 zeigt sie selbst an; in allen anderen Browsern zeigt ein kleiner Service Worker dasselbe JSON.

3. [EMPFEHLUNG] **Was gemeldet wird.** Alles einzeln abschaltbar, die Werte gelten für alle Geräte einer Person:

   | Art | Wann | Vorgabe |
   | --- | --- | --- |
   | Termin mit Uhrzeit (Kalenderquellen, die keine Aufgabenquellen sind) | vor Beginn | 15 Minuten |
   | Aufgabe mit Uhrzeit (Aufgabenquellen) | zur Uhrzeit | an |
   | Hinweis oder wartende Freigabe aus Automationen | spätestens nach einer Minute | an |
   | Tagesübersicht: Termine, Fälliges, Überfälliges, Kontakte aus dem CRM, Fokus, Ziel des Tages aus Life OS | feste Uhrzeit | 07:00 |

   Aufgaben ohne Uhrzeit stehen in der Tagesübersicht und melden sich nicht einzeln. Die Uhrzeit kommt aus einem Zeitpunktfeld oder, neben
   einem reinen Datum, aus dem ersten Uhrzeit-Feld der Tabelle. Die mitgelieferten Vorlagen haben nur Datumsfelder; ihre Einträge stehen
   deshalb in der Übersicht. Mehr als drei gleichartige Meldungen in derselben Minute werden zu einer zusammengefasst.

4. [FEST] **Genau einmal.** Jeder Anlass hat einen Schlüssel aus Eintrag und Zeitpunkt. Der Server merkt Anlass und fertige Nachricht in
   **einem** Schreibvorgang vor und verschickt erst danach. Ein Neustart verschickt also nichts doppelt und lässt nichts aus. Wird ein
   Eintrag verschoben, ist das ein neuer Anlass. Scheitert der Versand, wiederholt ihn der Server mit wachsendem Abstand, bis die Nachricht
   ihren Sinn verliert (Termin: fünf Minuten nach Beginn; Aufgabe und Hinweis: 24 Stunden; Tagesübersicht: 5 Stunden).
   Einzige Ausnahme: Bleibt die Antwort des Push-Dienstes aus oder endet der Server genau zwischen Versand und Vermerk, kann eine Nachricht
   ein zweites Mal kommen. Eine doppelte Erinnerung ist besser als eine fehlende.

5. [FEST] **Kein Nachholen von früher.** Gemeldet wird nur, was nach dem Einschalten fällig wird.

6. [EMPFEHLUNG] **Ruhezeit** (Vorgabe 22:00 bis 07:00): Hinweise aus Automationen und Verspätetes warten bis zu ihrem Ende; erledigte Aufgaben
   entfallen dann. Was eine eigene Uhrzeit in der Ruhezeit hat, kommt trotzdem: Wer einen Termin auf 06:30 legt, will daran erinnert werden.

7. [EMPFEHLUNG] **Sperrbildschirm.** Vorgabe ist der Text mit Titel des Eintrags. „Ohne Inhalt“ schickt nur Art, Zahl und Uhrzeit.
   Auf dem iPhone lässt sich die Vorschau zusätzlich in den Einstellungen des Geräts verbergen.

8. [FEST] **Geräte.** Jedes Gerät schaltet sich selbst ein und steht danach mit Name und letzter Zustellung in einer Liste; dort lässt es sich
   entfernen. Eine Mitteilung geht an alle aktiven Geräte. Abmelden, Passwortänderung und `--passwort-zuruecksetzen` unterbrechen die
   Zustellung bis zur nächsten Anmeldung auf dem Gerät. Eine Anmeldung, die nur abläuft, unterbricht nichts: Wer CUONG OS lange nicht
   öffnet, braucht die Mitteilungen erst recht. Meldet der Push-Dienst ein Gerät als abgemeldet, genügt es, CUONG OS dort wieder zu öffnen.

9. [FEST] **Ablage.** Schlüssel des Servers, Geräte, Werte, gemeldete Anlässe und wartende Nachrichten liegen in `mitteilungen.json` im
   Datenordner, nicht in der Datenbank. So gelangen Empfangsadressen nicht in Backups, und die Werte gelten unabhängig von der geöffneten
   Datenbank. Alles trägt die Kennung der Person (ADR-0114 Punkt 6).

10. [FEST] **Was und wann entscheidet der Kern, verschickt wird im Server.** Die Regeln stehen in `packages/app-service/src/notifications.ts`,
    abgefragt über `dueNotifications`. Der Server fragt jede Minute; er kennt keine Tabellen und kein SQL.

11. [FEST] **Nur bekannte Push-Dienste.** Angenommen werden nur https-Adressen von Apple, Google, Mozilla und Microsoft. Sonst könnte eine
    angemeldete Seite den Server beliebige Adressen im eigenen Netz aufrufen lassen. Nur wer den Server startet, kann mit `--push-dienst`
    genau einen weiteren zulassen, z. B. für einen Browser mit eigenem Dienst und für die automatischen Tests.

12. [FEST] **Der Server liefert dazu** ein Manifest, zwei Symbole und `cuong-os-sw.js`. Ohne Manifest gibt es auf dem iPhone vor iOS 26 keine
    Mitteilungen. Der Service Worker wird erst angemeldet, wenn jemand Mitteilungen einschaltet. Er zeigt Mitteilungen an und, wenn der
    Server fehlt, eine kurze Seite mit „Erneut versuchen“. Daten speichert er nicht.
    Die Netzwerkregel der Seite erlaubt im Server-Betrieb zusätzlich das Manifest von der eigenen Adresse; die Einzeldatei bleibt unverändert.

13. [FEST] **Apple-Abgleich auf dem Server,** alle fünf Minuten. Im Server-Betrieb stößt die Seite ihn nicht mehr an, sondern zeigt nur neue
    Ergebnisse. Ohne Server bleibt es beim Abgleich in der geöffneten Seite (ADR-0106).

14. [EMPFEHLUNG] **Nicht doppelt mit Apple.** Erinnerungen, die mit Apple abgeglichen werden, meldet CUONG OS nicht, weil Apple sie selbst
    meldet. Abgeglichene Termine meldet CUONG OS, weil sie bei Apple ohne eigenen Hinweis stumm bleiben. Beides ist umstellbar.

15. [FEST] **Absenderangabe.** Push-Dienste erwarten eine Kontaktadresse des Betreibers. Der Server sendet den Platzhalter
    `mailto:cuong-os@example.com` und gibt damit weder Rechnernamen noch Personen preis. Mit `--kontakt` lässt sich eine eigene angeben.

## Geprüfte Voraussetzungen

| Aussage | Stand |
| --- | --- |
| Apple verlangt ausgehende Verbindungen zu `*.push.apple.com`, höchstens 4 KB, ein `exp` von höchstens einem Tag, `aud` als Herkunft des Push-Dienstes und ein Token, das höchstens stündlich wechselt. | [FEST] [Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) |
| Auf dem iPhone fragt iOS nur nach einem Antippen und nur in Web-Apps vom Home-Bildschirm nach der Erlaubnis, ab iOS 16.4. | [FEST] [WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados), gelesen als Suchtreffer |
| Deklarative Mitteilungen gibt es ab iOS 18.4, auf dem Mac ab Safari 18.5; `title` und `navigate` sind Pflicht. | [FEST] [WebKit](https://webkit.org/?p=16535), [W3C](https://www.w3.org/TR/push-api/), gelesen als Suchtreffer |
| Nach „Nicht erlauben“ fragt iOS erst wieder, wenn das Symbol entfernt und neu angelegt wurde. | [ANNAHME] [OneSignal](https://documentation.onesignal.com/docs/en/web-push-for-ios) |
| Apple nimmt den Platzhalter als Absenderangabe an. | [ANNAHME] Bekannt ist nur, dass `localhost` abgelehnt wird (`web-push` 4.0.0). Lehnt Apple ab, steht der Grund in der Geräteliste. |
| Antippen öffnet den Eintrag auch dann, wenn CUONG OS schon offen ist. | [ANNAHME] in Chromium geprüft, auf dem iPhone offen |

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Kalender-Abo (ICS), das Apple selbst meldet | Apple ruft Abos nur in großen Abständen ab, Hinweise aus Automationen gehen gar nicht; bleibt Ersatz, falls Web Push im Gerätetest versagt (ADR-0114) |
| Paket `web-push` | fünf weitere Pakete für rund 100 Zeilen Code; Ergebnis ist gegen die RFC und gegen `http_ece` prüfbar |
| Dienste wie ntfy oder Pushover | weitere App und weiterer Anbieter, der den Inhalt sieht |
| Mitteilungen am Mac über das Hilfsprogramm | erreicht das iPhone nicht |
| Werte und Geräte in der Datenbank | Empfangsadressen lägen in jedem Backup; mit dem Wechsel der Datenbank wären Mitteilungen still aus |
| Ruhezeit auch für Termine und Aufgaben mit Uhrzeit | verschweigt genau das, was jemand bewusst früh gelegt hat; dafür gibt es den Fokus des iPhones |

## Konsequenzen

- Der Server braucht Zugang zum Internet, und der Mac darf nicht schlafen. Zeitangaben richten sich nach der Uhr und Zeitzone des Servers.
- Gemeldet wird nur aus der geöffneten Datenbank.
- Die Abfrage jede Minute kostet wenig: gemessen rund 15 ms bei 40 000 Terminen und Aufgaben, mit Tagesübersicht rund 50 ms.
- Nach einem Umzug ohne `mitteilungen.json` müssen Geräte einmal neu eingeschaltet werden.
- Wird eine Mitteilung auf einem Gerät gelesen, bleibt sie auf den anderen stehen.
- Synchronisation (ADR-0082) und Relay brauchen im Server-Betrieb weiter eine geöffnete Seite.
- Das Bedrohungsmodell ([07](../architecture/07-sicherheit.md)) hat einen Punkt zu Mitteilungen (T18).
- Ohne Anwendungsserver ändert sich nichts.

## Überprüfung

- [Gerätetest](../geraetetest-0.7.md) Teil H auf dem echten iPhone: Kommt eine Mitteilung bei geschlossenem CUONG OS genau einmal an, öffnet
  Antippen den richtigen Eintrag?
- Mit mehreren Personen (1.2): Werte, Geräte und gemeldete Anlässe je Person, Mitteilungen nur für sichtbare Apps.
