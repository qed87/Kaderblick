import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import type { Result } from 'neverthrow';
import { z } from 'zod';
import type { DomainError } from '../../src/domain/errors.ts';
import { type TeamEvent, teamEventSchema } from '../../src/domain/events.ts';
import type { Team } from '../../src/domain/team.ts';
import {
  attendanceSchema,
  attributeSchema,
  cardSchema,
  competitionSchema,
  focusSchema,
  participationSchema,
  positionSchema,
  venueSchema,
} from '../../src/schemas/fieldValues.ts';
import type { AppointmentId, PlayerId } from '../../src/schemas/ids.ts';
import type { KaderblickWorld } from '../support/world.ts';

// Felder heißen wie in der API (6.1.3), Werte stehen als JSON; `null` heißt „kein Wert“.

const resultSchema = z.object({ goalsFor: z.number(), goalsAgainst: z.number() });

/** Ein Wert aus dem Szenario, als JSON gelesen. */
function json(text: string): unknown {
  return JSON.parse(text);
}

/** Ohne Wert `null`, sonst der Wert nach seinem Schema. */
function nullable<T>(schema: z.ZodType<T>, value: unknown): T | null {
  return value === null ? null : schema.parse(value);
}

function event(type: string, data: Record<string, unknown>): TeamEvent {
  return teamEventSchema.parse({ type, data });
}

/** Teilt `attributes.duels` bzw. `cards.yellow` in Feld und Schlüssel. */
function splitField(field: string): [string, string | undefined] {
  const [group, key] = field.split('.');
  return [group ?? field, key];
}

type Edit = (team: Team, value: unknown, previous: unknown) => Result<void, DomainError>;

// Team

function teamEvent(field: string, value: unknown): TeamEvent {
  switch (field) {
    case 'name':
      return event('TeamRenamed', { name: value });
    case 'season':
      return event('SeasonChanged', { season: value });
    case 'tier':
      return event('TierChanged', { tier: value });
    default:
      throw new Error(`Unbekanntes Teamfeld: ${field}`);
  }
}

const teamEdits: Record<string, Edit> = {
  name: (team, value, previous) => team.rename(z.string().parse(value), z.string().parse(previous)),
  season: (team, value, previous) => team.changeSeason(z.string().parse(value), z.string().parse(previous)),
  tier: (team, value, previous) => team.changeTier(nullable(z.string(), value), nullable(z.string(), previous)),
};

Given(/^the team field "([^"]+)" has been changed to (.+)$/, function (this: KaderblickWorld, field: string, value: string) {
  this.team.given(teamEvent(field, json(value)));
});

When(
  /^the team field "([^"]+)" is changed to (.+) after seeing (.+)$/,
  function (this: KaderblickWorld, field: string, value: string, previous: string) {
    const edit = teamEdits[field];
    if (!edit) throw new Error(`Unbekanntes Teamfeld: ${field}`);
    this.team.act((team) => edit(team, json(value), json(previous)));
  },
);

// Kader

function squadEvent(playerId: PlayerId, field: string, value: unknown): TeamEvent {
  switch (field) {
    case 'shirtNumber':
      return value === null
        ? event('ShirtNumberRemoved', { playerId })
        : event('ShirtNumberAssigned', { playerId, number: value });
    case 'position':
      return value === null
        ? event('PositionRemoved', { playerId })
        : event('PositionChanged', { playerId, position: value });
    case 'active':
      return value === true ? event('PlayerReactivated', { playerId }) : event('PlayerDeactivated', { playerId });
    default:
      throw new Error(`Unbekanntes Kaderfeld: ${field}`);
  }
}

function squadEdit(team: Team, playerId: PlayerId, field: string, value: unknown, previous: unknown) {
  switch (field) {
    case 'shirtNumber': {
      const seen = nullable(z.number(), previous);
      return value === null
        ? team.removeShirtNumber(playerId, seen)
        : team.assignShirtNumber(playerId, z.number().parse(value), seen);
    }
    case 'position': {
      const seen = nullable(positionSchema, previous);
      return value === null
        ? team.removePosition(playerId, seen)
        : team.changePosition(playerId, positionSchema.parse(value), seen);
    }
    case 'active': {
      const seen = z.boolean().parse(previous);
      return value === true ? team.reactivatePlayer(playerId, seen) : team.deactivatePlayer(playerId, seen);
    }
    default:
      throw new Error(`Unbekanntes Kaderfeld: ${field}`);
  }
}

Given(
  /^the squad field "([^"]+)" of "([^"]+)" has been changed to (.+)$/,
  function (this: KaderblickWorld, field: string, player: string, value: string) {
    this.team.given(squadEvent(this.team.playerId(player), field, json(value)));
  },
);

When(
  /^the squad field "([^"]+)" of "([^"]+)" is changed to (.+) after seeing (.+)$/,
  function (this: KaderblickWorld, field: string, player: string, value: string, previous: string) {
    const playerId = this.team.playerId(player);
    this.team.act((team) => squadEdit(team, playerId, field, json(value), json(previous)));
  },
);

// Termine

function appointmentEvent(appointmentId: AppointmentId, field: string, value: unknown): TeamEvent {
  switch (field) {
    case 'date':
      return event('AppointmentRescheduled', { appointmentId, date: value });
    case 'matchday':
      return value === null
        ? event('MatchdayRemoved', { appointmentId })
        : event('MatchdayChanged', { appointmentId, matchday: value });
    case 'opponent':
      return value === null
        ? event('OpponentRemoved', { appointmentId })
        : event('OpponentChanged', { appointmentId, opponent: value });
    case 'venue':
      return value === null
        ? event('VenueRemoved', { appointmentId })
        : event('VenueChanged', { appointmentId, venue: value });
    case 'competition':
      return value === null
        ? event('CompetitionRemoved', { appointmentId })
        : event('CompetitionChanged', { appointmentId, competition: value });
    case 'result':
      return value === null
        ? event('MatchResultCleared', { appointmentId })
        : event('MatchResultRecorded', { appointmentId, ...resultSchema.parse(value) });
    case 'duration':
      return event('TrainingDurationChanged', { appointmentId, minutes: value });
    case 'topic':
      return event('TrainingTopicChanged', { appointmentId, topic: value });
    case 'focus':
      return event('TrainingFocusChanged', { appointmentId, focus: value });
    default:
      throw new Error(`Unbekanntes Terminfeld: ${field}`);
  }
}

function appointmentEdit(team: Team, id: AppointmentId, field: string, value: unknown, previous: unknown) {
  switch (field) {
    case 'date':
      return team.rescheduleAppointment(id, z.string().parse(value), z.string().parse(previous));
    case 'matchday': {
      const seen = nullable(z.number(), previous);
      return value === null ? team.removeMatchday(id, seen) : team.changeMatchday(id, z.number().parse(value), seen);
    }
    case 'opponent': {
      const seen = nullable(z.string(), previous);
      return value === null ? team.removeOpponent(id, seen) : team.changeOpponent(id, z.string().parse(value), seen);
    }
    case 'venue': {
      const seen = nullable(venueSchema, previous);
      return value === null ? team.removeVenue(id, seen) : team.changeVenue(id, venueSchema.parse(value), seen);
    }
    case 'competition': {
      const seen = nullable(competitionSchema, previous);
      return value === null
        ? team.removeCompetition(id, seen)
        : team.changeCompetition(id, competitionSchema.parse(value), seen);
    }
    case 'result': {
      const seen = nullable(resultSchema, previous);
      if (value === null) return team.clearResult(id, seen);
      const { goalsFor, goalsAgainst } = resultSchema.parse(value);
      return team.recordResult(id, goalsFor, goalsAgainst, seen);
    }
    case 'duration':
      return team.changeTrainingDuration(id, z.number().parse(value), z.number().parse(previous));
    case 'topic':
      return team.changeTrainingTopic(id, nullable(z.string(), value), nullable(z.string(), previous));
    case 'focus':
      return team.changeTrainingFocus(id, focusSchema.parse(value), focusSchema.parse(previous));
    default:
      throw new Error(`Unbekanntes Terminfeld: ${field}`);
  }
}

Given(
  /^the field "([^"]+)" of "([^"]+)" has been changed to (.+)$/,
  function (this: KaderblickWorld, field: string, appointment: string, value: string) {
    this.team.given(appointmentEvent(this.team.appointmentId(appointment), field, json(value)));
  },
);

When(
  /^the field "([^"]+)" of "([^"]+)" is changed to (.+) after seeing (.+)$/,
  function (this: KaderblickWorld, field: string, appointment: string, value: string, previous: string) {
    const appointmentId = this.team.appointmentId(appointment);
    this.team.act((team) => appointmentEdit(team, appointmentId, field, json(value), json(previous)));
  },
);

// Bewertungen

function ratingEvent(appointmentId: AppointmentId, playerId: PlayerId, field: string, value: unknown): TeamEvent {
  const ids = { appointmentId, playerId };
  const [group, key] = splitField(field);
  switch (group) {
    case 'participation':
      return event('ParticipationRecorded', { ...ids, participation: value });
    case 'attendance':
      return event('AttendanceRecorded', { ...ids, attendance: value });
    case 'grade':
      return event('PerformanceGraded', { ...ids, grade: value });
    case 'fairness':
      return event('FairnessGraded', { ...ids, grade: value });
    case 'attributes':
      return event('AttributeRated', { ...ids, attribute: key, stars: value });
    case 'goals':
      return event('GoalsRecorded', { ...ids, count: value });
    case 'assists':
      return event('AssistsRecorded', { ...ids, count: value });
    case 'saves':
      return event('SavesRecorded', { ...ids, count: value });
    case 'cards':
      return event(value === true ? 'CardShown' : 'CardWithdrawn', { ...ids, card: key });
    default:
      throw new Error(`Unbekanntes Bewertungsfeld: ${field}`);
  }
}

function ratingEdit(
  team: Team,
  appointmentId: AppointmentId,
  playerId: PlayerId,
  field: string,
  value: unknown,
  previous: unknown,
) {
  const [group, key] = splitField(field);
  switch (group) {
    case 'participation':
      return team.recordParticipation(
        appointmentId,
        playerId,
        participationSchema.parse(value),
        nullable(participationSchema, previous),
      );
    case 'attendance':
      return team.recordAttendance(
        appointmentId,
        playerId,
        attendanceSchema.parse(value),
        nullable(attendanceSchema, previous),
      );
    case 'grade': {
      const seen = nullable(z.number(), previous);
      return value === null
        ? team.withdrawPerformanceGrade(appointmentId, playerId, seen)
        : team.gradePerformance(appointmentId, playerId, z.number().parse(value), seen);
    }
    case 'fairness': {
      const seen = nullable(z.number(), previous);
      return value === null
        ? team.withdrawFairnessGrade(appointmentId, playerId, seen)
        : team.gradeFairness(appointmentId, playerId, z.number().parse(value), seen);
    }
    case 'attributes': {
      const attribute = attributeSchema.parse(key);
      const seen = nullable(z.number(), previous);
      return value === null
        ? team.withdrawAttribute(appointmentId, playerId, attribute, seen)
        : team.rateAttribute(appointmentId, playerId, attribute, z.number().parse(value), seen);
    }
    case 'goals':
      return team.recordGoals(appointmentId, playerId, z.number().parse(value), z.number().parse(previous));
    case 'assists':
      return team.recordAssists(appointmentId, playerId, z.number().parse(value), z.number().parse(previous));
    case 'saves':
      return team.recordSaves(appointmentId, playerId, z.number().parse(value), z.number().parse(previous));
    case 'cards': {
      const card = cardSchema.parse(key);
      const seen = z.boolean().parse(previous);
      return value === true
        ? team.showCard(appointmentId, playerId, card, seen)
        : team.withdrawCard(appointmentId, playerId, card, seen);
    }
    default:
      throw new Error(`Unbekanntes Bewertungsfeld: ${field}`);
  }
}

Given(
  /^the rating field "([^"]+)" of "([^"]+)" in "([^"]+)" has been changed to (.+)$/,
  function (this: KaderblickWorld, field: string, player: string, appointment: string, value: string) {
    const appointmentId = this.team.appointmentId(appointment);
    this.team.given(ratingEvent(appointmentId, this.team.playerId(player), field, json(value)));
  },
);

When(
  /^the rating field "([^"]+)" of "([^"]+)" in "([^"]+)" is changed to (.+) after seeing (.+)$/,
  function (this: KaderblickWorld, field: string, player: string, appointment: string, value: string, previous: string) {
    const appointmentId = this.team.appointmentId(appointment);
    const playerId = this.team.playerId(player);
    this.team.act((team) => ratingEdit(team, appointmentId, playerId, field, json(value), json(previous)));
  },
);

// Ergebnis

Then(
  /^it is rejected with an edit conflict on "([^"]+)" showing (.+)$/,
  function (this: KaderblickWorld, field: string, currentValue: string) {
    this.team.result.match(
      () => assert.fail('Erwartet: EditConflict, aber die Methode war erfolgreich.'),
      (error) => {
        assert.deepEqual(error, { type: 'EditConflict', field, currentValue: json(currentValue) });
      },
    );
    assert.deepEqual(this.team.recorded, []);
  },
);
