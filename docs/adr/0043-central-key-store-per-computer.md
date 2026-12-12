# 0043. One central key store per computer, with a file per app, which can live in a synced folder

- **Status:** Accepted
- **Date:** 2026-12-12
- **Supersedes:** [0042](0042-keys-in-age-encrypted-file-per-app.md) on where the files are kept. The rest of 0042 stands: age encryption through `age-encryption`, one age key per computer in the OS keychain, the recovery key confirmed before any key is saved, **Restore**, and no Infisical.

## Context

[0042](0042-keys-in-age-encrypted-file-per-app.md) put each app's encrypted keys file inside that app's own folder. The owner wanted something else: **one place on the computer**, the same on Windows, Linux and macOS, that every copy of chainsaw reads. Each app's keys still stay separate. A file inside an app's folder also had no backup (`.chainsaw/` is git-ignored), and two copies of the same app couldn't see each other's keys.

These decisions came out of a grilling session with the owner on 2026-12-12.

## Decision

1. **One store per computer:** `~/.chainsaw/keys/` (`C:\Users\<you>\.chainsaw\keys\` on Windows; `CHAINSAW_HOME` moves `~/.chainsaw`). Every copy of chainsaw on the computer reads it.
2. **One file per app**, named after the app's `slug`: `keys/<slug>.age`. It holds every key that app uses, GitHub's included. A new app starts empty and asks for its keys again. Apps never read each other's keys.
3. **Names stay unique.** `keys/apps.json` records which app owns each slug: its GitHub repository once it has one, otherwise its folder. Two copies of the same app (the same repository) share a file. A different app can't use a slug that's already taken: the Details step refuses it, and the keys code refuses to open another app's file. Changing an app's slug on the Details step renames its files.
4. **Each app's last check results** (no values) sit beside its keys: `keys/<slug>.check.json`.
5. **The age key** (one per computer, [0042](0042-keys-in-age-encrypted-file-per-app.md)) opens every file. It's the only thing apps share.
6. **The store can move to a synced folder.** The Keys step offers a button for each Dropbox, OneDrive, iCloud Drive and Google Drive folder it finds on this computer, plus a box to paste any path. The store goes in a `chainsaw` folder inside it, and **This computer** moves it back.
   - Only the encrypted files move. The age key stays in the keychain, so the sync company only ever holds files it can't open.
   - A move copies every file, checks that each copy opens with this computer's key, switches over, and only then deletes the originals. Where the new folder already holds a file for the same app (from another computer), that file is kept, the local one stays where it was, and the page says which app's copy was set aside.
   - The chosen place is remembered in `~/.chainsaw/settings.json`, on this computer only. A second computer chooses the same synced folder and restores the recovery key.
7. **Backup notice.** Until the store is somewhere other than this computer's own `~/.chainsaw/keys`, the Keys step warns that losing the computer loses the keys, and offers the synced folders.
8. **Sync conflicts.** When a sync service leaves a conflicted copy of an app's file beside it, the Keys step shows it, with **Keep this one** and **Keep the other**. A conflicted copy is a file whose name starts with the slug followed by something a slug can't contain: a space, a bracket, or capital letters (Dropbox `budgetly (… conflicted copy …).age`, Google Drive `budgetly (1).age`, iCloud `budgetly 2.age`, OneDrive `budgetly-DESKTOP-1.age`). Nothing is merged or deleted until the owner chooses.
9. **A `.chainsaw/keys.age` left in an app's folder** by 0042 moves into the store the first time the app's keys are read, unless the store already has a file for that app.

Detecting the synced folders is our own glue: no maintained package finds them on all three systems. It reads Dropbox's `info.json`, Windows' `OneDrive*` environment variables, macOS's `~/Library/CloudStorage` and `~/Library/Mobile Documents`, and the usual home-folder names.

## Consequences

- One place to back up and to look in. Choosing a synced folder backs it up as a side effect, without the sync company being able to read it.
- A slug identifies an app across copies, so renaming one must go through the Details step (which renames the files). Editing `chainsaw.config.ts` by hand to another app's slug is refused when the keys are read.
- Two computers sharing one synced folder can both save keys. Conflicts are rare for one person, but they're shown rather than silently resolved.
