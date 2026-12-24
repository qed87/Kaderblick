Feature: Team statistics
  The statistics endpoint calculates team balance, training balance and a player
  table from the appointments and ratings of a team. Only ratings that count are
  included. An optional period filter restricts the appointments.

  Background:
    Given the trainer configuration:
      | trainerId                | name         | accessKey                          |
      | max.muster@example.org   | Max Muster   | max-muster-access-key-0123456789ab |

  Rule: Team balance

    Scenario: Matches, results and average grade
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       | goalsFor | goalsAgainst |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 | 3        | 1            |
        | 22222222-2222-4222-8222-222222222222 | 2026-08-22 | 1        | 1            |
        | 33333333-3333-4333-8333-333333333333 | 2026-08-29 |          |              |
      And "max.muster@example.org" is logged in
      When the trainer requests the statistics of team 1
      Then the response status is 200
      And the team balance is:
        | matches | wins | draws | losses | withoutResult | goalsFor | goalsAgainst | goalDifference |
        | 3       | 1    | 1     | 0      | 1             | 4        | 2            | 2              |

  Rule: Period filter

    Scenario: Only matches inside the period are counted
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 |
        | 22222222-2222-4222-8222-222222222222 | 2026-09-15 |
      And "max.muster@example.org" is logged in
      When the trainer requests the statistics of team 1 from 2026-09-01 to 2026-09-30
      Then the response status is 200
      And the team balance matches is 1

  Rule: Participation in trainings

    Scenario: Missed trainings lower the participation of a player
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the squad "Anna"
      And team 1 has the training "One" on 2026-09-01
      And team 1 has the training "Two" on 2026-09-02
      And team 1 has the training "Three" on 2026-09-03
      And "max.muster@example.org" is logged in
      And the trainer has recorded the attendance of "Anna" in the training "One" as "present"
      And the trainer has recorded the attendance of "Anna" in the training "Two" as "excused"
      And the trainer has recorded the attendance of "Anna" in the training "Three" as "unexcused"
      When the trainer requests the statistics of team 1
      Then the participation of "Anna" is 33 percent

  Rule: Unknown teams

    Scenario: An unknown team has no statistics
      Given "max.muster@example.org" is logged in
      When the trainer requests the statistics of team 9
      Then the response is an error "TeamNotFound" with status 404
