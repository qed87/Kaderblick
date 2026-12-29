import type { z } from 'zod';
import type {
  matchDetailSchema,
  matchRatingSchema,
  matchSummarySchema,
  trainingDetailSchema,
  trainingRatingSchema,
  trainingSummarySchema,
} from '@backend/appointments.ts';
import type { Theme } from '@backend/fieldValues.ts';
import type { playerSchema, squadPlayerSchema } from '@backend/squadPlayer.ts';

// Die Typen stammen aus den Zod-Schemas des Backends und werden nur als Typen importiert: Nichts
// davon landet im Bundle, und eine Änderung an der API fällt hier bei der Typprüfung auf.

export type {
  MatchChange,
  MatchRatingChange,
  NewMatch,
  NewTraining,
  TrainingChange,
  TrainingRatingChange,
} from '@backend/appointments.ts';
export type {
  Attendance,
  Attribute,
  Card,
  Competition,
  FocusArea,
  Participation,
  Position,
  StrongFoot,
  Theme,
  Venue,
} from '@backend/fieldValues.ts';
export type { PlayerProfile } from '@backend/playerProfile.ts';
export type { Average, StatisticsResponse } from '@backend/statistics.ts';

export type Player = z.infer<typeof playerSchema>;
export type SquadPlayer = z.infer<typeof squadPlayerSchema>;
export type MatchSummary = z.infer<typeof matchSummarySchema>;
export type TrainingSummary = z.infer<typeof trainingSummarySchema>;
export type MatchDetail = z.infer<typeof matchDetailSchema>;
export type TrainingDetail = z.infer<typeof trainingDetailSchema>;
export type MatchRating = z.infer<typeof matchRatingSchema>;
export type TrainingRating = z.infer<typeof trainingRatingSchema>;

// Diese Schemas liegen im Backend in den Routen bzw. im Repository, nicht unter `schemas/`.

export type Settings = { activeTeamId: number | null; trainingDuration: number; theme: Theme };
export type Trainer = { name: string; email: string };
export type TeamListEntry = { teamId: number; name: string; season: string; tier: string | null; hasCrest: boolean };
export type TeamDetail = TeamListEntry & {
  coaches: string | null;
  playerCount: number;
  matchCount: number;
  trainingCount: number;
};
export type FoundPlayer = Player & { teams: { teamId: number; name: string; season: string }[] };
