/**
 * Kurze Hilfe in der App (Stufe S1c): die wichtigsten Abläufe auf einer Seite, aufklappbar, ohne Netz.
 * Reiner Text über textContent – kein innerHTML (Projektregel 4).
 */
import { el } from './dom.ts';

/** [Überschrift, Absätze bzw. Listenpunkte (beginnen mit „• “)] */
const TOPICS: readonly (readonly [string, readonly string[]])[] = [
  ['Wo liegen meine Daten?', [
    'Alle Daten liegen nur in diesem Browser – genauer: im Speicher dieser Adresse (OPFS). Es gibt keinen Server und keine Anmeldung.',
    'Oben rechts zeigt „OPFS · dauerhaft“, dass gespeichert wird. Steht dort „Nur Arbeitsspeicher“, gehen Änderungen beim Schließen verloren (z. B. bei Öffnen per Doppelklick).',
    'CUONG OS schickt nichts ins Internet. Verbindungen nach außen gibt es nur zu Adressen, die Sie unter „Integrationen“ freigeben.',
  ]],
  ['Sichern und wiederherstellen', [
    '• „Backup“ oben rechts erstellt eine Datei mit allen Apps, Einträgen, Dateien und dem Verlauf. Auf iPhone und iPad: „In Dateien sichern“.',
    '• Unter „Daten & Sicherung“ lassen sich Backups mit Passwort oder Schlüssel verschlüsseln. Ohne Passwort ist ein verschlüsseltes Backup nicht lesbar.',
    '• „Backup wiederherstellen“ prüft die Datei vollständig, bevor sie den aktuellen Stand ersetzt; vorher wird der bisherige Stand gesichert.',
    '• Schnappschüsse entstehen automatisch vor Veröffentlichungen und vor dem Löschen einer App.',
  ]],
  ['Mehrere Datenbanken', [
    '• Unter „Daten & Sicherung → Datenbanken“ lassen sich getrennte Datenbanken anlegen, z. B. „Privat“ und „Firma“. Der Name der geöffneten steht oben in der Seitenleiste.',
    '• „Öffnen“ wechselt die Datenbank; CUONG OS lädt dabei neu. Jede Datenbank hat eigene Apps, Dateien, Schnappschüsse und Einstellungen.',
    '• „Aus Datei öffnen …“ legt eine Backup-Datei als neue Datenbank an – die geöffnete bleibt unverändert. „Speichern unter …“ sichert die geöffnete als Datei mit ihrem Namen.',
    '• „Als SQLite-Datei speichern …“ legt die gesamte geöffnete Datenbank als eine .sqlite3-Datei ab – mit allen Anhängen und Bildern. Sie ist mit jedem SQLite-Werkzeug lesbar und über „Aus Datei öffnen …“ vollständig wieder ladbar. Bei eingeschaltetem Backup-Schutz nur „Speichern unter …“.',
    '• Löschen entfernt eine Datenbank endgültig aus dem Browser; vorher am besten als Datei speichern.',
    '• Per Doppelklick geöffnet oder im privaten Fenster gibt es keinen dauerhaften Speicher: Dann gibt es nur eine Datenbank, und auch ihr Name gilt nur bis zum Schließen. Für dauerhaftes Speichern CUONG OS über eine Adresse (http/https) öffnen.',
  ]],
  ['Einträge bearbeiten', [
    '• „+ Neu“ legt einen Eintrag an; ein Klick auf eine Zeile öffnet ihn. Pflichtfelder sind markiert.',
    '• Zahlen und Beträge wie gewohnt eingeben, z. B. „1.234,56 €“. Gespeichert wird exakt, ohne Rundungsfehler.',
    '• Löschen verschiebt in den Papierkorb; dort lässt sich ein Eintrag wiederherstellen.',
    '• Mehrere Einträge gemeinsam ändern: links in der Liste markieren, dann „Bearbeiten …“ – ein Feld setzen oder leeren, in den Papierkorb legen; im Papierkorb gemeinsam wiederherstellen. Vorher zeigt CUONG OS, was sich ändert.',
    '• Fast jede Änderung lässt sich über „Rückgängig“ in der Meldung unten zurücknehmen – auch ein ganzer Import.',
    '• Lange Listen zeigen zuerst 500 Einträge und laden beim Scrollen ans Ende weitere nach.',
  ]],
  ['Import und Export', [
    '• „Export …“ in einer App: JSON (zum Wiedereinlesen), Markdown (z. B. für Obsidian) oder CSV (für Excel und Numbers) – für die Ansicht, markierte Einträge, die Tabelle oder die ganze App.',
    '• „Import …“ liest JSON oder CSV mit Vorschau: nur hinzufügen, hinzufügen und aktualisieren oder abgleichen (entfernt, was in der Datei fehlt – erst nach Bestätigung).',
    '• Dateien und Bilder gehen per CSV nicht mit; dafür JSON oder das Backup verwenden.',
  ]],
  ['Apps gestalten (Studio)', [
    '• „Neue App“ startet aus einer Vorlage, einer Vorlagendatei oder leer. „Studio“ oben rechts öffnet Felder, Ansichten, Formular und Dashboards.',
    '• Vorlage „Life OS“: zwölf Lebensbereiche, Visionen, Journal, Experimente, Ziele, Gewohnheiten und Reviews. Der erste Reiter „Cockpit“ zeigt die Zufriedenheit je Bereich aus der letzten Bewertung, Fokus-Warnungen und was heute ansteht.',
    '• Änderungen im Studio sind ein Entwurf, bis Sie „Veröffentlichen“ wählen. Vorher zeigt CUONG OS, was mit den vorhandenen Daten geschieht.',
    '• Felder werden archiviert statt gelöscht; ihre Werte bleiben erhalten.',
    '• „Automationen“: Wenn ein Eintrag angelegt oder geändert wird (oder täglich/stündlich) und eine Bedingung zutrifft, dann Felder setzen, einen Eintrag anlegen oder einen Webhook senden (z. B. an Node-RED). Sie laufen, solange CUONG OS offen ist; das Protokoll zeigt jeden Lauf mit „Rückgängig“.',
  ]],
  ['KI-Agenten und REST-API', [
    '• Unter „Integrationen → REST-API“ das Relay eintragen und je Tabelle wählen: nur lesen, Ändern als Vorschlag oder lesen und schreiben.',
    '• Agenten lesen die Beschreibung unter /api/openapi.json und nennen sich mit der Kopfzeile „X-Agent“; im Verlauf steht dann „api:<name>“.',
    '• Vorschläge erscheinen unter „Integrationen“ mit Begründung. „Freigeben“ führt sie aus (mit Rückgängig), „Ablehnen“ verwirft sie.',
  ]],
  ['Wiki in Markdown', [
    '• Eine Wiki-Seite ist ein einziger Markdown-Text: oben zwischen „---“ die Eigenschaften (z. B. „bereich: Projekt“), dann „# Titel“, darunter der Inhalt.',
    '• „Als Felder bearbeiten“ zeigt wieder das Formular, „Als Dokument bearbeiten“ den Text – die Wahl gilt je Tabelle.',
    '• „Export … → Markdown-Ordner (.zip)“ gibt jede Seite als .md-Datei aus, z. B. für Obsidian. „Import …“ nimmt .md-Dateien oder eine .zip wieder auf, mit Vorschau und Rückgängig.',
  ]],
  ['Obsidian', [
    '• „Export … → Markdown-Ordner (.zip)“ und die .zip im Vault entpacken. Verknüpfungen stehen als [[Name]] im Kopf, Dateien und Bilder im Ordner „attachments“.',
    '• „Unterordner nach“ legt die Notizen in Ordner, z. B. nach „Bereich“. Beim Einlesen füllt der Ordner das Feld, wenn die Eigenschaft fehlt.',
    '• Zurück: den Vault als .zip komprimieren (Dateien-App oder Finder) und unter „Import …“ wählen. Eingebettete Bilder (![[bild.png]]) kommen ins Bildfeld; die Vorschau zeigt vorher alles.',
    '• „In Obsidian öffnen“ im Eintrag springt zur Notiz. Beim ersten Mal den Namen des Vaults und den Ordner im Vault angeben – das gilt nur auf diesem Gerät.',
    '• Das geht auch mit Tabellen ohne Markdown-Feld, z. B. Kontakten.',
  ]],
  ['Sprache / Language', [
    '• Unten in der Seitenleiste „Deutsch“ oder „English“ wählen; die Seite lädt neu in der gewählten Sprache. Die Wahl gilt nur auf diesem Gerät.',
    '• Englisch kommt in Etappen: übersetzt ist die gesamte Bedienoberfläche einschließlich Studio, Integrationen und HTML-Apps; noch deutsch sind die Texte dieser Hilfe, die Spezialansichten von CRM und Life OS sowie Meldungen aus dem Kern. Zahlen und Datum bleiben deutsch.',
    '• Choose “English” at the bottom of the sidebar; the page reloads. Names of your apps, tables and records are never translated.',
  ]],
  ['AI Handover', [
    '• „AI Handover …“ in der Tabelle (oder „AI Handover“ im Kopf der App) erzeugt ein Markdown-Dokument für ein Sprachmodell: Auftrag, Kontext, Datenmodell, Regeln, Daten und Antwortformat.',
    '• Tabellen, Ansicht (Filter und Sortierung), Felder, Abschnitte und Höchstzahl der Einträge lassen sich anpassen. Platzhalter im Auftrag: {{app}}, {{tabelle}}, {{datum}}, {{anzahl}}.',
    '• „Kopieren“ legt den Text in die Zwischenablage, „Als .md speichern“ als Datei. „Als Vorlage speichern“ legt die Einstellungen in der App ab – sie reisen mit Export und Backup.',
    '• Die Daten verlassen CUONG OS erst beim Kopieren oder Speichern. Vorher in der Vorschau prüfen, was enthalten ist.',
  ]],
  ['Persönliches CRM', [
    'Über „Neue App“ die Vorlage „Persönliches CRM“ verwenden. Auf „Heute“ reicht ein Anzeigename für den ersten Kontakt.',
    '„Kontakt festhalten“ speichert ein Gespräch. Für eine Folgeerinnerung im selben Formular Datum und Anlass angeben.',
    'Im Profil stehen Gespräche und offene Erinnerungen. In den CRM-Einstellungen finden Sie Gruppen, Archiv und den Export der persönlichen Daten.',
  ]],
  ['Bedienung mit Tastatur', [
    '• Tabulator wechselt zwischen Bedienelementen, Eingabe oder Leertaste löst sie aus, Escape schließt Dialoge.',
    '• In Kalender und Zeitleiste verschieben Alt + ← / → einen Eintrag um einen Tag, Alt + ↑ / ↓ um eine Woche.',
  ]],
  ['Auf iPhone und iPad', [
    '• In Safari öffnen und „Teilen → Zum Home-Bildschirm“ wählen; dann startet CUONG OS wie eine App.',
    '• Regelmäßig ein Backup in iCloud Drive sichern – Safari kann Browserdaten von Websites löschen, die lange nicht geöffnet wurden.',
  ]],
];

export function renderHelpPage(root: HTMLElement): void {
  const head = el('header', 'page-head');
  head.append(el('p', 'eyebrow', 'System'), el('h1', 'page-title', 'Hilfe'), el('p', 'muted', 'Die wichtigsten Abläufe in Kürze. CUONG OS arbeitet vollständig offline.'));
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
