// Künstliche Exportdatei der bisherigen App (8.3.1); alle Namen sind erfunden.

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
const CROPPED = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 2]);
export const jpegUrl = (data: Buffer) => `data:image/jpeg;base64,${data.toString('base64')}`;

/** Eine Bewertung, wie die alte App sie anlegt: alle Werte leer. */
export const emptyRating = {
  status: '', min: 0, grade: null, fair: null, attrs: {}, goals: 0, assists: 0, saves: 0,
  yel: false, yr: false, red: false, comment: '',
};

const player = { teamId: 't1', nr: '', pos: '', birth: '', foot: 'rechts', active: true, notes: '', photo: false, crop: null };

/** Bei jedem Aufruf eine neue Datei, die ein Test verändern darf. */
export function exportFile() {
  return {
    app: 'kaderblick',
    exported: '2026-11-10T18:00:00.000Z',
    db: {
      version: 1,
      teams: [
        { id: 't1', name: 'U19', season: '2026/27', league: 'Kreisliga', coach: 'Max Muster', matchLength: 90, photo: true },
      ],
      players: [
        { ...player, id: 'p1', first: 'Lena', last: 'Brandt', nr: '7', pos: 'ST', birth: '2008-03-01', foot: 'links', photo: true },
        { ...player, id: 'p2', first: 'Tim', last: 'Adler', nr: '1', pos: 'TW', active: false, notes: 'entfällt' },
        { ...player, id: 'p3', first: 'Kim', last: 'Claasen', foot: 'beide' },
      ],
      matches: [
        {
          id: 'm1', teamId: 't1', date: '2026-09-05', notes: 'Starkes Spiel',
          md: '1', opp: 'SV Beispiel', venue: 'A', comp: 'Liga', gf: 3, ga: '1',
        },
        { id: 'm2', teamId: 't1', date: '2026-09-12', notes: '', md: '', opp: 'TSV Muster', venue: 'H', comp: 'Pokal', gf: 2, ga: null },
        {
          id: 'm3', teamId: 't1', type: 'training', date: '2026-09-08', notes: '',
          dur: 90, topic: 'Passspiel', focus: ['Technik', 'Spielform'],
        },
      ],
      ratings: {
        m1: {
          p1: {
            ...emptyRating, status: 'start', min: 90, grade: 1.5, fair: 2, attrs: { eff: 4, tech: 0 },
            goals: 2, assists: 1, yel: true, comment: 'Zwei Tore',
          },
          p2: { ...emptyRating, status: 'sub', grade: 3, saves: 4 },
          p3: { ...emptyRating, status: 'out', grade: 5, goals: 1, comment: 'Krank' },
        },
        m3: {
          p1: { ...emptyRating, status: 'late', grade: 2, attrs: { team: 5 }, goals: 3, yel: true },
          p3: { ...emptyRating, status: 'absent', grade: 4 },
        },
      } as Record<string, Record<string, Record<string, unknown>>>,
      current: 't1',
    },
    images: { p1: jpegUrl(CROPPED), p1_orig: jpegUrl(JPEG), t1: jpegUrl(JPEG) } as Record<string, string>,
  };
}
export type RawExportFile = ReturnType<typeof exportFile>;
