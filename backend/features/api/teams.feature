@wip
Feature: Managing teams
  Trainers see all teams that have not been deleted, create new teams, change a
  team field by field and delete teams. A team is numbered by the backend. Name
  and season should be unique among the teams that have not been deleted, and the
  last team cannot be deleted, because there must always be an active team. The
  names of the coaches are personal data and are stored as a file, not in an
  event.

  Background:
    Given the trainer configuration:
      | trainerId                | name         | accessKey                          |
      | max.muster@example.org   | Max Muster   | max-muster-access-key-0123456789ab |
      | erika.muster@example.org | Erika Muster | erika-muster-access-key-0123456789 |

  Rule: The team list shows the teams that have not been deleted

    Scenario: Teams are listed by newest season, then by name
      Given the teams:
        | teamId | name     | season  | tier       |
        | 1      | U19      | 2025_26 | Kreisliga  |
        | 2      | U17      | 2026_27 |            |
        | 3      | U19      | 2026_27 | Kreisliga  |
        | 4      | A-Jugend | 2024_25 |            |
      And team 3 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer lists the teams
      Then the response status is 200
      And the teams are:
        | teamId | name     | season  | tier      | hasCrest |
        | 2      | U17      | 2026_27 |           | false    |
        | 1      | U19      | 2025_26 | Kreisliga | false    |
        | 4      | A-Jugend | 2024_25 |           | false    |

    Scenario: An unchanged team list is not sent again
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      And the trainer has listed the teams
      When the trainer lists the teams again with the last ETag
      Then the response status is 304

    Scenario: A change to any team changes the team list
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And "max.muster@example.org" is logged in
      And the trainer has listed the teams
      And team 2 has been renamed to "U17 II"
      When the trainer lists the teams again with the last ETag
      Then the response status is 200

  Rule: A new team gets the next number and becomes the creator's active team

    Scenario: Creating a team
      Given the teams:
        | teamId | name | season  |
        | 1      | U17  | 2026_27 |
      And the stored settings of "erika.muster@example.org" are:
        | activeTeamId | trainingDuration | theme  |
        | 1            | 90               | system |
      And "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name | season  | tier      | coaches                    |
        | U19  | 2026_27 | Kreisliga | Max Muster, Erika Beispiel |
      Then the response status is 201
      And the new team is 2 with the location "/api/v1/teams/2"
      And the stored active team of "max.muster@example.org" is 2
      And the stored active team of "erika.muster@example.org" is 1
      When the trainer reads team 2
      Then the team is:
        | teamId | name | season  | tier      | coaches                    | hasCrest |
        | 2      | U19  | 2026_27 | Kreisliga | Max Muster, Erika Beispiel | false    |

    Scenario: The first team gets number 1
      Given "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name | season  |
        | U19  | 2026_27 |
      Then the new team is 1 with the location "/api/v1/teams/1"

    Scenario: Numbers of deleted teams are not given again
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2025_26 |
        | 2      | U17  | 2025_26 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name | season  |
        | U19  | 2026_27 |
      Then the new team is 3 with the location "/api/v1/teams/3"

    Scenario: Numbers of permanently removed teams are skipped
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2025_26 |
      And the streams of teams 2 and 3 have been permanently removed
      And "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name | season  |
        | U19  | 2026_27 |
      Then the new team is 4 with the location "/api/v1/teams/4"

    Scenario: Without coaches no file is written
      Given "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name | season  | coaches |
        | U19  | 2026_27 |         |
      Then the response status is 201
      And team 1 has no coaches file

  Rule: Name and season are unique among the teams that have not been deleted

    Scenario Outline: Creating a team with a name and season that already exist
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2025_26 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name   | season   |
        | <name> | <season> |
      Then the response status is <status>

      Examples:
        | name   | season  | status |
        | U19    | 2026_27 | 409    |
        | " U19" | 2026_27 | 409    |
        | U19    | 2025_26 | 201    |
        | U17    | 2025_26 | 201    |

    Scenario: The duplicate is reported as DuplicateTeam
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name | season  |
        | U19  | 2026_27 |
      Then the response is an error "DuplicateTeam" with status 409

    Scenario Outline: Renaming or moving a team onto another team
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
        | 3      | U19  | 2025_26 |
      And "max.muster@example.org" is logged in
      When the trainer changes the field "<field>" of team <teamId> from "<previous>" to "<value>"
      Then the response is an error "DuplicateTeam" with status 409

      Examples:
        | teamId | field  | previous | value   |
        | 2      | name   | U17      | U19     |
        | 3      | season | 2025_26  | 2026_27 |

    Scenario: A team keeps its own name and season
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer changes the field "name" of team 1 from "U19" to "U19"
      Then the response status is 200

  Rule: Invalid input is rejected

    Scenario Outline: Values that break a rule of the team
      Given "max.muster@example.org" is logged in
      When the trainer creates the team:
        | name   | season   |
        | <name> | <season> |
      Then the response is an error "<error>" with status 422

      Examples:
        | name | season  | error         |
        | "  " | 2026_27 | InvalidName   |
        | U19  | 2026_28 | InvalidSeason |

    Scenario Outline: Input that does not match the schema
      Given "max.muster@example.org" is logged in
      When the trainer sends the new team <data>
      Then the response is an error "ValidationError" with status 400

      Examples:
        | data                                                                |
        | {"season": "2026_27"}                                               |
        | {"name": "U19"}                                                     |
        | {"name": "<101 characters>", "season": "2026_27"}                   |
        | {"name": "U19", "season": "2026/27"}                                |
        | {"name": "U19", "season": "2026_27", "tier": "<51 characters>"}     |
        | {"name": "U19", "season": "2026_27", "coaches": "<501 characters>"} |
        | {"name": "U19", "season": "2026_27", "teamId": 7}                   |

    Scenario: Creating a team needs the team data
      Given "max.muster@example.org" is logged in
      When the trainer sends a new team without the data part
      Then the response is an error "ValidationError" with status 400

  Rule: A team is read with its coaches and key figures

    Scenario: Reading a team
      Given the teams:
        | teamId | name | season  | tier      |
        | 1      | U19  | 2026_27 | Kreisliga |
      And the coaches of team 1 are "Max Muster"
      And team 1 has 3 players, 2 matches and 1 training
      And "max.muster@example.org" is logged in
      When the trainer reads team 1
      Then the response status is 200
      And the team is:
        | teamId | name | season  | tier      | coaches    | hasCrest | playerCount | matchCount | trainingCount |
        | 1      | U19  | 2026_27 | Kreisliga | Max Muster | false    | 3           | 2          | 1             |
      And the ETag is the revision of team 1

    Scenario: An unchanged team is not sent again
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer reads team 1 with the ETag of its current revision
      Then the response status is 304

    Scenario Outline: Unknown and deleted teams cannot be read
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer reads team <teamId>
      Then the response is an error "<error>" with status 404

      Examples:
        | teamId | error        |
        | 2      | TeamDeleted  |
        | 9      | TeamNotFound |

  Rule: A team is changed one field at a time

    Scenario Outline: Changing one field
      Given the teams:
        | teamId | name | season  | tier      |
        | 1      | U19  | 2026_27 | Kreisliga |
      And the coaches of team 1 are "Max Muster"
      And "max.muster@example.org" is logged in
      When the trainer changes the field "<field>" of team 1 from <previous> to <value>
      Then the response status is 200
      And the ETag is the revision of team 1
      And the team is:
        | name   | season   | tier   | coaches   |
        | <name> | <season> | <tier> | <coaches> |

      Examples:
        | field   | previous     | value                        | name   | season  | tier        | coaches                    |
        | name    | "U19"        | "U19 II"                     | U19 II | 2026_27 | Kreisliga   | Max Muster                 |
        | season  | "2026_27"    | "2027_28"                    | U19    | 2027_28 | Kreisliga   | Max Muster                 |
        | tier    | "Kreisliga"  | "Bezirksliga"                | U19    | 2026_27 | Bezirksliga | Max Muster                 |
        | tier    | "Kreisliga"  | null                         | U19    | 2026_27 |             | Max Muster                 |
        | coaches | "Max Muster" | "Max Muster, Erika Beispiel" | U19    | 2026_27 | Kreisliga   | Max Muster, Erika Beispiel |
        | coaches | "Max Muster" | null                         | U19    | 2026_27 | Kreisliga   |                            |
        | coaches | "Max Muster" | ""                           | U19    | 2026_27 | Kreisliga   |                            |

    Scenario: Removing the coaches deletes their file
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And the coaches of team 1 are "Max Muster"
      And "max.muster@example.org" is logged in
      When the trainer changes the field "coaches" of team 1 from "Max Muster" to null
      Then team 1 has no coaches file

    Scenario Outline: A field another trainer has changed in the meantime
      Given the teams:
        | teamId | name   | season  |
        | 1      | U19 II | 2026_27 |
      And the coaches of team 1 are "Erika Beispiel"
      And "max.muster@example.org" is logged in
      When the trainer changes the field "<field>" of team 1 from <previous> to <value>
      Then the response is an error "EditConflict" with status 409
      And the current value in the response is <current>

      Examples:
        | field   | previous     | value             | current          |
        | name    | "U19"        | "U19 A"           | "U19 II"         |
        | coaches | "Max Muster" | "Max Muster, Tom" | "Erika Beispiel" |
        | coaches | null         | "Max Muster"      | "Erika Beispiel" |

    Scenario Outline: Changes that do not match the schema
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer sends the change <body> for team 1
      Then the response is an error "ValidationError" with status 400

      Examples:
        | body                                                           |
        | {"field": "name", "value": "U19 II"}                           |
        | {"field": "name", "value": null, "previous": "U19"}            |
        | {"field": "season", "value": "2027/28", "previous": "2026_27"} |
        | {"field": "crest", "value": null, "previous": null}            |
        | {"field": "deleted", "value": true, "previous": false}         |

    Scenario Outline: Unknown and deleted teams cannot be changed
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer changes the field "name" of team <teamId> from "U17" to "U16"
      Then the response is an error "<error>" with status 404

      Examples:
        | teamId | error        |
        | 2      | TeamDeleted  |
        | 9      | TeamNotFound |

  Rule: The last team cannot be deleted

    Scenario: Deleting a team
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And the coaches of team 2 are "Max Muster"
      And "max.muster@example.org" is logged in
      When the trainer deletes team 2
      Then the response status is 204
      And team 2 has no files
      When the trainer lists the teams
      Then the teams are:
        | teamId | name | season  | tier | hasCrest |
        | 1      | U19  | 2026_27 |      | false    |

    Scenario: The last team is kept
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And the coaches of team 1 are "Max Muster"
      And "max.muster@example.org" is logged in
      When the trainer deletes team 1
      Then the response is an error "LastTeam" with status 422
      And the coaches of team 1 are still "Max Muster"

    Scenario: Deleting a deleted team again changes nothing
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer deletes team 2
      Then the response status is 204

    Scenario: An unknown team cannot be deleted
      Given the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And "max.muster@example.org" is logged in
      When the trainer deletes team 9
      Then the response is an error "TeamNotFound" with status 404

  Rule: Teams are only available with a session

    Scenario: Teams require a session
      When the visitor lists the teams
      Then the response is an error "Unauthenticated" with status 401
