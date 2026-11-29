#!/usr/bin/env node
// figma-sync: push repo tokens into Figma through figma-cli (Safe Mode).
//
// The repo is the single source of truth. This script syncs, in order:
//   1. Primitives collection (mode "Base")
//        tokens/primitive/color.json       -> color/*            (COLOR)
//        tokens/primitive/typography.json  -> font/family/*      (STRING)
//                                             font/weight/*      (FLOAT)
//                                             font/size/*        (FLOAT, px)
//                                             font/line-height/* (FLOAT, px)
//   2. Semantic collection (one mode: "Light", or "Dark" with --theme dark)
//        tokens/semantic/color.<theme>.json -> color/* as ALIASES of Primitives
//      Figma's free plan allows one mode per collection, so --theme dark
//      re-aliases the same variables and renames the mode to preview dark.
//   3. Local text styles from tokens/semantic/typography.json -> text-style/*
//      font family, weight, size and line height are bound to the Primitives
//      variables; letter spacing is set in percent (-0.02em -> -2%).
//
// Names mirror the token path with slashes. Missing items are created,
// existing items with the same name are updated. Nothing is ever deleted.
//
// The cleanup report (always read-only) lists every local variable and local
// style that does NOT come from the repo, the layers that use it, and a
// proposed rebind to the repo color variable with the same hex.
//
// Usage:
//   node scripts/figma-sync.mjs --dry-run            # show the sync plan, write nothing
//   node scripts/figma-sync.mjs --dry-run --report   # plan + cleanup report, write nothing
//   node scripts/figma-sync.mjs --report-only        # cleanup report only
//   node scripts/figma-sync.mjs                      # APPLY the sync (writes to Figma)
//   ... --theme dark                                 # Semantic from color.dark.json, mode "Dark"
//   ... --json report.json                           # also save the raw results as JSON
//
// Environment:
//   FIGMA_CLI_DIR  path to the figma-cli checkout (default ~/Projects/figma-cli)
//   FIGMA_FILE     name of the Figma file that must be connected (default "BTM")
//
// Requires: figma-cli daemon running and the FigCli plugin open in that file.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const T = p => join(ROOT, 'tokens', p);
const FIGMA_CLI_DIR = process.env.FIGMA_CLI_DIR || join(homedir(), 'Projects/figma-cli');
const FIGMA_CLI = join(FIGMA_CLI_DIR, 'src/index.js');
const EXPECTED_FILE = process.env.FIGMA_FILE || 'BTM';

const PRIMITIVES = { name: 'Primitives', mode: 'Base' };
const SEMANTIC = { name: 'Semantic' };

const args = process.argv.slice(2);
const argValue = flag => {
  const i = args.findIndex(a => a === flag || a.startsWith(flag + '='));
  if (i < 0) return null;
  return args[i].includes('=') ? args[i].split('=')[1] : args[i + 1];
};
const DRY_RUN = args.includes('--dry-run');
const REPORT_ONLY = args.includes('--report-only');
const REPORT = REPORT_ONLY || args.includes('--report');
const JSON_OUT = argValue('--json');
const THEME = (argValue('--theme') || 'light').toLowerCase();
if (!['light', 'dark'].includes(THEME)) {
  console.error(`--theme must be "light" or "dark", got "${THEME}"`);
  process.exit(1);
}
SEMANTIC.mode = THEME === 'dark' ? 'Dark' : 'Light';
const RUN_ID = `${process.pid}-${Date.now()}`;

// ---------------------------------------------------------------- tokens ---

// Flatten a DTCG file into a Map "a.b.c" -> { path, type, value, description }.
// $type is inherited from parent groups.
function flatten(file) {
  const tree = JSON.parse(readFileSync(file, 'utf8'));
  const flat = new Map();
  (function walk(node, path, inheritedType) {
    const type = node.$type || inheritedType;
    for (const [key, child] of Object.entries(node)) {
      if (key.startsWith('$') || typeof child !== 'object' || child === null) continue;
      const p = [...path, key];
      if ('$value' in child) {
        flat.set(p.join('.'), { path: p, type: child.$type || type, value: child.$value, description: child.$description || '' });
      } else {
        walk(child, p, type);
      }
    }
  })(tree, [], undefined);
  return flat;
}

const aliasRef = v => (typeof v === 'string' && v.match(/^\{(.+)\}$/) || [])[1] || null;

// Follow {alias} chains through any of the given token maps.
function resolveValue(v, maps, where, seen = new Set()) {
  const ref = aliasRef(v);
  if (!ref) return v;
  const hit = maps.map(m => m.get(ref)).find(Boolean);
  if (!hit || seen.has(ref)) throw new Error(`Unresolvable alias ${v} in ${where}`);
  seen.add(ref);
  return resolveValue(hit.value, maps, where, seen);
}

function normalizeHex(v) {
  if (typeof v !== 'string') return null;
  let h = v.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{3}$/.test(h)) h = h.split('').map(c => c + c).join('');
  if (/^[0-9A-F]{6}([0-9A-F]{2})?$/.test(h)) return '#' + (h.endsWith('FF') && h.length === 8 ? h.slice(0, 6) : h);
  return null;
}

function hexToRgba(hex) {
  const h = hex.slice(1);
  const n = i => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
}

function px(v, where) {
  if (typeof v === 'number') return v;
  const m = typeof v === 'string' && v.trim().match(/^(-?\d+(?:\.\d+)?)px$/);
  if (!m) throw new Error(`${where}: expected a px value, got ${JSON.stringify(v)}`);
  return Number(m[1]);
}

function letterSpacing(v, where) {
  const m = typeof v === 'string' && v.trim().match(/^(-?\d*(?:\.\d+)?)(em|px|%)$/);
  if (!m) throw new Error(`${where}: unsupported letter spacing ${JSON.stringify(v)}`);
  const n = Number(m[1]);
  if (m[2] === 'em') return { unit: 'PERCENT', value: Math.round(n * 10000) / 100 }; // -0.02em -> -2
  if (m[2] === '%') return { unit: 'PERCENT', value: n };
  return { unit: 'PIXELS', value: n };
}

const varName = path => path.join('/');

// Primitives: color + the four typography groups the spec asks for.
// Letter spacing is not a variable: it is applied to text styles in percent.
function loadPrimitives() {
  const color = flatten(T('primitive/color.json'));
  const typo = flatten(T('primitive/typography.json'));
  const entries = [];
  for (const [key, t] of color) {
    if (t.type !== 'color') continue;
    const hex = normalizeHex(resolveValue(t.value, [color], 'primitive/color.json'));
    if (!hex) throw new Error(`${key}: non-hex color ${JSON.stringify(t.value)}`);
    entries.push({ name: varName(t.path), type: 'COLOR', value: hexToRgba(hex), label: hex, description: t.description });
  }
  const groups = {
    family: { type: 'STRING', scopes: ['FONT_FAMILY'], conv: v => (Array.isArray(v) ? v[0] : String(v).split(',')[0].trim().replace(/^["']|["']$/g, '')) },
    weight: { type: 'FLOAT', scopes: ['FONT_WEIGHT'], conv: v => Number(v) },
    size: { type: 'FLOAT', scopes: ['FONT_SIZE'], conv: (v, k) => px(v, k) },
    'line-height': { type: 'FLOAT', scopes: ['LINE_HEIGHT'], conv: (v, k) => px(v, k) },
  };
  for (const [key, t] of typo) {
    const [root, group] = t.path;
    const g = root === 'font' && groups[group];
    if (!g) continue;
    const value = g.conv(resolveValue(t.value, [typo], 'primitive/typography.json'), key);
    entries.push({ name: varName(t.path), type: g.type, value, label: JSON.stringify(value), description: t.description, scopes: g.scopes });
  }
  return { entries, color, typo };
}

// Semantic: every token must be an alias of a Primitives color.
function loadSemantic(prims) {
  const file = `semantic/color.${THEME}.json`;
  const sem = flatten(T(file));
  const primNames = new Set(prims.entries.map(e => e.name));
  const entries = [];
  for (const [key, t] of sem) {
    const ref = aliasRef(t.value);
    if (!ref) throw new Error(`${file} ${key}: raw value ${JSON.stringify(t.value)}, expected an alias of a primitive`);
    const target = ref.split('.').join('/');
    if (!primNames.has(target)) throw new Error(`${file} ${key}: alias ${t.value} is not a Primitives variable`);
    entries.push({ name: varName(t.path), type: 'COLOR', alias: target, label: '-> ' + target, description: t.description });
  }
  return { entries, file };
}

// Text styles: resolve each property to a value and, when it points at a
// synced primitive, the variable to bind.
function loadTextStyles(prims) {
  const file = 'semantic/typography.json';
  const styles = flatten(T(file));
  const maps = [prims.typo];
  const primNames = new Set(prims.entries.map(e => e.name));
  const out = [];
  for (const [key, t] of styles) {
    if (t.type !== 'typography') continue;
    const v = t.value;
    const prop = (field, conv) => {
      const raw = v[field];
      const ref = aliasRef(raw);
      const bindName = ref ? ref.split('.').join('/') : null;
      return { value: conv(resolveValue(raw, maps, `${file} ${key}.${field}`)), bind: bindName && primNames.has(bindName) ? bindName : null };
    };
    out.push({
      name: varName(t.path),
      description: t.description,
      family: prop('fontFamily', x => (Array.isArray(x) ? x[0] : String(x))),
      weight: prop('fontWeight', Number),
      size: prop('fontSize', x => px(x, key)),
      lineHeight: prop('lineHeight', x => px(x, key)),
      letterSpacing: v.letterSpacing === undefined ? null : letterSpacing(resolveValue(v.letterSpacing, maps, key), key),
    });
  }
  return { entries: out, file };
}

// ------------------------------------------------------------ figma-cli ---

function figmaEval(code) {
  let out;
  try {
    out = execFileSync(process.execPath, [FIGMA_CLI, 'eval', code], {
      cwd: FIGMA_CLI_DIR, // never run figma-cli from this repo (connect writes AGENTS.md into cwd)
      env: { ...process.env, FIGMA_FILE: EXPECTED_FILE },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    throw new Error(`figma-cli eval failed: ${(e.stderr || e.stdout || e.message).toString().trim()}`);
  }
  const text = out.replace(/\x1b\[[0-9;]*m/g, '').trim();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Unexpected figma-cli output (truncated or not JSON):\n${text.slice(0, 500)}`);
  }
}

// Shared Figma-side helpers, prepended to every eval.
const FIGMA_HELPERS = `
if (figma.root.name !== ${JSON.stringify(EXPECTED_FILE)}) {
  throw new Error('Connected to "' + figma.root.name + '", expected ' + ${JSON.stringify(JSON.stringify(EXPECTED_FILE))});
}
const __hex = (c) => {
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, '0').toUpperCase();
  const a = c.a === undefined || c.a >= 0.999 ? '' : to(c.a);
  return '#' + to(c.r) + to(c.g) + to(c.b) + a;
};
const __varsIn = async (collectionName) => {
  const cols = await figma.variables.getLocalVariableCollectionsAsync();
  const col = cols.find(c => c.name === collectionName);
  if (!col) return new Map();
  const vars = (await Promise.all(col.variableIds.map(id => figma.variables.getVariableByIdAsync(id)))).filter(Boolean);
  return new Map(vars.map(v => [v.name, v]));
};
`;

// ------------------------------------------------------- variable sync ---

// Generic create-or-update of one single-mode collection.
// entry: { name, type, value?, alias?, label, description, scopes? }
// alias entries point at a variable name in ALIAS_FROM (Primitives).
function syncCollectionCode(spec, entries, dryRun, aliasFrom) {
  return FIGMA_HELPERS + `
const DRY = ${dryRun};
const NAME = ${JSON.stringify(spec.name)};
const MODE = ${JSON.stringify(spec.mode)};
const ENTRIES = ${JSON.stringify(entries)};
const plan = { collection: NAME, collectionAction: 'exists', mode: MODE, modeAction: 'unchanged', create: [], update: [], unchanged: [], conflicts: [], notInRepo: [] };

const cols = await figma.variables.getLocalVariableCollectionsAsync();
let col = cols.find(c => c.name === NAME);
if (!col) {
  plan.collectionAction = 'create';
  if (!DRY) col = figma.variables.createVariableCollection(NAME);
}
const modeId = col ? col.defaultModeId : null;
const curMode = col ? col.modes.find(m => m.modeId === modeId).name : null;
if (curMode !== MODE) {
  plan.modeAction = curMode ? 'rename "' + curMode + '" -> "' + MODE + '"' : 'name "' + MODE + '"';
  if (!DRY) col.renameMode(modeId, MODE);
}
const byName = col ? await __varsIn(NAME) : new Map();
const targets = ${aliasFrom ? `await __varsIn(${JSON.stringify(aliasFrom)})` : 'new Map()'};

const label = async (v, val) => {
  if (val && val.type === 'VARIABLE_ALIAS') {
    const t = await figma.variables.getVariableByIdAsync(val.id);
    return '-> ' + (t ? t.name : 'missing ' + val.id);
  }
  if (v.resolvedType === 'COLOR') return __hex(val);
  return JSON.stringify(val);
};
const sameScopes = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

for (const e of ENTRIES) {
  let desired = e.value;
  if (e.alias) {
    const t = targets.get(e.alias);
    if (t) desired = figma.variables.createVariableAlias(t);
    else if (!DRY) { plan.conflicts.push({ name: e.name, reason: 'alias target ' + e.alias + ' not found' }); continue; }
  }
  const v = byName.get(e.name);
  if (!v) {
    plan.create.push({ name: e.name, label: e.label + (e.alias && !targets.get(e.alias) ? ' (target created in this run)' : '') });
    if (!DRY) {
      const nv = figma.variables.createVariable(e.name, col, e.type);
      nv.setValueForMode(modeId, desired);
      if (e.description) nv.description = e.description;
      if (e.scopes) nv.scopes = e.scopes;
    }
    continue;
  }
  if (v.resolvedType !== e.type) {
    plan.conflicts.push({ name: e.name, reason: 'existing variable has type ' + v.resolvedType + ', repo needs ' + e.type });
    continue;
  }
  const changes = [];
  const cur = await label(v, v.valuesByMode[modeId]);
  if (cur !== e.label) changes.push(cur + ' => ' + e.label);
  if ((v.description || '') !== (e.description || '')) changes.push('description');
  if (e.scopes && !sameScopes(v.scopes, e.scopes)) changes.push('scopes');
  if (!changes.length) { plan.unchanged.push(e.name); continue; }
  plan.update.push({ name: e.name, changes });
  if (!DRY) {
    v.setValueForMode(modeId, desired);
    v.description = e.description || '';
    if (e.scopes) v.scopes = e.scopes;
  }
}
const repoNames = new Set(ENTRIES.map(e => e.name));
for (const n of byName.keys()) if (!repoNames.has(n)) plan.notInRepo.push(n);
return JSON.stringify(plan);
`;
}

// ---------------------------------------------------------- text styles ---

// Figma names weights by style name; try the usual spellings per weight.
const WEIGHT_STYLES = {
  100: ['Thin'], 200: ['ExtraLight', 'Extra Light'], 300: ['Light'], 400: ['Regular'],
  500: ['Medium'], 600: ['SemiBold', 'Semi Bold'], 700: ['Bold'], 800: ['ExtraBold', 'Extra Bold'], 900: ['Black'],
};

function syncTextStylesCode(styles, dryRun) {
  return FIGMA_HELPERS + `
const DRY = ${dryRun};
const STYLES = ${JSON.stringify(styles)};
const WEIGHT_STYLES = ${JSON.stringify(WEIGHT_STYLES)};
const plan = { fonts: {}, create: [], update: [], unchanged: [], problems: [] };

const available = new Map();
for (const f of await figma.listAvailableFontsAsync()) {
  if (!available.has(f.fontName.family)) available.set(f.fontName.family, new Set());
  available.get(f.fontName.family).add(f.fontName.style);
}
const pickStyle = (family, weight) => {
  const have = available.get(family);
  if (!have) return null;
  return (WEIGHT_STYLES[weight] || []).find(s => have.has(s)) || null;
};
for (const s of STYLES) {
  const fam = s.family.value;
  const entry = plan.fonts[fam] || (plan.fonts[fam] = { available: available.has(fam), styles: {} });
  entry.styles[s.weight.value] = pickStyle(fam, s.weight.value) || 'MISSING';
}

const prims = await __varsIn('Primitives');
const existing = new Map((await figma.getLocalTextStylesAsync()).map(s => [s.name, s]));
const fmtLS = (ls) => ls ? ls.value + (ls.unit === 'PERCENT' ? '%' : 'px') : 'none';
const fmtLH = (lh) => lh.unit === 'AUTO' ? 'auto' : lh.value + (lh.unit === 'PERCENT' ? '%' : 'px');
const FIELDS = [['fontFamily', 'family'], ['fontWeight', 'weight'], ['fontSize', 'size'], ['lineHeight', 'lineHeight']];

for (const s of STYLES) {
  const fontStyle = pickStyle(s.family.value, s.weight.value);
  if (!fontStyle) {
    plan.problems.push({ name: s.name, reason: 'font ' + s.family.value + ' ' + s.weight.value + ' not available in Figma' });
    continue;
  }
  const desired = {
    font: s.family.value + ' ' + fontStyle,
    size: s.size.value + 'px',
    lineHeight: s.lineHeight.value + 'px',
    letterSpacing: fmtLS(s.letterSpacing),
  };
  const bindings = FIELDS.filter(([, k]) => s[k].bind).map(([field, k]) => ({ field, name: s[k].bind, v: prims.get(s[k].bind) }));
  const st = existing.get(s.name);
  const changes = [];
  if (st) {
    if (st.fontName.family + ' ' + st.fontName.style !== desired.font) changes.push('font ' + st.fontName.family + ' ' + st.fontName.style + ' => ' + desired.font);
    if (st.fontSize + 'px' !== desired.size) changes.push('size ' + st.fontSize + 'px => ' + desired.size);
    if (fmtLH(st.lineHeight) !== desired.lineHeight) changes.push('line height ' + fmtLH(st.lineHeight) + ' => ' + desired.lineHeight);
    if (fmtLS(st.letterSpacing) !== desired.letterSpacing) changes.push('letter spacing ' + fmtLS(st.letterSpacing) + ' => ' + desired.letterSpacing);
    if ((st.description || '') !== (s.description || '')) changes.push('description');
    for (const b of bindings) {
      const cur = st.boundVariables && st.boundVariables[b.field];
      if (!b.v || !cur || cur.id !== b.v.id) changes.push('bind ' + b.field + ' -> ' + b.name);
    }
  }
  const row = { name: s.name, ...desired, binds: bindings.map(b => b.field + '->' + b.name + (b.v ? '' : ' (new)')) };
  if (!st) plan.create.push(row);
  else if (changes.length) plan.update.push({ name: s.name, changes });
  else { plan.unchanged.push(s.name); continue; }

  if (!DRY) {
    await figma.loadFontAsync({ family: s.family.value, style: fontStyle });
    const t = st || figma.createTextStyle();
    if (!st) t.name = s.name;
    t.fontName = { family: s.family.value, style: fontStyle };
    t.fontSize = s.size.value;
    t.lineHeight = { unit: 'PIXELS', value: s.lineHeight.value };
    t.letterSpacing = s.letterSpacing || { unit: 'PERCENT', value: 0 };
    t.description = s.description || '';
    for (const b of bindings) {
      if (!b.v) { plan.problems.push({ name: s.name, reason: 'variable ' + b.name + ' missing, ' + b.field + ' not bound' }); continue; }
      try { t.setBoundVariable(b.field, b.v); }
      catch (err) { plan.problems.push({ name: s.name, reason: 'could not bind ' + b.field + ': ' + err.message }); }
    }
  }
}
return JSON.stringify(plan);
`;
}

// ---------------------------------------------------------------- report ---

// Inventory of local variables + local styles, with resolved hex values.
function inventoryCode() {
  return FIGMA_HELPERS + `
const cols = await figma.variables.getLocalVariableCollectionsAsync();
const colById = new Map(cols.map(c => [c.id, c]));
const all = await figma.variables.getLocalVariablesAsync();

async function resolveHex(v, depth = 0) {
  if (!v || depth > 10) return null;
  const c = colById.get(v.variableCollectionId);
  const val = v.valuesByMode[c ? c.defaultModeId : Object.keys(v.valuesByMode)[0]];
  if (val && val.type === 'VARIABLE_ALIAS') {
    return resolveHex(await figma.variables.getVariableByIdAsync(val.id), depth + 1);
  }
  return v.resolvedType === 'COLOR' && val ? __hex(val) : null;
}

const variables = [];
for (const v of all) {
  const c = colById.get(v.variableCollectionId);
  const mode = c ? c.defaultModeId : null;
  const raw = mode ? v.valuesByMode[mode] : null;
  variables.push({
    id: v.id, name: v.name, type: v.resolvedType,
    collection: c ? c.name : '?', modes: c ? c.modes.map(m => m.name) : [],
    aliasOf: raw && raw.type === 'VARIABLE_ALIAS' ? raw.id : null,
    hex: await resolveHex(v),
  });
}

const styles = [];
for (const s of await figma.getLocalPaintStylesAsync()) {
  const solid = s.paints.length === 1 && s.paints[0].type === 'SOLID' ? s.paints[0] : null;
  const bound = solid && solid.boundVariables && solid.boundVariables.color ? solid.boundVariables.color.id : null;
  styles.push({ id: s.id, name: s.name, kind: 'paint',
    hex: solid ? __hex({ ...solid.color, a: solid.opacity === undefined ? 1 : solid.opacity }) : null,
    boundVariable: bound,
    detail: solid ? null : s.paints.map(p => p.type).join('+') || 'empty' });
}
for (const s of await figma.getLocalTextStylesAsync()) {
  styles.push({ id: s.id, name: s.name, kind: 'text',
    detail: s.fontName.family + ' ' + s.fontName.style + ' ' + s.fontSize + 'px' });
}
for (const s of await figma.getLocalEffectStylesAsync()) {
  styles.push({ id: s.id, name: s.name, kind: 'effect', detail: s.effects.map(e => e.type).join('+') });
}
for (const s of await figma.getLocalGridStylesAsync()) {
  styles.push({ id: s.id, name: s.name, kind: 'grid', detail: s.layoutGrids.length + ' grid(s)' });
}
const pages = figma.root.children.map(p => ({ id: p.id, name: p.name }));
return JSON.stringify({ variables, styles, pages });
`;
}

// Scan one page for layers that reference any of the given ids.
// The full result is cached on globalThis so large pages can be paged
// through in several evals without rescanning (the 20k output cap).
function usageCode(pageId, ids, offset, limit) {
  return FIGMA_HELPERS + `
const PAGE = ${JSON.stringify(pageId)};
// RUN_ID makes the cache per script run: the plugin keeps globalThis alive
// between runs, and a stale cache would report layers that no longer exist.
const KEY = ${JSON.stringify(RUN_ID)} + ':' + PAGE + ':' + ${JSON.stringify(ids.join(','))};
let refs = globalThis.__btmScan && globalThis.__btmScan.key === KEY ? globalThis.__btmScan.refs : null;
if (!refs) {
  const WANT = new Set(${JSON.stringify(ids)});
  const page = await figma.getNodeByIdAsync(PAGE);
  await page.loadAsync();
  refs = [];
  const seen = new Set();
  const add = (node, prop, id) => {
    if (!id || !WANT.has(id)) return;
    // node.boundVariables.fills[i] and fills[i].boundVariables.color are the
    // same binding seen from two sides: count it once.
    prop = prop.replace(/\\.color$/, '');
    const k = node.id + '|' + prop + '|' + id;
    if (seen.has(k)) return;
    seen.add(k);
    let inInstance = false;
    for (let p = node.parent; p && p.type !== 'PAGE'; p = p.parent) if (p.type === 'INSTANCE') { inInstance = true; break; }
    refs.push([node.id, node.name.slice(0, 48), node.type, prop, id, inInstance ? 1 : 0]);
  };
  const collectAliases = (node, prop, val) => {
    if (!val) return;
    if (Array.isArray(val)) return val.forEach((x, i) => collectAliases(node, prop + '[' + i + ']', x));
    if (val.type === 'VARIABLE_ALIAS') return add(node, prop, val.id);
    if (typeof val === 'object') for (const [k, x] of Object.entries(val)) collectAliases(node, prop + '.' + k, x);
  };
  const visit = (node) => {
    if (node.boundVariables) for (const [prop, val] of Object.entries(node.boundVariables)) collectAliases(node, prop, val);
    for (const key of ['fills', 'strokes']) {
      const paints = node[key];
      if (Array.isArray(paints)) paints.forEach((p, i) => p.boundVariables && collectAliases(node, key + '[' + i + ']', p.boundVariables));
    }
    if (Array.isArray(node.effects)) node.effects.forEach((e, i) => e.boundVariables && collectAliases(node, 'effects[' + i + ']', e.boundVariables));
    for (const key of ['fillStyleId', 'strokeStyleId', 'effectStyleId', 'gridStyleId', 'textStyleId']) {
      if (!(key in node)) continue;
      const v = node[key];
      if (typeof v === 'string') add(node, key, v);
      else if (v === figma.mixed && node.type === 'TEXT') {
        const field = key === 'textStyleId' ? 'textStyleId' : 'fillStyleId';
        try { node.getStyledTextSegments([field]).forEach(s => add(node, key + '(text range)', s[field])); } catch (e) {}
      }
    }
    if (node.type === 'TEXT') {
      try {
        node.getStyledTextSegments(['boundVariables']).forEach(s => s.boundVariables && collectAliases(node, 'text range', s.boundVariables));
      } catch (e) {}
    }
    if ('children' in node) for (const c of node.children) visit(c);
  };
  for (const c of page.children) visit(c);
  globalThis.__btmScan = { key: KEY, refs };
}
return JSON.stringify({ total: refs.length, refs: refs.slice(${offset}, ${offset + limit}) });
`;
}

function scanUsage(pages, ids) {
  const usage = [];
  const LIMIT = 150;
  for (const page of pages) {
    let offset = 0;
    for (;;) {
      const res = figmaEval(usageCode(page.id, ids, offset, LIMIT));
      for (const [nodeId, nodeName, nodeType, prop, refId, inInstance] of res.refs) {
        usage.push({ page: page.name, nodeId, nodeName, nodeType, prop, refId, inInstance: !!inInstance });
      }
      offset += LIMIT;
      if (offset >= res.total) break;
    }
    process.stderr.write(`  scanned page "${page.name}"\n`);
  }
  return usage;
}

// repoVars: Set of "collection|name"; repoStyles: Set of text style names.
function buildReport(inv, usage, colorTokens, repoVars, repoStyles) {
  const byHex = new Map();
  for (const t of colorTokens) byHex.set(t.label, [...(byHex.get(t.label) || []), t.name]);
  const varById = new Map(inv.variables.map(v => [v.id, v]));

  const orphanVars = inv.variables.filter(v => !repoVars.has(v.collection + '|' + v.name));
  const orphanStyles = inv.styles.filter(s => !(s.kind === 'text' && repoStyles.has(s.name)));

  const usesOf = id => usage.filter(u => u.refId === id);
  const proposal = (hex, kind) => {
    if (!hex) return { action: 'manual', note: kind === 'COLOR' || kind === 'paint' ? 'no single solid color' : 'no automatic match' };
    const matches = byHex.get(hex) || [];
    if (matches.length === 1) return { action: 'rebind', to: matches[0] };
    if (matches.length > 1) return { action: 'choose', to: matches };
    return { action: 'manual', note: 'no repo color with hex ' + hex };
  };

  const items = [];
  for (const v of orphanVars) {
    const aliasedBy = inv.variables.filter(o => o.aliasOf === v.id).map(o => `${o.collection} / ${o.name}`);
    items.push({
      kind: 'variable', id: v.id, name: v.name, collection: v.collection, type: v.type, hex: v.hex,
      aliasOf: v.aliasOf ? (varById.get(v.aliasOf) ? `${varById.get(v.aliasOf).collection} / ${varById.get(v.aliasOf).name}` : `remote ${v.aliasOf}`) : null,
      aliasedBy, layers: usesOf(v.id), proposal: proposal(v.hex, v.type),
    });
  }
  for (const s of orphanStyles) {
    items.push({
      kind: s.kind + ' style', id: s.id, name: s.name, hex: s.hex || null, detail: s.detail || null,
      boundVariable: s.boundVariable ? (varById.get(s.boundVariable)?.name || s.boundVariable) : null,
      layers: usesOf(s.id), proposal: s.kind === 'paint' ? proposal(s.hex, 'paint') : proposal(null, s.kind),
    });
  }
  return items;
}

// ---------------------------------------------------------------- output ---

function printPlan(title, plan, dryRun, { listUnchanged = false } = {}) {
  const verb = dryRun ? 'would' : 'did';
  console.log(`\n== ${title}${dryRun ? ' (DRY RUN, nothing written)' : ''}`);
  if (plan.collection) {
    console.log(`Collection "${plan.collection}": ${plan.collectionAction === 'create' ? `${verb} create` : 'exists'}`);
    console.log(`Mode "${plan.mode}": ${plan.modeAction === 'unchanged' ? 'unchanged' : `${verb} ${plan.modeAction}`}`);
  }
  console.log(`Create (${plan.create.length}):${plan.create.length ? '' : ' none'}`);
  for (const c of plan.create) {
    if (c.label !== undefined) console.log(`  + ${c.name.padEnd(28)} ${c.label}`);
    else console.log(`  + ${c.name.padEnd(20)} ${c.font}, ${c.size}/${c.lineHeight}, ls ${c.letterSpacing}  binds: ${c.binds.join(', ') || 'none'}`);
  }
  console.log(`Update (${plan.update.length}):${plan.update.length ? '' : ' none'}`);
  for (const u of plan.update) console.log(`  ~ ${u.name.padEnd(28)} ${u.changes.join('; ')}`);
  console.log(`Unchanged: ${plan.unchanged.length}${listUnchanged && plan.unchanged.length ? ' (' + plan.unchanged.join(', ') + ')' : ''}`);
  if (plan.conflicts?.length) {
    console.log(`Conflicts (${plan.conflicts.length}), left alone:`);
    for (const c of plan.conflicts) console.log(`  ! ${c.name}: ${c.reason}`);
  }
  if (plan.problems?.length) {
    console.log(`Problems (${plan.problems.length}):`);
    for (const p of plan.problems) console.log(`  ! ${p.name}: ${p.reason}`);
  }
  if (plan.notInRepo?.length) console.log(`In "${plan.collection}" but not in the repo (never deleted by sync): ${plan.notInRepo.join(', ')}`);
}

function printFonts(fonts) {
  console.log('\nFonts in Figma:');
  for (const [family, f] of Object.entries(fonts)) {
    const styles = Object.entries(f.styles).map(([w, s]) => `${w}=${s}`).join(', ');
    console.log(`  ${f.available ? 'OK     ' : 'MISSING'} ${family}${f.available ? ` (${styles})` : ''}`);
  }
}

function printReport(items) {
  console.log(`\n== Cleanup report (read-only): ${items.length} item(s) in the file that do not come from the repo`);
  let group = null;
  for (const it of items) {
    const g = it.kind === 'variable' ? `Variables in "${it.collection}"` : `Local ${it.kind}s`;
    if (g !== group) { group = g; console.log(`\n-- ${g}`); }
    const val = it.hex ? ` ${it.hex}` : it.detail ? ` (${it.detail})` : it.type && it.type !== 'COLOR' ? ` (${it.type})` : '';
    console.log(`\n  ${it.name}${val}`);
    if (it.aliasOf) console.log(`    alias of: ${it.aliasOf}`);
    if (it.boundVariable) console.log(`    style is bound to variable: ${it.boundVariable}`);
    if (it.aliasedBy?.length) console.log(`    aliased by variables: ${it.aliasedBy.join(', ')}`);
    const p = it.proposal;
    console.log(`    proposal: ${p.action === 'rebind' ? `rebind to ${p.to}` : p.action === 'choose' ? `pick one of ${p.to.join(', ')}` : `manual (${p.note})`}`);
    if (!it.layers.length) { console.log('    used by: no layers'); continue; }
    const inInst = it.layers.filter(l => l.inInstance).length;
    console.log(`    used by ${it.layers.length} layer binding(s)${inInst ? `, ${inInst} inside instances` : ''}:`);
    for (const l of it.layers.slice(0, 25)) {
      console.log(`      - ${l.page} › ${l.nodeName} [${l.nodeType} ${l.nodeId}] ${l.prop}${l.inInstance ? ' (in instance)' : ''}`);
    }
    if (it.layers.length > 25) console.log(`      … ${it.layers.length - 25} more (see --json output)`);
  }
  const used = items.filter(i => i.layers.length);
  const unmatched = used.filter(i => i.proposal.action !== 'rebind');
  console.log(`\nSummary: ${items.length} orphan item(s), ${used.length} in use, ${unmatched.length} in use without an automatic rebind target.`);
}

// ------------------------------------------------------------------ main ---

if (!existsSync(FIGMA_CLI)) {
  console.error(`figma-cli not found at ${FIGMA_CLI}. Set FIGMA_CLI_DIR.`);
  process.exit(1);
}

const prims = loadPrimitives();
const semantic = loadSemantic(prims);
const textStyles = loadTextStyles(prims);
const result = { file: EXPECTED_FILE, theme: THEME };

if (!REPORT_ONLY) {
  // Order matters: Semantic aliases and text-style bindings need Primitives.
  result.primitives = figmaEval(syncCollectionCode(PRIMITIVES, prims.entries, DRY_RUN, null));
  printPlan('Primitives <- primitive/color.json + primitive/typography.json', result.primitives, DRY_RUN);

  result.semantic = figmaEval(syncCollectionCode(SEMANTIC, semantic.entries, DRY_RUN, PRIMITIVES.name));
  printPlan(`Semantic <- ${semantic.file} (theme: ${THEME})`, result.semantic, DRY_RUN);

  result.textStyles = figmaEval(syncTextStylesCode(textStyles.entries, DRY_RUN));
  printPlan(`Text styles <- ${textStyles.file}`, result.textStyles, DRY_RUN);
  printFonts(result.textStyles.fonts);
}

if (REPORT) {
  process.stderr.write('\nBuilding cleanup report (read-only)...\n');
  const inv = figmaEval(inventoryCode());
  // Both themes define the same Semantic names, so either file counts as repo.
  const repoVars = new Set([
    ...prims.entries.map(e => `${PRIMITIVES.name}|${e.name}`),
    ...semantic.entries.map(e => `${SEMANTIC.name}|${e.name}`),
  ]);
  const repoStyles = new Set(textStyles.entries.map(s => s.name));
  const ids = [
    ...inv.variables.filter(v => !repoVars.has(v.collection + '|' + v.name)).map(v => v.id),
    ...inv.styles.filter(s => !(s.kind === 'text' && repoStyles.has(s.name))).map(s => s.id),
  ];
  const usage = ids.length ? scanUsage(inv.pages, ids) : [];
  result.report = buildReport(inv, usage, prims.entries.filter(e => e.type === 'COLOR'), repoVars, repoStyles);
  printReport(result.report);
}

if (JSON_OUT) {
  writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
  console.log(`\nSaved raw results to ${JSON_OUT}`);
}
