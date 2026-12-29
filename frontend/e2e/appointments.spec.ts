import type { MatchDetail } from '../src/api/types.ts';
import { expect, test } from './fixtures.ts';

test('Spieltag anlegen, bewerten und in der Auswertung sehen', async ({ team, erika }) => {
  const { page, teamId, players } = team;
  await page.getByRole('link', { name: 'Termine' }).click();
  await page.getByRole('button', { name: 'Spieltag anlegen' }).click();
  await page.getByLabel('Gegner', { exact: true }).fill('SV Test');
  await page.getByRole('textbox', { name: 'Eigene Tore' }).fill('2');
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  await page.getByLabel('Tore Gegner').fill('1');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('heading', { name: 'SV Test' })).toBeVisible();
  const matchId = page.url().split('/').at(-1) ?? '';

  await page.getByRole('button', { name: 'Alle Startelf' }).click();
  await expect(page.getByRole('button', { name: 'Alle Startelf' })).toBeDisabled();

  await page.getByRole('button', { name: /Ben Berg/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('group', { name: 'Leistungsnote' }).getByRole('button', { name: '1,5' }).click();
  const more = dialog.getByRole('button', { name: 'Tore erhöhen' });
  await more.click();
  await more.click();
  await dialog.getByRole('group', { name: 'Technik' }).getByRole('button', { name: '0 Sterne' }).click();
  await dialog.getByRole('switch', { name: 'Gelb', exact: true }).click();
  await dialog.getByLabel('Kommentar').fill('Zwei Tore, stark im Abschluss.');
  // „Zurück“ speichert den Kommentar, bevor der nächste Spieler erscheint.
  await dialog.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: /Anna Adler/ })).toBeVisible();

  const match = await erika<MatchDetail>('GET', `/teams/${teamId}/matches/${matchId}`);
  const rating = match.ratings.find(({ playerId }) => playerId === players.ben);
  expect(rating).toMatchObject({ grade: 1.5, goals: 2, attributes: { technique: 0 }, cards: ['yellow'], comment: 'Zwei Tore, stark im Abschluss.' });

  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await page.getByRole('link', { name: 'Auswertungen' }).click();
  await page.getByRole('link', { name: 'Ranglisten' }).click();
  await expect(page.getByRole('link', { name: /1 Ben Berg 2$/ })).toBeVisible();
});

test('Leistungswerte sind ohne Einsatz gesperrt und verfallen nur nach Rückfrage', async ({ team, erika }) => {
  const { page, teamId, players } = team;
  const { matchId } = await erika<{ matchId: string }>('POST', `/teams/${teamId}/matches`, { date: '2026-09-12' });
  await page.getByRole('link', { name: 'Termine' }).click();
  await page.getByRole('link', { name: /Spieltag.*0 von 2 erfasst/ }).click();
  await page.getByRole('button', { name: /Anna Adler/ }).click();
  const dialog = page.getByRole('dialog').first();
  const grade = dialog.getByRole('group', { name: 'Leistungsnote' }).getByRole('button', { name: '2', exact: true });
  await expect(grade).toBeDisabled();
  await dialog.getByRole('button', { name: 'Eingewechselt' }).click();
  await grade.click();
  await expect(grade).toHaveAttribute('aria-pressed', 'true');

  await dialog.getByRole('button', { name: 'Nicht dabei' }).click();
  await page.getByRole('dialog', { name: 'Leistungswerte verwerfen?' }).getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog.getByRole('button', { name: 'Eingewechselt' })).toHaveAttribute('aria-pressed', 'true');

  await dialog.getByRole('button', { name: 'Nicht dabei' }).click();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(grade).toBeDisabled();
  const match = await erika<MatchDetail>('GET', `/teams/${teamId}/matches/${matchId}`);
  expect(match.ratings.find(({ playerId }) => playerId === players.anna)).toMatchObject({ participation: 'absent', grade: null });
});

test('Training: Vorschlag „Wie letztes Training“ und Anwesenheit direkt in der Zeile', async ({ team, erika }) => {
  const { page, teamId } = team;
  await erika('POST', `/teams/${teamId}/trainings`, { date: '2026-09-01', duration: 75, topic: 'Torschuss', focus: ['shooting'] });
  await page.getByRole('link', { name: 'Termine' }).click();
  await page.getByRole('link', { name: 'Trainings' }).click();
  await page.getByRole('button', { name: 'Training anlegen' }).click();
  await expect(page.getByLabel('Dauer in Minuten')).toHaveValue('90');
  await page.getByRole('button', { name: /Wie letztes Training/ }).click();
  await expect(page.getByLabel('Dauer in Minuten')).toHaveValue('75');
  await expect(page.getByLabel('Thema')).toHaveValue('Torschuss');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await page.getByRole('group', { name: /Anwesenheit von Anna Adler/ }).getByRole('button', { name: 'Verspätet' }).click();
  await expect(page.getByRole('group', { name: 'Anwesenheit von Anna Adler: Verspätet' })).toBeVisible();
  await page.getByRole('link', { name: 'Trainings' }).click();
  await expect(page.getByText('1 von 2 anwesend')).toBeVisible();
});

test('Termin löschen führt zur Liste, ohne einen anderen Trainer dafür verantwortlich zu machen', async ({ team, erika }) => {
  const { page, teamId } = team;
  await erika('POST', `/teams/${teamId}/matches`, { date: '2026-09-12', opponent: 'SV Test' });
  await page.getByRole('link', { name: 'Termine' }).click();
  await page.getByRole('link', { name: /SV Test/ }).click();
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('dialog', { name: 'Spieltag löschen?' }).getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByText('Noch keine Spieltage')).toBeVisible();
  await expect(page.getByText('Dieser Termin wurde inzwischen gelöscht.')).toHaveCount(0);
});

test('Löscht ein anderer Trainer den Termin, geht es mit Hinweis zur Liste', async ({ team, erika }) => {
  const { page, teamId } = team;
  const { matchId } = await erika<{ matchId: string }>('POST', `/teams/${teamId}/matches`, { date: '2026-09-12', opponent: 'SV Test' });
  await page.getByRole('link', { name: 'Termine' }).click();
  await page.getByRole('link', { name: /SV Test/ }).click();
  await expect(page.getByRole('heading', { name: 'SV Test' })).toBeVisible();
  await erika('DELETE', `/teams/${teamId}/matches/${matchId}`);
  await page.getByRole('button', { name: 'Alle Startelf' }).click();
  await expect(page.getByText('Dieser Termin wurde inzwischen gelöscht.')).toBeVisible();
  await expect(page.getByText('Noch keine Spieltage')).toBeVisible();
});
