# This app's own docs

Everything else under `docs/` belongs to the chainsaw template and is replaced when you pull in a template update ([ADR 0031](../adr/0031-copied-template-with-ownership-split.md)). This folder is the app's: template updates never touch it.

| File | What goes in it |
| --- | --- |
| [`RULES.md`](RULES.md) | Rules for agents that only this app has. `CLAUDE.md` imports it. |
| [`GLOSSARY.md`](GLOSSARY.md) | The app's own words (chainsaw's are in `GLOSSARY.md` at the root). |
| [`STACK.md`](STACK.md) | Where the app departs from chainsaw's defaults in `docs/STACK.md`. |
| [`DEBUGGING.md`](DEBUGGING.md) | The app's known gotchas (chainsaw's are in `docs/DEBUGGING.md`). |
| [`adr/`](adr/README.md) | The app's decisions, numbered from 0001. chainsaw's are in `docs/adr/`. |
| `search-terms.md` | Written by the Assistant's Search terms step: the Google searches that bring people to the website and what to write about. Agents read it to draft articles; don't edit it by hand. |

The app's plan is `docs/SPEC.md` and its GitHub issues; `docs/ROADMAP.md` is chainsaw's.

In the template itself these files stay as empty starting points.
