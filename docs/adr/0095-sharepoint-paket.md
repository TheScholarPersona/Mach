# ADR-0095: SharePoint-Paket – Apps als Listen in SharePoint Online

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Abbildung der Feldtypen, Paketaufbau), [FEST] (kein Netzzugriff auf SharePoint aus CUONG OS, Namen nur aus IDs, Skript ohne Daten)
- **Datum:** 2026-12-17
- **Umkehrkosten:** gering (reiner Export; kein Schema, keine Migration, kein neues Speicherformat in der Datenbank)
- **Baut auf:** ADR-0021 (eine Datei, keine externen Ressourcen), ADR-0044 (JSON-Export), ADR-0063 (Markdown-Ordner als .zip),
  ADR-0057 (n:m-Verknüpfungen), CLAUDE.md Regeln 4–6.

## Kontext

Eine App, die sich in CUONG OS bewährt hat, soll im Team weiterlaufen, oft auf SharePoint Online (Listen, Berechtigungen,
Power Automate). Bisher gibt es nur CSV je Tabelle; Verknüpfungen, Auswahllisten und Dateien müsste man in SharePoint von Hand
nachbauen. Ein direkter Weg über Microsoft Graph bräuchte eine App-Registrierung, Token und Netzzugriff aus dem Browser oder
dem Relay; das widerspricht dem lokalen Ansatz und lohnt erst, wenn regelmäßig abgeglichen werden soll.

## Entscheidung

1. [FEST] **Stufe 1: Paket statt Verbindung.** „Export → SharePoint-Paket“ erzeugt eine .zip; CUONG OS spricht selbst nicht mit
   SharePoint. Der Anwender führt das beigelegte Skript `Import-CuongOs.ps1` (PowerShell 7, PnP.PowerShell) mit eigener
   Anmeldung aus (`Connect-PnPOnline -Interactive`). Es gibt keine Zugangsdaten in CUONG OS oder im Paket.
2. [FEST] **Inhalt:** `schema.json` (Format `cuong.sharepoint`, Version 1: Listen, Spalten, Unterschiede), `data/T_….csv` je
   Tabelle, `files/T_…/<Eintrag>/<Datei>` für Anlagen, `README.md` (Schritte, Unterschiede) und das Skript.
3. [FEST] **Namen nur aus IDs:** Liste `Lists/T_<ID-Rest>`, Spalte `F_<ID-Rest>`; Bezeichnungen werden Anzeigenamen. Das
   Hauptfeld wird „Title“ (Anzeigename wie in CUONG OS), dazu eine indizierte Spalte `ForgeId` mit der Eintrags-ID.
4. [EMPFEHLUNG] **Abbildung:**

   | CUONG OS | SharePoint |
   |---|---|
   | Text (mit maxLength ≤ 255), E-Mail, Telefon, Uhrzeit | Text |
   | Text ohne Grenze, langer Text, URL, Adresse, Geo | Note (mehrzeilig); Markdown als Klartext |
   | Ganzzahl, Dezimal | Number; Prozent als Number mit Prozentanzeige (Anteil) |
   | Währung | Currency **und** Text `F_…_x` mit exaktem Betrag und Währung (SharePoint speichert Gleitkomma, Regel 6) |
   | Datum / Zeitpunkt, erstellt/geändert | DateTime (nur Datum bzw. mit Uhrzeit) |
   | Ja/Nein | Boolean |
   | Auswahl / Mehrfachauswahl | Choice / MultiChoice (Bezeichnungen, archivierte Optionen ausgenommen) |
   | Verknüpfung n:1 / n:m | Lookup / LookupMulti auf die Ziel-Liste (Wert in der CSV: ForgeId) |
   | Rückseite einer Verknüpfung | entfällt (in SharePoint über die Lookup-Spalte der anderen Liste) |
   | Datei, Bild | Anlagen am Listeneintrag; Spalte mit den Dateinamen |
   | Formel, Zusammenfassung, Autonummer | Note mit festem Anzeigewert |

   Alles, was sich ändert oder fehlt, steht als „Unterschied“ im Dialog, in `schema.json` und in der README.
5. [FEST] **CSV:** Komma, RFC 4180, UTF-8 mit BOM; Werte in fester Schreibweise (Zahlen mit Punkt aus dem exakten Wert, Datum ISO,
   Mehrfachwerte und Verknüpfungen als JSON-Liste). Keine Formel-Maskierung wie beim Excel-CSV (Sicherheitskonzept T6): die
   Werte gehen über das Skript als Werte in SharePoint, nicht in eine Tabellenkalkulation; die README sagt das.
6. [FEST] **Skript ohne Daten:** Das Skript ist eine Konstante im Code und für jede App gleich. Namen und Werte liest es aus
   `schema.json` und den CSV-Dateien, Zahlen mit InvariantCulture; Lookup-XML entsteht mit maskiertem Anzeigenamen. So kann
   nichts aus Einträgen als PowerShell ausgeführt werden.
7. [EMPFEHLUNG] **Ablauf des Skripts:** Listen anlegen (falls fehlend), Spalten ergänzen (Lookups zuletzt), Einträge über
   `ForgeId` anlegen oder aktualisieren, danach Lookups setzen und fehlende Anlagen hochladen. Erneutes Ausführen ist sicher;
   in CUONG OS gelöschte Einträge bleiben in SharePoint stehen.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Direkt über Microsoft Graph (Browser oder Relay) | App-Registrierung, Token und Netzfreigaben; [OFFEN] als Stufe 2, wenn regelmäßiger Abgleich gebraucht wird |
| Nur CSV je Tabelle und SharePoint-„Liste aus CSV“ | keine Lookups, keine Auswahllisten, keine Anlagen, Beträge und Datumsangaben nach Gebietsschema geraten |
| Site-Vorlage (PnP Provisioning XML) | schwer lesbar, Daten und Anlagen nur umständlich; das Skript nutzt dieselben Cmdlets einzeln |
| Namen der Listen aus Tabellennamen | verletzt Regel 5; Umbenennen in CUONG OS würde neue Listen erzeugen |

## Folgen

- Positiv: Eine App lässt sich in Minuten als SharePoint-Listen mit Verknüpfungen, Auswahllisten und Anlagen bereitstellen;
  wiederholbar, ohne Zugangsdaten in CUONG OS.
- Negativ: Automationen, Ansichten, Dashboards, Formeln und Berechtigungen werden nicht übertragen; Formeln sind feste Werte.
  Die Anmeldung über PnP.PowerShell braucht einmal je Tenant eine App-Registrierung in Entra ID (README).
- [ANNAHME] PnP.PowerShell 2.x und PowerShell 7; das Skript ist mit dem PowerShell-Parser geprüft und gegen nachgebildete Cmdlets
  durchgespielt, nicht gegen einen echten Tenant.
- [OFFEN] Stufe 2 (Graph über das Relay), Rückweg SharePoint → CUONG OS, Ansichten als SharePoint-Ansichten, Löschen in
  SharePoint beim erneuten Ausführen.

## Prüfung

- `packages/app-service/test/sharepoint-export.test.ts`: Abbildung der Spalten, CSV-Werte und Skript ohne Daten, Anlagen.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0095“: Vorschau im Export-Dialog, Download der .zip.
