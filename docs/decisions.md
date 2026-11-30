# Decisions

A short log of the decisions behind BTM, so the reasoning stays next to the work.

| # | Decision | Why |
|---|---|---|
| 1 | Tokens in W3C DTCG JSON in this repo are the source of truth | One place to define, everything else is generated |
| 2 | Sync is bidirectional, Git is the referee | Designers can work in Figma, nothing is lost or overwritten silently |
| 3 | Three token layers: primitive, semantic, component | Simple enough to learn, scales to light and dark |
| 4 | figma-cli instead of Tokens Studio | Free, no API key, works with Claude Code |
| 5 | Light and dark themes from day one | Figma free plan allows one mode per collection, so themes live in code and are applied to Figma on import |
| 6 | Public repo, free tools only | Keeps GitHub Actions free and the work visible |
| 7 | Neutral scale: slate. Accent scale: orange | Slate is a cool grey that pairs with teal; orange is its complement, used sparingly for highlights |
| 8 | Same semantic roles in light and dark (proposal, to review) | Components only use semantic tokens, so switching theme never touches them. All text pairs pass WCAG AA |
| 9 | Dimension primitives (radius, space, border width, motion) taken from the portfolio CSS | Reuse real values already in use instead of inventing a new scale |
| 10 | Button: primary, secondary and neutral variants; md and sm sizes; focus, pressed and disabled states | Based on the portfolio button. Primary moves from teal 600 (3.74:1) to teal 700 (5.47:1) to pass WCAG AA. Light and outline-light variants are replaced by the dark theme |
| 11 | Component tokens may hold raw values when no primitive fits (button padding 12/28 and 8/20, font size 15px) | Keeps the portfolio look exactly. Review when the spacing scale grows |
| 12 | Docs split into Foundations, Components, Patterns and Pages, one page each, with a sidebar | The system will grow: each part needs its own place. Pages are listed in PAGES in scripts/build-docs.mjs |
| 13 | CLAUDE.md (hand-written rules) and DESIGN.md (generated from tokens) at the repo root | AI agents follow BTM without re-discovering it every time. DESIGN.md is generated so it never goes out of date |
| 14 | Link: inline, nav, arrow and subtle variants, with focus states | Based on the portfolio links. Inline is new and always underlined: links that only differ by color fail accessibility inside text. Hover colors move from teal 600 to action.default for contrast |
| 15 | Hover effects never change layout: icons move with transform, not with a wider gap | A wider gap pushed neighbouring content on hover. Line heights are explicit tokens so Figma and code match |
| 16 | In Figma the inline link underline is a line layer, in code it stays a real text-decoration | In Figma a text underline gets overwritten across variants that share the label property. The line ignores auto layout and is pinned left and right, so it follows the label length (an auto layout item cannot overlap the label line box, so it could not reach the CSS position). In code the underline must wrap with the paragraph, so it stays text-decoration |
| 17 | Figma line positions (inline underline, nav bar) are calculated from Inter's metrics | CSS draws them relative to the text baseline, Figma places layers inside the line box. Calculating the baseline from Inter's ascender and descender (scripts/lib/figma-common.mjs) puts them where the browser does, within half a pixel |
