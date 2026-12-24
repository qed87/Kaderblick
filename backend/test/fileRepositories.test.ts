import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { AppointmentFiles } from '../src/repositories/appointmentFiles.ts';
import { type ImagePair, parseJpeg } from '../src/repositories/jpeg.ts';
import { profileOrDeletedPlayer, PlayerFiles } from '../src/repositories/playerFiles.ts';
import { TeamFiles } from '../src/repositories/teamFiles.ts';
import { DEFAULT_SETTINGS, TrainerSettingsFiles } from '../src/repositories/trainerSettings.ts';
import type { PlayerProfile } from '../src/schemas/playerProfile.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';

const PLAYER = '5b0c3c1e-6f3a-4d7e-9b1a-2f4e8c9d0a11';
const OTHER_PLAYER = '7d2e4f60-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const MATCH = '0f9e8d7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f';
const TRAINING = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';
const TRAINER = 'max.muster@example.org';

const profile: PlayerProfile = { firstName: 'Max', lastName: 'Muster', birthDate: '2012-03-04', strongFoot: 'left' };

function image(marker: number): ImagePair['original'] {
  return parseJpeg(Buffer.from([0xff, 0xd8, 0xff, marker]))._unsafeUnwrap();
}

const pair: ImagePair = { original: image(1), cropped: image(2) };

let store: InMemoryFileStore;

beforeEach(() => {
  store = new InMemoryFileStore();
});

describe('PlayerFiles', () => {
  it('speichert das Profil als profile.json und liest es zurück', async () => {
    const files = new PlayerFiles(store);
    (await files.writeProfile(PLAYER, profile))._unsafeUnwrap();

    assert.deepEqual((await files.readProfile(PLAYER))._unsafeUnwrap(), profile);
    const stored = (await store.read(['player', PLAYER, 'profile.json']))._unsafeUnwrap();
    assert.deepEqual(JSON.parse(stored?.toString('utf8') ?? ''), profile);
  });

  it('liefert null für ein fehlendes Profil und zeigt es als gelöschten Spieler', async () => {
    const missing = (await new PlayerFiles(store).readProfile(PLAYER))._unsafeUnwrap();
    assert.equal(missing, null);
    assert.deepEqual(profileOrDeletedPlayer(missing), {
      profileStatus: 'deleted',
      firstName: '',
      lastName: 'Gelöschter Spieler',
      birthDate: null,
      strongFoot: null,
    });
    assert.deepEqual(profileOrDeletedPlayer(profile), { profileStatus: 'ok', ...profile });
  });

  for (const [label, content] of [
    ['kein JSON', '{'],
    ['falsches Schema', JSON.stringify({ firstName: 'Max' })],
  ] as const) {
    it(`liefert InvalidProfile für ${label}`, async () => {
      (await store.write(['player', PLAYER, 'profile.json'], content))._unsafeUnwrap();
      assert.deepEqual((await new PlayerFiles(store).readProfile(PLAYER))._unsafeUnwrapErr(), {
        type: 'InvalidProfile',
        playerId: PLAYER,
      });
    });
  }

  it('speichert, liest und entfernt das Foto in beiden Varianten', async () => {
    const files = new PlayerFiles(store);
    assert.equal((await files.hasPhoto(PLAYER))._unsafeUnwrap(), false);

    (await files.writePhoto(PLAYER, pair))._unsafeUnwrap();
    assert.equal((await files.hasPhoto(PLAYER))._unsafeUnwrap(), true);
    assert.deepEqual((await store.read(['player', PLAYER, 'photo.jpg']))._unsafeUnwrap(), pair.original);
    assert.deepEqual((await files.readPhoto(PLAYER, 'cropped'))._unsafeUnwrap(), pair.cropped);

    (await files.removePhoto(PLAYER))._unsafeUnwrap();
    assert.equal((await files.hasPhoto(PLAYER))._unsafeUnwrap(), false);
    assert.equal((await files.readPhoto(PLAYER, 'original'))._unsafeUnwrap(), null);
  });

  it('weist eine ID ab, die keine UUID ist', async () => {
    await assert.rejects(new PlayerFiles(store).readProfile('../trainer'));
  });
});

describe('TeamFiles', () => {
  it('speichert, liest und entfernt das Wappen', async () => {
    const files = new TeamFiles(store);
    assert.equal((await files.readCrest(7, 'cropped'))._unsafeUnwrap(), null);

    (await files.writeCrest(7, pair))._unsafeUnwrap();
    assert.deepEqual((await files.readCrest(7, 'original'))._unsafeUnwrap(), pair.original);
    assert.deepEqual((await store.read(['team', '7', 'crest-cropped.jpg']))._unsafeUnwrap(), pair.cropped);

    (await files.removeCrest(7))._unsafeUnwrap();
    assert.equal((await files.readCrest(7, 'original'))._unsafeUnwrap(), null);
  });

  it('liefert eine leere Trainerangabe, wenn keine gespeichert ist', async () => {
    const files = new TeamFiles(store);
    assert.equal((await files.readCoaches(7))._unsafeUnwrap(), '');

    (await files.writeCoaches(7, 'Max Muster, Erika Beispiel'))._unsafeUnwrap();
    assert.equal((await files.readCoaches(7))._unsafeUnwrap(), 'Max Muster, Erika Beispiel');

    (await files.removeCoaches(7))._unsafeUnwrap();
    assert.equal((await files.readCoaches(7))._unsafeUnwrap(), '');
  });

  it('entfernt beim Löschen des Teams alle seine Dateien, auch Notizen und Kommentare', async () => {
    const files = new TeamFiles(store);
    const appointments = new AppointmentFiles(store);
    (await files.writeCoaches(7, 'Max Muster'))._unsafeUnwrap();
    (await appointments.writeComment(7, MATCH, PLAYER, 'gut'))._unsafeUnwrap();
    (await files.writeCoaches(70, 'Erika Beispiel'))._unsafeUnwrap();

    (await files.removeTeam(7))._unsafeUnwrap();
    assert.equal((await store.exists(['team', '7']))._unsafeUnwrap(), false);
    assert.equal((await files.readCoaches(70))._unsafeUnwrap(), 'Erika Beispiel');
  });

  it('weist eine ID ab, die keine Team-Nummer ist', () => {
    assert.throws(() => new TeamFiles(store).readCoaches(0));
    assert.throws(() => new TeamFiles(store).readCoaches(1.5));
  });
});

describe('AppointmentFiles', () => {
  it('speichert, liest und entfernt die Notiz; fehlend ist sie leer', async () => {
    const files = new AppointmentFiles(store);
    assert.equal((await files.readNotes(7, MATCH))._unsafeUnwrap(), '');

    (await files.writeNotes(7, MATCH, 'Pressing üben'))._unsafeUnwrap();
    assert.equal((await files.readNotes(7, MATCH))._unsafeUnwrap(), 'Pressing üben');
    assert.ok((await store.exists(['team', '7', 'appointment', MATCH, 'notes.txt']))._unsafeUnwrap());

    (await files.removeNotes(7, MATCH))._unsafeUnwrap();
    assert.equal((await files.readNotes(7, MATCH))._unsafeUnwrap(), '');
  });

  it('speichert, liest und entfernt den Kommentar; fehlend ist er leer', async () => {
    const files = new AppointmentFiles(store);
    assert.equal((await files.readComment(7, MATCH, PLAYER))._unsafeUnwrap(), '');

    (await files.writeComment(7, MATCH, PLAYER, 'starkes Spiel'))._unsafeUnwrap();
    assert.equal((await files.readComment(7, MATCH, PLAYER))._unsafeUnwrap(), 'starkes Spiel');
    assert.ok((await store.exists(['team', '7', 'appointment', MATCH, 'comments', `${PLAYER}.txt`]))._unsafeUnwrap());

    (await files.removeComment(7, MATCH, PLAYER))._unsafeUnwrap();
    assert.equal((await files.readComment(7, MATCH, PLAYER))._unsafeUnwrap(), '');
  });

  it('entfernt die Kommentare eines Spielers in allen genannten Terminen, nicht die anderer', async () => {
    const files = new AppointmentFiles(store);
    (await files.writeComment(7, MATCH, PLAYER, 'a'))._unsafeUnwrap();
    (await files.writeComment(7, TRAINING, PLAYER, 'b'))._unsafeUnwrap();
    (await files.writeComment(7, MATCH, OTHER_PLAYER, 'c'))._unsafeUnwrap();
    (await files.writeComment(8, MATCH, PLAYER, 'd'))._unsafeUnwrap();

    (await files.removePlayerComments(7, PLAYER, [MATCH, TRAINING]))._unsafeUnwrap();
    assert.equal((await files.readComment(7, MATCH, PLAYER))._unsafeUnwrap(), '');
    assert.equal((await files.readComment(7, TRAINING, PLAYER))._unsafeUnwrap(), '');
    assert.equal((await files.readComment(7, MATCH, OTHER_PLAYER))._unsafeUnwrap(), 'c');
    assert.equal((await files.readComment(8, MATCH, PLAYER))._unsafeUnwrap(), 'd');
  });

  it('entfernt beim Löschen des Termins Notiz und Kommentare, nicht die anderer Termine', async () => {
    const files = new AppointmentFiles(store);
    (await files.writeNotes(7, MATCH, 'Notiz'))._unsafeUnwrap();
    (await files.writeComment(7, MATCH, PLAYER, 'a'))._unsafeUnwrap();
    (await files.writeNotes(7, TRAINING, 'bleibt'))._unsafeUnwrap();

    (await files.removeAppointment(7, MATCH))._unsafeUnwrap();
    assert.equal((await store.exists(['team', '7', 'appointment', MATCH]))._unsafeUnwrap(), false);
    assert.equal((await files.readNotes(7, TRAINING))._unsafeUnwrap(), 'bleibt');
  });

  it('weist IDs ab, die keine UUIDs sind', () => {
    const files = new AppointmentFiles(store);
    assert.throws(() => files.readNotes(7, '..'));
    assert.throws(() => files.readComment(7, MATCH, '../../profile'));
  });
});

describe('TrainerSettingsFiles', () => {
  const settingsPath = ['trainer', TRAINER, 'settings.json'];

  it('liefert die Standardwerte, wenn settings.json fehlt', async () => {
    assert.deepEqual((await new TrainerSettingsFiles(store).read(TRAINER))._unsafeUnwrap(), {
      activeTeamId: null,
      trainingDuration: 90,
      theme: 'system',
    });
  });

  it('speichert die Einstellungen und liest sie zurück', async () => {
    const files = new TrainerSettingsFiles(store);
    const settings = { activeTeamId: 7, trainingDuration: 75, theme: 'dark' } as const;
    (await files.write(TRAINER, settings))._unsafeUnwrap();
    assert.deepEqual((await files.read(TRAINER))._unsafeUnwrap(), settings);
  });

  it('setzt für fehlende und ungültige Werte einzeln den Standardwert ein', async () => {
    (await store.write(settingsPath, JSON.stringify({ activeTeamId: 7, trainingDuration: 601 })))._unsafeUnwrap();
    assert.deepEqual((await new TrainerSettingsFiles(store).read(TRAINER))._unsafeUnwrap(), {
      activeTeamId: 7,
      trainingDuration: 90,
      theme: 'system',
    });
  });

  for (const [label, content] of [
    ['kein JSON', '{'],
    ['kein Objekt', '[1, 2]'],
  ] as const) {
    it(`liefert für ${label} die Standardwerte`, async () => {
      (await store.write(settingsPath, content))._unsafeUnwrap();
      assert.deepEqual((await new TrainerSettingsFiles(store).read(TRAINER))._unsafeUnwrap(), DEFAULT_SETTINGS);
    });
  }

  it('weist eine Trainer-Id ab, die keine E-Mail-Adresse ist', () => {
    assert.throws(() => new TrainerSettingsFiles(store).read('../player'));
  });
});
