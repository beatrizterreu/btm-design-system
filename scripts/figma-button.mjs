#!/usr/bin/env node
// figma-button: build the Button component set in Figma from
// tokens/component/button.json and src/components/button/button.css.
//
//   Page:   "BTM Design System" (must exist, no pages are created)
//   Where:  inside the Section "Components" on that page (created if missing,
//           grown to fit, new frames go below what is already in it)
//   Frame:  "Button · Component set", with a state matrix like the docs:
//           variants in row groups (md row, sm row), states in columns.
//   Set:    "Button", 30 variants  variant=primary|secondary|neutral,
//           size=md|sm, state=default|hover|pressed|focus|disabled,
//           plus properties  icon (boolean, arrow on the right)  and  label (text).
//
// Every value that is a token reference is bound to the Figma variable or
// text style of the same name (Primitives / Semantic / text-style/*).
// Values that are raw in the tokens stay raw and are listed in the plan.
//
// Usage:
//   node scripts/figma-button.mjs --dry-run   # print the plan and check that every
//                                             # variable/style exists, write nothing
//   node scripts/figma-button.mjs             # create it in Figma
//
// If the frame already exists the script stops: it never edits or deletes
// an existing build.

import {
  tokenPath as T, PRIMITIVES, SEMANTIC, flatten, aliasRef, resolveValue, px,
  figmaEval, FIGMA_HELPERS, requireFigmaCli,
} from './lib/figma-common.mjs';

const DRY_RUN = process.argv.includes('--dry-run');
const PAGE = 'BTM Design System';
const SECTION = 'Components';   // Figma Section on PAGE that holds the frame
const SECTION_PAD = 160;        // space between the section edge and its frames
const FRAME = 'Button · Component set';
const SET = 'Button';
const LABEL = 'Label';
// The exact SVG the docs use (scripts/build-docs.mjs).
const ARROW_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 8h10M9 4l4 4-4 4" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const VARIANTS = ['primary', 'secondary', 'neutral'];
const SIZES = ['md', 'sm'];
const STATES = ['default', 'hover', 'pressed', 'focus', 'disabled'];

// ---------------------------------------------------------------- tokens ---

const maps = [
  flatten(T('component/button.json')),
  flatten(T('primitive/dimension.json')),
  flatten(T('primitive/typography.json')),
  flatten(T('primitive/color.json')),
  flatten(T('semantic/color.light.json')),
];
const button = maps[0];
const raws = []; // raw values used, for the plan

// A token becomes { var: "radius/full" } when it references another token,
// or { raw: value } when the value is written in button.json itself.
function binding(key) {
  const t = button.get('button.' + key);
  if (!t) throw new Error(`button.${key} missing in tokens/component/button.json`);
  const ref = aliasRef(t.value);
  if (ref) return { var: ref.split('.').join('/'), value: resolveValue(t.value, maps, key) };
  raws.push(`button.${key} = ${JSON.stringify(t.value)}`);
  return { raw: t.value };
}
const dim = b => (b.var ? { var: b.var, value: px(b.value, b.var) } : { raw: px(b.raw, 'raw') });
const color = b => (b.raw && /^#[0-9a-f]{6}00$/i.test(b.raw) ? { none: true } : b);

const common = {
  radius: dim(binding('radius')),
  borderWidth: dim(binding('border-width')),
  gap: dim(binding('gap')),
  fontWeight: binding('font-weight'),
  lineHeight: dim(binding('line-height')),
  iconSize: dim(binding('icon-size')),
  disabledOpacity: binding('disabled-opacity'),
  ring: { color: binding('focus.ring-color'), width: dim(binding('focus.ring-width')), offset: dim(binding('focus.ring-offset')) },
};
const sizes = Object.fromEntries(SIZES.map(s => [s, {
  py: dim(binding(`size.${s}.padding-y`)),
  px: dim(binding(`size.${s}.padding-x`)),
  fontSize: dim(binding(`size.${s}.font-size`)),
}]));

// State -> which color tokens apply (mirrors button.css).
const stateColors = (v, state) => {
  const textHover = button.has(`button.${v}.text-hover`) ? 'text-hover' : 'text';
  const k = {
    default: ['bg', 'text', 'border'],
    focus: ['bg', 'text', 'border'],
    disabled: ['bg', 'text', 'border'],
    hover: ['bg-hover', textHover, 'border-hover'],
    pressed: ['bg-pressed', textHover, 'border-pressed'],
  }[state];
  return { bg: color(binding(`${v}.${k[0]}`)), text: color(binding(`${v}.${k[1]}`)), border: color(binding(`${v}.${k[2]}`)) };
};

// Text: the sm size matches text-style/label exactly (Inter Semi Bold 14/20,
// letter spacing 0), md (15px) has no text style, so its properties are
// bound one by one.
const SM_TEXT_STYLE = 'text-style/label';

const variants = [];
for (const v of VARIANTS) for (const s of SIZES) for (const st of STATES) {
  variants.push({ name: `variant=${v}, size=${s}, state=${st}`, variant: v, size: s, state: st, colors: stateColors(v, st) });
}
const uniqueRaws = [...new Set(raws)];

const spec = {
  page: PAGE, section: SECTION, sectionPad: SECTION_PAD, frame: FRAME, set: SET, label: LABEL, svg: ARROW_SVG,
  common, sizes, variants, smTextStyle: SM_TEXT_STYLE, fontFamily: 'font/family/body',
  states: STATES, variantNames: VARIANTS, sizeNames: SIZES,
  grid: { colGap: 'space/lg', rowGap: 'space/md', groupGap: 'space/lg', padding: 'space/lg', radius: 'radius/lg' },
  title: { style: 'text-style/h3', color: 'color/text/default' },
  caption: { style: 'text-style/caption', color: 'color/text/muted' },
  groupLabel: { style: 'text-style/label', color: 'color/text/default' },
  frameFill: 'color/background/page',
};

// Every variable and style the build will bind, for the existence check.
const neededVars = new Set([spec.fontFamily, ...Object.values(spec.grid), spec.title.color, spec.caption.color, spec.groupLabel.color, spec.frameFill]);
const addVar = b => b && b.var && neededVars.add(b.var);
[common.radius, common.borderWidth, common.gap, common.fontWeight, common.lineHeight, common.iconSize, common.ring.color, common.ring.width, common.ring.offset].forEach(addVar);
Object.values(sizes).forEach(s => [s.py, s.px, s.fontSize].forEach(addVar));
variants.forEach(x => Object.values(x.colors).forEach(addVar));
const neededStyles = new Set([SM_TEXT_STYLE, spec.title.style, spec.caption.style, spec.groupLabel.style]);

// ------------------------------------------------------------ Figma side ---

const checkCode = FIGMA_HELPERS + `
const want = ${JSON.stringify([...neededVars])};
const styles = ${JSON.stringify([...neededStyles])};
const prim = await __varsIn(${JSON.stringify(PRIMITIVES)});
const sem = await __varsIn(${JSON.stringify(SEMANTIC)});
const local = new Set((await figma.getLocalTextStylesAsync()).map(s => s.name));
const page = figma.root.children.find(p => p.name === ${JSON.stringify(PAGE)});
if (page) await page.loadAsync();
return JSON.stringify({
  missingVars: want.filter(n => !sem.has(n) && !prim.has(n)),
  semanticVars: want.filter(n => sem.has(n)).length,
  primitiveVars: want.filter(n => !sem.has(n) && prim.has(n)).length,
  missingStyles: styles.filter(n => !local.has(n)),
  page: !!page,
  section: page ? !!page.findChild(n => n.type === 'SECTION' && n.name === ${JSON.stringify(SECTION)}) : false,
  frameExists: page ? !!page.findOne(n => n.name === ${JSON.stringify(FRAME)}) : false,
});
`;

// The build is all-or-nothing: on any error it removes every node it made and
// returns the error instead of throwing. Throwing would also make the
// figma-cli daemon retry the eval in Safe Mode (up to 3 runs).
const buildCode = FIGMA_HELPERS + `
const S = ${JSON.stringify(spec)};
const problems = [];
const page = figma.root.children.find(p => p.name === S.page);
if (!page) return JSON.stringify({ error: 'page ' + S.page + ' not found' });
await page.loadAsync();
if (page.findOne(n => n.name === S.frame)) return JSON.stringify({ error: '"' + S.frame + '" already exists, not touching it' });
const __before = new Set([...page.children, ...figma.currentPage.children].map(n => n.id));
let __frame = null;
try {

const sem = await __varsIn(${JSON.stringify(SEMANTIC)});
const prim = await __varsIn(${JSON.stringify(PRIMITIVES)});
const V = (name) => { const v = sem.get(name) || prim.get(name); if (!v) throw new Error('variable ' + name + ' missing'); return v; };
const styleByName = new Map((await figma.getLocalTextStylesAsync()).map(s => [s.name, s]));
const num = (b) => b.var ? V(b.var).valuesByMode[Object.keys(V(b.var).valuesByMode)[0]] : b.raw;
const bindNum = (node, field, b) => {
  if (b.var) { try { node.setBoundVariable(field, V(b.var)); } catch (e) { problems.push(node.name + ' ' + field + ': ' + e.message); node[field] = num(b); } }
  else node[field] = b.raw;
};
const paint = (name) => figma.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', V(name));
const fillOf = (c) => c.none ? [] : c.var ? [paint(c.var)] : (problems.push('raw color ' + c.raw), []);
const radius = (node, b) => ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'].forEach(f => bindNum(node, f, b));
const strokeW = (node, b) => ['strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight'].forEach(f => bindNum(node, f, b));

await figma.loadFontAsync({ family: 'Inter', style: 'Semi Bold' });
for (const st of [S.smTextStyle, S.title.style, S.caption.style, S.groupLabel.style]) {
  const s = styleByName.get(st); if (!s) throw new Error('text style ' + st + ' missing');
  await figma.loadFontAsync(s.fontName);
}
const text = async (chars, style, colorName) => {
  const t = figma.createText();
  await t.setTextStyleIdAsync(styleByName.get(style).id);
  t.characters = chars;
  t.fills = [paint(colorName)];
  t.textAutoResize = 'WIDTH_AND_HEIGHT';
  return t;
};

// ---- variants
const C = S.common;
const comps = [];
for (const x of S.variants) {
  const sz = S.sizes[x.size];
  const c = figma.createComponent();
  c.name = x.name;
  c.layoutMode = 'HORIZONTAL';
  c.primaryAxisSizingMode = 'AUTO';
  c.counterAxisSizingMode = 'AUTO';
  c.primaryAxisAlignItems = 'CENTER';
  c.counterAxisAlignItems = 'CENTER';
  c.clipsContent = false;
  bindNum(c, 'paddingTop', sz.py); bindNum(c, 'paddingBottom', sz.py);
  bindNum(c, 'paddingLeft', sz.px); bindNum(c, 'paddingRight', sz.px);
  bindNum(c, 'itemSpacing', C.gap);
  radius(c, C.radius);
  c.fills = fillOf(x.colors.bg);
  c.strokes = fillOf(x.colors.border);
  c.strokeAlign = 'INSIDE';
  c.strokesIncludedInLayout = true;   // CSS border-box: 48px / 40px tall
  strokeW(c, C.borderWidth);
  if (x.state === 'disabled') bindNum(c, 'opacity', C.disabledOpacity);

  // label
  const t = figma.createText();
  t.name = 'label';
  if (x.size === 'sm') {
    await t.setTextStyleIdAsync(styleByName.get(S.smTextStyle).id);
  } else {
    t.fontName = { family: 'Inter', style: 'Semi Bold' };
    bindNum(t, 'fontSize', sz.fontSize);
    for (const [field, b] of [['fontFamily', { var: S.fontFamily }], ['fontWeight', C.fontWeight], ['lineHeight', C.lineHeight]]) {
      try { t.setBoundVariable(field, V(b.var)); } catch (e) { problems.push(x.name + ' label ' + field + ': ' + e.message); }
    }
  }
  t.characters = S.label;
  t.textAutoResize = 'WIDTH_AND_HEIGHT';
  t.fills = fillOf(x.colors.text);
  c.appendChild(t);

  // icon: the docs SVG, stroke bound to the label color
  const icon = figma.createNodeFromSvg(S.svg);
  icon.name = 'icon';
  icon.fills = [];
  // width/height have no setter: raw sizes go through resize()
  if (C.iconSize.var) { bindNum(icon, 'width', C.iconSize); bindNum(icon, 'height', C.iconSize); }
  else icon.resize(C.iconSize.raw, C.iconSize.raw);
  for (const vec of icon.findAll(n => n.type === 'VECTOR')) { vec.name = 'arrow'; vec.strokes = fillOf(x.colors.text); }
  c.appendChild(icon);

  // focus ring: CSS outline with offset, drawn as an absolute layer outside the box
  if (x.state === 'focus') {
    const ring = figma.createFrame();
    ring.name = 'focus-ring';
    ring.fills = [];
    c.appendChild(ring);
    ring.layoutPositioning = 'ABSOLUTE';
    const out = num(C.ring.offset) + num(C.ring.width);
    ring.x = -out; ring.y = -out;
    ring.resize(c.width + 2 * out, c.height + 2 * out);
    ring.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };
    ring.strokes = fillOf(C.ring.color);
    ring.strokeAlign = 'INSIDE';
    strokeW(ring, C.ring.width);
    radius(ring, C.radius);
  }
  comps.push({ c, t, icon, x });
}

// ---- frame + matrix
const frame = figma.createFrame();
__frame = frame;
frame.name = S.frame;
page.appendChild(frame);
frame.layoutMode = 'VERTICAL';
frame.primaryAxisSizingMode = 'AUTO';
frame.counterAxisSizingMode = 'AUTO';
frame.fills = [paint(S.frameFill)];
radius(frame, { var: S.grid.radius });
for (const f of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing']) bindNum(frame, f, { var: S.grid.padding });
frame.appendChild(await text('Button', S.title.style, S.title.color));

const matrix = figma.createFrame();
matrix.name = 'matrix';
matrix.fills = [];
matrix.clipsContent = false;
frame.appendChild(matrix);

const set = figma.combineAsVariants(comps.map(p => p.c), matrix);
set.name = S.set;
set.fills = [];
set.clipsContent = false;
const labelProp = set.addComponentProperty('label', 'TEXT', S.label);
const iconProp = set.addComponentProperty('icon', 'BOOLEAN', true);
for (const p of comps) {
  p.t.componentPropertyReferences = { characters: labelProp };
  p.icon.componentPropertyReferences = { visible: iconProp };
}

// grid numbers come from the space/* variables (Figma cannot bind x/y)
const colGap = num({ var: S.grid.colGap }), rowGap = num({ var: S.grid.rowGap }), groupGap = num({ var: S.grid.groupGap });
const w = Math.max(...comps.map(p => p.c.width));
const h = { md: Math.max(...comps.filter(p => p.x.size === 'md').map(p => p.c.height)), sm: Math.max(...comps.filter(p => p.x.size === 'sm').map(p => p.c.height)) };

const groupLabels = [], sizeLabels = [];
for (const v of S.variantNames) groupLabels.push(await text(v, S.groupLabel.style, S.groupLabel.color));
for (const v of S.variantNames) for (const s of S.sizeNames) sizeLabels.push({ v, s, t: await text(s, S.caption.style, S.caption.color) });
const headers = [];
for (const st of S.states) headers.push(await text(st, S.caption.style, S.caption.color));

const col1 = Math.max(...groupLabels.map(t => t.width)) + colGap;
const col2 = Math.max(...sizeLabels.map(l => l.t.width)) + colGap;
const headH = Math.max(...headers.map(t => t.height));
const setX = col1 + col2, setY = headH + rowGap;

const rowY = {};
let y = 0;
S.variantNames.forEach((v, gi) => {
  S.sizeNames.forEach((s, si) => { rowY[v + '|' + s] = y; y += h[s] + (si < S.sizeNames.length - 1 ? rowGap : 0); });
  if (gi < S.variantNames.length - 1) y += groupGap;
});
for (const p of comps) {
  p.c.x = S.states.indexOf(p.x.state) * (w + colGap);
  p.c.y = rowY[p.x.variant + '|' + p.x.size] + (h[p.x.size] - p.c.height) / 2;
}
set.resizeWithoutConstraints(S.states.length * w + (S.states.length - 1) * colGap, y);
set.x = setX; set.y = setY;

S.variantNames.forEach((v, gi) => {
  const t = groupLabels[gi]; matrix.appendChild(t);
  t.x = 0; t.y = setY + rowY[v + '|md'] + (h.md - t.height) / 2;
});
for (const l of sizeLabels) { matrix.appendChild(l.t); l.t.x = col1; l.t.y = setY + rowY[l.v + '|' + l.s] + (h[l.s] - l.t.height) / 2; }
S.states.forEach((st, i) => { const t = headers[i]; matrix.appendChild(t); t.x = setX + i * (w + colGap); t.y = 0; });
matrix.resizeWithoutConstraints(setX + set.width, setY + set.height);

// put the frame in the "Components" section, below what is already there,
// and grow the section so everything stays inside it
let section = page.children.find(n => n.type === 'SECTION' && n.name === S.section);
if (!section) {
  section = figma.createSection();
  section.name = S.section;
  page.appendChild(section);
  const others = page.children.filter(n => n !== section && n !== frame);
  section.x = others.length ? Math.max(...others.map(n => n.x + n.width)) + 480 : 0;
  section.y = 0;
}
const inSection = section.children.filter(n => n !== frame);
section.appendChild(frame);
frame.x = S.sectionPad;
frame.y = inSection.length ? Math.max(...inSection.map(n => n.y + n.height)) + S.sectionPad : S.sectionPad;
section.resizeWithoutConstraints(
  Math.max(section.width, frame.x + frame.width + S.sectionPad),
  Math.max(section.height, frame.y + frame.height + S.sectionPad));
if (figma.currentPage === page) figma.viewport.scrollAndZoomIntoView([frame]);

return JSON.stringify({
  frameId: frame.id, setId: set.id, variants: set.children.length,
  properties: Object.keys(set.componentPropertyDefinitions),
  sizes: { md: { w: Math.round(comps.find(p => p.x.size === 'md').c.width), h: h.md }, sm: { w: Math.round(comps.find(p => p.x.size === 'sm').c.width), h: h.sm } },
  problems,
});
} catch (e) {
  let cleaned = 0;
  // the frame may already sit inside an existing section
  if (__frame && !__frame.removed) { __frame.remove(); cleaned++; }
  for (const n of [...page.children, ...figma.currentPage.children]) if (!__before.has(n.id) && !n.removed) { n.remove(); cleaned++; }
  return JSON.stringify({ error: e.message, cleanedUp: cleaned, problems });
}
`;

// ------------------------------------------------------------------ main ---

requireFigmaCli();
const check = figmaEval(checkCode);

console.log(`\n== Button -> Figma${DRY_RUN ? ' (DRY RUN, nothing written)' : ''}`);
console.log(`Page "${PAGE}": ${check.page ? 'found' : 'MISSING'}  |  section "${SECTION}": ${check.section ? 'found' : 'would create'}  |  frame "${FRAME}": ${check.frameExists ? 'ALREADY EXISTS (script will stop)' : 'would create inside the section'}`);
console.log(`Component set "${SET}": ${variants.length} variants (${VARIANTS.length} variants x ${SIZES.length} sizes x ${STATES.length} states), properties: label (text, "${LABEL}"), icon (boolean, on)`);
console.log(`Variables bound: ${neededVars.size} (${check.semanticVars} Semantic, ${check.primitiveVars} Primitives)${check.missingVars.length ? '  MISSING: ' + check.missingVars.join(', ') : ', all exist'}`);
console.log(`Text styles: ${[...neededStyles].join(', ')}${check.missingStyles.length ? '  MISSING: ' + check.missingStyles.join(', ') : ' (all exist)'}`);
console.log('\nPer variant:');
console.log(`  radius ${common.radius.var}, stroke width ${common.borderWidth.var}, gap ${common.gap.var}, icon ${common.iconSize.var || common.iconSize.raw + 'px raw'}`);
for (const s of SIZES) {
  const z = sizes[s];
  const f = z.fontSize.var ? z.fontSize.var : `${z.fontSize.raw}px raw`;
  console.log(`  ${s}: padding ${z.py.var || z.py.raw}/${z.px.var || z.px.raw} raw, label ${s === 'sm' ? SM_TEXT_STYLE : `font/family/body + ${common.fontWeight.var} + ${common.lineHeight.var}, size ${f}`}`);
}
console.log('\nColors (bg / text+icon / border):');
for (const v of VARIANTS) for (const st of STATES) {
  if (['focus', 'disabled'].includes(st)) continue;
  const c = stateColors(v, st);
  const n = x => (x.none ? 'none' : x.var || x.raw);
  console.log(`  ${v.padEnd(9)} ${st.padEnd(8)} ${n(c.bg)} / ${n(c.text)} / ${n(c.border)}`);
}
console.log(`  focus = default + ring ${common.ring.color.var}, width ${common.ring.width.var}, offset ${common.ring.offset.var}`);
console.log(`  disabled = default at opacity ${common.disabledOpacity.raw ?? common.disabledOpacity.var}`);
console.log(`\nRaw values (from the tokens): ${uniqueRaws.join(', ')}`);
console.log(`Grid: frame padding/gap ${spec.grid.padding}, radius ${spec.grid.radius}, fill ${spec.frameFill}; columns ${spec.grid.colGap}, rows ${spec.grid.rowGap}, groups ${spec.grid.groupGap} (positions computed from these, Figma cannot bind x/y)`);

const blocked = !check.page || check.frameExists || check.missingVars.length || check.missingStyles.length;
if (DRY_RUN) process.exit(blocked ? 1 : 0);
if (blocked) { console.error('\nNot building: fix the issues above first.'); process.exit(1); }

const res = figmaEval(buildCode);
if (res.error) {
  console.error(`\nBuild failed: ${res.error}${res.cleanedUp !== undefined ? ` (removed the ${res.cleanedUp} node(s) it had created)` : ''}`);
  for (const p of res.problems || []) console.error('  ! ' + p);
  process.exit(1);
}
console.log(`\nCreated frame ${res.frameId}, set ${res.setId}: ${res.variants} variants, properties ${res.properties.join(', ')}`);
console.log(`Measured: md ${res.sizes.md.w}x${res.sizes.md.h}, sm ${res.sizes.sm.w}x${res.sizes.sm.h}`);
if (res.problems.length) { console.log('Problems:'); for (const p of res.problems) console.log('  ! ' + p); }
