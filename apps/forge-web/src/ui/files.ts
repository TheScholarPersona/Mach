/** Dateien an den Anwender übergeben (iOS: Teilen-Dialog → „In Dateien sichern“) oder auswählen. */
import type { FileOut } from '../worker/protocol.ts';
import { __ } from './i18n.ts';

export function download(f: FileOut): void {
  const url = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: f.mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = f.fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Teilen-Dialog nur auf Touch-Geräten (iPhone/iPad); am Desktop ist ein Download erwartbarer. */
export async function deliver(f: FileOut): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([f.bytes as BlobPart], f.fileName, { type: f.mime });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: f.fileName });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
    }
  }
  download(f);
  return 'downloaded';
}

/** Unsichtbares Dateifeld, das nur per Skript geöffnet wird: benannt, aber kein eigener Tabulator-Halt (Stufe S1b). */
function hiddenPicker(input: HTMLInputElement, label: string): void {
  input.className = 'visually-hidden';
  input.tabIndex = -1;
  input.setAttribute('aria-label', label);
}

/** Mehrere Dateien oder einen Ordner wählen (Ordner nur, wo der Browser es kann – nicht auf iPhone/iPad). */
export function pickFiles(accept: string, opts: { directory?: boolean } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (opts.directory) input.webkitdirectory = true;
    else input.accept = accept;
    hiddenPicker(input, opts.directory ? __('Ordner wählen') : __('Dateien wählen'));
    input.dataset.role = opts.directory ? 'folder-picker' : 'files-picker';
    input.addEventListener('change', () => {
      resolve([...(input.files ?? [])]);
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve([]);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

/** Kann der Browser Ordner auswählen? */
export const canPickFolder = (): boolean => 'webkitdirectory' in document.createElement('input') && !matchMedia('(pointer: coarse)').matches;

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    hiddenPicker(input, __('Datei wählen'));
    input.dataset.role = 'file-picker';
    input.addEventListener('change', () => {
      resolve(input.files?.[0] ?? null);
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve(null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}
