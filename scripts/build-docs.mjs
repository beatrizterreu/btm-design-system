// BTM docs: generates site/ from the tokens, so the docs never go out of date.
// Run with: npm run docs  (builds the tokens first)

import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'site');
const read = (p) => JSON.parse(readFileSync(join(ROOT, 'tokens', p), 'utf8'));

// ---------- tokens ----------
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
function resolveValue(v, maps) {
  const r = refOf(v);
  if (!r) return v;
  const hit = maps.map((m) => m.get(r)).find(Boolean);
  if (!hit) throw new Error(`Unresolved reference ${v}`);
  return resolveValue(hit.value, maps);
}
const cssVar = (path) => `--${path.join('-')}`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const primColor = flatten(read('primitive/color.json'));
const primType = flatten(read('primitive/typography.json'));
const light = flatten(read('semantic/color.light.json'));
const dark = flatten(read('semantic/color.dark.json'));
const textStyles = flatten(read('semantic/typography.json'));
const button = flatten(read('component/button.json'));
const prims = [primColor, primType];

// ---------- contrast ----------
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const grade = (r, large = false) => (r >= 7 ? 'AAA' : r >= 4.5 ? 'AA' : r >= 3 ? (large ? 'AA large' : 'AA non-text') : 'Fail');

// Which background each foreground role is checked against
const PAIRS = {
  'color.text.default': 'color.background.page',
  'color.text.muted': 'color.background.page',
  'color.text.brand': 'color.background.page',
  'color.text.on-action': 'color.action.default',
  'color.action.default': 'color.background.page',
  'color.action.hover': 'color.background.page',
  'color.border.default': 'color.background.page',
  'color.accent.text': 'color.background.page',
};
function contrastCell(map, key) {
  const bg = PAIRS[key];
  if (!bg) return '';
  const fgHex = resolveValue(map.get(key).value, [map, ...prims]);
  const bgHex = resolveValue(map.get(bg).value, [map, ...prims]);
  const r = ratio(fgHex.toUpperCase(), bgHex.toUpperCase());
  const g = grade(r);
  return `<span class="badge ${g === 'Fail' ? 'badge-fail' : ''}">${r.toFixed(2)}:1 · ${g}</span>`;
}

// ---------- sections ----------
function primitiveScales() {
  const groups = new Map();
  for (const t of primColor.values()) {
    const g = t.path.length > 2 ? t.path[1] : 'base';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(t);
  }
  return [...groups].map(([name, toks]) => `
    <div class="scale">
      <h3 class="text-h3">${esc(name)}</h3>
      <div class="swatches">
        ${toks.map((t) => `
        <figure class="swatch">
          <div class="chip" style="background: var(${cssVar(t.path)})"></div>
          <figcaption>
            <strong>${esc(t.path.slice(1).join(' '))}</strong>
            <code>${esc(String(t.value).toUpperCase())}</code>
          </figcaption>
        </figure>`).join('')}
      </div>
    </div>`).join('');
}

function semanticTable() {
  const rows = [...light.values()].map((t) => {
    const key = t.path.join('.');
    const d = dark.get(key);
    const cell = (map, tok) => {
      const hex = resolveValue(tok.value, [map, ...prims]).toUpperCase();
      return `<span class="ref"><span class="dot" style="background:${hex}"></span>${esc(refOf(tok.value) || tok.value)}</span>`;
    };
    return `<tr>
      <td><code>${esc(key)}</code><div class="muted text-caption">${esc(t.description)}</div></td>
      <td>${cell(light, t)}<div>${contrastCell(light, key)}</div></td>
      <td>${d ? cell(dark, d) + `<div>${contrastCell(dark, key)}</div>` : '<span class="badge badge-fail">missing</span>'}</td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>Token</th><th>Light</th><th>Dark</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function typeSpecimens() {
  const SAMPLE = {
    display: 'Design with intention', h1: 'An idea that makes sense', h2: 'Every detail has a purpose',
    h3: 'Clarity in every decision', 'body-l': 'Comfortable reading starts with a generous rhythm.',
    body: 'Main text to explain, guide and support without effort.', label: 'Save changes · View details',
    caption: 'Supporting information · Updated 5 minutes ago',
  };
  return [...textStyles.values()].map((t) => {
    const name = t.path[t.path.length - 1];
    const v = t.value;
    const spec = ['fontFamily', 'fontWeight', 'fontSize', 'lineHeight', 'letterSpacing']
      .map((k) => {
        let val = resolveValue(v[k], prims);
        if (Array.isArray(val)) val = val[0];
        return esc(val);
      }).join(' · ');
    return `<div class="specimen">
      <div class="specimen-meta"><strong>${esc(name)}</strong><div class="muted text-caption">${spec}</div><div class="muted text-caption">${esc(t.description)}</div><code class="text-caption">.text-${esc(name)}</code></div>
      <div class="text-${esc(name)}">${esc(SAMPLE[name] || 'The quick brown fox')}</div>
    </div>`;
  }).join('');
}

function fontFamilies() {
  return [...primType.values()].filter((t) => t.path[1] === 'family').map((t) => {
    const stack = Array.isArray(t.value) ? t.value.join(', ') : t.value;
    return `<div class="card">
      <div class="text-caption muted">${esc(t.path[2])}</div>
      <div style="font-family: var(${cssVar(t.path)}); font-size: 40px; line-height: 48px;">Aa 0123</div>
      <strong>${esc(Array.isArray(t.value) ? t.value[0] : t.value)}</strong>
      <div class="text-caption muted">${esc(t.description)}</div>
      <code class="text-caption">${esc(stack)}</code>
    </div>`;
  }).join('');
}


function buttonSection() {
  const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const variants = [
    ['primary', 'Main action. One per view, ideally.'],
    ['secondary', 'Alternative action next to a primary one.'],
    ['neutral', 'Strong action that is not the brand color, e.g. in navigation.'],
  ];
  const STATES = [
    ['default', ''], ['hover', ' is-hover'], ['pressed', ' is-pressed'], ['focus', ' is-focus'], ['disabled', ''],
  ];
  const SIZES = [['md', ''], ['sm', ' btm-button--sm']];
  const row = (v) => `
    <div class="btn-row">
      <div class="specimen-meta"><strong>${v[0]}</strong><div class="muted text-caption">${esc(v[1])}</div><code class="text-caption">.btm-button--${v[0]}</code></div>
      <div class="btn-matrix">
        <div></div>${STATES.map(([st]) => `<div class="text-caption muted">${st}</div>`).join('')}
        ${SIZES.map(([size, cls]) => `
          <div class="text-caption muted">${size}</div>
          ${STATES.map(([st, stCls]) => `<div><button class="btm-button btm-button--${v[0]}${cls}${stCls}"${st === 'disabled' ? ' disabled' : ''} tabindex="-1">Label ${arrow}</button></div>`).join('')}
        `).join('')}
      </div>
    </div>`;
  const tokenRows = [...button.values()].map((t) => {
    const v = refOf(t.value) ? `<code>${esc(refOf(t.value))}</code>` : `<code>${esc(Array.isArray(t.value) ? t.value.join(', ') : t.value)}</code>`;
    return `<tr><td><code>${esc(cssVar(t.path))}</code>${t.description ? `<div class="muted text-caption">${esc(t.description)}</div>` : ''}</td><td>${v}</td></tr>`;
  }).join('');
  return `
    <p class="lead">Based on the portfolio button, with better contrast, focus, pressed and disabled states. It only uses tokens, so it follows the theme automatically. Every state is shown below. Buttons in the matrix are static previews of each state.</p>
    ${variants.map(row).join('')}
    <h3 class="text-h3" style="margin-top:48px">Usage</h3>
    <pre><code>&lt;link rel="stylesheet" href="css/light.css"&gt;
&lt;link rel="stylesheet" href="css/dark.css"&gt;
&lt;link rel="stylesheet" href="css/components/button.css"&gt;

&lt;button class="btm-button btm-button--primary"&gt;Label&lt;/button&gt;
&lt;a class="btm-button btm-button--secondary btm-button--sm" href="#"&gt;Label&lt;/a&gt;</code></pre>
    <h3 class="text-h3" style="margin-top:48px">Tokens</h3>
    <div class="table-wrap"><table><thead><tr><th>Token</th><th>Value</th></tr></thead><tbody>${tokenRows}</tbody></table></div>`;
}

// ---------- page ----------
const built = new Date().toISOString().slice(0, 10);
const v = Date.now(); // cache busting: browsers fetch fresh CSS after every deploy
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BTM Design System</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="css/light.css?v=${v}">
<link rel="stylesheet" href="css/dark.css?v=${v}">
<link rel="stylesheet" href="css/text-styles.css?v=${v}">
<link rel="stylesheet" href="css/components/button.css?v=${v}">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--color-background-page); color: var(--color-text-default); font-family: var(--font-family-body); font-size: 16px; line-height: 24px; }
  main { max-width: 1120px; margin: 0 auto; padding: 48px 24px 96px; }
  header.top { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 16px 24px; border-bottom: 1px solid var(--color-border-subtle); position: sticky; top: 0; background: var(--color-background-page); z-index: 1; }
  .brand { font-family: var(--font-family-heading); font-weight: 500; font-size: 20px; color: var(--color-text-brand); }
  nav a { color: var(--color-text-muted); text-decoration: none; margin-right: 16px; font-weight: 600; font-size: 14px; }
  nav a:hover { color: var(--color-action-hover); }
  button.toggle { font: inherit; font-weight: 600; font-size: 14px; padding: 8px 16px; border-radius: 8px; border: 0; cursor: pointer; background: var(--color-action-default); color: var(--color-text-on-action); }
  button.toggle:hover { background: var(--color-action-hover); }
  button.toggle:active { background: var(--color-action-pressed); }
  section { padding-top: 64px; }
  .eyebrow { font-weight: 600; font-size: 14px; color: var(--color-text-brand); text-transform: uppercase; letter-spacing: 0.04em; }
  .lead { color: var(--color-text-muted); max-width: 640px; }
  .muted { color: var(--color-text-muted); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .scale { margin-top: 32px; }
  .swatches { display: grid; grid-template-columns: repeat(11, minmax(0, 1fr)); gap: 12px; }
  @media (max-width: 900px) { .swatches { grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); } }
  .swatch { margin: 0; }
  .chip { height: 72px; border-radius: 8px; border: 1px solid var(--color-border-subtle); }
  .swatch figcaption { display: flex; flex-direction: column; padding-top: 8px; font-size: 13px; line-height: 18px; }
  .table-wrap { overflow-x: auto; margin-top: 24px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 12px; border-bottom: 1px solid var(--color-border-subtle); }
  th { font-size: 14px; color: var(--color-text-muted); }
  .ref { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; }
  .dot { width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--color-border-subtle); display: inline-block; }
  .badge { display: inline-block; margin-top: 4px; font-size: 12px; line-height: 16px; padding: 2px 8px; border-radius: 999px; background: var(--color-background-subtle); color: var(--color-text-brand); font-weight: 600; }
  .badge-fail { background: var(--color-accent-subtle); color: var(--color-accent-text); }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-top: 24px; }
  .card { background: var(--color-background-surface); border: 1px solid var(--color-border-subtle); border-radius: 12px; padding: 24px; display: flex; flex-direction: column; gap: 8px; }
  .specimen { display: grid; grid-template-columns: 240px 1fr; gap: 24px; align-items: center; padding: 24px 0; border-bottom: 1px solid var(--color-border-subtle); }
  .specimen-meta { display: flex; flex-direction: column; gap: 2px; }
  @media (max-width: 720px) { .specimen { grid-template-columns: 1fr; } nav { display: none; } }
  .btn-row { display: grid; grid-template-columns: 220px 1fr; gap: 24px; align-items: center; padding: 24px 0; border-bottom: 1px solid var(--color-border-subtle); }
  .btn-matrix { display: grid; grid-template-columns: 32px repeat(5, max-content); gap: 12px 16px; align-items: center; overflow-x: auto; padding: 6px; }
  /* Static state previews, docs only */
  .btm-button.is-hover { background: var(--_bg-hover); border-color: var(--_border-hover); color: var(--_text-hover); }
  .btm-button.is-hover svg { transform: translateX(var(--button-icon-shift)); }
  .btm-button.is-pressed { background: var(--_bg-pressed); border-color: var(--_border-pressed); color: var(--_text-hover); }
  .btm-button.is-focus { outline: var(--button-focus-ring-width) solid var(--button-focus-ring-color); outline-offset: var(--button-focus-ring-offset); }
  pre { background: var(--color-background-surface); border: 1px solid var(--color-border-subtle); border-radius: 12px; padding: 16px; overflow-x: auto; }
  @media (max-width: 720px) { .btn-row { grid-template-columns: 1fr; } }
  footer { margin-top: 64px; color: var(--color-text-muted); font-size: 14px; }
  footer a { color: var(--color-action-default); }
</style>
</head>
<body>
<header class="top">
  <div class="brand">BTM</div>
  <nav><a href="#color">Color</a><a href="#semantic">Semantic</a><a href="#typography">Typography</a><a href="#button">Button</a></nav>
  <button class="toggle" id="theme">Dark theme</button>
</header>
<main>
  <div class="eyebrow">Design system</div>
  <h1 class="text-display">BTM Design System</h1>
  <p class="text-body-l lead">Tokens, Figma and code in sync. This page is generated from the tokens in the repo, so it always matches what designers and developers use.</p>

  <section id="color">
    <div class="eyebrow">Foundations</div>
    <h2 class="text-h1">Color</h2>
    <p class="lead">Primitive scales. Raw values with no meaning: components never use them directly.</p>
    ${primitiveScales()}
  </section>

  <section id="semantic">
    <div class="eyebrow">Foundations</div>
    <h2 class="text-h1">Semantic colors</h2>
    <p class="lead">Roles with meaning. Same names in light and dark, only the value changes. Contrast is checked against the page background, or against the action color for text on actions.</p>
    ${semanticTable()}
  </section>

  <section id="typography">
    <div class="eyebrow">Foundations</div>
    <h2 class="text-h1">Typography</h2>
    <div class="cards">${fontFamilies()}</div>
    <h3 class="text-h3" style="margin-top:48px">Text styles</h3>
    ${typeSpecimens()}
  </section>

  <section id="button">
    <div class="eyebrow">Components</div>
    <h2 class="text-h1">Button</h2>
    ${buttonSection()}
  </section>

  <footer>Generated from the tokens on ${built}. <a href="https://github.com/beatrizterreu/btm-design-system">View the repo on GitHub</a></footer>
</main>
<script>
  const btn = document.getElementById('theme');
  const root = document.documentElement;
  let saved = null;
  try { saved = localStorage.getItem('btm-theme'); } catch (e) {}
  const apply = (t) => {
    if (t === 'dark') root.setAttribute('data-theme', 'dark'); else root.removeAttribute('data-theme');
    btn.textContent = t === 'dark' ? 'Light theme' : 'Dark theme';
    try { localStorage.setItem('btm-theme', t); } catch (e) {}
  };
  apply(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  btn.addEventListener('click', () => apply(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
</script>
</body>
</html>
`;

mkdirSync(join(SITE, 'css', 'components'), { recursive: true });
copyFileSync(join(ROOT, 'build/css/components/button.css'), join(SITE, 'css/components/button.css'));
for (const f of ['light.css', 'dark.css', 'text-styles.css']) copyFileSync(join(ROOT, 'build/css', f), join(SITE, 'css', f));
writeFileSync(join(SITE, 'index.html'), html);
console.log('✔︎ site/index.html');
