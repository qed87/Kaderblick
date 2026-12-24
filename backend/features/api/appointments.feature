Feature: Matches and trainings are separate resources
  Trainers record whole teams at once and write notes and comments. A saved change
  is always answered as a success. The addresses of matches never change a
  training and the other way round.

  Background:
    Given the trainer configuration:
      | trainerId              | name       | accessKey                          |
      | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
    And the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
    And team 1 has the squad "Anna, Ben"
    And team 1 has the match "Cup final" on 2026-09-01
    And team 1 has the training "Tuesday" on 2026-09-02
    And "max.muster@example.org" is logged in

  Rule: Recording everyone at once answers with the number of newly recorded players

    Scenario: Everyone is in the starting line-up
      When the trainer marks all players as starting in the match "Cup final"
      Then the response status is 200
      And 2 players were marked

    Scenario: Only players without a recorded attendance are marked
      Given the trainer has recorded the attendance of "Anna" in the training "Tuesday" as "excused"
      When the trainer marks all players as present in the training "Tuesday"
      Then the response status is 200
      And 1 player was marked

  Rule: Notes and comments are answered with the updated appointment or rating

    Scenario Outline: Writing notes
      When the trainer writes the notes "Bring bibs" for the <kind> "<name>"
      Then the response status is 200
      And the <kind> "<name>" in the response has the notes "Bring bibs"

      Examples:
        | kind     | name      |
        | match    | Cup final |
        | training | Tuesday   |

    Scenario Outline: Writing a comment
      When the trainer writes the comment "Well done" about "Anna" in the <kind> "<name>"
      Then the response status is 200
      And the response is the rating of "Anna" with the comment "Well done"

      Examples:
        | kind     | name      |
        | match    | Cup final |
        | training | Tuesday   |

  Rule: An appointment is only changed at the address of its kind

    Scenario Outline: The address of the other kind does not know the appointment
      When the trainer tries to <action> the <actual> "<name>" as a <requested>
      Then the response is an error "AppointmentNotFound" with status 404
      And the <actual> "<name>" is unchanged

      Examples:
        | action               | actual   | name      | requested |
        | delete               | training | Tuesday   | match     |
        | reschedule           | training | Tuesday   | match     |
        | write notes for      | training | Tuesday   | match     |
        | comment on "Anna" in | training | Tuesday   | match     |
        | delete               | match    | Cup final | training  |
        | reschedule           | match    | Cup final | training  |
        | write notes for      | match    | Cup final | training  |
        | comment on "Anna" in | match    | Cup final | training  |

  Rule: Notes and comments are never overwritten unnoticed

    Scenario: Another trainer has changed the notes
      Given the trainer has changed the notes of the match "Cup final" from null to "First version"
      When the trainer changes the notes of the match "Cup final" from null to "Second version"
      Then the response is an error "EditConflict" with status 409
      And the current value in the response is "First version"

    Scenario: Another trainer has changed the comment
      Given the trainer has changed the rating field "comment" of "Anna" in the training "Tuesday" from null to "First"
      When the trainer changes the rating field "comment" of "Anna" in the training "Tuesday" from null to "Second"
      Then the response is an error "EditConflict" with status 409
      And the current value in the response is "First"

    Scenario Outline: Clearing the notes removes them
      Given the trainer has changed the notes of the match "Cup final" from null to "Bring bibs"
      When the trainer changes the notes of the match "Cup final" from "Bring bibs" to <empty>
      Then the response status is 200
      And the match "Cup final" has no notes

      Examples:
        | empty |
        | null  |
        | "  "  |

  Rule: Appointments are created with all their details

    Scenario: A match with result and notes
      When the trainer sends the new match {"date":"2026-09-20","opponent":"SV Beispiel","result":{"goalsFor":2,"goalsAgainst":1},"notes":"Rain"}
      Then the response status is 201
      When the trainer opens the new appointment
      Then the match is:
        | opponent    | goalsFor | goalsAgainst | outcome | notes |
        | SV Beispiel | 2        | 1            | win     | Rain  |

    Scenario: A training with notes
      When the trainer sends the new training {"date":"2026-09-20","duration":90,"notes":"Hall"}
      Then the response status is 201
      When the trainer opens the new appointment
      Then the match is:
        | date       | notes |
        | 2026-09-20 | Hall  |

    Scenario: Trainings are listed newest first
      Given team 1 has the training "Later" on 2026-09-09
      When the trainer lists the trainings
      Then the training dates are "2026-09-09, 2026-09-02"

  Rule: Each value of a rating is a field of its own

    Scenario Outline: Changing a value of a player who took part
      Given the trainer has changed the rating field "<taking part>" of "Anna" in the <kind> "<name>" from null to <how>
      When the trainer changes the rating field "<field>" of "Anna" in the <kind> "<name>" from <previous> to <value>
      Then the response status is 200
      And the field "<shown as>" of the rating in the response is <shown>

      Examples:
        | kind     | name      | taking part   | how        | field                | previous | value | shown as          | shown      |
        | match    | Cup final | participation | "starting" | grade                | null     | 2.5   | grade             | 2.5        |
        | match    | Cup final | participation | "starting" | attributes.effort    | null     | 4     | attributes.effort | 4          |
        | match    | Cup final | participation | "starting" | goals                | 0        | 2     | goals             | 2          |
        | match    | Cup final | participation | "starting" | cards.yellow         | false    | true  | cards             | ["yellow"] |
        | training | Tuesday   | attendance    | "late"     | fairness             | null     | 1     | fairness          | 1          |
        | training | Tuesday   | attendance    | "late"     | attributes.duels     | null     | 0     | attributes.duels  | 0          |

    Scenario: Withdrawn stars count as not rated, not as zero
      Given the trainer has changed the rating field "attendance" of "Anna" in the training "Tuesday" from null to "present"
      And the trainer has changed the rating field "attributes.effort" of "Anna" in the training "Tuesday" from null to 3
      And the trainer has changed the rating field "attributes.duels" of "Anna" in the training "Tuesday" from null to 4
      When the trainer changes the rating field "attributes.effort" of "Anna" in the training "Tuesday" from 3 to null
      Then the response status is 200
      And the field "attributes" of the rating in the response is {"duels":4}

    Scenario: A second kind of card and withdrawing the first
      Given the trainer has changed the rating field "participation" of "Anna" in the match "Cup final" from null to "starting"
      And the trainer has changed the rating field "cards.yellow" of "Anna" in the match "Cup final" from false to true
      And the trainer has changed the rating field "cards.red" of "Anna" in the match "Cup final" from false to true
      When the trainer changes the rating field "cards.yellow" of "Anna" in the match "Cup final" from true to false
      Then the response status is 200
      And the field "cards" of the rating in the response is ["red"]

    Scenario: Values need a player who took part
      When the trainer changes the rating field "goals" of "Anna" in the match "Cup final" from 0 to 1
      Then the response is an error "NotParticipating" with status 422

  Rule: The rating view shows every player who matters for the appointment

    Scenario: Players without a rating are listed, inactive ones only if something was recorded
      Given team 1 has the squad "Cleo"
      And the trainer has changed the rating field "attendance" of "Ben" in the training "Tuesday" from null to "present"
      And the player "Ben" is inactive
      And the player "Cleo" is inactive
      When the trainer opens the training "Tuesday"
      Then the response status is 200
      And the ratings are listed for "Anna, Ben"
