## Project context

Astolfo Bot is a WhatsApp bot intended to liven up group conversations. The repository currently contains a Nuxt app built with Vue and TypeScript. Its landing page in `app/pages/index.vue` introduces the bot. WhatsApp integration and bot interactions are pending.

## GitHub Flow

- Before starting any change, update local `main` from `origin/main` and create a new branch from the updated `main`.
- Push the branch and open a pull request targeting `main`. Merge the change through the pull request.
- After the pull request is merged, switch back to `main`, update it from `origin/main`, and delete the branch locally and on the remote.

## End-to-end tests

Every route must have an end-to-end test that sends a real HTTP request to the running Nuxt server and uses a real PostgreSQL instance. Run the tests without mocking the server or database.

## Agent skills

### Issue tracker

Track issues and specs in GitHub Issues for `cairocampos/astolfo-bot` using `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

This repo has a single context with a root `GLOSSARY.md` and ADRs in `docs/adr/`. See `docs/agents/domain.md`.
