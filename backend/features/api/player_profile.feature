Feature: Editing the profile of a player
  Name, date of birth, strong foot and photo belong to the player, not to a
  team. A change applies in every team of the player.

  Background:
    Given the trainer configuration:
      | trainerId              | name       | accessKey                          |
      | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
    And the teams:
      | teamId | name | season  |
      | 1      | U19  | 2026_27 |
      | 2      | U17  | 2025_26 |
      | 3      | U15  | 2024_25 |
    And "max.muster@example.org" is logged in

  Rule: A change applies in every team of the player

    Scenario Outline: Changing one field
      Given team 1 has the player "Lena" "Brandt"
      And "Brandt" is also in team 2
      When the trainer changes the profile field "<field>" of "Brandt" from <previous> to <value>
      Then the response status is 200
      And the field "<field>" of the player is <value>
      And teams "1, 2" have been told about the change

      Examples:
        | field      | previous     | value        |
        | firstName  | "Lena"       | "Helena"     |
        | lastName   | "Brandt"     | "Beispiel"   |
        | birthDate  | "2012-01-01" | "2012-02-01" |
        | strongFoot | null         | "left"       |

    Scenario: Teams without the player are not told
      Given team 1 has the player "Lena" "Brandt"
      When the trainer changes the profile field "firstName" of "Brandt" from "Lena" to "Helena"
      Then teams "1" have been told about the change

    Scenario: Saving the same value again changes nothing
      Given team 1 has the player "Lena" "Brandt"
      When the trainer changes the profile field "firstName" of "Brandt" from "Lena" to "Lena"
      Then the response status is 200
      And teams "" have been told about the change

  Rule: A trainer does not overwrite the change of another trainer unnoticed

    Scenario: The field has been changed in the meantime
      Given team 1 has the player "Lena" "Brandt"
      When the trainer changes the profile field "firstName" of "Brandt" from "Leni" to "Helena"
      Then the response is an error "EditConflict" with status 409

  Rule: The same limits apply as for a new player

    Scenario Outline: Values that are not allowed
      Given team 1 has the player "Lena" "Brandt"
      When the trainer changes the profile field "<field>" of "Brandt" from <previous> to <value>
      Then the response is an error "ValidationError" with status 400

      Examples:
        | field     | previous     | value        |
        | firstName | "Lena"       | " "          |
        | birthDate | "2012-01-01" | "2999-01-01" |

    Scenario Outline: Last name and date of birth can be removed and added again
      Given team 1 has the player "Lena" "Brandt"
      When the trainer changes the profile field "<field>" of "Brandt" from <value> to <empty>
      Then the response status is 200
      When the trainer changes the profile field "<field>" of "Brandt" from <empty> to <value>
      Then the response status is 200

      Examples:
        | field     | value        | empty |
        | lastName  | "Brandt"     | ""    |
        | birthDate | "2012-01-01" | null  |

    Scenario: A deleted player cannot be edited
      Given team 1 has the player "Lena" "Brandt"
      And the profile of "Brandt" has been deleted
      When the trainer changes the profile field "firstName" of "Brandt" from "Lena" to "Helena"
      Then the response is an error "PlayerNotFound" with status 404

  Rule: A damaged profile is repaired by entering all of it again

    Scenario: A single field cannot be changed
      Given team 1 has the player "Lena" "Brandt"
      And the profile of "Brandt" is damaged
      When the trainer changes the profile field "firstName" of "Brandt" from "" to "Lena"
      Then the response is an error "ProfileUnreadable" with status 409

    Scenario: Repairing the profile
      Given team 1 has the player "Lena" "Brandt"
      And the profile of "Brandt" is damaged
      When the trainer enters the profile of "Brandt" again
      Then the response status is 200
      And the field "profileStatus" of the player is "ok"
      And teams "1" have been told about the change
      When the trainer lists the squad of team 1
      Then the last names in the squad are "Brandt"

    Scenario: Another trainer has already repaired the profile
      Given team 1 has the player "Lena" "Brandt"
      When the trainer enters the profile of "Brandt" again
      Then the response is an error "EditConflict" with status 409

    Scenario: A deleted player is not brought back
      Given team 1 has the player "Lena" "Brandt"
      And the profile of "Brandt" has been deleted
      When the trainer enters the profile of "Brandt" again
      Then the response is an error "PlayerNotFound" with status 404

  Rule: A player has at most one photo

    Scenario: Uploading a photo
      Given team 1 has the player "Lena" "Brandt"
      And "Brandt" is also in team 2
      When the trainer uploads a photo of "Brandt"
      Then the response status is 200
      And the field "hasPhoto" of the player is true
      And teams "1, 2" have been told about the change

    Scenario Outline: Showing the photo
      Given team 1 has the player "Lena" "Brandt"
      And the trainer has uploaded a photo of "Brandt"
      When the trainer opens the <variant> photo of "Brandt"
      Then the response is the <variant> photo as JPEG

      Examples:
        | variant  |
        | original |
        | cropped  |

    Scenario: A photo that is not a JPEG is rejected
      Given team 1 has the player "Lena" "Brandt"
      When the trainer uploads a PNG image as photo of "Brandt"
      Then the response is an error "UnsupportedMediaType" with status 415

    Scenario: A deleted player gets no new photo
      Given team 1 has the player "Lena" "Brandt"
      And the profile of "Brandt" has been deleted
      When the trainer uploads a photo of "Brandt"
      Then the response is an error "PlayerNotFound" with status 404

    Scenario: Removing the photo
      Given team 1 has the player "Lena" "Brandt"
      And the trainer has uploaded a photo of "Brandt"
      When the trainer removes the photo of "Brandt"
      Then the response status is 204
      When the trainer opens the cropped photo of "Brandt"
      Then the response is an error "PhotoNotFound" with status 404

    Scenario: Removing a photo that does not exist changes nothing
      Given team 1 has the player "Lena" "Brandt"
      When the trainer removes the photo of "Brandt"
      Then the response status is 204
      And teams "" have been told about the change
