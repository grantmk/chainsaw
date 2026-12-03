# Agent skills

The skills every agent gets in an app built from chainsaw: what they are, when to use each, and how they're managed. Decision: [ADR 0026](adr/0026-agent-skills-referenced-and-pinned.md).

## How it works

| Step | Command | What happens |
| --- | --- | --- |
| Declared | root `package.json` → `"skills"` | Each source pinned to a full commit SHA, with the skills we use from it. Nothing downloaded. |
| Template | `pnpm bootstrap` (runs `pnpm skills:local`) | Links only chainsaw's own skills (`packages/agent-skills`). |
| Kickoff | `pnpm skills:sync` (step 5 of `/chainsaw-kickoff`) | Downloads the pinned skills, writes `skills-lock.json` (commit it), links them for Claude Code and `.agents/skills/` (Codex, Cursor, Gemini CLI, Copilot…). |
| Every clone after | `pnpm bootstrap` | Restores the same pinned set. |
| Checking for updates | `pnpm skills:update` | Lists newer upstream commits. Nothing changes until you bump a `ref`. |

Downloaded skill files are git-ignored; `package.json` + `skills-lock.json` are the record.

## Which skill when

| Phase | Skill | Source | Use it to |
| --- | --- | --- | --- |
| **Start** | `/chainsaw-kickoff` | chainsaw | Go from an idea to a configured, running, documented project (routes to the skills below) |
| Think | `/grill-with-docs`, `/grilling` | mattpocock/skills | Interrogate an idea or plan until it holds; resolve vocabulary into `GLOSSARY.md` |
| Plan | `/to-spec`, `/to-tickets` | mattpocock/skills | Turn the agreed idea into `docs/SPEC.md` and small GitHub issues |
| Decide | `/domain-modeling` | mattpocock/skills | Write and maintain ADRs in `docs/adr/` and the glossary |
| Design | `/codebase-design`, `/prototype` | mattpocock/skills | Shape modules and seams; throwaway prototypes for open design questions |
| Research | `/research` | mattpocock/skills | Read primary sources and record findings |
| Build | `/chainsaw-feature` | chainsaw | Add a table, route, screen or job the chainsaw way (recipe in ARCHITECTURE.md) |
| Build | `/tdd` | mattpocock/skills | Red, green, refactor |
| Build (app) | `expo-overview`, `expo-router`, `expo-data-fetching`, `expo-project-structure`, `expo-native-ui`, `expo-dev-client`, `expo-module`, `expo-upgrade` | expo/skills | Current Expo APIs (SDK changes fast; these track it) |
| Build (app) | `vercel-react-native-skills`, `vercel-composition-patterns` | vercel-labs/agent-skills | React Native performance and component composition |
| Build (site) | `wp-block-themes`, `wp-plugin-development`, `wp-wpcli-and-ops`, `wp-performance` | WordPress/agent-skills | The WordPress marketing site |
| Test | `playwright-cli` | microsoft/playwright-cli | Drive and test the web app and admin in a browser |
| Debug | `/chainsaw-trace`, `/diagnosing-bugs` | chainsaw, mattpocock/skills | From an error code or bug report to a failing test and a fix |
| Review | `/code-review` | mattpocock/skills | Review against the repo's standards and the spec |
| Review | `differential-review`, `sharp-edges`, `supply-chain-risk-auditor` | trailofbits/skills | Security review of a diff, footguns, risky dependencies |
| Finish | `/verification-before-completion` | obra/superpowers | Prove it works before saying it's done |
| Human steps | `/wizard` | mattpocock/skills | Walk the owner through steps only they can do (store accounts, DNS, keys) |
| Writing for agents | `/writing-for-agents`, `skill-creator` | mattpocock/skills, anthropics/skills | Write CLAUDE.md/AGENTS.md text and new skills |

Matt Pocock's skills read their configuration from [`docs/agents/`](agents/) (domain docs, issue tracker), already set up for this repo, so `setup-matt-pocock-skills` isn't needed.

## Left out on purpose

| Skipped | Why |
| --- | --- |
| Expo `eas-*` skills | We use no Expo paid services ([0020](adr/0020-no-expo-paid-services.md), [0018](adr/0018-self-hosted-ota-updates.md)) |
| Vercel `react-best-practices`, `deploy-to-vercel`, `vercel-*` | Next.js / Vercel-centric; we deploy with Kamal |
| PostHog integration skills | They add raw PostHog calls; ours go through `packages/telemetry` |
| Better Auth skills | Useful, but the repo has no licence file yet; revisit when it does |
| Cloudflare skills | Workers-centric; we use only DNS and R2 |
| The rest of obra/superpowers | Overlaps Matt Pocock's set; two methodologies give conflicting triggers |
| Anthropic `webapp-testing` | `playwright-cli` from the Playwright team covers it |
| Community ADR / "thinking" skills | Unvetted; `domain-modeling` and `grilling` cover the need |

## Adding or updating a skill

1. Check it: maintained, licensed, fits the stack, contradicts no ADR. Read it; it will run with the agent's full permissions.
2. Reference it in `package.json` `"skills"` with a **full 40-character commit SHA** and the skill's **frontmatter `name`** (it can differ from the folder name).
3. `pnpm skills:sync`, read any security warnings, try the skill, commit `skills-lock.json` and this table.

Editing chainsaw's own skills (`packages/agent-skills/skills/*`): run `pnpm skills:local` and commit `skills-lock.json` with the change. Skills follow the [agentskills.io](https://agentskills.io) format; write them with `/writing-for-agents`.
