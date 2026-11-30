<!-- Generated from tokens/ by scripts/build-design-md.mjs. Do not edit by hand: change the tokens and run npm run build. -->

# BTM Design System

Tokens, Figma and code in sync. This file describes BTM for AI agents and humans. Use it before building any UI with BTM.

## Golden rules

1. Use **semantic** tokens (`--color-text-default`, `--color-action-default`...) in UI. Never use primitives (`--color-teal-700`) or raw hex values directly.
2. Use the **text styles** (`.text-h1`, `.text-body`...) for all text. Never set font family, size or weight by hand.
3. Use **existing components** before creating new UI. If something is missing, say so instead of improvising.
4. Every color pair must pass WCAG AA. Semantic text tokens already do on their intended backgrounds.
5. Light and dark use the same token names. Dark is enabled with `data-theme="dark"` on any element, so never create separate dark variants.

## Color

Semantic tokens, with the primitive they point to in each theme.

| Token | Use it for | Light | Dark |
|---|---|---|---|
| `--color-background-page` | Main page background. | color.white (#FFFFFF) | color.slate.950 (#020617) |
| `--color-background-surface` | Cards and raised areas. | color.slate.50 (#F8FAFC) | color.slate.900 (#0F172A) |
| `--color-background-subtle` | Panels and highlighted areas. | color.teal.50 (#F0FDFA) | color.teal.950 (#042F2E) |
| `--color-text-default` | Main text. | color.slate.900 (#0F172A) | color.slate.50 (#F8FAFC) |
| `--color-text-muted` | Secondary text and captions. | color.slate.600 (#475569) | color.slate.400 (#94A3B8) |
| `--color-text-brand` | Titles and links. | color.teal.900 (#134E4A) | color.teal.300 (#5EEAD4) |
| `--color-text-on-action` | Text on primary actions. | color.white (#FFFFFF) | color.teal.950 (#042F2E) |
| `--color-border-default` | Functional borders for controls. | color.teal.600 (#0D9488) | color.teal.500 (#14B8A6) |
| `--color-border-subtle` | Dividers and decorative borders. | color.slate.200 (#E2E8F0) | color.slate.800 (#1E293B) |
| `--color-action-default` | Primary buttons and links. | color.teal.700 (#0F766E) | color.teal.400 (#2DD4BF) |
| `--color-action-hover` | Stronger emphasis on hover. | color.teal.800 (#115E59) | color.teal.300 (#5EEAD4) |
| `--color-action-pressed` | Feedback when pressing an action. | color.teal.900 (#134E4A) | color.teal.200 (#99F6E4) |
| `--color-accent-default` | Highlights and badges. Use sparingly. | color.orange.700 (#C2410C) | color.orange.400 (#FB923C) |
| `--color-accent-subtle` | Soft accent background. | color.orange.50 (#FFF7ED) | color.orange.950 (#431407) |
| `--color-accent-text` | Accent text on page background. | color.orange.800 (#9A3412) | color.orange.300 (#FDBA74) |

Primitive scales available: teal, slate, orange (50 to 950). Only for building new semantic tokens.

## Typography

- **heading**: Space Grotesk, sans-serif. Geometric, with personality. Headings only.
- **body**: Inter, -apple-system, system-ui, Segoe UI, sans-serif. Text and interface.

| Class | Spec | Use it for |
|---|---|---|
| `.text-display` | Space Grotesk 500, 56px/64px, tracking -0.02em | One per view, maximum. |
| `.text-h1` | Space Grotesk 500, 40px/48px, tracking -0.015em | Page title. |
| `.text-h2` | Space Grotesk 500, 32px/40px, tracking -0.01em | Section title. |
| `.text-h3` | Space Grotesk 500, 24px/32px, tracking -0.005em | Subsection title. |
| `.text-body-l` | Inter 400, 18px/28px, tracking 0em | Intros and comfortable reading. |
| `.text-body` | Inter 400, 16px/24px, tracking 0em | Main text. Paragraphs of 45 to 75 characters, left aligned. |
| `.text-label` | Inter 600, 14px/20px, tracking 0em | Labels and short emphasis. |
| `.text-caption` | Inter 400, 12px/16px, tracking 0em | Secondary content only. |

## Dimensions

- **radius**: `sm` 4px, `md` 8px, `lg` 16px, `xl` 24px, `full` 999px
- **space**: `xs` 4px, `sm` 8px, `md` 16px, `lg` 32px, `xl` 64px, `2xl` 96px, `3xl` 128px
- **border-width**: `default` 2px
- **duration**: `default` 300ms, `slow` 500ms
- **easing**: `standard` 0.4, 0, 0.2, 1

## Components

### Button

Pill-shaped button based on the portfolio button. Variants: primary, secondary, neutral. Sizes: md (48px), sm (40px). States: default, hover, pressed, focus, disabled.

| Class | Use it for |
|---|---|
| `.btm-button--primary` | Main action. One per view, ideally. |
| `.btm-button--secondary` | Alternative action next to a primary one. |
| `.btm-button--neutral` | Strong action that is not the brand color, e.g. in navigation. |

- Size: add `.btm-button--sm` for the small size (default is md).
- Disabled: `disabled` on `<button>`, `aria-disabled="true"` on `<a>`.
- Optional icon: an inline 16px SVG after the label, using `currentColor`.

```html
<button class="btm-button btm-button--primary">Book a visit</button>
<a class="btm-button btm-button--secondary btm-button--sm" href="#">View case</a>
```

### Link

Text links based on the portfolio links. Variants: inline, nav, arrow, subtle. States: default, hover, focus.

| Class | Use it for |
|---|---|
| `.btm-link--inline` | Links inside a paragraph. Always underlined so they stand out from the text. |
| `.btm-link--nav` | Navigation links in headers. Underline grows on hover. |
| `.btm-link--arrow` | Standalone link that leads somewhere, e.g. View case. The arrow moves away on hover. |
| `.btm-link--subtle` | Low emphasis links, e.g. footer and social links. |

- Nav: add `aria-current="page"` to the current page.
- Arrow: an inline 16px SVG after the label, using `currentColor`.
- Never style a link as a button or a button as a link: links go somewhere, buttons do something.

```html
<p>You can <a class="btm-link btm-link--inline" href="#">read how it works</a>.</p>
<a class="btm-link btm-link--arrow" href="#">View case <svg>...</svg></a>
```

## Files to load (web)

```html
<link rel="stylesheet" href="build/css/light.css">
<link rel="stylesheet" href="build/css/dark.css">
<link rel="stylesheet" href="build/css/text-styles.css">
<link rel="stylesheet" href="build/css/components/button.css">
<link rel="stylesheet" href="build/css/components/link.css">
```

## In Figma

File **BTM**, page **BTM Design System**, sections Foundations, Components, Patterns and Pages. Variables live in the **Primitives** and **Semantic** collections, text styles are named `text-style/*`. Use instances of the **Button** component set. Never detach.
