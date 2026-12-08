# Domain docs

How agent skills (e.g. `domain-modeling`, `grill-with-docs`, `improve-codebase-architecture`) read and write this repo's domain documentation.

## Template or app

Two sets of domain docs (chainsaw [ADR 0031](../adr/0031-copied-template-with-ownership-split.md)): chainsaw's own at the root and in `docs/`, and the app's in `docs/app/`. If `origin` is the chainsaw template you're developing chainsaw and write to chainsaw's; in an app you read both and write only to `docs/app/`.

| | chainsaw | the app |
| --- | --- | --- |
| Vocabulary | `GLOSSARY.md` | `docs/app/GLOSSARY.md` |
| Decisions | `docs/adr/` | `docs/app/adr/` (numbered from 0001) |
| Stack | `docs/STACK.md` | `docs/app/STACK.md` (departures only) |

## Read before exploring

- The vocabulary files above. Use their terms.
- The decisions that touch the area you're working in. The status line says whether an ADR is superseded; the higher-numbered, non-superseded ADR wins. An app's ADR can depart from a chainsaw one; the app's wins for that app.
- **`docs/STACK.md`** and **`docs/ARCHITECTURE.md`**: chainsaw's stack and layout (the summaries the ADRs feed), plus `docs/app/STACK.md` in an app.

## Write

- New ADRs: next number in the decisions folder above, using the template in its `README.md`, and add a row to its index. Never rewrite an accepted ADR's reasoning; supersede it.
- New terms: the vocabulary file above, using them consistently in code, tests and issues.

## Layout

One context per repo, even though the code is a monorepo: no per-package glossaries or ADR folders.

## Flag ADR conflicts

If your output contradicts an existing ADR, say so explicitly: _Contradicts ADR-0019 (immediate promotion), but worth reopening because…_
