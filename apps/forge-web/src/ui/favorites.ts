/**
 * Favoriten (ADR-0085): Stern-Knopf für Eintrag, Tabelle und Dashboard.
 * Der Zustand liegt im Arbeitsbereich (Workspace-Einstellung `nexus`, pro Gerät, nicht synchronisiert).
 */
import { favoriteKey, type NexusFavorite } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { el, toast } from './dom.ts';
import { __ } from './i18n.ts';
import { icon } from './icons.ts';
import type { NexusTarget } from './nexus.ts';

/** Ziel zum Öffnen eines Favoriten. */
export function favoriteTarget(f: NexusFavorite): NexusTarget {
  if (f.kind === 'dashboard') return { appId: f.appId, dashboardId: f.dashboardId! };
  if (f.kind === 'table') return { appId: f.appId, tableId: f.tableId! };
  return { appId: f.appId, tableId: f.tableId!, recordId: f.recordId! };
}

/** Bekannte Favoriten-Schlüssel (einmal je Seite geladen, beim Umschalten nachgeführt). */
export async function favoriteKeys(api: ForgeApi): Promise<Set<string>> {
  return new Set((await api.nexusSettings()).favorites.map(favoriteKey));
}

export interface FavoriteButton {
  root: HTMLButtonElement;
  /** Ziel wechseln (z. B. anderer Reiter); null blendet den Knopf aus. */
  set(f: NexusFavorite | null): void;
}

/** Stern-Knopf mit aria-pressed; `keys` wird beim Umschalten aktualisiert. */
export function favoriteButton(api: ForgeApi, keys: Set<string>, what: () => string): FavoriteButton {
  const b = el('button', 'ghost small fav-toggle');
  b.type = 'button';
  b.dataset.role = 'favorite-toggle';
  b.append(icon('star'));
  b.hidden = true;
  let current: NexusFavorite | null = null;
  const paint = () => {
    const on = !!current && keys.has(favoriteKey(current));
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    const label = on ? __('Favorit entfernen: {what}', { what: what() }) : __('Als Favorit merken: {what}', { what: what() });
    b.title = label;
    b.setAttribute('aria-label', label);
  };
  b.addEventListener('click', async () => {
    if (!current) return;
    const r = await api.toggleFavorite(current);
    if (!r.ok) return void toast(r.error.message, 'bad');
    const key = favoriteKey(current);
    if (r.value.favorite) keys.add(key);
    else keys.delete(key);
    paint();
    toast(r.value.favorite ? __('Als Favorit gemerkt – erscheint auf der Startseite und zuerst im Befehlsmenü') : __('Favorit entfernt'));
  });
  return {
    root: b,
    set(f) {
      current = f;
      b.hidden = !f;
      paint();
    },
  };
}
