import { dataForm, DEMO_KEY } from '../demo/backend.ts';
import { expect, logIn, test } from './fixtures.ts';

test('Ersteinrichtung: ohne Team erscheint „Team anlegen“ und lässt sich nicht abbrechen', async ({ page, server }) => {
  await logIn(page, server.url);
  const dialog = page.getByRole('dialog', { name: 'Team anlegen' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toHaveCount(0);

  await dialog.getByLabel('Name').fill('D1-Junioren');
  await dialog.getByLabel('Saison').fill('2026_28');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByText('Der zweite Teil muss das Folgejahr sein')).toBeVisible();
  await dialog.getByLabel('Saison').fill('2026/27');
  await dialog.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByRole('banner')).toContainText('D1-Junioren');
  await expect(page.getByText('Noch keine Spieler')).toBeVisible();
});

test('Ein falscher Zugangsschlüssel bleibt im Feld stehen', async ({ page, server }) => {
  await page.goto(server.url);
  await page.getByLabel('Zugangsschlüssel').fill('falsch');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByText('Zugangsschlüssel ungültig')).toBeVisible();
  await expect(page.getByLabel('Zugangsschlüssel')).toHaveValue('falsch');
});

test('Nach abgelaufener Sitzung geht es nach dem Anmelden in derselben Ansicht weiter', async ({ team, server, context }) => {
  const { page } = team;
  await page.goto(`${server.url}/termine/trainings`);
  await expect(page.getByText('Noch keine Trainings')).toBeVisible();
  await context.clearCookies();
  await page.reload();
  await page.getByLabel('Zugangsschlüssel').fill(DEMO_KEY);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByText('Noch keine Trainings')).toBeVisible();
});

test('Löscht ein anderer Trainer das aktive Team, wechselt die App mit Hinweis zum nächsten', async ({ team, erika }) => {
  const { page, teamId } = team;
  await erika('POST', '/teams', dataForm({ name: 'U17', season: '2026_27' }));
  await page.getByRole('link', { name: 'Auswertungen' }).click();
  await expect(page.getByText('Keine Spieltage im Zeitraum')).toBeVisible();
  await erika('DELETE', `/teams/${teamId}`);
  await page.getByRole('link', { name: 'Trainingsbilanz' }).click();
  // Beim nächsten Abfragen, spätestens nach 30 Sekunden; hier beim Zurückkehren ins Fenster.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
  await expect(page.getByText('Das bisherige Team wurde gelöscht. Aktiv ist jetzt U17 2026/27.')).toBeVisible();
  await expect(page.getByRole('banner')).toContainText('U17');
  await expect(page.getByRole('heading', { name: 'Kader', exact: true })).toBeVisible();
});

test('Wer sein Team selbst löscht, tippt den Namen ein und bekommt keinen Hinweis auf andere Trainer', async ({ team, erika }) => {
  const { page } = team;
  await erika('POST', '/teams', dataForm({ name: 'U17', season: '2026_27' }));
  await page.getByRole('link', { name: 'Team', exact: true }).click();
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByRole('button', { name: 'Team löschen' }).click();
  const confirm = page.getByRole('dialog', { name: 'U19 löschen?' });
  await expect(confirm.getByRole('button', { name: 'Endgültig löschen' })).toBeDisabled();
  await confirm.getByLabel(/eintippen/).fill('U19');
  await confirm.getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(page.getByRole('banner')).toContainText('U17');
  await expect(page.getByText('Das bisherige Team wurde gelöscht')).toHaveCount(0);
});

test('Ohne Backend zeigt die App einen Hinweis und behält den getippten Text', async ({ team, server }) => {
  const { page } = team;
  await page.getByRole('button', { name: /Anna Adler/ }).click();
  await server.stopBackend();
  await page.getByLabel('Vorname').fill('Annika');
  await page.getByLabel('Vorname').blur();
  await expect(page.getByText('nicht gespeichert', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Vorname')).toHaveValue('Annika');
});

test('Einstellungen: Darstellung gilt sofort, Abmelden führt zur Anmeldung', async ({ team }) => {
  const { page } = team;
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Dunkel' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
});
