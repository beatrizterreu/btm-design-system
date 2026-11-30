#!/usr/bin/env node
// figma-link: build the Link component set in Figma from
// tokens/component/link.json and src/components/link/link.css.
//
//   Page:   "BTM Design System", inside the Section "Components",
//           to the right of what is already there (the section grows to fit)
//   Frame:  "Link · Component set", state matrix like the Button frame:
//           variants in rows, states in columns
//   Set:    "Link", 12 variants  variant=inline|nav|arrow|subtle,
//           state=default|hover|focus, plus the text property  label.
//
// Token references are bound to the Figma variable or text style of the same
// name. Raw token values, and values the CSS inherits from the surrounding
// text, are listed in the plan.
//
// Usage:
//   node scripts/figma-link.mjs --dry-run   # plan + existence check, write nothing
//   node scripts/figma-link.mjs             # create it in Figma
//
// The build is all-or-nothing and never throws inside Figma (see CLAUDE.md,
// Figma technical notes). If the frame already exists the script stops.

import {
  tokenPath as T, PRIMITIVES, SEMANTIC, flatten, aliasRef, resolveValue, px,
  figmaEval, FIGMA_HELPERS, requireFigmaCli,
} from './lib/figma-common.mjs';

const DRY_RUN = process.argv.includes('--dry-run');
const PAGE = 'BTM Design System';
const SECTION = 'Components';
const SECTION_PAD = 160;
const FRAME = 'Link · Component set';
const SET = 'Link';
const LABEL = 'Label';
// Same arrow as the Button and the docs.
const ARROW_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 8h10M9 4l4 4-4 4" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const VARIANTS = ['inline', 'nav', 'arrow', 'subtle'];
const STATES = ['default', 'hover', 'focus'];

// ---------------------------------------------------------------- tokens ---

const maps = [
  flatten(T('component/link.json')),
  flatten(T('primitive/dimension.json')),
  flatten(T('primitive/typography.json')),
  flatten(T('primitive/color.json')),
  flatten(T('semantic/color.light.json')),
];
const link = maps[0];
const raws = new Set();

function token(key) {
  const t = link.get('link.' + key);
  if (!t) throw new Error(`link.${key} missing in tokens/component/link.json`);
  const ref = aliasRef(t.value);
  if (ref) return { var: ref.split('.').join('/'), value: resolveValue(t.value, maps, key) };
  raws.add(`link.${key} = ${JSON.stringify(t.value)}`);
  return { raw: t.value };
}
const dim = b => (b.var ? { var: b.var, value: px(b.value, b.var) } : { raw: px(b.raw, 'raw') });

const focus = { color: token('focus.ring-color'), width: dim(token('focus.ring-width')), offset: dim(token('focus.ring-offset')), radius: dim(token('focus.radius')) };
const iconSize = dim(token('icon-size'));

// Text per variant. CSS inherits family, line height (and for inline the
// whole font) from the surrounding text, so those come from BTM defaults:
// inline = text-style/body, others = font/family/body + auto line height.
const inherited = new Set();
const variants = {
  inline: {
    color: token('inline.color'), hover: token('inline.color-hover'),
    textStyle: 'text-style/body',
    underline: { thickness: dim(token('inline.underline-thickness')), thicknessHover: dim(token('inline.underline-thickness-hover')), offset: dim(token('inline.underline-offset')) },
  },
  nav: {
    color: token('nav.color'), hover: token('nav.color-hover'),
    font: { size: dim(token('nav.font-size')), weight: token('nav.font-weight') },
    bar: { color: token('nav.underline-color'), height: dim(token('nav.underline-height')), offset: dim(token('nav.underline-offset')) },
  },
  arrow: {
    color: token('arrow.color'), hover: token('arrow.color-hover'),
    font: { size: dim(token('arrow.font-size')), weight: token('arrow.font-weight') },
    gap: dim(token('arrow.gap')), gapHover: dim(token('arrow.gap-hover')),
  },
  subtle: {
    color: token('subtle.color'), hover: token('subtle.color-hover'),
    font: { size: dim(token('subtle.font-size')), weight: { var: 'font/weight/regular' } },
  },
};
inherited.add('inline: whole font from the paragraph -> text-style/body');
inherited.add('nav, arrow, subtle: family -> font/family/body, line height -> auto');
inherited.add('subtle: weight -> font/weight/regular (body text)');

const spec = {
  page: PAGE, section: SECTION, sectionPad: SECTION_PAD, frame: FRAME, set: SET, label: LABEL, svg: ARROW_SVG,
  variantNames: VARIANTS, states: STATES, variants, focus, iconSize, fontFamily: 'font/family/body',
  grid: { colGap: 'space/lg', rowGap: 'space/lg', padding: 'space/lg', radius: 'radius/lg' },
  title: { style: 'text-style/h3', color: 'color/text/default' },
  caption: { style: 'text-style/caption', color: 'color/text/muted' },
  groupLabel: { style: 'text-style/label', color: 'color/text/default' },
  frameFill: 'color/background/page',
};

const neededVars = new Set([spec.fontFamily, ...Object.values(spec.grid), spec.title.color, spec.caption.color, spec.groupLabel.color, spec.frameFill]);
const addVar = b => b && b.var && neededVars.add(b.var);
Object.values(focus).forEach(addVar); addVar(iconSize);
for (const v of Object.values(variants)) {
  [v.color, v.hover, v.gap, v.gapHover, v.font?.size, v.font?.weight].forEach(addVar);
  if (v.underline) Object.values(v.underline).forEach(addVar);
  if (v.bar) Object.values(v.bar).forEach(addVar);
}
const neededStyles = new Set(['text-style/body', spec.title.style, spec.caption.style, spec.groupLabel.style]);

// ------------------------------------------------------------ Figma side ---

const checkCode = FIGMA_HELPERS + `
const want = ${JSON.stringify([...neededVars])};
const styles = ${JSON.stringify([...neededStyles])};
const prim = await __varsIn(${JSON.stringify(PRIMITIVES)});
const sem = await __varsIn(${JSON.stringify(SEMANTIC)});
const local = new Set((await figma.getLocalTextStylesAsync()).map(s => s.name));
const page = figma.root.children.find(p => p.name === ${JSON.stringify(PAGE)});
if (page) await page.loadAsync();
const section = page ? page.findChild(n => n.type === 'SECTION' && n.name === ${JSON.stringify(SECTION)}) : null;
return JSON.stringify({
  missingVars: want.filter(n => !sem.has(n) && !prim.has(n)),
  semanticVars: want.filter(n => sem.has(n)).length,
  primitiveVars: want.filter(n => !sem.has(n) && prim.has(n)).length,
  missingStyles: styles.filter(n => !local.has(n)),
  page: !!page,
  section: section ? { w: section.width, h: section.height, children: section.children.map(n => n.name) } : null,
  frameExists: page ? !!page.findOne(n => n.name === ${JSON.stringify(FRAME)}) : false,
});
`;

const buildCode = FIGMA_HELPERS + `
const S = ${JSON.stringify(spec)};
const problems = [];
const page = figma.root.children.find(p => p.name === S.page);
if (!page) return JSON.stringify({ error: 'page ' + S.page + ' not found' });
await page.loadAsync();
if (page.findOne(n => n.name === S.frame)) return JSON.stringify({ error: '"' + S.frame + '" already exists, not touching it' });
const section = page.findChild(n => n.type === 'SECTION' && n.name === S.section);
if (!section) return JSON.stringify({ error: 'section ' + S.section + ' not found' });
const sectionSize = { w: section.width, h: section.height };
const created = [];
const track = n => (created.push(n), n);
try {
  const sem = await __varsIn(${JSON.stringify(SEMANTIC)});
  const prim = await __varsIn(${JSON.stringify(PRIMITIVES)});
  const V = (name) => { const v = sem.get(name) || prim.get(name); if (!v) throw new Error('variable ' + name + ' missing'); return v; };
  const num = (b) => b.var ? V(b.var).valuesByMode[Object.keys(V(b.var).valuesByMode)[0]] : b.raw;
  const bindNum = (node, field, b) => { if (b.var) node.setBoundVariable(field, V(b.var)); else node[field] = b.raw; };
  const paint = (name) => figma.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', V(name));
  const radius = (node, b) => ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'].forEach(f => bindNum(node, f, b));
  const strokeW = (node, b) => ['strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight'].forEach(f => bindNum(node, f, b));
  const styleByName = new Map((await figma.getLocalTextStylesAsync()).map(s => [s.name, s]));
  for (const s of styleByName.values()) await figma.loadFontAsync(s.fontName);
  for (const st of ['Regular', 'Medium', 'Semi Bold']) await figma.loadFontAsync({ family: 'Inter', style: st });
  const weightStyle = { 400: 'Regular', 500: 'Medium', 600: 'Semi Bold' };

  const styled = async (chars, style, color) => {
    const t = track(figma.createText());
    t.fontName = styleByName.get(style).fontName;
    await t.setTextStyleIdAsync(styleByName.get(style).id);
    t.characters = chars;
    t.fills = [paint(color)];
    return t;
  };

  // ---- variants
  const comps = [];
  for (const vName of S.variantNames) for (const state of S.states) {
    const v = S.variants[vName];
    const hover = state === 'hover';
    const colorVar = (hover ? v.hover : v.color).var;
    const c = track(figma.createComponent());
    c.name = 'variant=' + vName + ', state=' + state;
    c.layoutMode = 'HORIZONTAL';
    c.primaryAxisSizingMode = 'AUTO';
    c.counterAxisSizingMode = 'AUTO';
    c.counterAxisAlignItems = 'CENTER';
    c.fills = [];
    c.clipsContent = false;
    if (v.gap) bindNum(c, 'itemSpacing', hover ? v.gapHover : v.gap);

    const t = track(figma.createText());
    t.name = 'label';
    if (v.textStyle) {
      t.fontName = styleByName.get(v.textStyle).fontName;
      await t.setTextStyleIdAsync(styleByName.get(v.textStyle).id);
    } else {
      t.fontName = { family: 'Inter', style: weightStyle[num(v.font.weight)] };
      bindNum(t, 'fontSize', v.font.size);
      t.setBoundVariable('fontFamily', V(S.fontFamily));
      t.setBoundVariable('fontWeight', V(v.font.weight.var));
      t.lineHeight = { unit: 'AUTO' };
    }
    t.characters = S.label;
    t.fills = [paint(colorVar)];
    if (v.underline) {
      // Figma cannot bind decoration thickness/offset: values copied from the tokens
      t.textDecoration = 'UNDERLINE';
      t.textDecorationThickness = { unit: 'PIXELS', value: num(hover ? v.underline.thicknessHover : v.underline.thickness) };
      t.textDecorationOffset = { unit: 'PIXELS', value: num(v.underline.offset) };
    }
    c.appendChild(t);

    let icon = null;
    if (vName === 'arrow') {
      icon = track(figma.createNodeFromSvg(S.svg));
      icon.name = 'icon';
      icon.fills = [];
      icon.resize(num(S.iconSize), num(S.iconSize));
      for (const vec of icon.findAll(n => n.type === 'VECTOR')) { vec.name = 'arrow'; vec.strokes = [paint(colorVar)]; }
      c.appendChild(icon);
    }

    // nav hover: the bar under the text (CSS ::after, full width on hover)
    if (v.bar && hover) {
      const bar = track(figma.createFrame());
      bar.name = 'underline';
      bar.fills = [paint(v.bar.color.var)];
      c.appendChild(bar);
      bar.layoutPositioning = 'ABSOLUTE';
      bar.resize(c.width, num(v.bar.height));
      bindNum(bar, 'height', v.bar.height);
      bar.x = 0;
      bar.y = c.height + num(v.bar.offset) - num(v.bar.height);
      bar.constraints = { horizontal: 'STRETCH', vertical: 'MAX' };
    }

    // focus: CSS outline with offset, as a ring layer outside the box
    if (state === 'focus') {
      const ring = track(figma.createFrame());
      ring.name = 'focus-ring';
      ring.fills = [];
      c.appendChild(ring);
      ring.layoutPositioning = 'ABSOLUTE';
      const out = num(S.focus.offset) + num(S.focus.width);
      ring.x = -out; ring.y = -out;
      ring.resize(c.width + 2 * out, c.height + 2 * out);
      ring.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };
      ring.strokes = [paint(S.focus.color.var)];
      ring.strokeAlign = 'INSIDE';
      strokeW(ring, S.focus.width);
      radius(ring, S.focus.radius);
    }
    comps.push({ c, t, vName, state });
  }

  // ---- frame + matrix (same structure as the Button frame)
  const frame = track(figma.createFrame());
  frame.name = S.frame;
  frame.layoutMode = 'VERTICAL';
  frame.primaryAxisSizingMode = 'AUTO';
  frame.counterAxisSizingMode = 'AUTO';
  frame.fills = [paint(S.frameFill)];
  radius(frame, { var: S.grid.radius });
  for (const f of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing']) bindNum(frame, f, { var: S.grid.padding });
  frame.appendChild(await styled('Link', S.title.style, S.title.color));

  const matrix = track(figma.createFrame());
  matrix.name = 'matrix';
  matrix.fills = [];
  matrix.clipsContent = false;
  frame.appendChild(matrix);

  const set = figma.combineAsVariants(comps.map(p => p.c), matrix);
  track(set);
  set.name = S.set;
  set.fills = [];
  set.clipsContent = false;
  const labelProp = set.addComponentProperty('label', 'TEXT', S.label);
  for (const p of comps) p.t.componentPropertyReferences = { characters: labelProp };

  const colGap = num({ var: S.grid.colGap }), rowGap = num({ var: S.grid.rowGap });
  const w = Math.max(...comps.map(p => p.c.width));
  const rowH = Object.fromEntries(S.variantNames.map(v => [v, Math.max(...comps.filter(p => p.vName === v).map(p => p.c.height))]));
  const rowLabels = [];
  for (const v of S.variantNames) rowLabels.push(await styled(v, S.groupLabel.style, S.groupLabel.color));
  const headers = [];
  for (const st of S.states) headers.push(await styled(st, S.caption.style, S.caption.color));
  const col1 = Math.max(...rowLabels.map(t => t.width)) + colGap;
  const headH = Math.max(...headers.map(t => t.height));
  const setY = headH + rowGap;
  const rowY = {};
  let y = 0;
  S.variantNames.forEach((v, i) => { rowY[v] = y; y += rowH[v] + (i < S.variantNames.length - 1 ? rowGap : 0); });
  for (const p of comps) {
    p.c.x = S.states.indexOf(p.state) * (w + colGap);
    p.c.y = rowY[p.vName] + (rowH[p.vName] - p.c.height) / 2;
  }
  set.resizeWithoutConstraints(S.states.length * w + (S.states.length - 1) * colGap, y);
  set.x = col1; set.y = setY;
  S.variantNames.forEach((v, i) => { const t = rowLabels[i]; matrix.appendChild(t); t.x = 0; t.y = setY + rowY[v] + (rowH[v] - t.height) / 2; });
  S.states.forEach((st, i) => { const t = headers[i]; matrix.appendChild(t); t.x = col1 + i * (w + colGap); t.y = 0; });
  matrix.resizeWithoutConstraints(col1 + set.width, setY + set.height);

  // ---- into the section, to the right of what is there, top-aligned
  const others = section.children.slice();
  section.appendChild(frame);
  frame.x = others.length ? Math.max(...others.map(n => n.x + n.width)) + S.sectionPad : S.sectionPad;
  frame.y = others.length ? Math.min(...others.map(n => n.y)) : S.sectionPad;
  section.resizeWithoutConstraints(
    Math.max(section.width, frame.x + frame.width + S.sectionPad),
    Math.max(section.height, frame.y + frame.height + S.sectionPad));

  return JSON.stringify({
    frameId: frame.id, setId: set.id, variants: set.children.length,
    properties: Object.keys(set.componentPropertyDefinitions),
    frame: { x: frame.x, y: frame.y, w: frame.width, h: frame.height },
    section: { w: section.width, h: section.height },
    problems,
  });
} catch (e) {
  let cleaned = 0;
  for (const n of created.reverse()) if (!n.removed) { try { n.remove(); cleaned++; } catch (_) {} }
  if (section.width !== sectionSize.w || section.height !== sectionSize.h) section.resizeWithoutConstraints(sectionSize.w, sectionSize.h);
  return JSON.stringify({ error: e.message, cleanedUp: cleaned, problems });
}
`;

// ------------------------------------------------------------------ main ---

requireFigmaCli();
const check = figmaEval(checkCode);
const n = b => (b.var ? b.var : `${b.raw}${typeof b.raw === 'number' && b.raw > 1 ? 'px' : ''} raw`);

console.log(`\n== Link -> Figma${DRY_RUN ? ' (DRY RUN, nothing written)' : ''}`);
console.log(`Page "${PAGE}": ${check.page ? 'found' : 'MISSING'}  |  section "${SECTION}": ${check.section ? `found (${check.section.children.join(', ') || 'empty'})` : 'MISSING'}`);
console.log(`Frame "${FRAME}": ${check.frameExists ? 'ALREADY EXISTS (script will stop)' : 'would create, to the right of the Button frame, top-aligned; section grows to fit'}`);
console.log(`Component set "${SET}": ${VARIANTS.length * STATES.length} variants (${VARIANTS.length} variants x ${STATES.length} states), property: label (text, "${LABEL}")`);
console.log(`Variables bound: ${neededVars.size} (${check.semanticVars} Semantic, ${check.primitiveVars} Primitives)${check.missingVars.length ? '  MISSING: ' + check.missingVars.join(', ') : ', all exist'}`);
console.log(`Text styles: ${[...neededStyles].join(', ')}${check.missingStyles.length ? '  MISSING: ' + check.missingStyles.join(', ') : ' (all exist)'}`);
console.log('\nPer variant (default -> hover color):');
for (const v of VARIANTS) {
  const x = variants[v];
  const text = x.textStyle ? x.textStyle : `font/family/body, ${n(x.font.weight)}, size ${n(x.font.size)}, line height auto`;
  let extra = '';
  if (x.underline) extra = `, underline ${n(x.underline.thickness)} -> ${n(x.underline.thicknessHover)}, offset ${n(x.underline.offset)}`;
  if (x.bar) extra = `, hover bar ${n(x.bar.color)} height ${n(x.bar.height)} offset ${n(x.bar.offset)}`;
  if (x.gap) extra = `, gap ${n(x.gap)} -> ${n(x.gapHover)}, arrow ${n(iconSize)} stroke = label color`;
  console.log(`  ${v.padEnd(7)} ${x.color.var} -> ${x.hover.var} | ${text}${extra}`);
}
console.log(`  focus = default + ring ${n(focus.color)}, width ${n(focus.width)}, offset ${n(focus.offset)}, radius ${n(focus.radius)}`);
console.log(`\nRaw values (raw in the tokens): ${[...raws].join(', ')}`);
console.log(`Inherited in CSS, taken from BTM defaults: ${[...inherited].join('; ')}`);
console.log(`Copied, not bound (Figma cannot bind them): underline thickness hover 2 (border-width/default), underline offset 4 (space/xs), nav bar offset, focus ring position`);
console.log(`Grid: padding/gap ${spec.grid.padding}, radius ${spec.grid.radius}, fill ${spec.frameFill}; columns ${spec.grid.colGap}, rows ${spec.grid.rowGap} (positions computed, Figma cannot bind x/y)`);
console.log(`Not shown (animation): nav bar growing, arrow gap transition, color transitions`);

const blocked = !check.page || !check.section || check.frameExists || check.missingVars.length || check.missingStyles.length;
if (DRY_RUN) process.exit(blocked ? 1 : 0);
if (blocked) { console.error('\nNot building: fix the issues above first.'); process.exit(1); }

const res = figmaEval(buildCode);
if (res.error) {
  console.error(`\nBuild failed: ${res.error} (removed the ${res.cleanedUp ?? 0} node(s) it had created)`);
  process.exit(1);
}
console.log(`\nCreated frame ${res.frameId}, set ${res.setId}: ${res.variants} variants, properties ${res.properties.join(', ')}`);
console.log(`Frame at ${res.frame.x},${res.frame.y} (${Math.round(res.frame.w)}x${Math.round(res.frame.h)}), section now ${res.section.w}x${res.section.h}`);
if (res.problems.length) { console.log('Problems:'); for (const p of res.problems) console.log('  ! ' + p); }
