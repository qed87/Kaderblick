Feature: Team crest
  The frontend crops the crest and sends the original and the cropped image as
  JPEG, each up to 5 MB. The backend only checks type and size; it does not edit
  the images. The files are written before the event, and removed after it.

  Background:
    Given the trainer configuration:
      | trainerId              | name       | accessKey                          |
      | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
    And the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
    And "max.muster@example.org" is logged in

  Scenario: Uploading a crest
    When the trainer uploads a crest for team 1
    Then the response status is 200
    And the ETag is the revision of team 1
    And the team in the response has a crest
    And both crest images of team 1 are stored

  Scenario Outline: Reading the crest
    Given team 1 has a crest
    When the trainer reads the <variant> crest of team 1
    Then the response status is 200
    And the response is the <variant> crest as JPEG

    Examples:
      | variant  |
      | cropped  |
      | original |

  Scenario: A team without crest has no crest image
    When the trainer reads the cropped crest of team 1
    Then the response status is 404

  Scenario: Removing the crest
    Given team 1 has a crest
    When the trainer removes the crest of team 1
    Then the response status is 204
    And team 1 has no crest files
    When the trainer reads team 1
    Then the team in the response has no crest

  Scenario: Creating a team with a crest
    When the trainer creates the team "U17" for the season "2026_27" with a crest
    Then the response status is 201
    And both crest images of team 2 are stored
    When the trainer reads team 2
    Then the team in the response has a crest

  Scenario Outline: Only JPEG images up to 5 MB are accepted
    When the trainer uploads a crest for team 1 whose <part> image is <problem>
    Then the response is an error "<error>" with status <status>
    And team 1 has no crest files

    Examples:
      | part     | problem          | error                | status |
      | cropped  | a PNG image      | UnsupportedMediaType | 415    |
      | original | a PNG image      | UnsupportedMediaType | 415    |
      | cropped  | larger than 5 MB | PayloadTooLarge      | 413    |
      | original | missing          | ValidationError      | 400    |

  Scenario Outline: Unknown and deleted teams have no crest
    Given the teams:
      | teamId | name | season  |
      | 2      | U17  | 2026_27 |
    And team 2 has been deleted
    When the trainer uploads a crest for team <teamId>
    Then the response is an error "<error>" with status 404
    And team <teamId> has no crest files

    Examples:
      | teamId | error        |
      | 2      | TeamDeleted  |
      | 9      | TeamNotFound |
