# 0047. Provision step: ensure-steps with approvals, not Pulumi (for now)

- **Status:** Accepted. Replaces the tooling part of [0012](0012-agent-driven-provisioning.md) (Pulumi) for the services built so far; 0012's goal and guardrails stand
- **Date:** 2026-12-17

## Context
The Assistant's Provision step is where the owner's choices (the domain on the Details step, the server on the Servers step) become real things in their accounts. [0012](0012-agent-driven-provisioning.md) proposed Pulumi (TypeScript) for everything with a provider, plus imperative "ensure" steps for the rest, under a `chainsaw` CLI.

The first things to build are the Cloudflare zone, a deploy key, the provider's firewall, the server(s), the servers' DNS names and a readiness check. Building them showed what the owner needs from the page:
- **Approval per action, in their words.** "Buy a Hetzner CX33 in Nuremberg for €6.49 a month?" is one button; the zone, the key and the firewall cost nothing and need none. Pulumi applies a whole stack at once: gating one resource means splitting stacks or targeting single resources (`--target`), and its preview speaks in resource URNs.
- **Steps that wait on a person**, sometimes for days: the zone is only active once the owner changes the nameservers at the registrar. Pulumi has no "waiting on you" state between resources.
- **Nothing to install and no state to bootstrap.** Pulumi needs its CLI (a separate binary on each OS) and a state backend. 0012 put the state in an R2 bucket that provisioning itself has to make first. Every resource here has a stable name (`<slug>-production`, `<slug>-deploy`), so each step can find what exists by asking the API: the provider's account is the state.

## Decision
- **`tools/chainsaw/src/provision`**: a list of ensure-steps. Each one has an id, a title, a kind (🤖 agent, 🤝 assisted, 🧍 human), the steps it comes after, `check` (read-only: done, to do, or waiting on someone) and `apply`. A step that costs money or changes something live returns a **gate** with the question in plain words. The gate's id carries the terms (size, place, price, old and new address), so an approval never covers terms that changed after it was given.
- **Plan and apply.** `plan` runs every check and never changes anything. `apply` goes through the steps in order: it applies each step that's to do and isn't gated (or is gated and approved), records what it did, and checks again. It skips steps whose earlier steps aren't done yet, and it never stops the rest because one is waiting. Running it twice changes nothing the second time, so it can be stopped and resumed anywhere.
- **The first steps:**
  1. The domain on Cloudflare: makes the zone if it isn't there (free). Then it waits, showing the two nameservers, until the owner changes them at the registrar.
  2. The deploy key: an ed25519 SSH key made with **ssh2**'s key generator and saved into the app's keys file (`DEPLOY_SSH_PRIVATE_KEY`, `DEPLOY_SSH_PUBLIC_KEY`). It's never shown, and losing it only means making another.
  3. The deploy key on the provider (`<slug>-deploy`) and the provider's firewall (`<slug>`, which lets in SSH, HTTP and HTTPS only).
  4. Each server (gated: costs money): Ubuntu 24.04, the chosen size and place. cloud-init makes a `deploy` user that only the deploy key opens and puts it in the `docker` group. It turns off root and password logins, installs Docker and unattended upgrades, and turns on ufw.
  5. The servers' DNS names (`server.<domain>`, and `staging-server.<domain>` with a separate staging server): A and AAAA records, not proxied, so SSH reaches them. Adding a name that isn't there needs no approval. Changing one that points somewhere else is gated.
  6. Each server ready: ssh2 connects as `deploy`, waits for cloud-init to finish and checks Docker.
- **The Assistant's Provision step** shows the plan in words. **Set up** runs apply in the background while the page shows progress, an approval card for each gate, and the exact instructions while a step waits on the owner. The step is done when every step is done. `pnpm chainsaw provision [--apply] [--approve <gate>]` runs the same code for the agent.
- **An audit log**, one line per change and no secret values, is appended to `<slug>.provision.log` next to the app's keys file. It's in the key store, so it moves with the keys (and any sync folder the owner chose).
- Talking to Cloudflare, Hetzner and DigitalOcean is plain `fetch` with Zod parsing, as the Keys, Servers and tunnel code already do.

## Alternatives considered
- **Pulumi as 0012 proposed:** diffs, state and drift detection come free. But per-resource approvals, waiting on a person and readable words for the owner would all be built around it. It also needs a CLI install per OS and an R2 state bucket created before it can run. Worth taking again when there are many resources with dependencies (R2 buckets, SES, Access policies). The ensure-steps then become thin steps that run a Pulumi stack each.
- **OpenTofu/Terraform:** the same trade-offs, plus HCL.
- **The providers' own SDKs** (`cloudflare`, `@digitalocean/dots`; Hetzner has no official one): each pulls a large generated client for the handful of calls used here. The existing code already uses `fetch` with Zod for the same APIs.
- **The `ssh` and `ssh-keygen` commands** instead of ssh2: present on macOS, Linux and current Windows. But their prompts (host keys, passphrases) and the key file's permissions differ per OS. ssh2 is pure JavaScript and behaves the same everywhere.

## Consequences
- Each ensure-step needs a test against a stand-in of its API (`provision/fake.ts`), and the first run against a real account is a manual check in PLATFORMS.md.
- Drift isn't detected beyond what each check looks at (a server resized by hand isn't noticed).
- Docker publishes ports past ufw. The provider's firewall is what actually keeps other ports closed (Known gotchas in DEBUGGING.md).
- The rest of Phase 7 (R2, SES, PostHog, the stores) is added as more steps on the same list.
