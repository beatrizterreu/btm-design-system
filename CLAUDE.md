# CLAUDE.md

Working rules for AI agents (Claude Code and others) in the BTM Design System repo.
For what the system is and how to use it, read **DESIGN.md** first.

## The one rule

**`tokens/` is the single source of truth.** Everything else is generated from it. Never copy values by hand between tokens, code, Figma or docs.

## Repo map

| Path | What it is | Edit by hand? |
|---|---|---|
| `tokens/primitive/` | Raw values: color, typography, dimension | Yes |
| `tokens/semantic/` | Roles with meaning: color light/dark, text styles | Yes |
| `tokens/component/` | Component tokens, pointing to semantic tokens | Yes |
| `src/components/` | Component CSS. Only `var(--...)` tokens, no raw values | Yes |
| `build/` | Generated code: CSS, Flutter, iOS, Android | **No** |
| `DESIGN.md` | Generated description of the system | **No** |
| `site/` | Generated docs, published to GitHub Pages | **No** |
| `scripts/` | Build, docs and Figma sync scripts | Yes |
| `docs/decisions.md` | Log of decisions and why | Yes, add a row for every decision |

## Commands

| Command | What it does |
|---|---|
| `npm run build` | Tokens to `build/` and `DESIGN.md` |
| `npm run docs` | Build plus the docs site in `site/` |
| `npm run figma:sync` | Repo to Figma (variables and text styles). Add `-- --dry-run` first |
| `npm run figma:export` | Figma to repo token files. Add `-- --dry-run` first |
| `npm run figma:check` | Fails if repo and Figma differ |
| `node scripts/figma-button.mjs` | Builds the Button component set in Figma |

## Figma

- File **BTM**. Page **BTM Design System** with sections Foundations, Components, Patterns and Pages. Page **web** for experiments.
- Collections **Primitives** (mode Base) and **Semantic** (mode Light, or Dark when previewed with `--theme dark`). Figma free plan: one mode per collection.
- Connect with figma-cli in **Safe mode only** (FigCli plugin). Never use Yolo mode or patch the Figma app.
- Always run figma-cli from `~/Projects/figma-cli`, never from this repo (connect writes an AGENTS.md into the current folder).
- **Never create, change or delete anything in Figma without asking first.** Always show a dry run and wait for an OK.
- Never delete anything in Figma without an explicit OK, even if it is not in the repo.

### Figma technical notes

- Make every write eval all-or-nothing and never let it throw: catch errors, remove what it created and return the error. In Safe mode the figma-cli daemon retries a failed eval up to 3 times, so a write that throws halfway leaves duplicates.
- The file uses dynamic page loading: call `page.loadAsync()` before reading a page and use the async APIs (`setTextStyleIdAsync`, `setCurrentPageAsync`, `getNodeByIdAsync`).
- Pin the target file with `FIGMA_FILE=BTM` and check `figma.root.name` before writing.
- Leftovers from your own failed runs still count: ask before deleting them.
- Screenshot comparisons miss small offsets. When checking Figma against the docs, measure positions numerically (baseline, underline, bars, rings) instead of eyeballing, and report the numbers. In summaries, say what was verified by measuring and what only by looking.

## Git

- Commit only when asked. **Never push**: the owner pushes.
- The GitHub Actions bot commits `build/` and `DESIGN.md` after every token change, so always `git pull` (rebase) before pushing.

## Adding things

- **New token**: add it to the right file in `tokens/`, with a `$description` that says when to use it. Run `npm run build`.
- **New component**: tokens in `tokens/component/<name>.json` (pointing to semantic tokens), CSS in `src/components/<name>/<name>.css`, a page in `PAGES` in `scripts/build-docs.mjs`, a section in `scripts/build-design-md.mjs`, then the Figma component.
- **New decision**: add a row to `docs/decisions.md`.

## Style

- Docs and code in English. No em dashes.
- Keep answers short. Show dry runs and plans before writing.
- Never invent values, copy or data. If something is missing, ask.
