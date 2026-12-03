@wip
Feature: Trainer settings and the active team
  Each trainer has their own settings: the active team, the default training
  duration and the colour theme. They apply on all of the trainer's devices and
  create no events. Whenever the settings are read, the backend makes sure the
  active team still exists: if none is stored or it was deleted, the next team
  becomes active (newest season, then alphabetically by name) and is stored.

  Background:
    Given the trainer configuration:
      | trainerId                | name         | accessKey                          |
      | max.muster@example.org   | Max Muster   | max-muster-access-key-0123456789ab |
      | erika.muster@example.org | Erika Muster | erika-muster-access-key-0123456789 |

  Scenario: Before the first team exists there is no active team
    Given "max.muster@example.org" is logged in
    When the trainer reads their settings
    Then the response status is 200
    And the settings are:
      | activeTeamId | trainingDuration | theme  |
      | null         | 90               | system |

  Scenario: Without a stored team the newest season becomes active, then by name
    Given the teams:
      | teamId | name     | season  |
      | 1      | U19      | 2025_26 |
      | 2      | U17      | 2026_27 |
      | 3      | U19      | 2026_27 |
      | 4      | A-Jugend | 2024_25 |
    And "max.muster@example.org" is logged in
    When the trainer reads their settings
    Then the active team is 2
    And the stored active team of "max.muster@example.org" is 2

  Scenario: A stored team that still exists stays active
    Given the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
      | 2      | U17  | 2026_27 |
    And the stored settings of "max.muster@example.org" are:
      | activeTeamId | trainingDuration | theme |
      | 1            | 75               | dark  |
    And "max.muster@example.org" is logged in
    When the trainer reads their settings
    Then the settings are:
      | activeTeamId | trainingDuration | theme |
      | 1            | 75               | dark  |

  Scenario: A deleted active team is replaced by the next team
    Given the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
      | 2      | U17  | 2026_27 |
    And the stored settings of "max.muster@example.org" are:
      | activeTeamId | trainingDuration | theme |
      | 2            | 75               | dark  |
    And "max.muster@example.org" is logged in
    And team 2 has been deleted
    When the trainer reads their settings
    Then the settings are:
      | activeTeamId | trainingDuration | theme |
      | 1            | 75               | dark  |
    And the stored active team of "max.muster@example.org" is 1

  Scenario: When the last team was deleted there is no active team
    Given the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
    And the stored settings of "max.muster@example.org" are:
      | activeTeamId | trainingDuration | theme  |
      | 1            | 90               | system |
    And team 1 has been deleted
    And "max.muster@example.org" is logged in
    When the trainer reads their settings
    Then the active team is null

  Scenario Outline: Changing one setting keeps the others
    Given the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
      | 2      | U17  | 2026_27 |
    And the stored settings of "max.muster@example.org" are:
      | activeTeamId | trainingDuration | theme |
      | 1            | 75               | dark  |
    And "max.muster@example.org" is logged in
    When the trainer changes the setting "<field>" to <value>
    Then the response status is 200
    And the settings are:
      | activeTeamId   | trainingDuration   | theme   |
      | <activeTeamId> | <trainingDuration> | <theme> |
    And the stored settings of "max.muster@example.org" are the same

    Examples:
      | field            | value   | activeTeamId | trainingDuration | theme |
      | activeTeamId     | 2       | 2            | 75               | dark  |
      | trainingDuration | 120     | 1            | 120              | dark  |
      | theme            | "light" | 1            | 75               | light |

  Scenario: Settings belong to one trainer only
    Given the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
      | 2      | U17  | 2026_27 |
    And the stored settings of "erika.muster@example.org" are:
      | activeTeamId | trainingDuration | theme |
      | 2            | 60               | light |
    And "max.muster@example.org" is logged in
    When the trainer changes the setting "theme" to "dark"
    Then the stored settings of "erika.muster@example.org" are:
      | activeTeamId | trainingDuration | theme |
      | 2            | 60               | light |

  Scenario Outline: Only an existing team can become active
    Given the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
      | 2      | U17  | 2026_27 |
    And team 2 has been deleted
    And "max.muster@example.org" is logged in
    When the trainer changes the setting "activeTeamId" to <teamId>
    Then the response is an error "<error>" with status 404

    Examples:
      | teamId | error        |
      | 2      | TeamDeleted  |
      | 9      | TeamNotFound |

  Scenario Outline: Invalid settings are rejected
    Given "max.muster@example.org" is logged in
    When the trainer sends the settings change <body>
    Then the response is an error "ValidationError" with status 400

    Examples:
      | body                                                      |
      | {"field": "trainingDuration", "value": 0}                 |
      | {"field": "trainingDuration", "value": 601}               |
      | {"field": "trainingDuration", "value": 90.5}              |
      | {"field": "theme", "value": "blue"}                       |
      | {"field": "activeTeamId", "value": null}                  |
      | {"field": "language", "value": "de"}                      |
      | {"field": "theme", "value": "dark", "previous": "system"} |

  Scenario: Settings require a session
    When the visitor reads the settings
    Then the response is an error "Unauthenticated" with status 401
