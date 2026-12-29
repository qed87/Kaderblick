import { createServer } from 'vite';
import { apiClient, DEMO_KEY, startBackend } from './backend.ts';
import { createSeason } from './season.ts';

// `npm run demo`: Kaderblick ausprobieren, ohne KurrentDB und ohne Konfiguration.

const PORT = 8090;
process.env.KADERBLICK_BACKEND = `http://127.0.0.1:${PORT}`;

const backend = await startBackend(PORT);
await createSeason(await apiClient(process.env.KADERBLICK_BACKEND, DEMO_KEY));

const frontend = await createServer();
await frontend.listen();
frontend.printUrls();
process.stdout.write(`\n  Zugangsschlüssel: ${DEMO_KEY}\n  Alle Daten sind erfunden und nach dem Beenden weg.\n\n`);

process.once('SIGINT', () => {
  void Promise.all([frontend.close(), backend.close()]).then(() => process.exit(0));
});
