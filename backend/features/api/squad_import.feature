Feature: Taking over the squad of another team
  At the start of a season a trainer takes over players from another team
  instead of adding them one by one.

  Background:
    Given the trainer configuration:
      | trainerId              | name       | accessKey                          |
      | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
    And the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
      | 2      | U17  | 2025_26 |
      | 3      | U15  | 2024_25 |
    And "max.muster@example.org" is logged in

  Rule: The selected players join as active players, with their shirt number and position

    Scenario: Taking over some of the players
      Given team 2 has the player "Lena" "Brandt" with shirt number 7 and position "ST"
      And team 2 has the player "Tim" "Adler" with shirt number 1 and position "TW"
      When the trainer takes over "Brandt" from team 2 into team 1
      Then 1 player has been added
      When the trainer lists the squad of team 1
      Then the squad is:
        | lastName | shirtNumber | position | active |
        | Brandt   | 7           | ST       | true   |

    Scenario: An inactive player joins as an active player
      Given team 2 has the player "Lena" "Brandt"
      And "Brandt" is inactive in team 2
      When the trainer takes over "Brandt" from team 2 into team 1
      And the trainer lists the squad of team 1
      Then the squad is:
        | lastName | active |
        | Brandt   | true   |

    Scenario: The other team keeps its squad
      Given team 2 has the player "Lena" "Brandt"
      When the trainer takes over "Brandt" from team 2 into team 1
      And the trainer lists the squad of team 2
      Then the last names in the squad are "Brandt"

  Rule: Players who are already in the squad or have been deleted are skipped

    Scenario: One of two players is already in the squad
      Given team 2 has the player "Lena" "Brandt"
      And team 2 has the player "Tim" "Adler"
      And "Brandt" is also in team 1
      When the trainer takes over "Brandt, Adler" from team 2 into team 1
      Then 1 player has been added

    Scenario: All players are already in the squad
      Given team 2 has the player "Lena" "Brandt"
      And "Brandt" is also in team 1
      When the trainer takes over "Brandt" from team 2 into team 1
      Then 0 players have been added

    Scenario: The profile of a player has been deleted
      Given team 2 has the player "Lena" "Brandt"
      And the profile of "Brandt" has been deleted
      When the trainer takes over "Brandt" from team 2 into team 1
      Then 0 players have been added

  Rule: Players only come from the squad of an existing team

    Scenario: A player who is not in the other team
      Given team 3 has the player "Lena" "Brandt"
      When the trainer takes over "Brandt" from team 2 into team 1
      Then the response is an error "PlayerNotInSquad" with status 404

    Scenario Outline: One of the teams has been deleted
      Given team 2 has the player "Lena" "Brandt"
      And team <deleted> has been deleted
      When the trainer takes over "Brandt" from team 2 into team 1
      Then the response is an error "<error>" with status 404

      Examples:
        | deleted | error        |
        | 1       | TeamDeleted  |
        | 2       | TeamNotFound |
