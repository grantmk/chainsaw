# 0040. The Servers step: a provider, a place and a size from the provider's live price list

- **Status:** Accepted
- **Date:** 2026-12-12
- **Builds on:** [0008](0008-hosting.md) and [0017](0017-local-dev-and-builds-public-staging-prod.md) (one server to start, 4 vCPU / 8 GB), [0027](0027-assistant-local-setup-gui.md) (the Assistant's steps; hosting links belong on this step), [0039](0039-accounts-and-keys-in-the-assistant.md) (the server key, now in the app's keys file, [0042](0042-keys-in-age-encrypted-file-per-app.md))

## Context

Provisioning needs to know which server to create: the provider, where, and how big. `chainsaw.config.ts` held only the servers' SSH hostnames, typed by hand. Providers change their line-up often: Hetzner renamed its shared types in 2025 and retired its datacenters endpoint on 2026-10-01, and sizes sell out in some places. A list written into chainsaw would go stale. The owner has already saved a Hetzner or DigitalOcean key on the Keys step, and both providers list what they sell, with prices, to any key that can read the account.

## Decision

- **The catalogue is read live** with the key saved on the Keys step, on the Assistant's server: Hetzner's `/v1/locations`, `/v1/server_types` and `/v1/pricing`, and DigitalOcean's `/v2/regions` and `/v2/sizes`, every page. The key never reaches the page. A catalogue is cached for 10 minutes per provider and key, so a replaced key reads its own account.
  - Hetzner: a type is for sale in a location when that location is listed in the type's `locations`, is `available` and has no `deprecation`. The price is the gross monthly price plus a primary IPv4 address, which Hetzner charges for separately. The currency comes from `/v1/pricing`.
  - DigitalOcean: a size is for sale when it is `available`, has no `gpu_info`, and is listed in an `available` region. Prices are USD and include the IPv4 address.
  - Plain `fetch` with Zod parsing (`tools/chainsaw/src/servers/catalog.ts`): two or three read-only GETs per provider don't warrant a client library. The provider clients that create servers come with provisioning (Pulumi, [0012](0012-agent-driven-provisioning.md)).
- **A suggestion, not a default the owner must accept:**
  - Size: the cheapest with at least 4 vCPU / 8 GB for one shared server, the same for a separate production server, and 2 vCPU / 4 GB for a separate staging server.
  - Place: one in the zone of the app's PostHog region (EU → Europe, US → the Americas), the only "where are the users" fact in the config.
  - Architecture: the same as the development computer (Arm on Apple silicon), so Linux images build without emulation.
  - The order of preference is zone, then architecture, then price. Smaller sizes are shown on request and marked "smaller than suggested".
- **One shared server by default** ([0017](0017-local-dev-and-builds-public-staging-prod.md)); a tick box adds a separate staging server in the same place.
- **Saved in `chainsaw.config.ts`** as an optional `hosting` block: `{ provider, location, production, staging? }`, where `staging` is left out when staging shares the production server. Saving also writes `servers`:
  - `server.<site domain>` for one server;
  - `server.<site domain>` and `staging-server.<site domain>` for two.
  - The schema refuses a `hosting` block whose hostnames don't match: one hostname with a separate staging server, or two without.
  - Saving checks the size is still for sale in that place, and is refused while the domain is still the template's `example.com`.
- **Done** when `hosting` is saved and the `servers` hostnames match the current domain. No network is needed for the check. If the domain changes on the Details step, the step is to do again until the owner saves once more.
- **Nothing is bought.** Creating the server is the Provision step's job, behind the spending approval ([0012](0012-agent-driven-provisioning.md)).
- **Price-list links** come from the Assistant's own config (`hosts` in `apps/assistant/assistant.config.ts`), with an affiliate flag and disclosure like the registrars.

## Alternatives considered

- **A list of server types written into chainsaw:** no key needed, but it goes stale (renamed types, sold-out places) and can't show the owner's VAT.
- **Hetzner's datacenter availability (`/v1/datacenters`):** gone since 2026-10-01; per-location availability moved onto server types.
- **Choosing the place from the owner's own location:** the computer's location isn't the users' location; the PostHog region is a decision the owner already made about where users and their data are.
- **Writing a provider SDK in now (hcloud-js, dots-wrapper):** extra dependencies for a few read-only GETs; Pulumi's providers do the creating later.

## Consequences

- The step needs a working server key first; without one it says so and links to the Keys step.
- Two provider APIs to keep in step with: the parsing is strict, so a changed shape shows "sent something unexpected" instead of a wrong price list. Their fakes (`tools/chainsaw/src/servers/fake.ts`) follow the published shapes as of 2026-12-11.
- Other providers (Linode, Vultr, Lightsail) need a catalogue function, a key on the Keys step and a `provider` value each.
- Provisioning reads `hosting` to create the server(s) and sets the `server.<domain>` DNS records.
