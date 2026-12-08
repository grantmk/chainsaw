# 0030. Each app gets its own GitHub repository at the start, made with the GitHub CLI

- **Status:** Accepted
- **Date:** 2026-12-08
- **Amends:** [0027](0027-assistant-local-setup-gui.md) (adds a GitHub step after Details) and the GitHub section of `docs/PROVISIONING.md` (the repo is no longer made during provisioning)

## Context

A new app starts as a copy of chainsaw, so its `origin` usually still points at the template. Until now, `docs/PROVISIONING.md` had the agent create the app's repo with the GitHub bootstrap token during provisioning, which comes late (after accounts, keys and servers). But work starts much earlier: kickoff writes `docs/SPEC.md` and files GitHub issues straight away, and an owner running several projects on one machine needs each folder backed up and kept apart from the start. Pushing to `origin` before then would target the template.

## Decision

- **A GitHub step in the Assistant, right after Details.** It's done when `origin` is a GitHub repository other than the template. Kickoff's first steps (the spec and its issues) then land in the app's own repo.
- **The GitHub CLI (`gh`) does the work, with the person's own login.** No token passes through the Assistant: `gh auth login` runs in one of the Assistant's terminals (typed, not run) and uses GitHub's browser sign-in. The Assistant runs `gh repo create <owner>/<name> --private --source . --remote origin --push`.
  - **Owner:** the signed-in account or one of its organisations. **Name:** the app's `slug` by default. **Private** unless the person ticks Public.
  - **Or link an existing repo** (`owner/name`); it must be visible to the person's `gh` login.
- **The template stays reachable as `upstream`:** if `origin` points at the chainsaw template (`TEMPLATE_REPO` in `packages/config/src/template.ts`), it's renamed to `upstream` before the new repo becomes `origin` (or dropped if an `upstream` already exists). The pushed history includes the template's, so template updates merge with `git pull upstream main`.
- **Never overwrite another remote:** if `origin` points anywhere else, the step stops and says how to rename it.
- **Without the Assistant,** `/chainsaw-kickoff` runs the same `gh` commands.
- **Provisioning keeps the rest** of GitHub (branch protection, any deploy key) with the bootstrap token, on the repo that `origin` names.

## Alternatives considered

- **Create it during provisioning with the bootstrap token (the old plan):** too late, and it means storing a high-privilege token before anything else works.
- **A GitHub template repository (`gh repo create --template`):** GitHub copies the files without history, so later `upstream` merges have unrelated histories.
- **Calling the GitHub API ourselves (Octokit) with a token we store:** rebuilds what `gh` already does, sign-in included, and puts a token in our hands.

## Consequences

- `gh` is a development tool, like Docker: `chainsaw doctor` notes a missing repo, and `chainsaw platform-check`'s `tools` step reports `gh` (a warning when missing).
- The step's tests use a fake `gh` and real git; creating a real repo is a [manual check](../PLATFORMS.md#manual-checks), because the automated check must not create anything on GitHub.
- The template repo itself (developing chainsaw) never passes this step; skip it there.
