# Funktionsparität mit „FORGE Studio 3.0“

**Ziel [FEST]** (Anwender, 2026-11-30): FORGE soll die Funktionen von Studio 3.0 erreichen, auf dem Kern dieses Repositorys (Begründung: [Vergleich](vergleich/forge-studio-3.0.md)).

**Vorgehen:** Ausbaustufen in Reihenfolge der Abhängigkeiten. Jede Stufe endet mit grüner Prüfkette (`pnpm run verify`), Commit und neuer `release/forge.html`. Diese Liste wird bei jeder Stufe aktualisiert.

Status: ✅ erreicht · 🟡 teilweise · ⬜ offen · ➖ bewusst anders gelöst

| # | Funktion in 3.0 | Stufe | Status | Anmerkung |
|---|---|---|---|---|
| 1 | Apps, Tabellen, Felder im Studio anlegen/ändern | – | ✅ | mit Migrationsplan, Vorschau, Bestätigung, Schnappschüssen (in 3.0 ohne Vorschau) |
| 2 | Datensätze erfassen, Papierkorb, Rückgängig | – | ✅ | Rückgängig über Journal (dauerhaft) |
| 3 | Backup/Import (JSON, SQLite) | – | ✅ | Backup-Paket mit Prüfsummen und Prüfung vor Wiederherstellung |
| 4 | CSV-Export | – | ✅ | |
| 5 | **Verknüpfungen** (n:1, Rückwärtsanzeige, Auswahl im Formular) | A | ✅ | 2026-11-30: n:1 mit Fremdschlüssel, Prüfung auf lebende Ziele, Löschregeln blockieren/leeren/mitlöschen (rückgängig machbar), Rückwärtsanzeige, Anlage im Studio; n:m folgt bei Bedarf |
| 6 | Beziehungsdesigner (Graph) | A | ✅ | SVG-Übersicht im Studio, Klick öffnet Tabelle; Zoom/Verschieben noch nicht |
| 7 | **Formeln** (`[Feld]`, Funktionen, Aggregation über Verknüpfungen) | B | ✅ | 2026-11-30: `@forge/formula` – exakte Dezimalarithmetik (0,1+0,2 = 0,3), 26 Funktionen (deutsche Aliasse WENN, SUMME …), `[Verknüpfung].[Feld]` als Lookup (n:1) und in SUM/COUNT/AVERAGE/MIN/MAX/CONCAT über die Rückwärtsseite, Formel auf Formel, Fehlerwerte statt Abstürze (#DIV/0!, #TYP! …), Schrittlimit, Zyklen- und Typprüfung live im Editor und im Migrationsplaner; Speicherung als AST mit Feld-IDs (Umbenennen bricht nichts). Noch nicht: Sortieren/Filtern nach Formeln, Formeln anderer Tabellen in Lookups |
| 8 | **Ansichten:** Kanban, Kalender, Galerie, Timeline, Graph; gespeicherte Ansichten | C | 🟡 | 2026-11-30: gespeicherte Ansichten je Tabelle (Felder, Sortierung, Filter-Baukasten) mit Ansichtsleiste; Kanban (Ziehen oder ◀/▶ für Tastatur/Touch, „+“ je Spalte), Kalender (Monat, mehrtägig, Tag anklicken = neuer Eintrag), Galerie/Karten, Zeitleiste (Gantt als Zeitleiste); Logik in `@forge/view-model` (property-getestet). Offen: Graph-Ansicht, Ziehen in Kalender/Zeitleiste |
| 9 | Formulardesigner (Abschnitte, Spalten) | C | ✅ | 2026-11-30: Abschnitte anlegen/umbenennen/verschieben/entfernen, 1–4 Spalten, Feldbreite, Reihenfolge, „nur lesen“, Felder ausblenden (Pflichtfelder bleiben); Runtime zeigt das Layout, auf dem Telefon einspaltig. Bedingte Sichtbarkeit (`visibleIf`) folgt |
| 10 | **Dashboards** (Kennzahlen, Diagramme, Filter) | D | ✅ | 2026-11-30: D1 Datenmodell (ADR-0024), D2 exakte Auswertung im Kern, D3 Anzeige (Kennzahlen, Balken, Anteilsbalken statt Ring, Linie, Tabelle; Tooltip, Tastatur, Tabellenansicht; Palette per Validator geprüft), D4 Designer im Studio mit Live-Vorschau, D5 Dashboard-Filter (Zeitraum mit Voreinstellungen, Auswahl inkl. „ohne Angabe“; Zeitzone der Anzeige; Auswahl je Betrachter). Offen: Formelfelder als Kennzahl, freier Datumsbereich, Filter über Verknüpfungen hinweg |
| 11 | Nexus-Startseite, universelle Suche | E | ✅ | 2026-11-30: E1 Volltextsuche mit FTS5 (ADR-0025; 20 000 Einträge 1 ms statt 22 ms), E2 Nexus als Startseite: Suche über alle Apps mit markiertem Auszug, Treffer öffnet den Eintrag; „Zuletzt bearbeitet“ aus dem Journal (ohne Papierkorb); Apps mit Einträgen je Tabelle, letzter Änderung und Dashboards; Backup-Hinweis |
| 12 | Vorlagen / Marktplatz (lokal) | E | ✅ | 2026-11-30: offenes Vorlagenformat (ADR-0026), Galerie unter „+ Neue App“ mit eingebauten Vorlagen (Fahrzeugverwaltung, Aufgaben, Haushaltsbuch), gespeicherten Vorlagen und Import aus Datei; „Als Vorlage …“ im Studio (speichern oder als Datei exportieren, optional mit Beispieldaten); Installation vergibt alle IDs neu, Beispieldaten geprüft in einer Transaktion. Ein Online-Marktplatz ist nicht vorgesehen (lokal-first) |
| 13 | Onboarding, System Health | E | ✅ | 2026-11-30: „Erste Schritte“ auf Nexus (hakt sich selbst ab, iPhone/iPad: Home-Bildschirm, ausblendbar, im Arbeitsbereich gemerkt); Seite „Systemzustand“ mit Ampel (Symbol + Text) für Speicherung, Speicherplatz, Backup-Alter, Integrität, Plattform-Schema, Suchindex, Schnappschüsse, Entwürfe, Papierkorb, Selbsttest – jeweils mit Handlung (Backup erstellen, Speicher schützen, Suchindex neu aufbauen, Studio öffnen); Bewertung im Kern getestet |
| 14 | Dokumententresor, Datei-/Bildfelder | F | ✅ | 2026-11-30: F1 Datei- und Bildfelder (ADR-0027) und F2 Dokumententresor (ADR-0028): Versionen aus dem Journal mit „Diese Version übernehmen“, Vorschau für Bilder und Textdateien, PDFs über Systembetrachter, Suche über Dateinamen, Vorlage „Dokumententresor“ (Kategorien, Fristen, Überblick). Offen: PDF-Anzeige in der App, Volltext aus PDFs |
| 15 | Verschlüsselte Backups (AES-GCM, PBKDF2) | F | ✅ | 2026-11-30: F3 nach ADR-0029 – offenes Format age (`.forgebackup.age`, mit `age`/`rage` auch ohne FORGE zu öffnen) statt eigenem AES-GCM-Format. Wählbar unter „Daten & Sicherung“: Passwort (scrypt, bei jedem Backup zweimal abgefragt, nie gespeichert) oder Schlüssel (X25519; gespeichert wird nur der öffentliche Teil, Backups ohne Eingabe; Einschalten erst nach Probe mit dem aufbewahrten Schlüssel, Schlüsseldatei zum Speichern). Wiederherstellen fragt Passwort bzw. Schlüssel ab (falsche Eingabe → erneut fragen); auch die Sicherung des bisherigen Stands wird verschlüsselt; Systemzustand weist auf unverschlüsselte Backups hin. Gerätetest S4b (scrypt auf iPhone) steht aus – bei Problemen Kostenfaktor 2^17 |
| 16 | Personal Wiki, Knowledge Timeline | G | ⬜ | |
| 17 | Wissensgraph („Mind“) | G | ⬜ | |
| 18 | Server (LAN, Anmeldung, TLS), Geräte-Sync, Konflikte | H | ⬜ | ADR-0013; Op-Log statt Schnappschuss-Merge |
| 19 | Node-RED-Anbindung, Beispielflows, Ereignisse | H | 🟡 | Ereignisse im Kern vorhanden (ADR-0020) |
| 20 | Lokale KI (Ollama), RAG, semantische Suche | I | ⬜ | ADR-0018 |
| 21 | Agenten mit Freigaben, Tool Registry | I | ⬜ | |
| 22 | Application Factory (KI-gestützte App-Erzeugung) | I | ⬜ | |
| 23 | Project Leadership OS (Fachmodul) | J | ⬜ | als App-Definition/Vorlage statt eingebetteter Fremdanwendung |
| 24 | Apple-Hülle (WKWebView, Keychain, Face ID) | – | ➖ | nur falls Spike S2 es erfordert (ADR-0012) |
| 25 | Arbeitsbereich-Tresor (lokale Verschlüsselung) | F | ➖ | 2026-11-30, Entscheidung des Anwenders nach Spike S4: bewusst anders gelöst – Gerätverschlüsselung des Betriebssystems plus verschlüsselte Backups (ADR-0029); kein Risiko des Totalverlusts durch vergessenes Passwort |
