/**
 * Was ein Browser braucht, um CUONG OS als Web-App zu führen und Mitteilungen zu zeigen (ADR-0115): Manifest, Symbole, Service
 * Worker. Auf dem iPhone gibt es ohne Manifest keine Mitteilungen. Öffentlich abrufbar – nichts davon enthält Daten.
 */
import { OFFLINE_WORKER_FILE } from '@forge/app-service';
import icon192 from '../assets/icon-192.png?inline';
import icon512 from '../assets/icon-512.png?inline';
import worker from './push-worker.js?raw';

export const MANIFEST_PATH = '/manifest.webmanifest';

const manifest = {
  id: '/',
  name: 'CUONG OS',
  short_name: 'CUONG OS',
  lang: 'de',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#121f4b',
  theme_color: '#121f4b',
  icons: [192, 512].map((n) => ({ src: `/cuong-os-icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
};
const png = (dataUri: string) => ({ body: Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64'), headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });

export const WEB_APP_FILES: ReadonlyMap<string, { body: Buffer; headers: Record<string, string> }> = new Map<string, { body: Buffer; headers: Record<string, string> }>([
  [MANIFEST_PATH, { body: Buffer.from(JSON.stringify(manifest)), headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' } }],
  ['/cuong-os-icon-192.png', png(icon192)],
  ['/cuong-os-icon-512.png', png(icon512)],
  [`/${OFFLINE_WORKER_FILE}`, { body: Buffer.from(worker), headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': "default-src 'none'; connect-src 'self'; img-src 'self'" } }],
]);
