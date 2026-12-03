/**
 * Einrichtungshilfe (Stufe E4): Schritte für neue Nutzer, die sich selbst abhaken. Rein – Fakten werden übergeben.
 */
export interface OnboardingFacts {
  /** Lebende Einträge über alle Apps. */
  records: number;
  apps: number;
  lastBackupAt: string | null;
  /** navigator.storage.persisted(); null = nicht verfügbar. */
  persisted: boolean | null;
  /** Touch-Gerät (iPhone/iPad) und als Home-Bildschirm-App gestartet. */
  touch: boolean;
  standalone: boolean;
}

export type OnboardingAction = 'open_app' | 'new_app' | 'backup' | 'persist' | 'home_screen';

export interface OnboardingStep {
  id: string;
  title: string;
  hint: string;
  done: boolean;
  action: OnboardingAction;
}

export function onboardingSteps(f: OnboardingFacts): OnboardingStep[] {
  const steps: OnboardingStep[] = [
    { id: 'record', title: 'Ersten Eintrag anlegen', hint: 'Öffnen Sie die Beispiel-App „Fahrzeugverwaltung“ und legen Sie mit „+ Neu“ einen Eintrag an.', done: f.records > 0, action: 'open_app' },
    { id: 'app', title: 'Eigene App anlegen', hint: 'Über „Neue App“: leer beginnen oder eine Vorlage wählen (Aufgaben, Haushaltsbuch …).', done: f.apps > 1, action: 'new_app' },
    { id: 'backup', title: 'Backup erstellen', hint: 'Ihre Daten liegen nur in diesem Browser. Ein Backup sichert sie als Datei – auf dem iPhone über „In Dateien sichern“.', done: !!f.lastBackupAt, action: 'backup' },
  ];
  if (f.touch) steps.push({ id: 'home', title: 'Zum Home-Bildschirm hinzufügen', hint: 'In Safari: Teilen → „Zum Home-Bildschirm“. So bleibt CUONG OS wie eine App erreichbar und der Speicher geschützt.', done: f.standalone, action: 'home_screen' });
  else if (f.persisted !== null) steps.push({ id: 'persist', title: 'Speicher schützen', hint: 'Erlaubt dem Browser nicht, die Daten bei Platzmangel automatisch zu löschen.', done: f.persisted, action: 'persist' });
  return steps;
}

export const onboardingComplete = (steps: readonly OnboardingStep[]): boolean => steps.every((s) => s.done);
