/** Start des Anwendungsservers von der Kommandozeile (ADR-0113). Anleitung: release/anwendungsserver.md */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Auth } from './auth.ts';
import { DataFolder } from './data.ts';
import { createAppServer } from './server.ts';

const USAGE = `CUONG-OS-Anwendungsserver ${__FORGE_VERSION__}

  node cuong-os-server.mjs [--port 8000] [--host 127.0.0.1] [--data ./cuong-os-daten] [--html ./cuong-os.html]

  --passwort-zuruecksetzen   Passwort und Anmeldungen verwerfen (Daten bleiben); danach neu einrichten`;

function args(list: string[]): Record<string, string> {
  const out: Record<string, string> = { port: '8000', host: '127.0.0.1', data: './cuong-os-daten', html: fileURLToPath(new URL('./cuong-os.html', import.meta.url)) };
  for (let i = 0; i < list.length; i++) {
    const name = list[i]!.replace(/^--/, '');
    if (name === 'passwort-zuruecksetzen' || name === 'hilfe' || name === 'help') out[name] = '1';
    else if (list[i]!.startsWith('--') && name in out && list[i + 1] !== undefined) out[name] = list[++i]!;
    else throw new Error(`Unbekannte oder unvollständige Angabe: ${list[i]}\n\n${USAGE}`);
  }
  return out;
}

async function main(): Promise<void> {
  const a = args(process.argv.slice(2));
  if (a.hilfe || a.help) return console.log(USAGE);
  // „SQLite is experimental“ (Node 22) ist für den Betrieb ohne Belang; andere Warnungen bleiben sichtbar
  process.removeAllListeners('warning');
  process.on('warning', (w) => {
    if (!(w.name === 'ExperimentalWarning' && /SQLite/.test(w.message))) console.warn(`${w.name}: ${w.message}`);
  });
  try {
    createRequire(import.meta.url)('node:sqlite');
  } catch {
    throw new Error(`Node ${process.versions.node} ist zu alt: Der Anwendungsserver braucht Node 22.13 oder neuer.`);
  }
  const port = Number(a.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Ungültiger Port: ${a.port}`);
  let html: string;
  try {
    html = readFileSync(a.html!, 'utf8');
  } catch {
    throw new Error(`${a.html} nicht gefunden – cuong-os.html aus demselben Release neben den Server legen`);
  }
  process.umask(0o077); // Datenordner nur für den eigenen Benutzer lesbar
  const dir = resolve(a.data!);
  const data = new DataFolder(dir, { version: __FORGE_VERSION__ });
  try {
    await data.open();
  } catch (e) {
    if ((e as { codeName?: string }).codeName === 'SQLITE_BUSY') throw new Error(`Die Datenbank in ${dir} ist schon geöffnet – läuft der Server bereits?`, { cause: e });
    throw e;
  }
  if (a['passwort-zuruecksetzen']) {
    Auth.reset(dir);
    console.log('Passwort und Anmeldungen sind zurückgesetzt. Die Daten sind unverändert.');
  }
  const auth = new Auth(dir);
  const server = createAppServer({ html, version: __FORGE_VERSION__, auth, data });
  await new Promise<void>((done, fail) => {
    server.once('error', (e: Error & { code?: string }) => fail(e.code === 'EADDRINUSE' ? new Error(`Port ${port} ist belegt – mit --port einen anderen wählen`) : e));
    server.listen(port, a.host, done);
  });
  const addr = server.address();
  const local = a.host === '127.0.0.1' || a.host === 'localhost' || a.host === '::1';
  console.log(`CUONG-OS-Anwendungsserver läuft auf http://${local ? 'localhost' : a.host}:${typeof addr === 'object' && addr ? addr.port : port}`);
  console.log(`Daten: ${dir}`);
  if (auth.setupCode) console.log(`\nEinrichtungscode: ${auth.setupCode}\nIm Browser öffnen, Code eingeben und ein Passwort festlegen.`);
  if (!local) console.log('\nAchtung: Diese Adresse ist im Netz ohne Verschlüsselung erreichbar. Empfohlen ist --host 127.0.0.1 mit einem https-Zugang davor, z. B. „tailscale serve“.');

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close();
    const force = setTimeout(() => server.closeAllConnections(), 3_000);
    server.closeIdleConnections();
    server.once('close', () => {
      clearTimeout(force);
      data.close().then(
        () => process.exit(0),
        (e) => {
          console.error(e);
          process.exit(1);
        },
      );
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e: unknown) => {
  console.error(String((e as Error)?.message ?? e));
  process.exit(1);
});
