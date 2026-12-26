Feature: Select one host for a new or existing GitHub client repository
  Scenario: Cloudflare Workers Builds
    When I select Cloudflare in a client repository
    Then the project has repository-specific dev and prod Worker environments
    And the dev Worker supports isolated native branch previews
    And no GitHub Actions workflow is installed

  Scenario: First deployment is explicit
    Given main and develop have the same reviewed site and generated configuration
    When I explicitly provision Cloudflare
    Then Wrangler deploys dev first and prod only if dev succeeds
    And both deployments use the validated wrangler.jsonc even if a framework left a config redirect
    And the setup refuses to deploy a different repository's Worker configuration

  Scenario: Azure Static Web Apps
    When I select Azure in a client repository
    Then only the Azure deployment workflow is installed
    And main publishes production, develop publishes development and pull requests use previews

  Scenario: Security headers for the selected host
    When I select a host in a client repository
    Then public has a strict Content Security Policy and security headers in the file that host reads
    And the other host's headers file is not added

  Scenario: Protect existing security headers
    Given the project already has the selected host's headers file
    When I set up hosting
    Then that file is left unchanged and setup asks me to review it

  Scenario: Protect existing setup
    Given the project already has a hosting configuration
    When I try to set up hosting again
    Then the existing configuration and client files are left unchanged
