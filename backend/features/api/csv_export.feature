Feature: Exporting ratings as CSV

  Rule: A comment belongs to one player in one appointment

    Scenario: A player has different comments in two matches
      Given the trainer configuration:
        | trainerId              | name       | accessKey                          |
        | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
      And the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the squad "Anna"
      And team 1 has the match "First" on 2026-09-01
      And team 1 has the match "Second" on 2026-09-08
      And "max.muster@example.org" is logged in
      And the trainer has marked all players as starting in the match "First"
      And the trainer has marked all players as starting in the match "Second"
      And the trainer has written the comment "Strong start" about "Anna" in the match "First"
      And the trainer has written the comment "Tired legs" about "Anna" in the match "Second"
      When the trainer exports the ratings of team 1
      Then the exported comments are:
        | date       | comment      |
        | 01.09.2026 | Strong start |
        | 08.09.2026 | Tired legs   |
