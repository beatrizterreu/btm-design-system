// Generates DESIGN.md from the tokens: a description of BTM for AI agents
// (Claude Code, Cursor, figma-cli...). Never edit DESIGN.md by hand.
// Run with: npm run build

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(join(ROOT, 'tokens', p), 'utf8'));

function flatten(tree) {
  const out = new Map();
  (function walk(node, path, type) {
    const t = node.$type || type;
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$') || typeof v !== 'object' || v === null) continue;
      const p = [...path, k];
      if ('$value' in v) out.set(p.join('.'), { path: p, type: v.$type || t, value: v.$value, description: v.$description || '' });
      else walk(v, p, t);
    }
  })(tree, [], undefined);
  return out;
}
const refOf = (v) => (typeof v === 'string' && v.match(/^\{(.+)\}$/) || [])[1] || null;
const resolveValue = (v, maps) => {
  const r = refOf(v);
  if (!r) return v;
  const hit = maps.map((m) => m.get(r)).find(Boolean);
  return hit ? resolveValue(hit.value, maps) : v;
};
const cssVar = (path) => `--${path.join('-')}`;
const show = (v) => (Array.isArray(v) ? v.join(', ') : String(v));
const cell = (s) => String(s).replace(/\|/g, '\\|');

const primColor = flatten(read('primitive/color.json'));
const primType = flatten(read('primitive/typography.json'));
const primDim = flatten(read('primitive/dimension.json'));
const light = flatten(read('semantic/color.light.json'));
const dark = flatten(read('semantic/color.dark.json'));
const textStyles = flatten(read('semantic/typography.json'));
const buttonTree = read('component/button.json').button;
const linkTree = read('component/link.json').link;
const prims = [primColor, primType, primDim];

const colorRows = [...light.values()].map((t) => {
  const key = t.path.join('.');
  const d = dark.get(key);
  const val = (map, tok) => `${refOf(tok.value) || tok.value} (${resolveValue(tok.value, [map, ...prims]).toUpperCase()})`;
  return `| \`${cssVar(t.path)}\` | ${cell(t.description)} | ${val(light, t)} | ${d ? val(dark, d) : 'missing'} |`;
}).join('\n');

const typeRows = [...textStyles.values()].map((t) => {
  const v = t.value;
  const r = (k) => { const x = resolveValue(v[k], prims); return Array.isArray(x) ? x[0] : x; };
  return `| \`.text-${t.path.at(-1)}\` | ${r('fontFamily')} ${r('fontWeight')}, ${r('fontSize')}/${r('lineHeight')}, tracking ${r('letterSpacing')} | ${cell(t.description)} |`;
}).join('\n');

const families = [...primType.values()].filter((t) => t.path[1] === 'family')
  .map((t) => `- **${t.path[2]}**: ${show(t.value)}. ${t.description}`).join('\n');

const dims = ['radius', 'space', 'border-width', 'duration', 'easing'].map((g) => {
  const items = [...primDim.values()].filter((t) => t.path[0] === g).map((t) => `\`${t.path.slice(1).join('-')}\` ${show(t.value)}`);
  return `- **${g}**: ${items.join(', ')}`;
}).join('\n');

const variants = ['primary', 'secondary', 'neutral'].map((k) => `| \`.btm-button--${k}\` | ${cell(buttonTree[k].$description || '')} |`).join('\n');

const md = `<!-- Generated from tokens/ by scripts/build-design-md.mjs. Do not edit by hand: change the tokens and run npm run build. -->

# BTM Design System

Tokens, Figma and code in sync. This file describes BTM for AI agents and humans. Use it before building any UI with BTM.

## Golden rules

1. Use **semantic** tokens (\`--color-text-default\`, \`--color-action-default\`...) in UI. Never use primitives (\`--color-teal-700\`) or raw hex values directly.
2. Use the **text styles** (\`.text-h1\`, \`.text-body\`...) for all text. Never set font family, size or weight by hand.
3. Use **existing components** before creating new UI. If something is missing, say so instead of improvising.
4. Every color pair must pass WCAG AA. Semantic text tokens already do on their intended backgrounds.
5. Light and dark use the same token names. Dark is enabled with \`data-theme="dark"\` on any element, so never create separate dark variants.

## Color

Semantic tokens, with the primitive they point to in each theme.

| Token | Use it for | Light | Dark |
|---|---|---|---|
${colorRows}

Primitive scales available: ${[...new Set([...primColor.values()].filter((t) => t.path.length > 2).map((t) => t.path[1]))].join(", ")} (50 to 950). Only for building new semantic tokens.

## Typography

${families}

| Class | Spec | Use it for |
|---|---|---|
${typeRows}

## Dimensions

${dims}

## Components

### Button

${buttonTree.$description || ''}

| Class | Use it for |
|---|---|
${variants}

- Size: add \`.btm-button--sm\` for the small size (default is md).
- Disabled: \`disabled\` on \`<button>\`, \`aria-disabled="true"\` on \`<a>\`.
- Optional icon: an inline 16px SVG after the label, using \`currentColor\`.

\`\`\`html
<button class="btm-button btm-button--primary">Book a visit</button>
<a class="btm-button btm-button--secondary btm-button--sm" href="#">View case</a>
\`\`\`

### Link

${linkTree.$description || ''}

| Class | Use it for |
|---|---|
${['inline', 'nav', 'arrow', 'subtle'].map((k) => `| \`.btm-link--${k}\` | ${cell(linkTree[k].$description || '')} |`).join('\n')}

- Nav: add \`aria-current="page"\` to the current page.
- Arrow: an inline 16px SVG after the label, using \`currentColor\`.
- Never style a link as a button or a button as a link: links go somewhere, buttons do something.

\`\`\`html
<p>You can <a class="btm-link btm-link--inline" href="#">read how it works</a>.</p>
<a class="btm-link btm-link--arrow" href="#">View case <svg>...</svg></a>
\`\`\`

## Files to load (web)

\`\`\`html
<link rel="stylesheet" href="build/css/light.css">
<link rel="stylesheet" href="build/css/dark.css">
<link rel="stylesheet" href="build/css/text-styles.css">
<link rel="stylesheet" href="build/css/components/button.css">
<link rel="stylesheet" href="build/css/components/link.css">
\`\`\`

## In Figma

File **BTM**, page **BTM Design System**, sections Foundations, Components, Patterns and Pages. Variables live in the **Primitives** and **Semantic** collections, text styles are named \`text-style/*\`. Use instances of the **Button** component set. Never detach.
`;

writeFileSync(join(ROOT, 'DESIGN.md'), md);
console.log('\ndesign.md\n✔︎ DESIGN.md');
