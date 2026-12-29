Feature: Searching for players
  Before a trainer creates a player, a search shows whether another team already
  has him. This way nobody is entered twice.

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

  Rule: The search covers the names of all players in teams that still exist

    Scenario Outline: Searching by first name, last name or both
      Given team 2 has the player "Lena" "Brandt"
      And team 2 has the player "Tim" "Özdemir"
      When the trainer searches for "<text>"
      Then the players found are "<found>"

      Examples:
        | text        | found  |
        | bran        | Brandt |
        | LENA        | Brandt |
        | lena brandt | Brandt |
        | brandt lena | Brandt |
        | özd         | Özdemir |
        | xyz         |        |

    Scenario: The players are sorted by last name, then first name
      Given team 2 has the player "Tim" "Brandt"
      And team 2 has the player "Lena" "Brandt"
      And team 2 has the player "Bra" "Adler"
      When the trainer searches for "bra"
      Then the full names found are "Bra Adler, Lena Brandt, Tim Brandt"

    Scenario: A player without a last name is sorted by his first name
      Given team 2 has the player "Tim" "Brandt"
      And team 2 has the player "Cara" ""
      And team 2 has the player "Ida" "Drabra"
      When the trainer searches for "ra"
      Then the full names found are "Tim Brandt, Cara, Ida Drabra"

    Scenario: A player is found once, with all his teams
      Given team 2 has the player "Lena" "Brandt"
      And "Brandt" is also in team 3
      When the trainer searches for "brandt"
      Then the players found are "Brandt"
      And "Brandt" is found in the teams "U17 2025_26, U15 2024_25"

    Scenario: Players of a deleted team are not found
      Given team 2 has the player "Lena" "Brandt"
      And team 2 has been deleted
      When the trainer searches for "brandt"
      Then the players found are ""

    Scenario: Players without a readable profile are not found
      Given team 2 has the player "Lena" "Brandt"
      And the profile of "Brandt" is damaged
      When the trainer searches for "profil"
      Then the players found are ""

  Rule: Players who are already in the squad can be left out

    Scenario: Searching for a player to add to a team
      Given team 1 has the player "Lena" "Brandt"
      And team 2 has the player "Tim" "Brandt"
      When the trainer searches for "brandt" without the players of team 1
      Then the full names found are "Tim Brandt"

  Rule: The search needs at least two characters

    Scenario: A single character is not enough
      When the trainer searches for "b"
      Then the response is an error "ValidationError" with status 400
