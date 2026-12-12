# Accounts and Keys Steps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** The Assistant's Accounts and Keys steps. Accounts is a checklist of what to sign up for. Keys saves each bootstrap key into Infisical and proves it works with one read-only call.

**Architecture:** `tools/chainsaw/src/keys/` holds the logic, which works without a browser:
- the Infisical REST client;
- the credential store (OS keychain, with a file fallback);
- the catalogues of accounts and keys;
- the key checks.

`apps/assistant` adds the routes, the two steps and the UI. Everything that touches the network takes an injected `fetch`, so the tests and the e2e never reach real services.

**Tech Stack:** Infisical REST v4 and v1/v2; `@napi-rs/keyring` 2.1.2; `jose` 6.3.1; `@smithy/signature-v4` 5.7.6 with `@smithy/hash-node` 4.5.2; `google-auth-library` (already used); Zod; React and shadcn.

**Spec:** [ADR 0039](../../adr/0039-accounts-and-keys-in-the-assistant.md), together with PROVISIONING.md (the bootstrap keys and the human checklist).

## Global Constraints
- Key values are never logged, written to disk (apart from the keychain fallback for the identity), returned to the page or put in an error message. A test asserts that a saved value is absent from every response.
- TypeScript strict, with no `any`. Shapes live as Zod schemas in `apps/assistant/shared/api.ts`.
- The owner presses buttons only. The how-to text names pages and clicks, never commands.
- Infisical location: environment `prod`, path `/bootstrap`. Region domains: `https://app.infisical.com` (US) and `https://eu.infisical.com` (EU).
- Keychain entry: service `chainsaw`, account `infisical`. The fallback is `~/.chainsaw/infisical.json`, mode 0600.
- Files: `.infisical.yaml` (committed), `.chainsaw/keys-check.json` and `.chainsaw/accounts.json` (git-ignored).

## Review Focus
1. **Infisical sign-in fails:** a wrong client secret, or a 401 or 403 when creating the project. The page should show one plain sentence saying what to fix in Infisical, never a stack trace.
2. **Pasted values with stray whitespace or newlines:** the person expects a key copied from a web page to work. The `.p8` and JSON files must keep their newlines.
3. **A key saved but rejected by its service:** the page shows it as stored, with the service's reason in plain words. It must not show as done.
4. **Destinations change after keys were checked:** the newly needed keys show as missing and the step goes back to to-do.
5. **The Infisical folder `/bootstrap` already exists, or the project already exists:** connecting twice is idempotent.

---

### Task 1: The credential store and the Infisical client
**Files:**
- `tools/chainsaw/src/keys/store.ts`
- `tools/chainsaw/src/keys/infisical.ts`
- tests for both
- `package.json` deps

**Produces:**
- `CredentialStore {get(): Promise<string|null>; set(v: string): Promise<void>; delete(): Promise<void>; kind: "keychain"|"file"}`, plus `keychainStore()`, `fileStore(path)`, `defaultStore()` (the keychain if it loads and works, otherwise the file) and `memoryStore()`.
- `infisicalIdentitySchema {domain, clientId, clientSecret}`.
- `createInfisical(identity, {fetch})`:
  - `login()`
  - `findOrCreateProject(slug, name)` returns `{id, name}`
  - `ensureFolder(projectId)`
  - `upsert(projectId, Record<string,string>)`
  - `names(projectId)` returns `string[]`
  - `values(projectId, names)` returns `Record<string,string>`
- `InfisicalError {code: "bad-identity"|"no-permission"|"unreachable"|"other"}`.
- `readProjectFile(root)` and `writeProjectFile(root, {domain, projectId})` for `.infisical.yaml`.

**Tests:**
- Login posts `clientId` and `clientSecret` and caches the token.
- 401 maps to `bad-identity`, and 403 maps to `no-permission`.
- The project is found by slug, otherwise created.
- A folder that already exists (400 "already exists") is fine.
- `upsert` sends `mode: "upsert"`, `environment: "prod"` and `secretPath: "/bootstrap"`.
- `names` passes `viewSecretValue=false`.
- The project-file round trip works.
- A test for the file store's mode (skipped on Windows).

### Task 2: The catalogues and the key checks
**Files:**
- `tools/chainsaw/src/keys/catalog.ts`
- `tools/chainsaw/src/keys/verify.ts`
- `tools/chainsaw/src/keys/check.ts`
- `index.ts`
- tests

**Produces:**
- `ACCOUNTS: Account[]` (`{id, name, url, cost, lead, why, needs: Destination[]|"all", keyId?}`) and `accountsFor(config)`.
- `KEYS: KeySpec[]` (`{id, service, fields: {name, label, secret, multiline}[], howTo: string[], link, needs, oneOf?}`) and `keysFor(config)`. The server keys `hetzner` and `digitalocean` form the group `oneOf: "server"`.
- `verifyKey(id, values, ctx: {fetch, config, repo})` returns `{ok, detail}`.
- `checkKeys(...)` writes `KEYS_CHECK` (`.chainsaw/keys-check.json`, `{checkedAt, results: Record<id, {ok, detail}>}`).

**Tests:**
- One test per verifier against a fake fetch, covering ok, rejected and the special cases:
  - a Cloudflare `cfat_` token uses the account endpoint;
  - AWS refuses a root ARN;
  - a GitHub repo without admin is refused;
  - Microsoft's 404 counts as ok.
- Values are trimmed, except multiline fields, where only CRLF becomes LF.
- `keysFor` uses the destinations: web-only needs no Apple, Google or Microsoft keys.

### Task 3: The CLI commands and platform-check
**What it adds:**
- `chainsaw keys check` (reads the identity from the store and the values from Infisical, then prints each result without values).
- `chainsaw keys keychain-test`.
- A `keychain` step in `PLATFORM_STEPS` and docs/PLATFORMS.md.

### Task 4: The Assistant server
**Shared and status:**
- In `shared/api.ts`: the schemas for `AccountsStatus`, `KeysStatus`, `saveIdentitySchema` and `saveKeySchema`.
- In `server/steps.ts`: the steps `accounts` and `keys` are built, with their reasons.

**Routes (`server/keys.ts`, mounted in `app.ts` with the option `keys?: {fetch, store}`):**
- `GET /api/accounts` and `PUT /api/accounts/:id {have}`.
- `GET /api/keys` and `PUT /api/keys/infisical`. The PUT logs in, finds or creates the project, ensures the folder and writes `.infisical.yaml`.
- `DELETE /api/keys/infisical`.
- `PUT /api/keys/:id {values}` stores the key, then checks it.
- `POST /api/keys/check`.

**Tests:** in-process with a fake fetch and a memory store. They include the "value never in any response" test.

### Task 5: The Assistant UI and the e2e
**Files:**
- `src/steps/Accounts.tsx`
- `src/steps/Keys.tsx`
- routes in `App.tsx`
- `e2e/accounts-keys.spec.ts`, with a fake Infisical and fake services in `e2e/serve.ts`

**The e2e:**
- Tick an account.
- Connect Infisical.
- Save a Cloudflare token, which shows as working.
- Save a bad PostHog key, which shows the plain reason.
- The step status updates.

### Task 6: The docs
- **STACK:** rows for `@napi-rs/keyring`, `jose` and `@smithy/signature-v4`. Infisical becomes ✅.
- **PROVISIONING:** the names table for the bootstrap keys and the Infisical facts. The ADR index row.
- **ROADMAP:** tick Accounts and Keys, and part of the Phase 7 "secrets manager" item.
- **DEBUGGING:** gotchas for the 400 on an existing secret, the missing folder, and no keychain on headless Linux.
