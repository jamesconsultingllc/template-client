# Client hosting template

Choose **Cloudflare Workers** for two Workers, native GitHub integration and branch previews, or **Azure Static Web Apps** for one app with production, development and pull request environments. Neither host runs by default.

The starter serves `public/index.html` with no build step. Replace it with your site. Only put files intended for visitors in `public`. Never put credentials there. If your project builds to another directory, adapt its build and publish paths before deploying.

## Start a new or existing repository

1. **New project:** On GitHub, choose **Use this template**, then **Create a new repository**. Copy the default branch only. Clone the new repository, not the template.
2. **Existing project:** Keep the repository and its history. On the setup branch described below, copy `hosting/` from this template, merge the relevant `.gitignore` rules and contributor instructions, and keep your README and site. Copy the starter only if you need it. Review any existing hosting before proceeding.
3. In the destination clone, use Git, Node.js 22.19 or newer with npm, and the [GitHub CLI](https://cli.github.com/). Run `gh auth login` if needed. Confirm `gh repo view` and `git remote get-url origin` identify the same client repository.

## Use Gitflow

Start with `main` as the production branch. If `develop` does not exist, create it once from `main`:

```sh
git switch main
git pull --ff-only
git switch -c develop
git push -u origin develop
```

If `develop` already exists, switch to it and run `git pull --ff-only`. Start setup with `git switch -c feature/hosting`. Run **one** provider's setup command below, review the generated files and include them in your first pull request (PR).

- **Features and bug fixes:** Branch `feature/*` or `bugfix/*` from `develop`. Open a PR back to `develop`, never directly to `main`.
- **Releases:** Branch `release/x.y.z` from `develop`. Stabilize it, merge by PR into `main`, tag the release, then merge the release changes back into `develop` by PR.
- **Hotfixes:** Branch `hotfix/x.y.z` from `main`. Merge by PR into `main`, tag the fix and merge it back into `develop` by PR.

Protect `main` and `develop` with required reviews and checks. Prefer merge commits for releases and back-merges to preserve shared history.

## Option 1: Cloudflare Workers

Cloudflare Workers Builds watches GitHub directly. **No GitHub Actions workflow or Cloudflare secrets in GitHub are needed.**

### Generate and verify locally

Run these commands in the destination repository root on `feature/hosting`. They do not deploy. Keep `--config wrangler.jsonc` in each command so Wrangler uses the file you reviewed instead of a framework's generated configuration.

```sh
node hosting/setup.cjs cloudflare
npx --yes wrangler@4.173.1 deploy --config wrangler.jsonc --env dev --dry-run
npx --yes wrangler@4.173.1 deploy --config wrangler.jsonc --env prod --dry-run
```

Setup adds [security headers](#security-headers) in `public/_headers`. It also writes `wrangler.jsonc` using the normalized repository name and numeric GitHub repository ID. For example, `my-site-12345-dev` and `my-site-12345-prod` are separate Workers, not versions of one Worker. Review the printed names. Do not copy another project's configuration or run a bare `wrangler deploy`.

### Create both Workers once

Merge setup into `develop` and ship it through a release PR to `main`. Use the same reviewed `public/` and generated `wrangler.jsonc` on both branches for this first deployment. Before connecting Builds, run:

```sh
git fetch origin
git switch main
git pull --ff-only
npx --yes wrangler@4.173.1 login
npx --yes wrangler@4.173.1 whoami
```

Confirm the destination Cloudflare account, enable its `workers.dev` subdomain and verify both names are unused. If you have multiple accounts, set `CLOUDFLARE_ACCOUNT_ID` in your shell to the intended account ID. Use credentials authorized to edit Workers Scripts in that account.

**Live operation:** The following command publishes the current static site publicly. It deploys dev first, then prod. It refuses local changes or a mismatch with either fetched branch. Wrangler creates missing Workers and **updates existing ones**. If prod fails, dev may already be live.

```sh
node hosting/setup.cjs cloudflare --provision
```

### Connect both Workers to GitHub

Authorize the [Cloudflare Workers and Pages GitHub App](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/) for the destination repository. In **Workers & Pages**, open each Worker and choose **Settings**, **Builds**, then **Connect**. Select the same repository, use its root, leave the build command blank and let Cloudflare create a build token for this project.

Set these values in each Worker's build configuration and **Branch control**. In Cloudflare, *production branch* means the live branch of that particular Worker.

| Worker suffix | Production branch | Enable Preview Builds |
| --- | --- | --- |
| `-prod` | `main` | No |
| `-dev` | `develop` | Yes |

- **Production deploy command:** `npx wrangler@4.173.1 deploy --config wrangler.jsonc --env prod`
- **Development deploy command:** `npx wrangler@4.173.1 deploy --config wrangler.jsonc --env dev`
- **Development preview command:** `npx wrangler@4.173.1 preview --config wrangler.jsonc --env dev`

These settings live in [Workers Builds, not Wrangler](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). For the Builds API, the branch is `git_repository.branch`, the deploy command is `production_settings.deploy_command`, and only dev needs `previews_enabled: true` and `previews_base_config.deploy_command` set to the preview command.

Push a feature branch and open a PR to `develop`. Cloudflare posts a preview link for the branch on the PR. Further pushes update it without replacing either live site. Dev previews run on **all** other branches, including `main`. They are branch-based, not one per PR. Check **Previews** in Cloudflare to manage or remove old previews. Treat preview URLs as public unless you configure access controls.

After setup, merging to `develop` updates the dev Worker. Releasing to `main` updates prod. Connect any production domain only to the prod Worker. Do not add a second deployment pipeline.

## Option 2: Azure Static Web Apps

1. Create a **new** Static Web App in the intended Azure subscription. Select **Other** as the deployment source and use deployment token authorization. Do not let the portal add a second workflow.
2. In Azure, use **Manage deployment token**. In the destination repository's **Settings**, **Secrets and variables**, **Actions**, save it as `AZURE_STATIC_WEB_APPS_API_TOKEN`. Never commit it. Restrict write access to trusted collaborators; this token can deploy to the entire app. Use GitHub environment secrets with required reviewers instead of repository secrets when approval is needed.
3. Run `node hosting/setup.cjs azure` on `feature/hosting`. This copies the inactive `hosting/azure.yml` to `.github/workflows/azure-static-web-apps.yml`. It also adds `public/staticwebapp.config.json` with [security headers](#security-headers). Review both before pushing. No Wrangler configuration is created.
4. Merge through Gitflow. A push to `main` publishes production. A push to `develop` updates a stable [branch preview environment](https://learn.microsoft.com/azure/static-web-apps/branch-environments). Allow enough staging slots for development plus concurrent PRs.

Same-repository PRs targeting `develop` or `main` upload an isolated preview on open, update or reopen. Find the URL in the Actions run's deployment link. Closing or merging the PR requests cleanup. Fork and Dependabot PRs do not receive deployments. The workflow publishes `public/` without running project build scripts.

## Security headers

Setup adds a strict Content Security Policy (CSP) and other security headers to `public/`, in the file your host reads. Both come from `hosting/security-headers.json`. Setup never overwrites a file you already have.

| Host | File |
| --- | --- |
| Cloudflare Workers | [`public/_headers`](https://developers.cloudflare.com/workers/static-assets/headers/) |
| Azure Static Web Apps | [`public/staticwebapp.config.json`](https://learn.microsoft.com/azure/static-web-apps/configuration#global-headers) |

The policy allows only scripts, styles, images, fonts and requests from your own site. It blocks inline `<script>` and `<style>` blocks, `style` and `onclick` attributes, and framing by other sites.

- **Add a third-party service:** Edit the generated file and allow that exact origin in the directive it needs, such as `script-src` or `frame-src`. Do not add `'unsafe-inline'`, `'unsafe-eval'` or `*`. Cloudflare Web Analytics, for example, stays blocked until you allow its script and reporting origins.
- **Use a build:** Make sure the file reaches the root of the published directory. Most frameworks copy `public/` for you.
- **Generate responses in code:** Neither file applies to responses from a Worker script, server-side rendering or an API. Send the same headers from that code. For rendered pages with inline scripts, create a random nonce for each response and put it in both the CSP and the script tags.
- **HTTPS only:** `Strict-Transport-Security` makes browsers refuse plain HTTP for a year. Add `includeSubDomains` only when every subdomain supports HTTPS.

After deploying, open each page with the browser console visible and fix any CSP errors. Run `curl -I <preview URL>` to confirm the headers.

## Verify or change hosting

Run `node --test hosting/setup.test.cjs` to check setup locally without cloud credentials. After connecting a host, verify that a feature PR shows the changed page at a preview URL while the live sites stay unchanged. Check development after merge and production after release.

Setup refuses templates, forks, root Wrangler configuration files and recognized deployment workflows. It cannot detect all external integrations. Before changing hosts, disconnect the old integration, retire its credentials and review removal of its configuration in a PR. Do not enable both providers.
