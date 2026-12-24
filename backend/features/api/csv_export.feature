Feature: Exporting ratings as CSV

  Rule: A comment belongs to one player in one appointment

    Scenario: A player has different comments in two matches
      Given the trainer configuration:
        | trainerId              | name       | accessKey                          |
        | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
      And the teams:
        | teamId | name | season  |
        | 1      | U19  | 2026_27 |
      And team 1 has the squad "Anna"
      And team 1 has the match "First" on 2026-09-01
      And team 1 has the match "Second" on 2026-09-08
      And "max.muster@example.org" is logged in
      And the trainer has marked all players as starting in the match "First"
      And the trainer has marked all players as starting in the match "Second"
      And the trainer has written the comment "Strong start" about "Anna" in the match "First"
      And the trainer has written the comment "Tired legs" about "Anna" in the match "Second"
      When the trainer exports the ratings of team 1
      Then the exported comments are:
        | date       | comment      |
        | 01.09.2026 | Strong start |
        | 08.09.2026 | Tired legs   |

  Rule: The file opens correctly in a German Excel

    Background:
      Given the trainer configuration:
        | trainerId              | name       | accessKey                          |
        | max.muster@example.org | Max Muster | max-muster-access-key-0123456789ab |
      And the teams:
        | teamId | name       | season  |
        | 1      | Köln/Süd 1 | 2026_27 |
      And team 1 has the squad "Anna, Ben"
      And "max.muster@example.org" is logged in

    Scenario: German values, decimal commas and empty cells for players who did not take part
      Given team 1 has the match "Cup" on 2026-09-01
      And the trainer has changed the rating field "participation" of "Ben" in the match "Cup" from null to "absent"
      And the trainer has changed the rating field "participation" of "Anna" in the match "Cup" from null to "substitute"
      And the trainer has changed the rating field "grade" of "Anna" in the match "Cup" from null to 2.5
      And the trainer has changed the rating field "attributes.effort" of "Anna" in the match "Cup" from null to 4
      And the trainer has changed the rating field "cards.yellow" of "Anna" in the match "Cup" from false to true
      And the trainer has changed the rating field "comment" of "Anna" in the match "Cup" from null to "=1+1; \"ok\""
      When the trainer exports the ratings of team 1
      Then the download is named "Bewertungen_Köln_Süd 1_2026_27.csv"
      And the exported lines are:
        """
        Art;Datum;Spieltag-Nr.;Gegner;Ort;Wettbewerb;Tore Team;Tore Gegner;Dauer;Thema;Schwerpunkte;Rückennummer;Position;Vorname;Name;Teilnahme;Leistungsnote;Fairness;Einsatz & Laufbereitschaft;Technik;Spielverständnis;Zweikampf;Teamgeist;Tore;Vorlagen;Paraden;Gelb;Gelb-Rot;Rot;Kommentar
        Spieltag;01.09.2026;;;;;;;;;;;;Test;Anna;Eingewechselt;2,5;;4;;;;;0;0;0;1;0;0;"'=1+1; ""ok"""
        Spieltag;01.09.2026;;;;;;;;;;;;Test;Ben;Nicht dabei;;;;;;;;;;;;;;
        """

    Scenario: The end of the period is before its start
      When the trainer exports the ratings of team 1 with from=2026-10-01&to=2026-09-01
      Then the response is an error "ValidationError" with status 400

    Scenario: An unknown kind of appointment
      When the trainer exports the ratings of team 1 with types=match,party
      Then the response is an error "ValidationError" with status 400
