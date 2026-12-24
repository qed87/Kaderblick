import { ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { Team } from '../domain/team.ts';
import { emptyMatchRating, type MatchDetail, type MatchRatingView, type MatchSummary, type TeamReadModel } from '../projections/teamReadModel.ts';
import type { Revision } from '../repositories/teamRepository.ts';
import type { MatchChange, MatchRatingChange, NewMatch } from '../schemas/appointments.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import { AppointmentService, type AppointmentServiceError, type AppointmentWritten } from './appointmentService.ts';

const CARDS = { 'cards.yellow': 'yellow', 'cards.yellowRed': 'yellowRed', 'cards.red': 'red' } as const;

/** Spieltage und Spielbewertungen (4.3.1, 4.3.3, 6.2.4). */
export class MatchService extends AppointmentService<MatchSummary, MatchRatingView> {
  protected ensureKind(team: Team, matchId: AppointmentId): Result<void, DomainError> {
    return team.ensureMatch(matchId);
  }

  protected findDetail(team: TeamReadModel, matchId: AppointmentId): MatchDetail | undefined {
    return team.matchDetail(matchId);
  }

  protected emptyRating(playerId: PlayerId): MatchRatingView {
    return emptyMatchRating(playerId);
  }

  protected isRecorded(rating: MatchRatingView): boolean {
    return rating.participation !== null;
  }

  /** Spieltage eines nicht gelöschten Teams, neueste zuerst. */
  list(teamId: TeamId): Result<{ matches: MatchSummary[]; revision: Revision }, AppointmentServiceError> {
    return this.activeTeam(teamId).map(({ team, revision }) => ({
      matches: team.appointments().filter((appointment) => appointment.type === 'match').reverse(),
      revision,
    }));
  }

  schedule(
    teamId: TeamId,
    input: NewMatch,
  ): Promise<Result<{ appointmentId: AppointmentId; written: AppointmentWritten }, AppointmentServiceError>> {
    const { date, matchday, opponent, venue, competition, result, notes } = input;
    return this.create(teamId, notes, (team, matchId) =>
      team
        .scheduleMatch({ matchId, date, matchday, opponent, venue, competition })
        .andThen(() => (result === null ? ok(undefined) : team.recordResult(matchId, result.goalsFor, result.goalsAgainst))),
    );
  }

  async change(
    teamId: TeamId,
    matchId: AppointmentId,
    change: MatchChange,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    if (change.field === 'notes') return this.changeNotes(teamId, matchId, change);
    return this.edit(teamId, matchId, (team) => {
      switch (change.field) {
        case 'date':
          return team.rescheduleAppointment(matchId, change.value, change.previous);
        case 'matchday':
          return change.value === null
            ? team.removeMatchday(matchId, change.previous)
            : team.changeMatchday(matchId, change.value, change.previous);
        case 'opponent':
          return change.value === null
            ? team.removeOpponent(matchId, change.previous)
            : team.changeOpponent(matchId, change.value, change.previous);
        case 'venue':
          return change.value === null
            ? team.removeVenue(matchId, change.previous)
            : team.changeVenue(matchId, change.value, change.previous);
        case 'competition':
          return change.value === null
            ? team.removeCompetition(matchId, change.previous)
            : team.changeCompetition(matchId, change.value, change.previous);
        case 'result':
          return change.value === null
            ? team.clearResult(matchId, change.previous)
            : team.recordResult(matchId, change.value.goalsFor, change.value.goalsAgainst, change.previous);
      }
    });
  }

  async changeRating(
    teamId: TeamId,
    matchId: AppointmentId,
    playerId: PlayerId,
    change: MatchRatingChange,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    if (change.field === 'comment') return this.changeComment(teamId, matchId, playerId, change);
    return this.edit(teamId, matchId, (team) => {
      switch (change.field) {
        case 'participation':
          return team.recordParticipation(matchId, playerId, change.value, change.previous);
        case 'goals':
          return team.recordGoals(matchId, playerId, change.value, change.previous);
        case 'assists':
          return team.recordAssists(matchId, playerId, change.value, change.previous);
        case 'saves':
          return team.recordSaves(matchId, playerId, change.value, change.previous);
        case 'cards.yellow':
        case 'cards.yellowRed':
        case 'cards.red':
          return change.value
            ? team.showCard(matchId, playerId, CARDS[change.field], change.previous)
            : team.withdrawCard(matchId, playerId, CARDS[change.field], change.previous);
        default:
          return this.changePerformance(team, matchId, playerId, change);
      }
    });
  }

  /** „Alle Startelf“ für alle aktiven Kaderspieler ohne erfassten Einsatz. */
  markAllStarting(
    teamId: TeamId,
    matchId: AppointmentId,
  ): Promise<Result<{ marked: number; written: AppointmentWritten }, AppointmentServiceError>> {
    return this.mark(teamId, matchId, (team) => team.markAllStarting(matchId));
  }
}
