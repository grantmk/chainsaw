# 0042. Each app's keys in its own age-encrypted file; one age key per computer is all apps share

- **Status:** Accepted; where the files are kept is superseded by [0043](0043-central-key-store-per-computer.md) (one central store per computer)
- **Date:** 2026-12-12
- **Supersedes:** [0041](0041-shared-keys-across-apps.md) entirely, and the parts of [0039](0039-accounts-and-keys-in-the-assistant.md) and [0012](0012-agent-driven-provisioning.md) that make Infisical the secrets manager. 0039's Accounts step, key list, field names, one-call checks and keychain use stand.

## Context

[0039](0039-accounts-and-keys-in-the-assistant.md) kept the bootstrap keys in Infisical Cloud, and [0041](0041-shared-keys-across-apps.md) put the account-wide ones in a project every app shared. Two things came up:

- **Infisical Cloud can read the keys.** It encrypts them at rest with keys it holds and decrypts them on its servers; it isn't end-to-end encrypted. Bringing your own key (external KMS) is on the Enterprise plan only. The free plan also allows **5 identities, people and machines together**, so it couldn't give each server its own.
- **The owner wants every app separate.** Each app has its own keys, storage, database and folders. The only thing apps may share is the key that unlocks things on this computer. Pasting a key again for a second app is fine; one store that several apps write to is not.

The other options were self-hosting Infisical (a service, a database and Redis to run and back up, for one person) and SOPS (a separate program to install, and it shows key names in the clear).

## Decision

- **Each app's keys live in one file in its own folder:** `.chainsaw/keys.age`, encrypted with [age](https://age-encryption.org). That includes every bootstrap key, GitHub's too. The file is a standard age file, so the `age` command opens it without chainsaw. Inside is JSON (`{version: 1, values: {NAME: value}}`), so key names are hidden as well as values. Writes replace the file in one step (written beside it, then renamed).
- **One age key per computer** (an X25519 identity, `AGE-SECRET-KEY-1…`) opens every app's file on it. It lives in the OS keychain (service `chainsaw`, account `age-key`), or in owner-only `~/.chainsaw/age-key.txt` where there's no keychain ([0039](0039-accounts-and-keys-in-the-assistant.md)'s fallback). `~/.chainsaw/age.json` holds only public facts: the key's public half, and whether its recovery copy is saved.
- **The key's recovery copy is the owner's to keep.** The Keys step makes the key, shows it once as the **recovery key**, and saves no app key until the owner presses **I've saved it somewhere safe**. Until then **Show the recovery key** shows it again, so a reload can't lose it. **Restore** takes a saved recovery key on a new computer, or after a reinstall.
- **The library is age's own JavaScript implementation**, `age-encryption` (typage, BSD-3-Clause, by age's author). There's nothing extra to install.
- **Infisical is no longer used.** Neither are the shared project, **Connect this app**, `.infisical.yaml` or Forget. The Accounts step no longer lists Infisical.
- **Secrets at runtime follow the same rule** (Provision, [0012](0012-agent-driven-provisioning.md)): each environment's secrets come from the app's own encrypted file on this computer, and provisioning pushes them to the app's servers over SSH. No server reads a shared store.

## Consequences

- No company can read the keys. Losing both the computer and the recovery key loses them: the owner rotates every key and saves them again. The page says so before any key is saved.
- **Backup:** the keys file is in `.chainsaw/`, which is git-ignored, so it's only on this computer. The encrypted file is safe to commit, but whether the app's repository keeps it is left for a later decision. Until then, a new computer needs the app's folder copied across, then **Restore**.
- A second app's Keys step starts empty and asks for every key again. It doesn't ask for the age key: that's already on the computer.
- Anyone who gets the recovery key and an app's file can read that app's keys. The recovery key is the one thing to guard, and the page asks for it to go in a password manager or on paper.
- The checks, the field names, `chainsaw keys check` and the Servers step's key reading don't change. Only where the values are kept does.
