import { readFile } from 'node:fs/promises';
import { createSeason } from '../demo/season.ts';
import { expect, logIn, test } from './fixtures.ts';

test('CSV exportieren und Saisonbilanz als Bild herunterladen', async ({ page, server, erika }) => {
  await createSeason(erika);
  await logIn(page, server.url);
  await page.getByRole('link', { name: 'Team', exact: true }).click();

  await page.getByRole('button', { name: 'Bewertungen als CSV' }).click();
  await page.getByLabel('Von').fill('2026-12-31');
  await page.getByLabel('Bis').fill('2026-01-01');
  await expect(page.getByText('Von darf nicht später als Bis sein.')).toBeVisible();
  await page.getByLabel('Von').fill('');
  await page.getByLabel('Bis').fill('');
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportieren' }).click();
  expect((await csv).suggestedFilename()).toBe('Bewertungen_D1-Junioren_2026_27.csv');
  expect(await readFile(await (await csv).path(), 'utf8')).toContain('Matteo;Kröger');

  await page.getByRole('button', { name: 'Saisonbilanz teilen' }).click();
  await expect(page.getByRole('img', { name: 'Saisonbilanz D1-Junioren' })).toBeVisible();
  const image = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Herunterladen' }).click();
  expect((await image).suggestedFilename()).toBe('Saisonbilanz_D1-Junioren_2026_27.png');
  const png = await readFile(await (await image).path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1350]);
});

test('Keine Ansicht ragt über den Bildschirm hinaus', async ({ page, server, erika }) => {
  await createSeason(erika);
  await logIn(page, server.url);
  await page.getByRole('heading', { name: 'Kader', exact: true }).waitFor();
  const paths = ['kader', 'termine/spieltage', 'termine/trainings', 'auswertungen/teambilanz', 'auswertungen/trainingsbilanz', 'auswertungen/spieler', 'auswertungen/ranglisten', 'team', 'einstellungen'];
  for (const path of paths) {
    await page.goto(`${server.url}/${path}`);
    await expect(page.getByText('Lädt …')).toHaveCount(0);
    await page.locator('main :is(.panel, .row, h1)').first().waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
