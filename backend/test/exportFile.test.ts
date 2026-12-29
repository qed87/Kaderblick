import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseExportFile } from '../src/schemas/exportFile.ts';
import { emptyRating, exportFile, type RawExportFile } from './helpers/exportFile.ts';

const issuesOf = (change: (file: RawExportFile) => void): string => {
  const file = exportFile();
  change(file);
  return parseExportFile(file)._unsafeUnwrapErr();
};

/** Setzt ein Feld auf einen Wert, den der Typ der Testdatei nicht vorsieht. */
const set = (target: object | undefined, values: Record<string, unknown>) => Object.assign(target ?? {}, values);

describe('parseExportFile', () => {
  it('ordnet Team und Spieler zu (8.3.2)', () => {
    const [team] = parseExportFile(exportFile())._unsafeUnwrap().teams;
    assert.ok(team);
    assert.deepEqual([team.name, team.season, team.tier, team.coaches], ['U19', '2026_27', 'Kreisliga', 'Max Muster']);
    assert.deepEqual(
      team.players.map(({ profile, shirtNumber, position, active }) => ({ ...profile, shirtNumber, position, active })),
      [
        { firstName: 'Lena', lastName: 'Brandt', birthDate: '2008-03-01', strongFoot: 'left', shirtNumber: 7, position: 'ST', active: true },
        { firstName: 'Tim', lastName: 'Adler', birthDate: null, strongFoot: 'right', shirtNumber: 1, position: 'TW', active: false },
        { firstName: 'Kim', lastName: 'Claasen', birthDate: null, strongFoot: 'both', shirtNumber: null, position: null, active: true },
      ],
    );
    assert.notDeepEqual(team.players[0]?.photo?.original, team.players[0]?.photo?.cropped);
  });

  it('ordnet alle Orte, Wettbewerbe und Schwerpunkte zu', () => {
    const file = exportFile();
    const [match, , training] = file.db.matches;
    set(training, { focus: ['Technik', 'Taktik', 'Kondition', 'Torschuss', 'Spielform', 'Athletik', 'Standards', 'Torwart'] });
    const values = [['H', 'Liga'], ['A', 'Pokal'], ['N', 'Test'], ['', 'Turnier']];
    file.db.matches = [
      ...values.map(([venue, comp], index) => ({ ...match, id: `x${index}`, venue, comp })),
      training,
    ] as RawExportFile['db']['matches'];
    const appointments = parseExportFile(file)._unsafeUnwrap().teams[0]?.appointments ?? [];
    assert.deepEqual(
      appointments.map((entry) => (entry.type === 'match' ? [entry.venue, entry.competition] : entry.focus)),
      [
        ['home', 'league'],
        ['away', 'cup'],
        ['neutral', 'friendly'],
        [null, 'tournament'],
        ['technique', 'tactics', 'fitness', 'shooting', 'smallSidedGames', 'athletics', 'setPieces', 'goalkeeping'],
      ],
    );
  });

  it('nimmt für ein fehlendes Original den Zuschnitt', () => {
    const file = exportFile();
    delete file.images.p1_orig;
    const photo = parseExportFile(file)._unsafeUnwrap().teams[0]?.players[0]?.photo;
    assert.deepEqual(photo?.original, photo?.cropped);
  });

  it('setzt für einen fehlenden Nachnamen den Platzhalter ein und zählt ihn', () => {
    const file = exportFile();
    set(file.db.players[1], { last: ' ' });
    const parsed = parseExportFile(file)._unsafeUnwrap();
    assert.equal(parsed.teams[0]?.players[1]?.profile.lastName, '?');
    assert.equal(parsed.playersWithoutLastName, 1);
  });

  it('zählt Bewertungen ohne Termin oder Spieler, statt sie zu übernehmen', () => {
    const file = exportFile();
    file.db.ratings.gelöscht = { p1: { ...emptyRating } };
    set(file.db.ratings.m1, { gelöscht: { ...emptyRating } });
    const parsed = parseExportFile(file)._unsafeUnwrap();
    assert.equal(parsed.orphanedRatings, 2);
    assert.equal(parsed.teams[0]?.appointments[0]?.ratings.length, 3);
  });

  const invalid: [string, (file: RawExportFile) => void, RegExp][] = [
    ['eine andere App', (file) => set(file, { app: 'andere' }), /app/],
    ['eine andere Version', (file) => set(file.db, { version: 2 }), /db\.version/],
    ['eine Saison ohne Folgejahr', (file) => set(file.db.teams[0], { season: '2026/28' }), /db\.teams\[0\]\.season/],
    ['einen leeren Vornamen', (file) => set(file.db.players[1], { first: ' ' }), /db\.players\[1\]\.first/],
    ['ein ungültiges Geburtsdatum', (file) => set(file.db.players[1], { birth: '1.3.2008' }), /db\.players\[1\]\.birth/],
    ['eine Rückennummer als Wort', (file) => set(file.db.players[1], { nr: 'sieben' }), /db\.players\[1\]\.nr/],
    ['einen unbekannten Schwerpunkt', (file) => set(file.db.matches[2], { focus: ['Yoga'] }), /db\.matches\[2\]\.focus\[0\]/],
    ['einen Spieler ohne Team', (file) => set(file.db.players[1], { teamId: 'weg' }), /db\.players\[1\]\.teamId/],
    ['eine doppelte ID', (file) => set(file.db.players[1], { id: 'p1' }), /db\.players\[1\]\.id/],
    ['den Status eines Trainings am Spieltag', (file) => set(file.db.ratings.m1?.p1, { status: 'late' }), /db\.ratings\.m1\.p1\.status/],
    ['ein Bild, das kein JPEG ist', (file) => set(file.images, { p1: 'data:image/png;base64,AAAA' }), /images\.p1/],
  ];
  for (const [name, change, place] of invalid) {
    it(`lehnt ${name} ab und nennt die Stelle`, () => {
      assert.match(issuesOf(change), place);
    });
  }

  it('wiederholt in Fehlern keine Werte aus der Datei', () => {
    const issues = issuesOf((file) => {
      set(file.db.players[0], { birth: 'geheim-1', pos: 'geheim-2', nr: 'geheim-3' });
      set(file.db.ratings.m1?.p1, { status: 'geheim-4', comment: 5 });
      set(file.images, { p1: 'geheim-5' });
    });
    assert.doesNotMatch(issues, /geheim|Brandt/);
  });
});
