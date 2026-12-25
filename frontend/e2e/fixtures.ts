import { readFile } from 'node:fs/promises';
import { test as base, type Page } from '@playwright/test';
import { preview } from 'vite';
import { type Api, apiClient, dataForm, DEMO_KEY, SECOND_KEY, startBackend } from '../demo/backend.ts';

export { expect } from '@playwright/test';

type Server = { url: string; backendUrl: string; stopBackend: () => Promise<void> };

type Fixtures = {
  server: Server;
  /** Zweiter Trainer, der gleichzeitig über die API arbeitet. */
  erika: Api;
  /** Angemeldete Seite mit dem Team „U19“ und den Spielern Anna Adler und Ben Berg. */
  team: { page: Page; teamId: number; players: Record<'anna' | 'ben', string> };
};

export async function logIn(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.getByLabel('Zugangsschlüssel').fill(DEMO_KEY);
  await page.getByRole('button', { name: 'Anmelden' }).click();
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  server: async ({}, use) => {
    const backend = await startBackend(0);
    const address = backend.server.address();
    if (address === null || typeof address === 'string') throw new Error('Backend ohne Port');
    const backendUrl = `http://127.0.0.1:${address.port}`;
    // Das gebaute Frontend mit Weiterleitung von /api, wie hinter dem Reverse Proxy.
    // Mit der Content-Security-Policy aus dem Image, damit auffällt, wenn sie etwas blockiert.
    const nginx = await readFile(new URL('../nginx.conf', import.meta.url), 'utf8');
    const policy = /Content-Security-Policy "([^"]+)"/.exec(nginx)?.[1];
    if (!policy) throw new Error('Keine Content-Security-Policy in nginx.conf');
    const headers = { 'content-security-policy': policy };
    const frontend = await preview({ logLevel: 'silent', preview: { port: 0, headers, proxy: { '/api': backendUrl } } });
    const frontendAddress = frontend.httpServer.address();
    if (frontendAddress === null || typeof frontendAddress === 'string') throw new Error('Frontend ohne Port');
    let running = true;
    const stopBackend = async () => {
      if (running) await backend.close();
      running = false;
    };
    await use({ url: `http://localhost:${frontendAddress.port}`, backendUrl, stopBackend });
    await frontend.close();
    await stopBackend();
  },
  erika: async ({ server }, use) => {
    await use(await apiClient(server.backendUrl, SECOND_KEY));
  },
  team: async ({ page, server, erika }, use) => {
    const { teamId } = await erika<{ teamId: number }>('POST', '/teams', dataForm({ name: 'U19', season: '2026_27' }));
    const add = async (firstName: string, lastName: string, shirtNumber: number, position: string) => {
      const data = dataForm({ firstName, lastName, birthDate: '2010-01-01', strongFoot: null, shirtNumber, position });
      return (await erika<{ playerId: string }>('POST', `/teams/${teamId}/squad/player`, data)).playerId;
    };
    const players = { anna: await add('Anna', 'Adler', 1, 'TW'), ben: await add('Ben', 'Berg', 9, 'ST') };
    await logIn(page, server.url);
    await page.getByRole('heading', { name: 'Kader', exact: true }).waitFor();
    await use({ page, teamId, players });
  },
});
