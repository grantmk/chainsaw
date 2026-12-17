# 0012. Agent-driven provisioning from high-privilege bootstrap keys

- **Status:** Accepted (goal and guardrails) · Proposed (tooling: Pulumi TypeScript + a `chainsaw` CLI; secrets manager). Expo is no longer a provisioned service ([0020](0020-no-expo-paid-services.md)). Production approval gates refined by [0013](0013-environments-and-automatic-promotion.md): releases through the pipeline are pre-approved by `promotion.config.ts`. Tooling replaced by [0047](0047-provision-step-ensure-steps.md) (ensure-steps, not Pulumi, for now)
- **Date:** 2026-11-30

## Context
The purpose of chainsaw is that the owner provides high-privilege API keys for every service and an AI agent sets up everything an API allows: Cloudflare, VPS, AWS SES, GitHub, PostHog, Expo, App Store Connect, Google Play, Microsoft Partner Center. Analysis per service is in [PROVISIONING.md](../PROVISIONING.md).

Two hard facts shape the design:
1. **Not everything has an API.** Examples: creating an App Store or Play app record, Apple privacy labels, content-rating questionnaires, identity and tax verification. These stay human (or agent-assisted), so the process must **pause, guide, check, and resume**.
2. **The combined keys amount to total control of the business** (store updates to every user, code-signing identities, DNS, the database). The design must limit the damage if they leak or the agent is manipulated.

## Decision

### Goal and guardrails (accepted)
- The agent provisions **everything an API supports**. For the rest it prepares exact values or drafted answers, tells the owner what to do, checks the result through the API, and continues.
- **Keys live only in a secrets manager.** They're injected into the provisioning process at runtime, never pasted into chat, never committed.
- **Bootstrap, then step down.** Bootstrap keys mint scoped credentials. CI and servers only hold scoped ones. Bootstrap keys are rotated after initial setup.
- **Approval gates** for anything costly, public, permanent, touching production DNS, or emailing real people (list in PROVISIONING.md).
- **Idempotent and resumable:** every step checks current state first. Re-running is always safe.
- **The agent runs provisioning code from this repo; it doesn't improvise API calls.** New capabilities are added as code (reviewed, versioned), then run.
- **Sessions holding bootstrap keys do only provisioning** (prompt-injection hygiene).
- **An audit log** of every change (no secret values).

### Tooling (proposed)
- **Pulumi (TypeScript)** for everything with a mature provider (Cloudflare, AWS, GitHub, Hetzner/DigitalOcean): shows a diff before applying, records state, and detects drift. Keeps [0001](0001-typescript-monorepo.md)'s one-language rule. State is stored in the private R2 bucket (S3-compatible backend), not Pulumi Cloud; secrets in state are encrypted.
- **A `chainsaw` CLI** (`tools/chainsaw`, TypeScript) is the single entry point. It orchestrates Pulumi runs plus imperative, idempotent "ensure" steps for services without good providers:
  - App Store Connect API
  - Google Play Developer API
  - Partner Center MSI/EXE submission API
  - fastlane / signing credentials ([0020](0020-no-expo-paid-services.md))
  - PostHog API

  Each step declares: the keys it needs, the outputs it produces, and its kind (🤖 / 🤝 / 🧍 / gated).
- **Secrets manager:** **Infisical** (open source: MIT-licensed core and CLI). Use Infisical Cloud to start; self-hosting is possible later, but **not on the app VPS**, because rebuilding a dead VPS needs the secrets. Machine identities give the agent and CI access scoped per environment, and `infisical run` injects secrets as environment variables. An **offline backup** (a periodic export encrypted with `age`, kept by the owner outside Infisical and Cloudflare) protects keys that can't be recovered if lost.
  - Alternatives: SOPS + age (fully open source, encrypted files in git, no server; but no audit log or per-identity access).
  - Also considered: 1Password (proprietary), Bitwarden Secrets Manager (source-available Bitwarden License, not open source), Doppler (proprietary).

## Alternatives considered
- **Agent improvises API calls each time:** fastest to start, but not reviewable, not repeatable, and the easiest to manipulate. Rejected.
- **OpenTofu/Terraform (HCL):** equally capable, larger provider ecosystem, very well known to agents. Not chosen only because Pulumi TypeScript keeps one language. A reasonable swap if a needed provider exists only for Terraform.
- **fastlane for the stores:** covers some gaps (e.g. app record creation and privacy labels via an Apple ID session), but needs Apple ID + 2FA rather than API keys. Used only for 🤝 steps where the owner does the 2FA login.
- **Keys in `.env` files on disk:** simple, but easy to leak (backups, screen shares, accidental commits) and no rotation story. Allowed only as a local fallback, never committed.

## Consequences
- A new app's infrastructure goes from "a weekend of clicking" to a guided run, and recurring release work is fully automated.
- The first run per account still has a list of human steps, and the docs say so plainly rather than promising full automation.
- Store and vendor APIs change. Each ensure-step needs a check that fails clearly when an API changes, plus an entry in DEBUGGING.md's known gotchas when one does.
- More code to maintain (the CLI). It's the core of what chainsaw offers, so it's worth it.
