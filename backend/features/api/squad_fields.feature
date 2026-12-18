Feature: Changing a squad player
  Shirt number, position and whether a player is active belong to one team.
  Each field is saved on its own, together with the value the trainer last saw.
  The answer is the squad player after the change.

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

  Rule: A squad field is changed on its own

    Scenario Outline: Changing one field
      Given "max.muster@example.org" is logged in
      When the trainer changes the field "<field>" of player "11111111-1111-4111-8111-111111111111" in team 1 from <previous> to <value>
      Then the response status is 200
      And the ETag is the revision of team 1
      And the squad player is:
        | shirtNumber   | position   | active   |
        | <shirtNumber> | <position> | <active> |

      Examples:
        | field       | previous | value | shirtNumber | position | active |
        | shirtNumber | 10       | 7     | 7           | ST       | true   |
        | shirtNumber | 10       | null  |             | ST       | true   |
        | position    | "ST"     | "AB"  | 10          | AB       | true   |
        | position    | "ST"     | null  | 10          |          | true   |
        | active      | true     | false | 10          | ST       | false  |

    Scenario: An inactive player becomes active again
      Given team 1 has the players:
        | playerId                             | firstName | lastName | birthDate  | strongFoot | active |
        | 22222222-2222-4222-8222-222222222222 | Erika     | Beispiel | 2009-07-22 | left       | false  |
      And "max.muster@example.org" is logged in
      When the trainer changes the field "active" of player "22222222-2222-4222-8222-222222222222" in team 1 from false to true
      Then the squad player is:
        | active |
        | true   |

    Scenario: Saving the shirt number the player already has
      Given "max.muster@example.org" is logged in
      When the trainer changes the field "shirtNumber" of player "11111111-1111-4111-8111-111111111111" in team 1 from 10 to 10
      Then the response status is 200
      And the squad player is:
        | shirtNumber |
        | 10          |

  Rule: A field another trainer has changed is rejected

    Scenario Outline: The trainer still sees the old value
      Given "max.muster@example.org" is logged in
      When the trainer changes the field "<field>" of player "11111111-1111-4111-8111-111111111111" in team 1 from <previous> to <value>
      Then the response is an error "EditConflict" with status 409
      And the current value in the response is <current>

      Examples:
        | field       | previous | value | current |
        | shirtNumber | 9        | 11    | 10      |
        | position    | "MF"     | "TW"  | "ST"    |
        | active      | false    | false | true    |

  Rule: Only a player in a known team can be changed

    Scenario: The player is not in the squad
      Given "max.muster@example.org" is logged in
      When the trainer changes the field "shirtNumber" of player "33333333-3333-4333-8333-333333333333" in team 1 from null to 4
      Then the response is an error "PlayerNotInSquad" with status 404

    Scenario Outline: Unknown and deleted teams have no squad player to change
      Given the teams:
        | teamId | name | season  |
        | 2      | U17  | 2026_27 |
      And team 2 has been deleted
      And "max.muster@example.org" is logged in
      When the trainer changes the field "shirtNumber" of player "11111111-1111-4111-8111-111111111111" in team <teamId> from 10 to 7
      Then the response is an error "<error>" with status 404

      Examples:
        | teamId | error        |
        | 2      | TeamDeleted  |
        | 9      | TeamNotFound |

    Scenario: Changing a squad field requires a session
      When the visitor changes the field "shirtNumber" of player "11111111-1111-4111-8111-111111111111" in team 1 from 10 to 7
      Then the response is an error "Unauthenticated" with status 401

    Scenario Outline: Changes that do not match the schema
      Given "max.muster@example.org" is logged in
      When the trainer sends the squad change <body> for player "11111111-1111-4111-8111-111111111111" in team 1
      Then the response is an error "ValidationError" with status 400

      Examples:
        | body                                                                                    |
        | {"field": "shirtNumber", "value": 7}                                                   |
        | {"field": "shirtNumber", "value": 0, "previous": 10}                                   |
        | {"field": "position", "value": "XX", "previous": "ST"}                                 |
        | {"field": "active", "value": null, "previous": true}                                   |
        | {"field": "firstName", "value": "Tim", "previous": "Max"}                              |
