# Domain docs

How agent skills (e.g. `domain-modeling`, `grill-with-docs`, `improve-codebase-architecture`) read and write this repo's domain documentation.

## Read before exploring

- **`GLOSSARY.md`** at the repo root: the app's vocabulary. Created when the first term is resolved.
- **`docs/adr/`**: architecture decisions. Read the ones that touch the area you're working in. The status line says whether an ADR is superseded; the higher-numbered, non-superseded ADR wins.
- **`docs/STACK.md`** and **`docs/ARCHITECTURE.md`**: the current stack and layout (the summaries the ADRs feed).

## Write

- New ADRs: next number in `docs/adr/`, using the template in `docs/adr/README.md`, and add a row to its index. Never rewrite an accepted ADR's reasoning; supersede it.
- New terms: `GLOSSARY.md`, using them consistently in code, tests and issues.

## Layout

Single-context repo: one `GLOSSARY.md` and one `docs/adr/` at the root, even though the code is a monorepo.

## Flag ADR conflicts

If your output contradicts an existing ADR, say so explicitly: _Contradicts ADR-0019 (immediate promotion), but worth reopening because…_
