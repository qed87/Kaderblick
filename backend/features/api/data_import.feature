Feature: Importing the data of the previous app
  The operator imports the export file of the previous Kaderblick app once,
  so that the trainers find their team, squad, appointments and ratings again.

  Background:
    Given the trainer configuration:
      | trainerId              | name       | accessKey                          |
      | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |

  Rule: Trainers work with the imported data as if they had entered it themselves

    Background:
      Given the operator has imported the export file
      And "max.muster@example.org" is logged in

    Scenario: The squad
      When the trainer lists the squad of team 1
      Then the squad is:
        | lastName | shirtNumber | position | active |
        | Brandt   | 7           | ST       | true   |
        | Adler    | 1           | TW       | false  |
        | Claasen  |             |          | true   |

    Scenario: The team with its coaches and crest
      When the trainer reads team 1
      Then the imported team is "U19" in season "2026_27" with the coaches "Max Muster"
      And the imported crest is stored as original and cropped image

    Scenario: A match with notes, ratings and comments
      When the trainer opens the imported match against "SV Beispiel"
      Then the imported match ended 3 to 1 with the notes "Starkes Spiel"
      And the imported ratings are:
        | lastName | participation | grade | goals | comment   |
        | Adler    | substitute    | 3     | 0     |           |
        | Brandt   | starting      | 1.5   | 2     | Zwei Tore |
        | Claasen  | absent        |       | 0     | Krank     |

  Rule: A file cannot be imported twice by accident

    Scenario: The team already exists
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      When the operator imports the export file
      Then the import is rejected because the team already exists

    Scenario: A team of the same name in another season
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2025_26 |
      When the operator imports the export file
      Then the import has created team 2
