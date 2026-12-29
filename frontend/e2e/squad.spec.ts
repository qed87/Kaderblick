import { dataForm } from '../demo/backend.ts';
import type { SquadPlayer } from '../src/api/types.ts';
import { expect, test } from './fixtures.ts';

/** Ein PNG mit 4 × 2 Pixeln, links rot, rechts blau; das Frontend wandelt es in JPEG um. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEklEQVR4nGP4z8AARAwQAsgHAC36A/0V2ZVMAAAAAElFTkSuQmCC',
  'base64',
);

test('Ein Spieler braucht nur einen Vornamen; der Suchtext wird dazu', async ({ team }) => {
  const { page } = team;
  await page.getByRole('button', { name: 'Spieler hinzufügen' }).click();
  await page.getByLabel('In anderen Teams suchen').fill('Carla');
  await page.getByRole('button', { name: 'Neuen Spieler anlegen' }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByRole('button', { name: /Carla/ }).click();
  await expect(page.getByRole('heading', { name: 'Carla', exact: true })).toBeVisible();
});

test('Ein halb gelöschtes Geburtsdatum wird nicht gespeichert, ein ganz gelöschtes schon', async ({ team, erika }) => {
  const { page, teamId, players } = team;
  const birthDate = async () =>
    (await erika<SquadPlayer[]>('GET', `/teams/${teamId}/squad`)).find(({ playerId }) => playerId === players.anna)?.birthDate;
  const before = await birthDate();
  expect(before).toBeTruthy();
  await page.getByRole('button', { name: /Anna Adler/ }).click();
  const field = page.getByLabel('Geburtsdatum');
  await field.click();
  await field.press('Backspace');
  await page.getByLabel('Vorname').focus();
  await expect(page.getByText('Bitte ein vollständiges Datum angeben.')).toBeVisible();
  expect(await birthDate()).toBe(before);

  await field.fill('');
  await field.blur();
  await expect.poll(birthDate).toBeNull();
});

test('Neuen Spieler anlegen: Der Suchtext wird zum Namen, fehlende Angaben stehen am Feld', async ({ team }) => {
  const { page } = team;
  await page.getByRole('button', { name: 'Spieler hinzufügen' }).click();
  await page.getByLabel('In anderen Teams suchen').fill('Carla Claasen');
  await expect(page.getByText('Kein Spieler gefunden.')).toBeVisible();
  await page.getByRole('button', { name: 'Neuen Spieler anlegen' }).click();
  await page.getByLabel('Vorname').fill('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Vorname darf nicht leer sein.')).toBeVisible();
  await page.getByLabel('Vorname').fill('Carla');
  await page.getByLabel('Geburtsdatum').fill('2010-05-05');
  await page.getByLabel('Rückennummer').fill('9');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByText('3 Spieler (3 aktiv)')).toBeVisible();
  await expect(page.getByRole('button', { name: /Carla Claasen.*Nummer doppelt vergeben/ })).toBeVisible();
});

test('Ein Spieler aus einem anderen Team wird gefunden und mit seinem Profil hinzugefügt', async ({ team, erika }) => {
  const { page } = team;
  const other = await erika<{ teamId: number }>('POST', '/teams', dataForm({ name: 'U17', season: '2025_26' }));
  await erika('POST', `/teams/${other.teamId}/squad/player`, dataForm({ firstName: 'Dora', lastName: 'Dirks', birthDate: '2010-01-01', strongFoot: null }));
  await page.getByRole('button', { name: 'Spieler hinzufügen' }).click();
  await page.getByLabel('In anderen Teams suchen').fill('dir');
  await page.getByRole('button', { name: /Dora Dirks.*U17 2025\/26/ }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('button', { name: /Dora Dirks/ })).toBeVisible();
});

test('Kader übernehmen: Aktive sind vorausgewählt, vorhandene Spieler gesperrt', async ({ team, erika }) => {
  const { page, players } = team;
  const { teamId } = await erika<{ teamId: number }>('POST', '/teams', dataForm({ name: 'U17', season: '2025_26' }));
  await erika('POST', `/teams/${teamId}/squad`, { playerId: players.anna });
  for (const firstName of ['Emma', 'Fritz']) {
    await erika('POST', `/teams/${teamId}/squad/player`, dataForm({ firstName, lastName: 'Test', birthDate: '2010-01-01', strongFoot: null }));
  }
  const squad = await erika<SquadPlayer[]>('GET', `/teams/${teamId}/squad`);
  const fritz = squad.find(({ firstName }) => firstName === 'Fritz');
  await erika('PATCH', `/teams/${teamId}/squad/${fritz?.playerId ?? ''}`, { field: 'active', value: false, previous: true });

  await page.getByRole('button', { name: 'Aus anderem Team übernehmen' }).click();
  await page.getByRole('button', { name: /U17/ }).click();
  await expect(page.getByRole('checkbox', { name: /Emma/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Fritz/ })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Anna Adler/ })).toBeDisabled();
  await page.getByRole('button', { name: '1 Spieler übernehmen' }).click();
  await expect(page.getByText('3 Spieler (3 aktiv)')).toBeVisible();
});

test('Bearbeitungskonflikt: Der Wert des anderen Trainers erscheint, danach klappt die Wiederholung', async ({ team, erika }) => {
  const { page, players } = team;
  await page.getByRole('button', { name: /Anna Adler/ }).click();
  const firstName = page.getByLabel('Vorname');
  await firstName.fill('Annika');
  await erika('PATCH', `/players/${players.anna}`, { field: 'firstName', value: 'Anne', previous: 'Anna' });
  await firstName.blur();
  await expect(page.getByText('Dieser Wert wurde inzwischen von einem anderen Trainer geändert.')).toBeVisible();
  await expect(firstName).toHaveValue('Anne');

  await firstName.fill('Annika');
  await firstName.blur();
  await expect(page.getByRole('heading', { name: 'Annika Adler' })).toBeVisible();
});

test('Ein Textfeld speichert auch, wenn der Dialog mit Escape geschlossen wird', async ({ team }) => {
  const { page } = team;
  await page.getByRole('button', { name: /Ben Berg/ }).click();
  await page.getByLabel('Vorname').fill('Benno');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /Benno Berg/ })).toBeVisible();
});

test('Foto hochladen, zuschneiden und entfernen', async ({ team, erika }) => {
  const { page, teamId, players } = team;
  await page.getByRole('button', { name: /Anna Adler/ }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: PNG });
  // Der Ausschnitt lässt sich ziehen; das Bild ist breiter als hoch.
  const frame = page.getByRole('img', { name: /Ausschnitt/ });
  const before = await frame.locator('img').getAttribute('style');
  const box = await frame.boundingBox();
  if (!box) throw new Error('Kein Ausschnitt');
  await page.mouse.move(box.x + 150, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 100);
  await page.mouse.up();
  expect(await frame.locator('img').getAttribute('style')).not.toBe(before);
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Foto von Anna Adler' }).first()).toBeVisible();
  const squad = await erika<SquadPlayer[]>('GET', `/teams/${teamId}/squad`);
  expect(squad.find(({ playerId }) => playerId === players.anna)?.hasPhoto).toBe(true);
  await page.getByRole('button', { name: 'Foto entfernen' }).click();
  await expect(page.getByRole('button', { name: 'Foto wählen' })).toBeVisible();
});

test('Aus dem Kader entfernen erst nach Rückfrage', async ({ team }) => {
  const { page } = team;
  await page.getByRole('button', { name: /Ben Berg/ }).click();
  await page.getByRole('button', { name: 'Aus dem Kader entfernen' }).click();
  await page.getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(page.getByText('1 Spieler (1 aktiv)')).toBeVisible();
});
