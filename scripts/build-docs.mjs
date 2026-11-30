// BTM docs: generates site/ from the tokens, so the docs never go out of date.
// Run with: npm run docs  (builds the tokens first)
//
// Structure: Foundations, Components, Patterns, Pages. Add a page to PAGES below.

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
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
const show = (v) => (Array.isArray(v) ? v.join(', ') : v);

const primColor = flatten(read('primitive/color.json'));
const primType = flatten(read('primitive/typography.json'));
const primDim = flatten(read('primitive/dimension.json'));
const light = flatten(read('semantic/color.light.json'));
const dark = flatten(read('semantic/color.dark.json'));
const textStyles = flatten(read('semantic/typography.json'));
const button = flatten(read('component/button.json'));
const link = flatten(read('component/link.json'));
const prims = [primColor, primType, primDim];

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
const grade = (r) => (r >= 7 ? 'AAA' : r >= 4.5 ? 'AA' : r >= 3 ? 'AA non-text' : 'Fail');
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
  const fg = resolveValue(map.get(key).value, [map, ...prims]).toUpperCase();
  const b = resolveValue(map.get(bg).value, [map, ...prims]).toUpperCase();
  const r = ratio(fg, b);
  const g = grade(r);
  return `<span class="badge ${g === 'Fail' ? 'badge-fail' : ''}">${r.toFixed(2)}:1 · ${g}</span>`;
}
const tokenTable = (map) => `<div class="table-wrap"><table><thead><tr><th>Token</th><th>Value</th></tr></thead><tbody>${
  [...map.values()].map((t) => `<tr><td><code>${esc(cssVar(t.path))}</code>${t.description ? `<div class="muted text-caption">${esc(t.description)}</div>` : ''}</td><td><code>${esc(refOf(t.value) || show(t.value))}</code></td></tr>`).join('')
}</tbody></table></div>`;

// ---------- page content ----------
const intro = (eyebrow, title, lead) => `<div class="eyebrow">${eyebrow}</div><h1 class="text-display">${title}</h1>${lead ? `<p class="text-body-l lead">${lead}</p>` : ''}`;

function overviewPage() {
  const card = (href, title, text) => `<a class="card card-link" href="${href}"><strong class="text-h3">${title}</strong><span class="muted">${text}</span></a>`;
  return `${intro('Design system', 'BTM Design System', 'Tokens, Figma and code in sync. Every page here is generated from the tokens in the repo, so it always matches what designers and developers use.')}
  <div class="cards">
    ${card('foundations/color.html', 'Foundations', 'Color, typography and dimensions. The base everything else is built on.')}
    ${card('components/button.html', 'Components', 'Button and Link. Reusable pieces of UI, built only with tokens.')}
    ${card('patterns/index.html', 'Patterns', 'Combinations of components that solve a common need.')}
    ${card('pages/index.html', 'Pages', 'Full pages and templates built with BTM.')}
  </div>`;
}

function colorPage() {
  const groups = new Map();
  for (const t of primColor.values()) {
    const g = t.path.length > 2 ? t.path[1] : 'base';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(t);
  }
  const scales = [...groups].map(([name, toks]) => `
    <div class="scale"><h3 class="text-h3">${esc(name)}</h3>
      <div class="swatches">${toks.map((t) => `
        <figure class="swatch"><div class="chip" style="background: var(${cssVar(t.path)})"></div>
          <figcaption><strong>${esc(t.path.slice(1).join(' '))}</strong><code>${esc(String(t.value).toUpperCase())}</code></figcaption></figure>`).join('')}
      </div></div>`).join('');
  const rows = [...light.values()].map((t) => {
    const key = t.path.join('.');
    const d = dark.get(key);
    const cell = (map, tok) => {
      const hex = resolveValue(tok.value, [map, ...prims]).toUpperCase();
      return `<span class="ref"><span class="dot" style="background:${hex}"></span>${esc(refOf(tok.value) || tok.value)}</span>`;
    };
    return `<tr><td><code>${esc(key)}</code><div class="muted text-caption">${esc(t.description)}</div></td>
      <td>${cell(light, t)}<div>${contrastCell(light, key)}</div></td>
      <td>${d ? cell(dark, d) + `<div>${contrastCell(dark, key)}</div>` : '<span class="badge badge-fail">missing</span>'}</td></tr>`;
  }).join('');
  return `${intro('Foundations', 'Color', 'Primitive scales hold raw values. Semantic tokens give them meaning, and they are the only colors components use.')}
  <h2 class="text-h2 section-title">Primitive scales</h2>${scales}
  <h2 class="text-h2 section-title">Semantic colors</h2>
  <p class="lead">Same names in light and dark, only the value changes. Contrast is checked against the page background, or against the action color for text on actions.</p>
  <div class="table-wrap"><table><thead><tr><th>Token</th><th>Light</th><th>Dark</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function typographyPage() {
  const SAMPLE = {
    display: 'Design with intention', h1: 'An idea that makes sense', h2: 'Every detail has a purpose',
    h3: 'Clarity in every decision', 'body-l': 'Comfortable reading starts with a generous rhythm.',
    body: 'Main text to explain, guide and support without effort.', label: 'Save changes · View details',
    caption: 'Supporting information · Updated 5 minutes ago',
  };
  const families = [...primType.values()].filter((t) => t.path[1] === 'family').map((t) => `
    <div class="card"><div class="text-caption muted">${esc(t.path[2])}</div>
      <div style="font-family: var(${cssVar(t.path)}); font-size: 40px; line-height: 48px;">Aa 0123</div>
      <strong>${esc(Array.isArray(t.value) ? t.value[0] : t.value)}</strong>
      <div class="text-caption muted">${esc(t.description)}</div><code class="text-caption">${esc(show(t.value))}</code></div>`).join('');
  const specimens = [...textStyles.values()].map((t) => {
    const name = t.path[t.path.length - 1];
    const spec = ['fontFamily', 'fontWeight', 'fontSize', 'lineHeight', 'letterSpacing']
      .map((k) => { let val = resolveValue(t.value[k], prims); if (Array.isArray(val)) val = val[0]; return esc(val); }).join(' · ');
    return `<div class="specimen"><div class="specimen-meta"><strong>${esc(name)}</strong><div class="muted text-caption">${spec}</div><div class="muted text-caption">${esc(t.description)}</div><code class="text-caption">.text-${esc(name)}</code></div>
      <div class="text-${esc(name)}">${esc(SAMPLE[name] || 'The quick brown fox')}</div></div>`;
  }).join('');
  return `${intro('Foundations', 'Typography', 'Two voices, one rhythm. Space Grotesk for headings, Inter for reading and interface.')}
  <div class="cards">${families}</div>
  <h2 class="text-h2 section-title">Text styles</h2>${specimens}`;
}

function dimensionPage() {
  const group = (g) => [...primDim.values()].filter((t) => t.path[0] === g);
  const radius = group('radius').map((t) => `<div class="dim-item"><div class="radius-demo" style="border-radius: var(${cssVar(t.path)})"></div><strong>${esc(t.path[1])}</strong><code class="text-caption">${esc(t.value)}</code></div>`).join('');
  const space = group('space').map((t) => `<div class="space-row"><code class="text-caption">${esc(t.path[1])}</code><div class="space-bar" style="width: var(${cssVar(t.path)})"></div><code class="text-caption muted">${esc(t.value)}</code></div>`).join('');
  const motion = new Map([...group('border-width'), ...group('duration'), ...group('easing')].map((t) => [t.path.join('.'), t]));
  return `${intro('Foundations', 'Dimensions', 'Radius, spacing, borders and motion. Values come from the portfolio so the system reuses what already works.')}
  <h2 class="text-h2 section-title">Radius</h2><div class="dim-grid">${radius}</div>
  <h2 class="text-h2 section-title">Spacing</h2><div>${space}</div>
  <h2 class="text-h2 section-title">Borders and motion</h2>${tokenTable(motion)}`;
}

function buttonPage() {
  const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // Variant names and usage come from the $description of each group in button.json
  const buttonTree = read('component/button.json').button;
  const VARIANTS = ['primary', 'secondary', 'neutral'].map((k) => [k, buttonTree[k].$description || '']);
  const STATES = [['default', ''], ['hover', ' is-hover'], ['pressed', ' is-pressed'], ['focus', ' is-focus'], ['disabled', '']];
  const SIZES = [['md', ''], ['sm', ' btm-button--sm']];
  const head = `<div></div><div></div>${STATES.map(([s]) => `<div class="text-caption muted">${s}</div>`).join('')}`;
  const body = VARIANTS.map(([v]) => SIZES.map(([size, cls], i) => `
    <div class="mx-variant ${i === 0 ? '' : 'mx-cont'}">${i === 0 ? `<strong>${v}</strong>` : ''}</div>
    <div class="text-caption muted">${size}</div>
    ${STATES.map(([st, stCls]) => `<div><button class="btm-button btm-button--${v}${cls}${stCls}"${st === 'disabled' ? ' disabled' : ''} tabindex="-1">Label ${arrow}</button></div>`).join('')}
  `).join('') + '<div class="mx-gap"></div>').join('');
  const usage = VARIANTS.map(([v, d]) => `<tr><td><code>.btm-button--${v}</code></td><td>${esc(d)}</td></tr>`).join('');
  return `${intro('Components', 'Button', 'Based on the portfolio button, with better contrast and focus, pressed and disabled states. It only uses tokens, so it follows the theme automatically.')}
  <div class="matrix-card"><div class="btn-matrix">${head}${body}</div></div>
  <h2 class="text-h2 section-title">Try it</h2>
  <p class="lead">Live buttons: hover, press and tab through them.</p>
  <div class="btn-demo">${VARIANTS.map(([v]) => `<button class="btm-button btm-button--${v}">View case ${arrow}</button>`).join('')}</div>
  <h2 class="text-h2 section-title">When to use</h2>
  <div class="table-wrap"><table><thead><tr><th>Variant</th><th>Use it for</th></tr></thead><tbody>${usage}</tbody></table></div>
  <h2 class="text-h2 section-title">Usage</h2>
  <pre><code>&lt;link rel="stylesheet" href="css/light.css"&gt;
&lt;link rel="stylesheet" href="css/dark.css"&gt;
&lt;link rel="stylesheet" href="css/components/button.css"&gt;

&lt;button class="btm-button btm-button--primary"&gt;Label&lt;/button&gt;
&lt;a class="btm-button btm-button--secondary btm-button--sm" href="#"&gt;Label&lt;/a&gt;</code></pre>
  <h2 class="text-h2 section-title">Tokens</h2>${tokenTable(button)}`;
}


function linkPage() {
  const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const tree = read('component/link.json').link;
  const VARIANTS = ['inline', 'nav', 'arrow', 'subtle'].map((k) => [k, tree[k].$description || '']);
  const LABEL = { inline: 'read the case', nav: 'Projects', arrow: `View case ${arrow}`, subtle: 'LinkedIn' };
  const STATES = [['default', ''], ['hover', ' is-hover'], ['focus', ' is-focus']];
  const head = `<div></div>${STATES.map(([s]) => `<div class="text-caption muted">${s}</div>`).join('')}`;
  const body = VARIANTS.map(([v]) => `
    <div class="mx-variant"><strong>${v}</strong></div>
    ${STATES.map(([, c]) => `<div><a class="btm-link btm-link--${v}${c}" href="#" tabindex="-1" onclick="return false">${LABEL[v]}</a></div>`).join('')}`).join('');
  const usage = VARIANTS.map(([v, d]) => `<tr><td><code>.btm-link--${v}</code></td><td>${esc(d)}</td></tr>`).join('');
  return `${intro('Components', 'Link', esc(tree.$description || ''))}
  <div class="matrix-card"><div class="link-matrix">${head}${body}</div></div>
  <h2 class="text-h2 section-title">In context</h2>
  <div class="card link-context">
    <nav class="ctx-nav"><strong class="brand">Alba</strong><span><a class="btm-link btm-link--nav" href="#" aria-current="page" onclick="return false">Projects</a><a class="btm-link btm-link--nav" href="#" onclick="return false">About</a><a class="btm-link btm-link--nav" href="#" onclick="return false">Contact</a></span></nav>
    <p class="text-body">Clear aligners are planned digitally from the first visit. You can <a class="btm-link btm-link--inline" href="#" onclick="return false">read how the treatment works</a> before booking.</p>
    <a class="btm-link btm-link--arrow" href="#" onclick="return false">View case ${arrow}</a>
    <div class="ctx-footer"><a class="btm-link btm-link--subtle" href="#" onclick="return false">LinkedIn</a><a class="btm-link btm-link--subtle" href="#" onclick="return false">Email</a></div>
  </div>
  <h2 class="text-h2 section-title">When to use</h2>
  <div class="table-wrap"><table><thead><tr><th>Variant</th><th>Use it for</th></tr></thead><tbody>${usage}</tbody></table></div>
  <h2 class="text-h2 section-title">Usage</h2>
  <pre><code>&lt;link rel="stylesheet" href="css/components/link.css"&gt;

&lt;a class="btm-link btm-link--inline" href="#"&gt;read the case&lt;/a&gt;
&lt;a class="btm-link btm-link--arrow" href="#"&gt;View case &lt;svg&gt;...&lt;/svg&gt;&lt;/a&gt;</code></pre>
  <p class="muted">Nav links: add <code>aria-current="page"</code> to the current page and the underline stays visible.</p>
  <h2 class="text-h2 section-title">Tokens</h2>${tokenTable(link)}`;
}

const emptyPage = (eyebrow, title, text) => () => `${intro(eyebrow, title, text)}
  <div class="card empty"><strong>Nothing here yet</strong><span class="muted">This section will fill up as BTM grows.</span></div>`;

// ---------- site map ----------
const PAGES = [
  { section: null, title: 'Overview', file: 'index.html', render: overviewPage },
  { section: 'Foundations', title: 'Color', file: 'foundations/color.html', render: colorPage },
  { section: 'Foundations', title: 'Typography', file: 'foundations/typography.html', render: typographyPage },
  { section: 'Foundations', title: 'Dimensions', file: 'foundations/dimensions.html', render: dimensionPage },
  { section: 'Components', title: 'Button', file: 'components/button.html', render: buttonPage },
  { section: 'Components', title: 'Link', file: 'components/link.html', render: linkPage },
  { section: 'Patterns', title: 'Overview', file: 'patterns/index.html', render: emptyPage('Patterns', 'Patterns', 'Combinations of components that solve a common need, like a card grid or a contact block.') },
  { section: 'Pages', title: 'Overview', file: 'pages/index.html', render: emptyPage('Pages', 'Pages', 'Full pages and templates built with BTM, starting with the portfolio.') },
];

// ---------- layout ----------
const built = new Date().toISOString().slice(0, 10);
const v = Date.now(); // cache busting: browsers fetch fresh CSS after every deploy
const CSS_FILES = ['css/light.css', 'css/dark.css', 'css/text-styles.css', ...readdirSync(join(ROOT, 'build/css/components')).map((f) => `css/components/${f}`)];

function nav(current, base) {
  const sections = [...new Set(PAGES.map((p) => p.section))];
  return sections.map((s) => `
    ${s ? `<div class="nav-section">${s}</div>` : ''}
    ${PAGES.filter((p) => p.section === s).map((p) => `<a href="${base}${p.file}"${p.file === current ? ' aria-current="page"' : ''}>${p.title}</a>`).join('')}`).join('');
}

const STYLE = `
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--color-background-page); color: var(--color-text-default); font-family: var(--font-family-body); font-size: 16px; line-height: 24px; }
  h1, h2, h3 { margin: 0; }
  header.top { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 16px 24px; border-bottom: 1px solid var(--color-border-subtle); position: sticky; top: 0; background: var(--color-background-page); z-index: 2; }
  .brand { font-family: var(--font-family-heading); font-weight: 500; font-size: 20px; color: var(--color-text-brand); text-decoration: none; }
  .layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); max-width: 1280px; margin: 0 auto; }
  aside { position: sticky; top: 65px; align-self: start; height: calc(100vh - 65px); overflow-y: auto; padding: 32px 24px; border-right: 1px solid var(--color-border-subtle); display: flex; flex-direction: column; gap: 2px; }
  aside a { color: var(--color-text-muted); text-decoration: none; font-size: 14px; line-height: 20px; padding: 6px 12px; border-radius: 8px; }
  aside a:hover { color: var(--color-text-default); background: var(--color-background-surface); }
  aside a[aria-current="page"] { color: var(--color-text-brand); background: var(--color-background-subtle); font-weight: 600; }
  .nav-section { font-size: 12px; line-height: 16px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--color-text-muted); padding: 20px 12px 6px; }
  main { padding: 48px 48px 96px; min-width: 0; }
  .eyebrow { font-weight: 600; font-size: 14px; color: var(--color-text-brand); text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 8px; }
  .lead { color: var(--color-text-muted); max-width: 680px; }
  .section-title { margin-top: 64px; margin-bottom: 16px; }
  .muted { color: var(--color-text-muted); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  button.toggle { font: inherit; font-weight: 600; font-size: 14px; padding: 8px 16px; border-radius: 999px; border: 0; cursor: pointer; background: var(--color-action-default); color: var(--color-text-on-action); }
  button.toggle:hover { background: var(--color-action-hover); }
  .scale { margin-top: 32px; }
  .scale h3 { margin-bottom: 12px; }
  .swatches { display: grid; grid-template-columns: repeat(11, minmax(0, 1fr)); gap: 12px; }
  .swatch { margin: 0; }
  .chip { height: 72px; border-radius: 8px; border: 1px solid var(--color-border-subtle); }
  .swatch figcaption { display: flex; flex-direction: column; padding-top: 8px; font-size: 13px; line-height: 18px; }
  .table-wrap { overflow-x: auto; margin-top: 16px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 12px; border-bottom: 1px solid var(--color-border-subtle); }
  th { font-size: 14px; color: var(--color-text-muted); }
  .ref { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; }
  .dot { width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--color-border-subtle); display: inline-block; }
  .badge { display: inline-block; margin-top: 4px; font-size: 12px; line-height: 16px; padding: 2px 8px; border-radius: 999px; background: var(--color-background-subtle); color: var(--color-text-brand); font-weight: 600; }
  .badge-fail { background: var(--color-accent-subtle); color: var(--color-accent-text); }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin-top: 32px; }
  .card { background: var(--color-background-surface); border: 1px solid var(--color-border-subtle); border-radius: 16px; padding: 24px; display: flex; flex-direction: column; gap: 8px; }
  .card-link { text-decoration: none; color: inherit; transition: border-color 300ms; }
  .card-link:hover { border-color: var(--color-border-default); }
  .card.empty { margin-top: 32px; max-width: 480px; }
  .specimen { display: grid; grid-template-columns: 240px 1fr; gap: 24px; align-items: center; padding: 24px 0; border-bottom: 1px solid var(--color-border-subtle); }
  .specimen-meta { display: flex; flex-direction: column; gap: 2px; }
  .dim-grid { display: flex; flex-wrap: wrap; gap: 24px; }
  .dim-item { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
  .radius-demo { width: 96px; height: 64px; background: var(--color-background-subtle); border: 2px solid var(--color-border-default); }
  .space-row { display: grid; grid-template-columns: 48px auto 1fr; gap: 16px; align-items: center; padding: 8px 0; }
  .space-bar { height: 16px; background: var(--color-action-default); border-radius: 4px; }
  .matrix-card { margin-top: 40px; background: var(--color-background-surface); border: 1px solid var(--color-border-subtle); border-radius: 16px; padding: 24px; overflow-x: auto; }
  .btn-matrix { display: grid; grid-template-columns: 96px 24px repeat(5, max-content); gap: 16px 20px; align-items: center; padding: 6px; }
  .mx-gap { grid-column: 1 / -1; height: 8px; }
  .btn-demo { display: flex; flex-wrap: wrap; gap: 16px; }
  pre { background: var(--color-background-surface); border: 1px solid var(--color-border-subtle); border-radius: 12px; padding: 16px; overflow-x: auto; }
  /* Static state previews, docs only */
  .btm-button.is-hover { background: var(--_bg-hover); border-color: var(--_border-hover); color: var(--_text-hover); }
  .btm-button.is-hover svg { transform: translateX(var(--button-icon-shift)); }
  .btm-button.is-pressed { background: var(--_bg-pressed); border-color: var(--_border-pressed); color: var(--_text-hover); }
  .btm-button.is-focus { outline: var(--button-focus-ring-width) solid var(--button-focus-ring-color); outline-offset: var(--button-focus-ring-offset); }
  .link-matrix { display: grid; grid-template-columns: 96px repeat(3, max-content); gap: 24px 48px; align-items: center; padding: 6px; }
  .btm-link.is-hover { color: var(--_color-hover); }
  .btm-link--inline.is-hover { text-decoration-thickness: var(--link-inline-underline-thickness-hover); }
  .btm-link--nav.is-hover::after { width: 100%; }
  .btm-link--arrow.is-hover svg { transform: translateX(calc(var(--link-arrow-gap-hover) - var(--link-arrow-gap))); }
  .btm-link.is-focus { outline: var(--link-focus-ring-width) solid var(--link-focus-ring-color); outline-offset: var(--link-focus-ring-offset); }
  .link-context { margin-top: 16px; gap: 24px; }
  .ctx-nav { display: flex; justify-content: space-between; align-items: center; padding-bottom: 16px; border-bottom: 1px solid var(--color-border-subtle); }
  .ctx-nav span { display: flex; gap: 24px; }
  .ctx-nav .brand { font-size: 18px; }
  .ctx-footer { display: flex; gap: 24px; padding-top: 16px; border-top: 1px solid var(--color-border-subtle); }
  footer { margin-top: 64px; color: var(--color-text-muted); font-size: 14px; }
  footer a { color: var(--color-action-default); }
  @media (max-width: 900px) {
    .layout { grid-template-columns: 1fr; }
    aside { position: static; height: auto; flex-direction: row; flex-wrap: wrap; border-right: 0; border-bottom: 1px solid var(--color-border-subtle); padding: 12px 16px; }
    .nav-section { display: none; }
    main { padding: 32px 20px 64px; }
    .swatches { grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); }
    .specimen { grid-template-columns: 1fr; }
  }
`;

const SCRIPT = `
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
`;

function layout(page) {
  const depth = page.file.split('/').length - 1;
  const base = '../'.repeat(depth);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.section ? `${page.title} · ${page.section} · ` : ''}BTM Design System</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500&display=swap" rel="stylesheet">
${CSS_FILES.map((f) => `<link rel="stylesheet" href="${base}${f}?v=${v}">`).join('\n')}
<style>${STYLE}</style>
</head>
<body>
<header class="top">
  <a class="brand" href="${base}index.html">BTM</a>
  <button class="toggle" id="theme">Dark theme</button>
</header>
<div class="layout">
  <aside>${nav(page.file, base)}</aside>
  <main>
    ${page.render()}
    <footer>Generated from the tokens on ${built}. <a href="https://github.com/beatrizterreu/btm-design-system">View the repo on GitHub</a></footer>
  </main>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

// ---------- write ----------
mkdirSync(join(SITE, 'css', 'components'), { recursive: true });
for (const f of CSS_FILES) copyFileSync(join(ROOT, 'build', f), join(SITE, f));
for (const page of PAGES) {
  mkdirSync(dirname(join(SITE, page.file)), { recursive: true });
  writeFileSync(join(SITE, page.file), layout(page));
  console.log(`✔︎ site/${page.file}`);
}
