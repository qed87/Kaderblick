Feature: Managing matches
  Trainers list the matches of a team, create new matches and read a single match.
  The match id is assigned by the backend. Only matches of teams that have not been
  deleted are visible.

  Background:
    Given the trainer configuration:
      | trainerId                | name         | accessKey                          |
      | max.muster@example.org   | Max Muster   | max-muster-access-key-0123456789ab |
      | erika.muster@example.org | Erika Muster | erika-muster-access-key-0123456789 |

  Rule: Matches of a team are listed

    Scenario: Listing matches of a team
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       | opponent   | venue | competition |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 | SV Beispiel | home  | league      |
        | 22222222-2222-4222-8222-222222222222 | 2026-08-22 |             | away  |             |
      And "max.muster@example.org" is logged in
      When the trainer lists the matches of team 1
      Then the response status is 200
      And the matches are:
        | appointmentId                        | date       | opponent    | venue | competition |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 | SV Beispiel | home  | league      |
        | 22222222-2222-4222-8222-222222222222 | 2026-08-22 |             | away  |             |

    Scenario: Unknown and deleted teams have no match list
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer lists the matches of team <teamId>
      Then the response is an error "<error>" with status 404

      Examples:
        | teamId | error        |
        | 2      | TeamDeleted  |
        | 9      | TeamNotFound |

  Rule: A new match is created

    Scenario: Creating a match
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer creates a match for team 1:
        | date       | matchday | opponent   | venue | competition |
        | 2026-08-29 | 1        | SV Beispiel | home  | league      |
      Then the response status is 201
      And the response has a matchId and the location starts with "/api/v1/teams/1/matches/"

    Scenario: Creating a match with only the date
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer creates a match for team 1:
        | date       |
        | 2026-09-05 |
      Then the response status is 201

  Rule: A single match is read

    Scenario: Reading a match
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       | opponent   | venue | competition |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 | SV Beispiel | home  | league      |
      And "max.muster@example.org" is logged in
      When the trainer reads the match 11111111-1111-4111-8111-111111111111 of team 1
      Then the response status is 200
      And the match is:
        | appointmentId                        | date       | opponent    | venue | competition |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 | SV Beispiel | home  | league      |

    Scenario: An unknown match cannot be read
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer reads the match 99999999-9999-4999-8999-999999999999 of team 1
      Then the response is an error "AppointmentNotFound" with status 404

  Rule: Matches require a session

    Scenario: Matches require a session
      When the visitor lists the matches of team 1
      Then the response is an error "Unauthenticated" with status 401


  Rule: A match is changed one field at a time

    Scenario Outline: Changing one field
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       | matchday | opponent   | venue | competition |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 | 1        | SV Beispiel | home  | league      |
      And "max.muster@example.org" is logged in
      When the trainer changes the field "<field>" of match 11111111-1111-4111-8111-111111111111 of team 1 from <previous> to <value>
      Then the response status is 200
      And the match is:
        | date   | matchday | opponent | venue | competition |
        | <date> | <day>    | <opp>    | <ven> | <comp>      |

      Examples:
        | field       | previous     | value        | date       | day | opp         | ven  | comp   |
        | date        | "2026-08-15" | "2026-08-22" | 2026-08-22 | 1   | SV Beispiel | home | league |
        | matchday    | 1            | 2            | 2026-08-15 | 2   | SV Beispiel | home | league |
        | opponent    | "SV Beispiel"| "SV Anderer" | 2026-08-15 | 1   | SV Anderer  | home | league |
        | venue       | "home"       | "away"       | 2026-08-15 | 1   | SV Beispiel | away | league |
        | competition | "league"     | "cup"        | 2026-08-15 | 1   | SV Beispiel | home | cup    |

    Scenario: Clearing an optional field
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       | opponent   |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 | SV Beispiel |
      And "max.muster@example.org" is logged in
      When the trainer changes the field "opponent" of match 11111111-1111-4111-8111-111111111111 of team 1 from "SV Beispiel" to null
      Then the response status is 200
      And the match is:
        | opponent |
        |          |

  Rule: A match is deleted

    Scenario: Deleting a match
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 |
        | 22222222-2222-4222-8222-222222222222 | 2026-08-22 |
      And "max.muster@example.org" is logged in
      When the trainer deletes the match 11111111-1111-4111-8111-111111111111 of team 1
      Then the response status is 204
      When the trainer lists the matches of team 1
      Then the matches are:
        | appointmentId                        | date       |
        | 22222222-2222-4222-8222-222222222222 | 2026-08-22 |

    Scenario: An unknown match cannot be deleted
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer deletes the match 99999999-9999-4999-8999-999999999999 of team 1
      Then the response is an error "AppointmentNotFound" with status 404


  Rule: Match ratings are read and changed

    Scenario: Reading the ratings of a match
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 |
      And "max.muster@example.org" is logged in
      When the trainer lists the ratings of match 11111111-1111-4111-8111-111111111111 of team 1
      Then the response status is 200
      And the ratings are an empty list

    Scenario: Changing the participation of a player
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 |
      And "max.muster@example.org" is logged in
      When the trainer changes the field "participation" of player 33333333-3333-4333-8333-333333333333 in match 11111111-1111-4111-8111-111111111111 of team 1 from null to "starting"
      Then the response status is 200


    Scenario: Recording goals for a player
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the matches:
        | matchId                              | date       |
        | 11111111-1111-4111-8111-111111111111 | 2026-08-15 |
      And "max.muster@example.org" is logged in
      When the trainer changes the field "goals" of player 33333333-3333-4333-8333-333333333333 in match 11111111-1111-4111-8111-111111111111 of team 1 from 0 to 2
      Then the response status is 200
