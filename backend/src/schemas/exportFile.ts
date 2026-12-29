import { err, ok, type Result } from 'neverthrow';
import { z } from 'zod';
import { type ImagePair, type Jpeg, parseJpeg } from '../repositories/jpeg.ts';
import {
  type Attendance,
  type Attribute,
  type Card,
  type Competition,
  type FocusArea,
  type Participation,
  positionSchema,
  type Position,
  seasonSchema,
  type StrongFoot,
  type Venue,
} from './fieldValues.ts';
import { type PlayerProfile, playerProfileSchema } from './playerProfile.ts';

// Exportdatei der bisherigen Kaderblick-App (Spezifikation 8.3.1) und ihre Zuordnung zu den neuen
// Feldwerten (8.3.2). Unbekannte Felder und die, die laut 8.3.2 entfallen, werden überlesen.

const FEET = { rechts: 'right', links: 'left', beide: 'both' } as const satisfies Record<string, StrongFoot>;
const VENUES = { H: 'home', A: 'away', N: 'neutral' } as const satisfies Record<string, Venue>;
const COMPETITIONS = {
  Liga: 'league',
  Pokal: 'cup',
  Test: 'friendly',
  Turnier: 'tournament',
} as const satisfies Record<string, Competition>;
const FOCUS_AREAS = {
  Technik: 'technique',
  Taktik: 'tactics',
  Kondition: 'fitness',
  Torschuss: 'shooting',
  Spielform: 'smallSidedGames',
  Athletik: 'athletics',
  Standards: 'setPieces',
  Torwart: 'goalkeeping',
} as const satisfies Record<string, FocusArea>;
const PARTICIPATIONS = new Map<string, Participation>([
  ['start', 'starting'],
  ['sub', 'substitute'],
  ['out', 'absent'],
]);
const ATTENDANCES = new Map<string, Attendance>([
  ['present', 'present'],
  ['late', 'late'],
  ['excused', 'excused'],
  ['absent', 'unexcused'],
]);

/** ID der alten App; dient nur der Zuordnung während des Imports. */
const oldIdSchema = z.string().min(1);

/** Optionaler Text; fehlend, `null` oder leer heißt „nicht angegeben“. */
const textSchema = z
  .string()
  .trim()
  .nullish()
  .transform((text) => text || null);

/** Optionale ganze Zahl ≥ 0; die alte App speichert Eingaben teils als Text. */
const countSchema = z
  .union([z.number().int().min(0), z.string().trim().regex(/^\d*$/)], 'Erwartet wird eine ganze Zahl ab 0 oder leer')
  .nullish()
  .transform((value) => (value === '' || value === null || value === undefined ? null : Number(value)));

const flagSchema = z
  .boolean()
  .nullish()
  .transform((flag) => flag ?? false);

/** Optionaler Wert aus einer festen Liste, umgewandelt in den neuen Wert; leer heißt „nicht angegeben“. */
function mapped<const Values extends Record<string, string>>(values: Values) {
  return z
    .enum(['', ...Object.keys(values)] as ['', ...(keyof Values & string)[]])
    .nullish()
    .transform((value): Values[keyof Values] | null => (value ? values[value as keyof Values] : null));
}

/**
 * Nachname für Spieler, die in der alten App keinen haben. Das neue Profil verlangt einen; der
 * Platzhalter fällt im Kader auf und wird dort ersetzt.
 */
export const MISSING_LAST_NAME = '?';

const teamSchema = z.object({
  id: oldIdSchema,
  name: z.string().trim().min(1),
  season: z
    .string()
    .transform((season) => season.trim().replace('/', '_'))
    .pipe(seasonSchema),
  league: textSchema,
  coach: textSchema,
});

const playerSchema = z.object({
  id: oldIdSchema,
  teamId: oldIdSchema,
  first: playerProfileSchema.shape.firstName,
  last: textSchema.transform((last) => last ?? MISSING_LAST_NAME).pipe(playerProfileSchema.shape.lastName),
  nr: countSchema,
  pos: z
    .enum(['', ...positionSchema.options])
    .nullish()
    .transform((position) => position || null),
  birth: z
    .union([z.literal(''), z.iso.date()], 'Erwartet wird ein Datum JJJJ-MM-TT oder leer')
    .nullish()
    .transform((birth) => birth || null),
  foot: mapped(FEET),
  active: z.boolean().default(true),
});

const appointmentShape = { id: oldIdSchema, teamId: oldIdSchema, date: z.iso.date(), notes: textSchema };

const matchSchema = z.object({
  type: z.literal('match'),
  ...appointmentShape,
  md: countSchema,
  opp: textSchema,
  venue: mapped(VENUES),
  comp: mapped(COMPETITIONS),
  gf: countSchema,
  ga: countSchema,
});

const trainingSchema = z.object({
  type: z.literal('training'),
  ...appointmentShape,
  dur: z.coerce.number<string | number>(),
  topic: textSchema,
  focus: z
    .array(z.enum(Object.keys(FOCUS_AREAS) as (keyof typeof FOCUS_AREAS)[]).transform((area) => FOCUS_AREAS[area]))
    .nullish()
    .transform((focus) => focus ?? []),
});

/** Spieltage haben in der Exportdatei keinen `type`. */
const appointmentSchema = z.preprocess(
  (entry) => (typeof entry === 'object' && entry !== null && !('type' in entry) ? { ...entry, type: 'match' } : entry),
  z.discriminatedUnion('type', [matchSchema, trainingSchema]),
);

const gradeSchema = z
  .number()
  .nullish()
  .transform((grade) => grade ?? null);

const ratingSchema = z.object({
  status: textSchema,
  grade: gradeSchema,
  fair: gradeSchema,
  attrs: z
    .object({ eff: gradeSchema, tech: gradeSchema, iq: gradeSchema, duel: gradeSchema, team: gradeSchema })
    .nullish(),
  goals: countSchema,
  assists: countSchema,
  saves: countSchema,
  yel: flagSchema,
  yr: flagSchema,
  red: flagSchema,
  comment: textSchema,
});

const JPEG_DATA_URL = 'data:image/jpeg;base64,';

const imageSchema = z.string().transform((dataUrl, ctx): Jpeg => {
  const image = dataUrl.startsWith(JPEG_DATA_URL)
    ? parseJpeg(Buffer.from(dataUrl.slice(JPEG_DATA_URL.length), 'base64'))
    : err({ type: 'NotJpeg' as const });
  if (image.isOk()) return image.value;
  const message = image.error.type === 'NotJpeg' ? 'Das Bild ist kein JPEG' : 'Das Bild ist größer als 5 MB';
  ctx.addIssue({ code: 'custom', message });
  return z.NEVER;
});

const rawExportSchema = z.object({
  app: z.literal('kaderblick'),
  db: z.object({
    version: z.literal(1),
    teams: z.array(teamSchema),
    players: z.array(playerSchema),
    matches: z.array(appointmentSchema),
    ratings: z.record(z.string(), z.record(z.string(), ratingSchema)).default({}),
  }),
  images: z.record(z.string(), imageSchema.nullish()).default({}),
});
type RawExport = z.infer<typeof rawExportSchema>;
type RawRating = z.infer<typeof ratingSchema>;

export type ExportedPlayer = {
  oldId: string;
  profile: PlayerProfile;
  shirtNumber: number | null;
  position: Position | null;
  active: boolean;
  photo: ImagePair | null;
};

/** Werte wie in der Datei; welche davon zählen, entscheidet der Import (8.3.2). */
export type ExportedPerformance = {
  oldPlayerId: string;
  grade: number | null;
  fairness: number | null;
  attributes: [Attribute, number][];
  comment: string | null;
};
export type ExportedMatchRating = ExportedPerformance & {
  participation: Participation | null;
  goals: number;
  assists: number;
  saves: number;
  cards: Card[];
};
export type ExportedTrainingRating = ExportedPerformance & { attendance: Attendance | null };

export type ExportedMatch = {
  type: 'match';
  oldId: string;
  date: string;
  notes: string | null;
  matchday: number | null;
  opponent: string | null;
  venue: Venue | null;
  competition: Competition | null;
  result: { goalsFor: number; goalsAgainst: number } | null;
  ratings: ExportedMatchRating[];
};
export type ExportedTraining = {
  type: 'training';
  oldId: string;
  date: string;
  notes: string | null;
  duration: number;
  topic: string | null;
  focus: FocusArea[];
  ratings: ExportedTrainingRating[];
};

/** Ein Team der Exportdatei mit allem, was dazugehört, in den Feldwerten des neuen Systems. */
export type ExportedTeam = {
  oldId: string;
  name: string;
  season: string;
  tier: string | null;
  coaches: string | null;
  crest: ImagePair | null;
  players: ExportedPlayer[];
  appointments: (ExportedMatch | ExportedTraining)[];
};

export type ExportFile = {
  teams: ExportedTeam[];
  /** Bewertungen, deren Termin oder Spieler es in der Datei nicht (mehr) gibt; sie werden nicht übernommen. */
  orphanedRatings: number;
  /** Spieler ohne Nachnamen; sie bekommen `MISSING_LAST_NAME`. */
  playersWithoutLastName: number;
};

type AddIssue = (path: (string | number)[], message: string) => void;

/** Verweise und Status lassen sich erst prüfen, wenn alle Einträge gelesen sind. */
function checkReferences({ db }: RawExport, addIssue: AddIssue): void {
  for (const list of ['teams', 'players', 'matches'] as const) {
    const seen = new Set<string>();
    db[list].forEach(({ id }, index) => {
      if (seen.has(id)) addIssue(['db', list, index, 'id'], 'Die ID kommt mehrfach vor');
      seen.add(id);
    });
  }
  const teamIds = new Set(db.teams.map((team) => team.id));
  for (const list of ['players', 'matches'] as const) {
    db[list].forEach(({ teamId }, index) => {
      if (!teamIds.has(teamId)) addIssue(['db', list, index, 'teamId'], 'Das Team gibt es in der Datei nicht');
    });
  }
  for (const { id, type } of db.matches) {
    const known = type === 'match' ? PARTICIPATIONS : ATTENDANCES;
    for (const [playerId, { status }] of Object.entries(db.ratings[id] ?? {})) {
      if (status !== null && !known.has(status)) {
        addIssue(['db', 'ratings', id, playerId, 'status'], `Erwartet wird ${[...known.keys()].join(', ')} oder leer`);
      }
    }
  }
}

/** Fehlt Original oder Zuschnitt, steht das vorhandene Bild für beide. */
function imagePair(original: Jpeg | null | undefined, cropped: Jpeg | null | undefined): ImagePair | null {
  const available = original ?? cropped;
  return available ? { original: available, cropped: cropped ?? available } : null;
}

function performance(oldPlayerId: string, { grade, fair, attrs, comment }: RawRating): ExportedPerformance {
  const attributes: [Attribute, number | null | undefined][] = [
    ['effort', attrs?.eff],
    ['technique', attrs?.tech],
    ['gameIntelligence', attrs?.iq],
    ['duels', attrs?.duel],
    ['teamSpirit', attrs?.team],
  ];
  return {
    oldPlayerId,
    grade,
    fairness: fair,
    attributes: attributes.flatMap(([attribute, stars]): [Attribute, number][] =>
      stars === null || stars === undefined ? [] : [[attribute, stars]],
    ),
    comment,
  };
}

function matchRating(oldPlayerId: string, rating: RawRating): ExportedMatchRating {
  const cards: Card[] = [];
  if (rating.yel) cards.push('yellow');
  if (rating.yr) cards.push('yellowRed');
  if (rating.red) cards.push('red');
  return {
    ...performance(oldPlayerId, rating),
    participation: PARTICIPATIONS.get(rating.status ?? '') ?? null,
    goals: rating.goals ?? 0,
    assists: rating.assists ?? 0,
    saves: rating.saves ?? 0,
    cards,
  };
}

function trainingRating(oldPlayerId: string, rating: RawRating): ExportedTrainingRating {
  return { ...performance(oldPlayerId, rating), attendance: ATTENDANCES.get(rating.status ?? '') ?? null };
}

function toExportFile({ db, images }: RawExport): ExportFile {
  let usedRatings = 0;

  const teams = db.teams.map((team): ExportedTeam => {
    const players = db.players
      .filter((player) => player.teamId === team.id)
      .map((player) => ({
        oldId: player.id,
        profile: { firstName: player.first, lastName: player.last, birthDate: player.birth, strongFoot: player.foot },
        shirtNumber: player.nr,
        position: player.pos,
        active: player.active,
        photo: imagePair(images[`${player.id}_orig`], images[player.id]),
      }));
    const squad = new Set(players.map((player) => player.oldId));

    const appointments = db.matches
      .filter((appointment) => appointment.teamId === team.id)
      .map((appointment): ExportedMatch | ExportedTraining => {
        const { id: oldId, date, notes } = appointment;
        const ratings = Object.entries(db.ratings[oldId] ?? {}).filter(([playerId]) => squad.has(playerId));
        usedRatings += ratings.length;
        if (appointment.type === 'training') {
          const { dur: duration, topic, focus } = appointment;
          return {
            type: 'training', oldId, date, notes, duration, topic, focus,
            ratings: ratings.map(([playerId, rating]) => trainingRating(playerId, rating)),
          };
        }
        const { md: matchday, opp: opponent, venue, comp: competition, gf, ga } = appointment;
        return {
          type: 'match', oldId, date, notes, matchday, opponent, venue, competition,
          result: gf === null || ga === null ? null : { goalsFor: gf, goalsAgainst: ga },
          ratings: ratings.map(([playerId, rating]) => matchRating(playerId, rating)),
        };
      });

    return {
      oldId: team.id,
      name: team.name,
      season: team.season,
      tier: team.league,
      coaches: team.coach,
      crest: imagePair(images[team.id], images[team.id]),
      players,
      appointments,
    };
  });

  const allRatings = Object.values(db.ratings).reduce((sum, ratings) => sum + Object.keys(ratings).length, 0);
  return {
    teams,
    orphanedRatings: allRatings - usedRatings,
    playersWithoutLastName: db.players.filter((player) => player.last === MISSING_LAST_NAME).length,
  };
}

const exportFileSchema = rawExportSchema
  .superRefine((file, ctx) => {
    checkReferences(file, (path, message) => {
      ctx.addIssue({ code: 'custom', path, message });
    });
  })
  .transform(toExportFile);

/** Prüft die ganze Datei. Der Fehler nennt nur die Stellen, nie die Werte: Sie sind personenbezogen. */
export function parseExportFile(json: unknown): Result<ExportFile, string> {
  const parsed = exportFileSchema.safeParse(json);
  return parsed.success ? ok(parsed.data) : err(z.prettifyError(parsed.error));
}
