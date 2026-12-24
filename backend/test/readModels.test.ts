import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Result } from 'neverthrow';
import type { DomainError } from '../src/domain/errors.ts';
import { Team } from '../src/domain/team.ts';
import { ReadModels } from '../src/projections/readModels.ts';
import type { TeamReadModel } from '../src/projections/teamReadModel.ts';
import type { TeamId } from '../src/schemas/ids.ts';

const ANNA = '5b0c3c1e-6f3a-4d7e-9b1a-2f4e8c9d0a11';
const BEN = '7d2e4f60-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const MATCH = '0f9e8d7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f';
const CUP = '2b3c4d5e-6f70-4a1b-8c2d-3e4f5a6b7c8d';
const TRAINING = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';

const MONDAY = new Date('2026-09-07T10:00:00Z');

/**
 * Erzeugt Events über die Geschäftsmethoden des Teams, damit die Read-Models genau die Events
 * sehen, die auch im Betrieb entstehen, und spielt sie mit fortlaufender Revision ein.
 */
class Scenario {
  readonly models = new ReadModels();
  readonly #teams = new Map<TeamId, Team>();
  readonly #applied = new Map<TeamId, number>();

  create(teamId: TeamId, name = 'U19', season = '2026_27', at = MONDAY): this {
    this.#teams.set(teamId, Team.create({ teamId, name, season, tier: null })._unsafeUnwrap());
    return this.#flush(teamId, at);
  }

  change(teamId: TeamId, action: (team: Team) => Result<void, DomainError>, at = MONDAY): this {
    const team = this.#teams.get(teamId);
    assert.ok(team);
    action(team)._unsafeUnwrap();
    return this.#flush(teamId, at);
  }

  team(teamId: TeamId): TeamReadModel {
    const team = this.models.activeTeam(teamId);
    assert.ok(team);
    return team;
  }

  #flush(teamId: TeamId, recordedAt: Date): this {
    const events = this.#teams.get(teamId)?.pendingEvents ?? [];
    const applied = this.#applied.get(teamId) ?? 0;
    events.slice(applied).forEach((event, index) => {
      this.models.apply({ teamId, revision: BigInt(applied + index), recordedAt, event });
    });
    this.#applied.set(teamId, events.length);
    return this;
  }
}

let scenario: Scenario;

beforeEach(() => {
  scenario = new Scenario();
});

describe('Team-Übersicht', () => {
  it('führt Teamdaten und zählt Spieler und bestehende Termine', () => {
    scenario
      .create(7)
      .change(7, (team) => team.rename('U19 II'))
      .change(7, (team) => team.changeTier('Kreisliga'))
      .change(7, (team) => team.uploadCrest())
      .change(7, (team) => team.addPlayer({ playerId: ANNA }))
      .change(7, (team) => team.addPlayer({ playerId: BEN }))
      .change(7, (team) => team.scheduleMatch({ matchId: MATCH, date: '2026-09-12' }))
      .change(7, (team) => team.scheduleMatch({ matchId: CUP, date: '2026-09-19' }))
      .change(7, (team) => team.scheduleTraining({ trainingId: TRAINING, date: '2026-09-09', duration: 90 }))
      .change(7, (team) => team.deleteAppointment(CUP));

    assert.deepEqual(scenario.models.teamSummary(7), {
      teamId: 7,
      name: 'U19 II',
      season: '2026_27',
      tier: 'Kreisliga',
      hasCrest: true,
      playerCount: 2,
      matchCount: 1,
      trainingCount: 1,
      deletedAt: null,
    });
  });

  it('sortiert nach Saison absteigend, dann nach Name, und lässt gelöschte Teams weg', () => {
    scenario
      .create(1, 'U17', '2025_26')
      .create(2, 'U19', '2026_27')
      .create(3, 'U17', '2026_27')
      .create(4, 'Alte Herren', '2026_27')
      .change(4, (team) => team.delete());

    assert.deepEqual(
      scenario.models.activeTeams().map((team) => team.teamId),
      [3, 2, 1],
    );
  });

  it('behält ein gelöschtes Team mit dem Zeitpunkt der Löschung', () => {
    const deletedAt = new Date('2026-10-01T08:00:00Z');
    scenario.create(7).change(7, (team) => team.delete(), deletedAt);

    assert.deepEqual(scenario.models.teamSummary(7)?.deletedAt, deletedAt);
    assert.equal(scenario.models.activeTeam(7), undefined);
  });

  it('findet ein nicht gelöschtes Team mit gleichem Namen und gleicher Saison', () => {
    scenario.create(1, 'U19', '2026_27').create(2, 'U17', '2025_26').change(2, (team) => team.delete());

    assert.equal(scenario.models.hasActiveTeamNamed('U19', '2026_27'), true);
    assert.equal(scenario.models.hasActiveTeamNamed('U19', '2025_26'), false);
    assert.equal(scenario.models.hasActiveTeamNamed('U19', '2026_27', 1), false, 'das Team selbst zählt nicht');
    assert.equal(scenario.models.hasActiveTeamNamed('U17', '2025_26'), false, 'gelöschte Teams zählen nicht');
  });

  it('nennt gelöschte Teams, deren Löschung vor dem Stichtag liegt', () => {
    scenario
      .create(1)
      .change(1, (team) => team.delete(), new Date('2026-08-01T00:00:00Z'))
      .create(2)
      .change(2, (team) => team.delete(), new Date('2026-09-15T00:00:00Z'))
      .create(3);

    assert.deepEqual(scenario.models.teamsDeletedBefore(new Date('2026-09-01T00:00:00Z')), [1]);
  });

  it('merkt sich je Team die zuletzt verarbeitete Revision', () => {
    scenario.create(7).change(7, (team) => team.rename('U19 II'));

    assert.equal(scenario.models.revision(7), 1n);
    assert.equal(scenario.models.revision(8), undefined);
  });

  it('kennt kein Team, das nie angelegt wurde', () => {
    assert.equal(scenario.models.teamSummary(7), undefined);
    assert.equal(scenario.models.activeTeam(7), undefined);
  });
});

describe('Spielerverzeichnis', () => {
  beforeEach(() => {
    scenario
      .create(1)
      .create(2)
      .change(1, (team) => team.addPlayer({ playerId: ANNA }))
      .change(2, (team) => team.addPlayer({ playerId: ANNA }))
      .change(2, (team) => team.addPlayer({ playerId: BEN }));
  });

  it('nennt die Teams eines Spielers', () => {
    assert.deepEqual(scenario.models.teamIdsOf(ANNA), [1, 2]);
    assert.deepEqual(scenario.models.playersWithoutTeam(), []);
  });

  it('nennt die Spieler aller Teams ohne die eines Teams', () => {
    assert.deepEqual(scenario.models.playersInActiveTeams().sort(), [ANNA, BEN].sort());
    assert.deepEqual(scenario.models.playersInActiveTeams(1), [BEN]);
  });

  it('führt einen entfernten Spieler ohne Team', () => {
    scenario.change(2, (team) => team.removePlayer(BEN));

    assert.deepEqual(scenario.models.teamIdsOf(BEN), []);
    assert.deepEqual(scenario.models.playersWithoutTeam(), [BEN]);
  });

  it('zählt den Kader gelöschter Teams nicht mit', () => {
    scenario.change(2, (team) => team.delete());

    assert.deepEqual(scenario.models.teamIdsOf(ANNA), [1]);
    assert.deepEqual(scenario.models.playersWithoutTeam(), [BEN]);
  });
});

describe('Kader', () => {
  it('führt Rückennummer, Position und Aktiv; ein entfernter Spieler fehlt', () => {
    scenario
      .create(7)
      .change(7, (team) => team.addPlayer({ playerId: ANNA, shirtNumber: 9, position: 'ST' }))
      .change(7, (team) => team.addPlayer({ playerId: BEN }))
      .change(7, (team) => team.assignShirtNumber(BEN, 1))
      .change(7, (team) => team.changePosition(BEN, 'TW'))
      .change(7, (team) => team.removeShirtNumber(ANNA))
      .change(7, (team) => team.removePosition(ANNA))
      .change(7, (team) => team.deactivatePlayer(ANNA));

    assert.deepEqual(scenario.team(7).squad(), [
      { playerId: ANNA, shirtNumber: null, position: null, active: false },
      { playerId: BEN, shirtNumber: 1, position: 'TW', active: true },
    ]);

    scenario.change(7, (team) => team.reactivatePlayer(ANNA)).change(7, (team) => team.removePlayer(BEN));
    assert.deepEqual(scenario.team(7).squad(), [{ playerId: ANNA, shirtNumber: null, position: null, active: true }]);
  });
});

describe('Termine', () => {
  beforeEach(() => {
    scenario
      .create(7)
      .change(7, (team) => team.addPlayer({ playerId: ANNA }))
      .change(7, (team) => team.addPlayer({ playerId: BEN }));
  });

  it('führt Spieltage mit Ergebnis und Ausgang, nach Datum sortiert', () => {
    scenario
      .change(7, (team) =>
        team.scheduleMatch({ matchId: MATCH, date: '2026-09-19', matchday: 3, opponent: 'SV Nord', venue: 'home' }),
      )
      .change(7, (team) => team.scheduleMatch({ matchId: CUP, date: '2026-09-12', competition: 'league' }))
      .change(7, (team) => team.changeCompetition(CUP, 'cup'))
      .change(7, (team) => team.recordResult(MATCH, 2, 1))
      .change(7, (team) => team.writeAppointmentNotes(MATCH))
      .change(7, (team) => team.recordParticipation(MATCH, ANNA, 'starting'))
      .change(7, (team) => team.writeRatingComment(MATCH, BEN));

    assert.deepEqual(scenario.team(7).appointments(), [
      {
        type: 'match',
        appointmentId: CUP,
        date: '2026-09-12',
        matchday: null,
        opponent: null,
        venue: null,
        competition: 'cup',
        goalsFor: null,
        goalsAgainst: null,
        outcome: null,
        ratedCount: 0,
        hasNotes: false,
      },
      {
        type: 'match',
        appointmentId: MATCH,
        date: '2026-09-19',
        matchday: 3,
        opponent: 'SV Nord',
        venue: 'home',
        competition: null,
        goalsFor: 2,
        goalsAgainst: 1,
        outcome: 'win',
        // Ein Kommentar allein ist noch keine erfasste Bewertung.
        ratedCount: 1,
        hasNotes: true,
      },
    ]);
  });

  for (const [goalsFor, goalsAgainst, outcome] of [
    [1, 1, 'draw'],
    [0, 3, 'loss'],
  ] as const) {
    it(`leitet aus ${goalsFor}:${goalsAgainst} den Ausgang ${outcome} ab`, () => {
      scenario
        .change(7, (team) => team.scheduleMatch({ matchId: MATCH, date: '2026-09-19' }))
        .change(7, (team) => team.recordResult(MATCH, goalsFor, goalsAgainst));
      const [match] = scenario.team(7).appointments();
      assert.ok(match?.type === 'match');
      assert.equal(match.outcome, outcome);
    });
  }

  it('führt Trainings und lässt gelöschte Termine weg; Verschieben ändert die Reihenfolge', () => {
    scenario
      .change(7, (team) =>
        team.scheduleTraining({
          trainingId: TRAINING,
          date: '2026-09-09',
          duration: 90,
          topic: 'Pressing',
          focus: ['tactics'],
        }),
      )
      .change(7, (team) => team.scheduleMatch({ matchId: MATCH, date: '2026-09-12' }))
      .change(7, (team) => team.scheduleMatch({ matchId: CUP, date: '2026-09-13' }))
      .change(7, (team) => team.deleteAppointment(CUP))
      .change(7, (team) => team.changeTrainingDuration(TRAINING, 75))
      .change(7, (team) => team.changeTrainingTopic(TRAINING, null))
      .change(7, (team) => team.changeTrainingFocus(TRAINING, ['fitness', 'shooting']))
      .change(7, (team) => team.recordAttendance(TRAINING, ANNA, 'excused'))
      .change(7, (team) => team.rescheduleAppointment(TRAINING, '2026-09-14'));

    const appointments = scenario.team(7).appointments();
    assert.deepEqual(
      appointments.map((appointment) => appointment.appointmentId),
      [MATCH, TRAINING],
    );
    assert.deepEqual(appointments[1], {
      type: 'training',
      appointmentId: TRAINING,
      date: '2026-09-14',
      duration: 75,
      topic: null,
      focus: ['fitness', 'shooting'],
      participantCount: 0,
      ratedCount: 1,
      hasNotes: false,
    });
  });
});

describe('Termin-Detail', () => {
  beforeEach(() => {
    scenario
      .create(7)
      .change(7, (team) => team.addPlayer({ playerId: ANNA }))
      .change(7, (team) => team.scheduleMatch({ matchId: MATCH, date: '2026-09-12' }))
      .change(7, (team) => team.scheduleTraining({ trainingId: TRAINING, date: '2026-09-09', duration: 90 }));
  });

  function rateMatch(): void {
    scenario
      .change(7, (team) => team.recordParticipation(MATCH, ANNA, 'substitute'))
      .change(7, (team) => team.gradePerformance(MATCH, ANNA, 2.5))
      .change(7, (team) => team.gradeFairness(MATCH, ANNA, 1))
      .change(7, (team) => team.rateAttribute(MATCH, ANNA, 'duels', 4))
      .change(7, (team) => team.recordGoals(MATCH, ANNA, 2))
      .change(7, (team) => team.recordAssists(MATCH, ANNA, 1))
      .change(7, (team) => team.recordSaves(MATCH, ANNA, 3))
      .change(7, (team) => team.showCard(MATCH, ANNA, 'yellow'))
      .change(7, (team) => team.showCard(MATCH, ANNA, 'red'))
      .change(7, (team) => team.withdrawCard(MATCH, ANNA, 'red'))
      .change(7, (team) => team.writeRatingComment(MATCH, ANNA));
  }

  const noValues = {
    grade: null,
    fairness: null,
    attributes: {},
    goals: 0,
    assists: 0,
    saves: 0,
    cards: [],
  };

  it('führt die Spielbewertung mit allen Werten', () => {
    rateMatch();

    assert.deepEqual(scenario.team(7).appointmentDetail(MATCH)?.ratings, [
      {
        playerId: ANNA,
        participation: 'substitute',
        counts: true,
        grade: 2.5,
        fairness: 1,
        attributes: { duels: 4 },
        goals: 2,
        assists: 1,
        saves: 3,
        cards: ['yellow'],
        hasComment: true,
      },
    ]);
  });

  it('lässt die Leistungswerte verfallen, wenn der Spieler nicht dabei war; der Kommentar bleibt', () => {
    rateMatch();
    scenario.change(7, (team) => team.recordParticipation(MATCH, ANNA, 'absent'));

    assert.deepEqual(scenario.team(7).appointmentDetail(MATCH)?.ratings, [
      { playerId: ANNA, participation: 'absent', counts: false, ...noValues, hasComment: true },
    ]);
  });

  it('setzt die Bewertung zurück; der Kommentar bleibt, erfasst ist sie nicht mehr', () => {
    rateMatch();
    scenario.change(7, (team) => team.resetRating(MATCH, ANNA));

    const detail = scenario.team(7).appointmentDetail(MATCH);
    assert.ok(detail);
    assert.deepEqual(detail.ratings, [
      { playerId: ANNA, participation: null, counts: false, ...noValues, hasComment: true },
    ]);
    assert.equal(detail.appointment.ratedCount, 0);
  });

  it('lässt die Bewertungen eines entfernten Spielers verfallen; erneut hinzugefügt beginnt er leer', () => {
    rateMatch();
    scenario
      .change(7, (team) => team.removePlayer(ANNA))
      .change(7, (team) => team.addPlayer({ playerId: ANNA }));

    assert.deepEqual(scenario.team(7).appointmentDetail(MATCH)?.ratings, []);
  });

  it('führt die Trainingsbewertung; bei Entschuldigt verfallen die Leistungswerte', () => {
    scenario
      .change(7, (team) => team.recordAttendance(TRAINING, ANNA, 'late'))
      .change(7, (team) => team.gradePerformance(TRAINING, ANNA, 3))
      .change(7, (team) => team.rateAttribute(TRAINING, ANNA, 'effort', 5));

    assert.deepEqual(scenario.team(7).appointmentDetail(TRAINING)?.ratings, [
      {
        playerId: ANNA,
        attendance: 'late',
        counts: true,
        grade: 3,
        fairness: null,
        attributes: { effort: 5 },
        hasComment: false,
      },
    ]);

    scenario.change(7, (team) => team.recordAttendance(TRAINING, ANNA, 'excused'));
    assert.deepEqual(scenario.team(7).appointmentDetail(TRAINING)?.ratings, [
      { playerId: ANNA, attendance: 'excused', counts: false, grade: null, fairness: null, attributes: {}, hasComment: false },
    ]);
  });

  it('kennt keinen gelöschten oder unbekannten Termin', () => {
    scenario.change(7, (team) => team.deleteAppointment(MATCH));

    assert.equal(scenario.team(7).appointmentDetail(MATCH), undefined);
    assert.equal(scenario.team(7).appointmentDetail(CUP), undefined);
  });

  it('liefert Kopien, die das Read-Model nicht verändern', () => {
    rateMatch();
    const detail = scenario.team(7).appointmentDetail(MATCH);
    assert.ok(detail?.appointment.type === 'match');
    const [rating] = detail.ratings;
    assert.ok(rating && 'cards' in rating);
    // Der Typ verbietet es; geprüft wird, dass es trotzdem eine Kopie ist.
    (rating.cards as string[]).push('red');
    rating.attributes.duels = 1;
    const [player] = scenario.team(7).squad();
    assert.ok(player);
    player.active = false;

    const again = scenario.team(7).appointmentDetail(MATCH)?.ratings[0];
    assert.ok(again && 'cards' in again);
    assert.deepEqual(again.cards, ['yellow']);
    assert.deepEqual(again.attributes, { duels: 4 });
    assert.equal(scenario.team(7).squad()[0]?.active, true);
  });
});
