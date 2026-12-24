Feature: Edit conflicts
  Existing data is changed field by field. With every change the trainer sends
  the value the field had when they last saw it ("previous"). If another trainer
  has changed the field since then, the change is rejected with EditConflict,
  names the field and shows its current value; nothing is recorded. Changes to
  other fields do not cause a conflict.

  Fields are named as in the API (6.1.3): "attributes.duels" is the stars for
  duels, "cards.yellow" whether a yellow card is shown, "result" the score as
  goalsFor and goalsAgainst. Values are written as JSON; null means "no value".

  Without a previous value nothing is compared (creating, "mark all", import).
  Switches like "active" or "cards.yellow" never conflict: whoever changed them
  already set the value the trainer wants.
  Fields kept in files (coaches, notes, comment) are compared by the service
  with the file, not by the team.

  Names like "Mia" stand for the playerId of a player, names like "M1" and "T1"
  for the ID of an appointment.

  Background:
    Given team 7 "U19" in season "2026_27" with tier "Kreisliga"
    And the squad contains "Mia" with shirt number 9 and position "ST"
    And match "M1" on "2026-09-12"
    And training "T1" on "2026-09-15" with duration 90

  Rule: A field changed by someone else is rejected

    Scenario Outline: Team field
      Given the team field "<field>" has been changed to <current>
      When the team field "<field>" is changed to <value> after seeing <previous>
      Then it is rejected with an edit conflict on "<field>" showing <current>

      Examples:
        | field  | previous    | current       | value         |
        | name   | "U19"       | "U19 A"       | "U19 B"       |
        | season | "2026_27"   | "2027_28"     | "2025_26"     |
        | tier   | "Kreisliga" | null          | "Kreisklasse" |
        | tier   | "Kreisliga" | "Bezirksliga" | null          |

    Scenario Outline: Squad field
      Given the squad field "<field>" of "Mia" has been changed to <current>
      When the squad field "<field>" of "Mia" is changed to <value> after seeing <previous>
      Then it is rejected with an edit conflict on "<field>" showing <current>

      Examples:
        | field       | previous | current | value |
        | shirtNumber | 9        | 10      | 11    |
        | shirtNumber | 9        | null    | 11    |
        | position    | "ST"     | "MF"    | "AB"  |
        | position    | "ST"     | "MF"    | null  |

    Scenario Outline: Match field
      Given the field "<field>" of "M1" has been changed to <current>
      When the field "<field>" of "M1" is changed to <value> after seeing <previous>
      Then it is rejected with an edit conflict on "<field>" showing <current>

      Examples:
        | field       | previous     | current                            | value                              |
        | date        | "2026-09-12" | "2026-09-13"                       | "2026-09-14"                       |
        | matchday    | null         | 3                                  | 4                                  |
        | opponent    | null         | "SV Nord"                          | "SV Süd"                           |
        | venue       | null         | "home"                             | "away"                             |
        | competition | null         | "league"                           | "cup"                              |
        | result      | null         | {"goalsFor": 2, "goalsAgainst": 1} | {"goalsFor": 3, "goalsAgainst": 1} |

    Scenario Outline: Training field
      Given the field "<field>" of "T1" has been changed to <current>
      When the field "<field>" of "T1" is changed to <value> after seeing <previous>
      Then it is rejected with an edit conflict on "<field>" showing <current>

      Examples:
        | field    | previous     | current      | value                  |
        | date     | "2026-09-15" | "2026-09-16" | "2026-09-17"           |
        | duration | 90           | 75           | 60                     |
        | topic    | null         | "Pressing"   | "Umschalten"           |
        | focus    | []           | ["tactics"]  | ["tactics", "fitness"] |

    Scenario Outline: Match rating field
      Given "Mia" takes part in "M1" as "starting"
      And the rating field "<field>" of "Mia" in "M1" has been changed to <current>
      When the rating field "<field>" of "Mia" in "M1" is changed to <value> after seeing <previous>
      Then it is rejected with an edit conflict on "<field>" showing <current>

      Examples:
        | field            | previous   | current      | value    |
        | participation    | "starting" | "substitute" | "absent" |
        | grade            | null       | 2            | 2.5      |
        | fairness         | null       | 1            | 2        |
        | attributes.duels | null       | 4            | 5        |
        | attributes.duels | 3          | 4            | null     |
        | goals            | 0          | 1            | 2        |
        | assists          | 0          | 1            | 2        |
        | saves            | 0          | 1            | 2        |

    Scenario Outline: Training rating field
      Given "Mia" takes part in "T1" as "present"
      And the rating field "<field>" of "Mia" in "T1" has been changed to <current>
      When the rating field "<field>" of "Mia" in "T1" is changed to <value> after seeing <previous>
      Then it is rejected with an edit conflict on "<field>" showing <current>

      Examples:
        | field      | previous  | current | value       |
        | attendance | "present" | "late"  | "unexcused" |
        | grade      | null      | 3       | 3.5         |

  Rule: An unchanged field is saved as usual

    Scenario: The previous value matches the current value
      When the squad field "shirtNumber" of "Mia" is changed to 10 after seeing 9
      Then the following is recorded:
        | event               | playerId | number |
        | ShirtNumberAssigned | Mia      | 10     |

    Scenario: A change to another field does not conflict
      Given the squad field "position" of "Mia" has been changed to "MF"
      When the squad field "shirtNumber" of "Mia" is changed to 10 after seeing 9
      Then the following is recorded:
        | event               | playerId | number |
        | ShirtNumberAssigned | Mia      | 10     |

    Scenario: Someone else already set the same value
      Given the squad field "shirtNumber" of "Mia" has been changed to 10
      When the squad field "shirtNumber" of "Mia" is changed to 10 after seeing 9
      Then nothing is recorded

    Scenario: Someone else already showed the card
      Given "Mia" takes part in "M1" as "starting"
      And the rating field "cards.yellow" of "Mia" in "M1" has been changed to true
      When the rating field "cards.yellow" of "Mia" in "M1" is changed to true after seeing false
      Then nothing is recorded

  Rule: Missing team, appointment or player come first, then the conflict, then the other rules

    Scenario: A deleted team is reported before the conflict
      Given the team field "name" has been changed to "U19 A"
      And the team has been deleted
      When the team field "name" is changed to "U19 B" after seeing "U19"
      Then it is rejected with "TeamDeleted"

    Scenario: A player removed from the squad is reported before the conflict
      Given "Mia" has been removed from the squad
      When the squad field "shirtNumber" of "Mia" is changed to 10 after seeing 9
      Then it is rejected with "PlayerNotInSquad"

    Scenario: A deleted appointment is reported before the conflict
      Given "M1" has been deleted
      When the field "matchday" of "M1" is changed to 4 after seeing null
      Then it is rejected with "AppointmentNotFound"

    Scenario: The conflict is reported before an inactive player
      Given "Mia" takes part in "M1" as "starting"
      And the rating field "grade" of "Mia" in "M1" has been changed to 2
      And "Mia" has been deactivated
      When the rating field "grade" of "Mia" in "M1" is changed to 3 after seeing null
      Then it is rejected with an edit conflict on "grade" showing 2

    Scenario: Values expired after absent are compared as empty
      Given "Mia" takes part in "M1" as "starting"
      And the rating field "participation" of "Mia" in "M1" has been changed to "absent"
      When the rating field "grade" of "Mia" in "M1" is changed to 3 after seeing null
      Then it is rejected with "NotParticipating"

    Scenario: The conflict is reported before an invalid value
      Given the field "matchday" of "M1" has been changed to 3
      When the field "matchday" of "M1" is changed to 0 after seeing null
      Then it is rejected with an edit conflict on "matchday" showing 3
