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
      And the <kind> "<name>" in the response has notes

      Examples:
        | kind     | name      |
        | match    | Cup final |
        | training | Tuesday   |

    Scenario Outline: Writing a comment
      When the trainer writes the comment "Well done" about "Anna" in the <kind> "<name>"
      Then the response status is 200
      And the response is the rating of "Anna"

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
