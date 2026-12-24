Feature: Managing the squad
  Trainers see the squad of a team with the players' profiles, and they can add
  an existing player to the squad. Personal data of a player lives in files, not
  in events. A missing profile is shown as a deleted player.

  Background:
    Given the trainer configuration:
      | trainerId                | name         | accessKey                          |
      | max.muster@example.org   | Max Muster   | max-muster-access-key-0123456789ab |
      | erika.muster@example.org | Erika Muster | erika-muster-access-key-0123456789 |

  Rule: The squad lists the players of a team with their profiles

    Scenario: Listing the squad
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the players:
        | playerId                             | firstName | lastName | birthDate  | strongFoot | shirtNumber | position | active |
        | 11111111-1111-4111-8111-111111111111 | Max       | Muster   | 2010-03-15 | right      | 10          | ST       | true   |
        | 22222222-2222-4222-8222-222222222222 | Erika     | Beispiel | 2009-07-22 | left       |             | AB       | false  |
      And "max.muster@example.org" is logged in
      When the trainer lists the squad of team 1
      Then the response status is 200
      And the squad is:
        | playerId                             | firstName | lastName | birthDate  | strongFoot | shirtNumber | position | active | hasPhoto |
        | 11111111-1111-4111-8111-111111111111 | Max       | Muster   | 2010-03-15 | right      | 10          | ST       | true   | false    |
        | 22222222-2222-4222-8222-222222222222 | Erika     | Beispiel | 2009-07-22 | left       |             | AB       | false  | false    |

    Scenario: A player without a profile is shown as deleted
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the player "33333333-3333-4333-8333-333333333333" without a profile
      And "max.muster@example.org" is logged in
      When the trainer lists the squad of team 1
      Then the squad contains the deleted player "33333333-3333-4333-8333-333333333333"

    Scenario: An unchanged squad is not sent again
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      And the trainer has listed the squad of team 1
      When the trainer lists the squad of team 1 again with the last ETag
      Then the response status is 304

    Scenario Outline: Unknown and deleted teams have no squad
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer lists the squad of team <teamId>
      Then the response is an error "<error>" with status 404

      Examples:
        | teamId | error        |
        | 2      | TeamDeleted  |
        | 9      | TeamNotFound |

  Rule: An existing player can be added to the squad

    Scenario: Adding an existing player
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And the player "11111111-1111-4111-8111-111111111111" has the profile:
        | firstName | lastName | birthDate  | strongFoot |
        | Max       | Muster   | 2010-03-15 | right      |
      And "max.muster@example.org" is logged in
      When the trainer adds the player "11111111-1111-4111-8111-111111111111" to team 1 with shirt number 10 and position "ST"
      Then the response status is 201
      And the location is "/api/v1/teams/1/squad/11111111-1111-4111-8111-111111111111"
      And the response contains the player "11111111-1111-4111-8111-111111111111"
      When the trainer lists the squad of team 1
      Then the squad contains the player "11111111-1111-4111-8111-111111111111" with shirt number 10 and position "ST"

    Scenario: Adding a player who is already in the squad
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the player "11111111-1111-4111-8111-111111111111"
      And "max.muster@example.org" is logged in
      When the trainer adds the player "11111111-1111-4111-8111-111111111111" to team 1
      Then the response is an error "PlayerAlreadyInSquad" with status 409

    Scenario: An unknown player cannot be added
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer adds the player "44444444-4444-4444-8444-444444444444" to team 1
      Then the response is an error "PlayerNotFound" with status 404

    Scenario: The squad requires a session
      When the visitor lists the squad of team 1
      Then the response is an error "Unauthenticated" with status 401
