Feature: Removing a player from the squad
  Removing a player drops him from this team and deletes his comments in this
  team. Comments of other players, and his comments in other teams, stay.

  Background:
    Given the trainer configuration:
      | trainerId                | name         | accessKey                          |
      | max.muster@example.org   | Max Muster   | max-muster-access-key-0123456789ab |
      | erika.muster@example.org | Erika Muster | erika-muster-access-key-0123456789 |
    And the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
    And team 1 has the players:
      | playerId                             | firstName | lastName | birthDate  | strongFoot | shirtNumber | position | active |
      | 11111111-1111-4111-8111-111111111111 | Max       | Muster   | 2010-03-15 | right      | 10          | ST       | true   |

  Rule: Removing a player deletes his comments in that team

    Scenario: The player leaves the squad and his comments in this team go with him
      Given team 1 has the match "M1"
      And the player "11111111-1111-4111-8111-111111111111" has the comment "Strong game" on match "M1" of team 1
      And team 1 has the players:
        | playerId                             | firstName | lastName | birthDate  | strongFoot | shirtNumber | position | active |
        | 22222222-2222-4222-8222-222222222222 | Erika     | Beispiel | 2009-07-22 | left       | 4           | AB       | true   |
      And the player "22222222-2222-4222-8222-222222222222" has the comment "Solid" on match "M1" of team 1
      And the teams:
        | teamId | name | season  |
        | 2      | U17  | 2026_27 |
      And team 2 has the player "11111111-1111-4111-8111-111111111111"
      And team 2 has the match "M2"
      And the player "11111111-1111-4111-8111-111111111111" has the comment "Other team" on match "M2" of team 2
      And "max.muster@example.org" is logged in
      When the trainer removes the player "11111111-1111-4111-8111-111111111111" from the squad of team 1
      Then the response status is 204
      When the trainer lists the squad of team 1
      Then the squad is:
        | playerId                             | firstName | lastName | shirtNumber | position | active |
        | 22222222-2222-4222-8222-222222222222 | Erika     | Beispiel | 4           | AB       | true   |
      And the player "11111111-1111-4111-8111-111111111111" has no comment on match "M1" of team 1
      And the player "22222222-2222-4222-8222-222222222222" still has the comment "Solid" on match "M1" of team 1
      And the player "11111111-1111-4111-8111-111111111111" still has the comment "Other team" on match "M2" of team 2

  Rule: Only a player in a known team can be removed

    Scenario: The player is not in the squad
      Given "max.muster@example.org" is logged in
      When the trainer removes the player "33333333-3333-4333-8333-333333333333" from the squad of team 1
      Then the response is an error "PlayerNotInSquad" with status 404

    Scenario Outline: Unknown and deleted teams have no squad to remove from
      Given the teams:
        | teamId | name | season  |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer removes the player "11111111-1111-4111-8111-111111111111" from the squad of team <teamId>
      Then the response is an error "<error>" with status 404

      Examples:
        | teamId | error        |
        | 2      | TeamDeleted  |
        | 9      | TeamNotFound |

    Scenario: Removing a player requires a session
      When the visitor removes the player "11111111-1111-4111-8111-111111111111" from the squad of team 1
      Then the response is an error "Unauthenticated" with status 401

    Scenario: A player id that is not a UUID is rejected
      Given "max.muster@example.org" is logged in
      When the trainer removes the player "max" from the squad of team 1
      Then the response is an error "ValidationError" with status 400
