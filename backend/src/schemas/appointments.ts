import { z } from 'zod';
import {
  attendanceSchema,
  attributeSchema,
  cardSchema,
  competitionSchema,
  focusSchema,
  participationSchema,
  venueSchema,
} from './fieldValues.ts';
import { appointmentIdSchema } from './ids.ts';
import { squadPlayerSchema } from './squadPlayer.ts';

// Anfragen und Antworten für Spieltage und Trainings (6.2.4, 6.2.5).

const dateSchema = z.iso.date();
/** Notiz bzw. Kommentar (4.3); ein leerer Text gilt als Entfernen. */
const textSchema = z.string().trim().max(2000).nullable();
const matchdaySchema = z.number().int().min(1).nullable();
const opponentSchema = z.string().trim().min(1).max(100).nullable();
const durationSchema = z.number().int().min(1).max(600);
const topicSchema = z.string().trim().max(200).nullable();
const countSchema = z.number().int().min(0);
const resultSchema = z.strictObject({ goalsFor: countSchema, goalsAgainst: countSchema }).nullable();
const gradeSchema = z.number().min(1).max(6).nullable();
const starsSchema = z.number().int().min(0).max(5).nullable();

/** Eine Einzelfeld-Änderung mit dem zuletzt gesehenen Wert (6.1.3). */
function change<Field extends string, Value extends z.ZodType, Previous extends z.ZodType>(
  field: Field,
  value: Value,
  previous: Previous,
) {
  return z.strictObject({ field: z.literal(field), value, previous });
}

const text = z.string().nullable();

// Anlegen

export const newMatchSchema = z.strictObject({
  date: dateSchema,
  matchday: matchdaySchema.default(null),
  opponent: opponentSchema.default(null),
  venue: venueSchema.nullable().default(null),
  competition: competitionSchema.nullable().default(null),
  result: resultSchema.default(null),
  notes: textSchema.default(null),
});
export type NewMatch = z.infer<typeof newMatchSchema>;

export const newTrainingSchema = z.strictObject({
  date: dateSchema,
  duration: durationSchema,
  topic: topicSchema.default(null),
  focus: focusSchema.default([]),
  notes: textSchema.default(null),
});
export type NewTraining = z.infer<typeof newTrainingSchema>;

// Termin ändern

export const matchChangeSchema = z.discriminatedUnion('field', [
  change('date', dateSchema, z.string()),
  change('matchday', matchdaySchema, z.number().nullable()),
  change('opponent', opponentSchema, text),
  change('venue', venueSchema.nullable(), venueSchema.nullable()),
  change('competition', competitionSchema.nullable(), competitionSchema.nullable()),
  change('result', resultSchema, resultSchema),
  change('notes', textSchema, text),
]);
export type MatchChange = z.infer<typeof matchChangeSchema>;

export const trainingChangeSchema = z.discriminatedUnion('field', [
  change('date', dateSchema, z.string()),
  change('duration', durationSchema, z.number()),
  change('topic', topicSchema, text),
  change('focus', focusSchema, focusSchema),
  change('notes', textSchema, text),
]);
export type TrainingChange = z.infer<typeof trainingChangeSchema>;

// Bewertung ändern

const performanceChanges = [
  change('grade', gradeSchema, z.number().nullable()),
  change('fairness', gradeSchema, z.number().nullable()),
  change('attributes.effort', starsSchema, z.number().nullable()),
  change('attributes.technique', starsSchema, z.number().nullable()),
  change('attributes.gameIntelligence', starsSchema, z.number().nullable()),
  change('attributes.duels', starsSchema, z.number().nullable()),
  change('attributes.teamSpirit', starsSchema, z.number().nullable()),
] as const;
/** Leistungswerte, die Spiel- und Trainingsbewertungen gemeinsam haben (5.3.6). */
export type PerformanceChange = z.infer<(typeof performanceChanges)[number]>;

const commentChange = change('comment', textSchema, text);

export const matchRatingChangeSchema = z.discriminatedUnion('field', [
  change('participation', participationSchema, participationSchema.nullable()),
  ...performanceChanges,
  change('goals', countSchema, z.number()),
  change('assists', countSchema, z.number()),
  change('saves', countSchema, z.number()),
  change('cards.yellow', z.boolean(), z.boolean()),
  change('cards.yellowRed', z.boolean(), z.boolean()),
  change('cards.red', z.boolean(), z.boolean()),
  commentChange,
]);
export type MatchRatingChange = z.infer<typeof matchRatingChangeSchema>;

export const trainingRatingChangeSchema = z.discriminatedUnion('field', [
  change('attendance', attendanceSchema, attendanceSchema.nullable()),
  ...performanceChanges,
  commentChange,
]);
export type TrainingRatingChange = z.infer<typeof trainingRatingChangeSchema>;

// Antworten

const appointmentSummaryShape = {
  appointmentId: appointmentIdSchema,
  date: z.string(),
  ratedCount: z.number().int(),
  hasNotes: z.boolean(),
};

export const matchSummarySchema = z.object({
  type: z.literal('match'),
  ...appointmentSummaryShape,
  matchday: z.number().int().nullable(),
  opponent: z.string().nullable(),
  venue: venueSchema.nullable(),
  competition: competitionSchema.nullable(),
  goalsFor: z.number().int().nullable(),
  goalsAgainst: z.number().int().nullable(),
  outcome: z.enum(['win', 'draw', 'loss']).nullable(),
});

export const trainingSummarySchema = z.object({
  type: z.literal('training'),
  ...appointmentSummaryShape,
  duration: z.number().int(),
  topic: z.string().nullable(),
  focus: focusSchema,
  participantCount: z.number().int(),
});

/** Bewertung eines Spielers mit seinen Profildaten und dem Kommentar (4.3.3). */
const playerRatingShape = {
  ...squadPlayerSchema.shape,
  counts: z.boolean(),
  grade: z.number().nullable(),
  fairness: z.number().nullable(),
  attributes: z.partialRecord(attributeSchema, z.number().int()),
  hasComment: z.boolean(),
  comment: z.string().nullable(),
};

export const matchRatingSchema = z.object({
  ...playerRatingShape,
  participation: participationSchema.nullable(),
  goals: z.number().int(),
  assists: z.number().int(),
  saves: z.number().int(),
  cards: z.array(cardSchema).readonly(),
});

export const trainingRatingSchema = z.object({ ...playerRatingShape, attendance: attendanceSchema.nullable() });

/** Bewertungsansicht: der Termin mit Notiz und den Bewertungen der Spieler (4.3.3). */
export const matchDetailSchema = matchSummarySchema.extend({
  notes: z.string().nullable(),
  ratings: z.array(matchRatingSchema),
});
export const trainingDetailSchema = trainingSummarySchema.extend({
  notes: z.string().nullable(),
  ratings: z.array(trainingRatingSchema),
});
