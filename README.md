# BTM Design System

BTM Design System: tokens, Figma and code in sync.

A personal playground to learn how to build a multiplatform design system where everything stays connected, with free tools only.

## Principles

- **One source of truth:** tokens live in `tokens/` as W3C DTCG JSON. Everything else is generated from them.
- **Bidirectional, with Git as the referee:** changes can start in Figma or in code, but they only become official once they are committed.
- **No copying by hand:** Figma variables, code (CSS, Flutter, iOS, Android) and docs are all generated.

## Token layers

| Layer | What it is | Example |
|---|---|---|
| Primitive | Raw values, no meaning | `color.blue.500` |
| Semantic | Meaning, changes per theme (light / dark) | `color.bg.surface` |
| Component | Only when needed | `button.primary.bg` |

## Stack

| Piece | Tool |
|---|---|
| Tokens | W3C DTCG JSON in this repo |
| Figma sync | [figma-cli](https://github.com/silships/figma-cli) by Sil Bormüller |
| Code output | Style Dictionary |
| Automation | GitHub Actions |
| Docs | Generated from the same tokens, published on GitHub Pages |
| AI layer | Claude Code + Figma |

## For AI agents

- **DESIGN.md**: what BTM is and how to use it. Generated from the tokens.
- **CLAUDE.md**: working rules for Claude Code and other agents.

## Structure

```
tokens/   Token definitions (source of truth)
docs/     Documentation and decisions
```

## Status

🚧 Work in progress, built step by step.
