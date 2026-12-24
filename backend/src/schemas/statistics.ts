import { z } from 'zod';
import { attendanceSchema, attributeSchema, focusAreaSchema, participationSchema } from './fieldValues.ts';
import { appointmentIdSchema, type PlayerId } from './ids.ts';
import { squadPlayerSchema } from './squadPlayer.ts';

// Kennzahlen der Auswertung (4.4). `null` heißt „ohne Grundlage“ und wird als „–“ angezeigt.

const countSchema = z.number().int();
const percentSchema = z.number().int().nullable();

/** Durchschnitt mit der Anzahl der Werte, z. B. `2,3 (7)` (4.4.1). */
const averageSchema = z.object({ value: z.number().nullable(), count: countSchema });
export type Average = z.infer<typeof averageSchema>;

const averagesShape = {
  grade: averageSchema,
  fairness: averageSchema,
  attributes: z.record(attributeSchema, averageSchema),
};

const teamBalanceSchema = z.object({
  matches: countSchema,
  wins: countSchema,
  draws: countSchema,
  losses: countSchema,
  withoutResult: countSchema,
  goalsFor: countSchema,
  goalsAgainst: countSchema,
  goalDifference: countSchema,
  grade: averageSchema,
});

const trainingBalanceSchema = z.object({
  units: countSchema,
  totalHours: z.number(),
  participationPercent: percentSchema,
  averageParticipants: z.number().nullable(),
  averageUnexcused: z.number().nullable(),
  grade: averageSchema,
  /** Anzahl Trainings je Schwerpunkt. */
  focus: z.record(focusAreaSchema, countSchema),
  /** Ein Eintrag je Training, nach Datum, für die Verlaufsdiagramme. */
  timeline: z.array(
    z.object({
      trainingId: appointmentIdSchema,
      date: z.string(),
      participationPercent: percentSchema,
      grade: averageSchema,
    }),
  ),
});

const playerStatisticsShape = {
  match: z.object({
    appearances: countSchema,
    starts: countSchema,
    goals: countSchema,
    assists: countSchema,
    saves: countSchema,
    yellow: countSchema,
    yellowRed: countSchema,
    red: countSchema,
    ...averagesShape,
  }),
  training: z.object({
    present: countSchema,
    late: countSchema,
    excused: countSchema,
    unexcused: countSchema,
    participationPercent: percentSchema,
    ...averagesShape,
  }),
  /** Termine mit erfasster Bewertung, nach Datum, für Notenverlauf und Terminliste (4.4.6). */
  appointments: z.array(
    z.discriminatedUnion('type', [
      z.object({
        type: z.literal('match'),
        appointmentId: appointmentIdSchema,
        date: z.string(),
        opponent: z.string().nullable(),
        participation: participationSchema,
        grade: z.number().nullable(),
      }),
      z.object({
        type: z.literal('training'),
        appointmentId: appointmentIdSchema,
        date: z.string(),
        topic: z.string().nullable(),
        attendance: attendanceSchema,
        grade: z.number().nullable(),
      }),
    ]),
  ),
};
export type PlayerStatistics = { playerId: PlayerId } & z.infer<z.ZodObject<typeof playerStatisticsShape>>;

export type Statistics = {
  teamBalance: z.infer<typeof teamBalanceSchema>;
  trainingBalance: z.infer<typeof trainingBalanceSchema>;
  players: PlayerStatistics[];
};

/** Antwort der Auswertung: Kennzahlen je Spieler mit seinen Profildaten. */
export const statisticsResponseSchema = z.object({
  teamBalance: teamBalanceSchema,
  trainingBalance: trainingBalanceSchema,
  players: z.array(squadPlayerSchema.extend(playerStatisticsShape)),
});
export type StatisticsResponse = z.infer<typeof statisticsResponseSchema>;
