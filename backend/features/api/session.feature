@wip
Feature: Login and logout
  A trainer logs in with their personal access key only; the key alone identifies
  the trainer. After that a session cookie authenticates every request, so the key
  is sent only once. Five failed logins from the same address within 15 minutes
  block further attempts.

  Background:
    Given the trainer configuration:
      | trainerId                | name         | accessKey                          |
      | max.muster@example.org   | Max Muster   | max-muster-access-key-0123456789ab |
      | erika.muster@example.org | Erika Muster | erika-muster-access-key-0123456789 |

  Scenario: The access key identifies the trainer
    When a visitor logs in with the access key "erika-muster-access-key-0123456789"
    Then the response status is 204
    And a session cookie is set
    When the visitor asks who is logged in
    Then the response status is 200
    And the logged-in trainer is "Erika Muster" with the email "erika.muster@example.org"

  Scenario: An unknown access key is rejected
    When a visitor logs in with the access key "not-a-valid-access-key-0123456789ab"
    Then the response is an error "Unauthenticated" with status 401
    And no session cookie is set

  Scenario: Without a session the trainer is unknown
    When the visitor asks who is logged in
    Then the response is an error "Unauthenticated" with status 401

  Scenario: Logging out ends the session
    Given "max.muster@example.org" is logged in
    When the trainer logs out
    Then the response status is 204
    And the session cookie is removed
    When the visitor asks who is logged in
    Then the response is an error "Unauthenticated" with status 401

  Scenario: The session ends as soon as the trainer is removed from the configuration
    Given "max.muster@example.org" is logged in
    When the backend restarts without "max.muster@example.org" in the trainer configuration
    And the visitor asks who is logged in
    Then the response is an error "Unauthenticated" with status 401

  Scenario: Five failed logins block further attempts
    Given a visitor has failed to log in 5 times
    When a visitor logs in with the access key "max-muster-access-key-0123456789ab"
    Then the response is an error "TooManyRequests" with status 429
    And no session cookie is set

  Scenario: A successful login does not count as a failed attempt
    Given a visitor has failed to log in 4 times
    And a visitor has logged in with the access key "max-muster-access-key-0123456789ab"
    When a visitor logs in with the access key "not-a-valid-access-key-0123456789ab"
    Then the response is an error "Unauthenticated" with status 401
