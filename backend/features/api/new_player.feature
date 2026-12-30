Feature: Creating a new player
  The squad stays readable whatever a trainer enters for a new player.

  Background:
    Given the trainer configuration:
      | trainerId              | name       | accessKey                          |
      | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
    And the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
    And "max.muster@example.org" is logged in

  Rule: Only the first name is required

    Scenario: A complete player is added
      When the trainer creates a player for team 1 with the date of birth "2012-01-01"
      Then the response status is 201
      When the trainer lists the squad of team 1
      Then the response status is 200

    Scenario: A player with only a first name is added
      When the trainer creates a player for team 1 with only the first name "Kim"
      Then the response status is 201
      When the trainer lists the squad of team 1
      Then the squad is:
        | firstName | lastName | birthDate |
        | Kim       | ""       |           |
      And the profile statuses in the squad are "ok"

    Scenario: A player without a first name is rejected
      When the trainer creates a player for team 1 with only the first name " "
      Then the response is an error "ValidationError" with status 400

    Scenario: A date of birth in the future is rejected
      When the trainer creates a player for team 1 with the date of birth "2999-01-01"
      Then the response is an error "ValidationError" with status 400

    Scenario: A name with more than 50 characters is rejected
      When the trainer creates a player for team 1 with a last name of 51 characters
      Then the response is an error "ValidationError" with status 400

  Rule: A damaged profile does not hide the rest of the squad

    Scenario: One of two profiles cannot be read
      Given team 1 has the squad "Anna, Ben"
      And the profile of "Ben" is damaged
      When the trainer lists the squad of team 1
      Then the response status is 200
      And the last names in the squad are "Anna, Profil nicht lesbar"
      And the profile statuses in the squad are "ok, unreadable"

    Scenario: A player with a damaged profile can still be rated
      Given team 1 has the squad "Ben"
      And team 1 has the training "Tuesday" on 2026-09-02
      And the profile of "Ben" is damaged
      When the trainer changes the rating field "attendance" of "Ben" in the training "Tuesday" from null to "present"
      Then the response status is 200
      And the field "lastName" of the rating in the response is "Profil nicht lesbar"
      And the field "profileStatus" of the rating in the response is "unreadable"
