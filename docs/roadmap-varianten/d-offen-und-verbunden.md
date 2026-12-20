# Variante D – Offen und verbunden

**Leitidee:** CUONG OS wird ein Knoten in der vorhandenen Arbeitsumgebung statt einer Insel: Daten fließen kontrolliert zu
Microsoft 365, Node-RED, Skripten und anderen Werkzeugen und zurück. Das greift die Integrationsetappe aus ADR-0056 (0.9) wieder auf.

Zurück zur [Übersicht](README.md).

## Für wen und wann [EMPFEHLUNG]

- Wenn CUONG OS auch beruflich genutzt wird und Ergebnisse in SharePoint, Teams oder Excel landen müssen.
- Wenn Abläufe automatisiert werden sollen, die über CUONG OS hinausgehen (Hausautomation, Skripte, Berichte).

## Etappen

| Version | Richtwert | Inhalt |
| --- | --- | --- |
| **0.7** | Januar | Pflichtteil: `main`, Gerätetest, Sync-Test. Zusätzlich: SharePoint-Paket (ADR-0095) mit einer echten Site durchspielen. |
| **0.8** | Februar | **`forge-cli`:** Kommandozeile über das vorhandene Relay (ADR-0077, ADR-0079): Einträge lesen, anlegen, ändern, exportieren; gleiche Rechte und Commands wie die Oberfläche; für Skripte und Kurzbefehle auf dem Mac. |
| **0.9** | März | **Node-RED-Baustein:** Knoten für „Eintrag geändert“ und „Eintrag anlegen“ über das Relay. Eingehende Webhooks als Auslöser für Automationen. |
| **1.0** | April | Freigabe des Kerns wie in `roadmap-2027.md`, ergänzt um: Relay und CLI mit Zugriffsschlüssel und Rechteprüfung nachgewiesen, keine Schreibaktion ohne Journal. |
| **1.1** | Mai–Juli | **SharePoint in beide Richtungen:** Änderungen aus SharePoint-Listen zurück nach CUONG OS (Abgleich über ForgeId aus ADR-0095), mit Konfliktliste wie beim Sync. [OFFEN] Ohne Server geht das nur über ein exportiertes Paket oder ein PnP-Skript; direkte Graph-API-Abfragen brauchen Anmeldung und eine Netz-Freigabe. |
| **1.2** | August–Oktober | **Austausch erweitern:** iCal-Abo für Kalender, CardDAV- oder vCard-Export für Kontakte, Excel-Export mit Formeln, Markdown-Ordnerabgleich (ADR-0072) auch für Safari über Export/Import. |
| **2.0** | Ende 2027 | Erweiterungs-Schnittstelle: eigene Bausteine (Feldtypen, Ansichten, Aktionen) als geprüfte, isolierte Pakete wie HTML-Apps; Automationen bei geschlossener App über einen eigenen kleinen Dienst neben dem Sync-Server (eigenes ADR). |

## Was dafür wegfällt oder später kommt

- Ende-zu-Ende-Verschlüsselung des Syncs nach 2.0; Automationen auf einem Dienst brauchen ohnehin Klartext.
- Mobile Bedienung und KI-Kopilot nur in kleinen Schritten.

## Risiken [ANNAHME]

- Jede Schnittstelle vergrößert die Angriffsfläche; Zugriffsschlüssel, Rechte und Protokoll müssen von Anfang an stimmen.
- Fremde Systeme (SharePoint, Node-RED) ändern sich; Pflegeaufwand entsteht, auch wenn CUONG OS still steht.
- Abgleich in beide Richtungen ist fehleranfällig; ohne saubere Konfliktbehandlung drohen stille Überschreibungen.

## Nötige Entscheidungen [OFFEN]

- ADR „Versionsplan 2027“ (Integrationen passen zu ADR-0056 Version 0.9).
- ADR „`forge-cli` und Node-RED“ (Authentifizierung, Rechte, welche Commands).
- ADR „SharePoint-Rückrichtung“ (Weg ohne Server oder mit Graph-API, Konflikte).
- ADR „Dienst für Automationen“ (wo er läuft, was er sehen darf).

## Woran man Erfolg misst

- Eine SharePoint-Liste bleibt über einen Monat mit CUONG OS in beide Richtungen stimmig.
- Ein Skript legt über `forge-cli` Einträge an, die im Journal stehen und rückgängig zu machen sind.
- Kein Zugriff über Relay oder CLI ohne gültigen Schlüssel; jeder Zugriff ist protokolliert.
