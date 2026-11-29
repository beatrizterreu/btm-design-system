#!/usr/bin/env node
// figma-export: write Figma back into the repo token files (Figma -> repo).
//
// Reads through figma-cli (read-only in Figma):
//   Primitives  color/*                     -> tokens/primitive/color.json
//               font/{family,weight,size,line-height}/*
//                                           -> tokens/primitive/typography.json
//               radius/*, space/*, border-width/*
//                                           -> tokens/primitive/dimension.json
//   Semantic    color/* (aliases)           -> tokens/semantic/color.light.json
//                                              or color.dark.json when the mode is "Dark"
//   Text styles text-style/*                -> tokens/semantic/typography.json
//
// The token files keep their structure, key order, $type and $description.
// A token whose repo value already resolves to the Figma value is left
// untouched, so references and font stacks survive. Aliases are written as
// references ({color.teal.700}); text-style fields bound to a variable are
// written as a reference to it, unbound fields reuse a primitive with the
// same value when one exists.
//
// Tokens that exist in the repo but not in Figma are reported and kept;
// --prune removes them. letter-spacing primitives are never touched: they
// are not Figma variables.
//
// Usage:
//   node scripts/figma-export.mjs --dry-run           # print the differences, write nothing
//   node scripts/figma-export.mjs --dry-run --check   # ... and exit 1 if there are any
//   node scripts/figma-export.mjs                     # write the token files
//   ... --prune                                       # also remove tokens missing in Figma

import { readFileSync, writeFileSync } from 'node:fs';
import {
  tokenPath as T, PRIMITIVES, SEMANTIC, TEXT_STYLE_PREFIX, SYNCED_FONT_GROUPS, SYNCED_DIMENSION_GROUPS,
  OJ, parseOrdered, stringifyOrdered, toPlain, flattenTree, aliasRef, resolveValue,
  normalizeHex, px, letterSpacing, fontFamilyName, weightFromStyle,
  figmaEval, FIGMA_HELPERS, requireFigmaCli,
} from './lib/figma-common.mjs';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const CHECK = args.includes('--check');
const PRUNE = args.includes('--prune');
if (CHECK && !DRY_RUN) {
  console.error('--check only makes sense with --dry-run');
  process.exit(1);
}

// ------------------------------------------------------------ read Figma ---

const readCode = FIGMA_HELPERS + `
const cols = await figma.variables.getLocalVariableCollectionsAsync();
const colById = new Map(cols.map(c => [c.id, c]));
const read = async (name) => {
  const col = cols.find(c => c.name === name);
  if (!col) return null;
  const mode = col.modes.find(m => m.modeId === col.defaultModeId).name;
  const vars = [];
  for (const id of col.variableIds) {
    const v = await figma.variables.getVariableByIdAsync(id);
    if (!v) continue;
    const val = v.valuesByMode[col.defaultModeId];
    const row = { name: v.name, type: v.resolvedType, description: v.description || '' };
    if (val && val.type === 'VARIABLE_ALIAS') {
      const t = await figma.variables.getVariableByIdAsync(val.id);
      row.alias = t ? t.name : null;
      row.aliasCollection = t ? (colById.get(t.variableCollectionId) || {}).name || null : null;
    } else {
      row.value = v.resolvedType === 'COLOR' ? __hex(val) : val;
    }
    vars.push(row);
  }
  return { mode, vars };
};
const styles = [];
for (const s of await figma.getLocalTextStylesAsync()) {
  if (!s.name.startsWith(${JSON.stringify(TEXT_STYLE_PREFIX)})) continue;
  const bound = {};
  for (const [k, b] of Object.entries(s.boundVariables || {})) {
    const v = b && b.id ? await figma.variables.getVariableByIdAsync(b.id) : null;
    if (v) bound[k] = v.name;
  }
  styles.push({ name: s.name, description: s.description || '', family: s.fontName.family, style: s.fontName.style,
    size: s.fontSize, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing, bound });
}
return JSON.stringify({ primitives: await read(${JSON.stringify(PRIMITIVES)}), semantic: await read(${JSON.stringify(SEMANTIC)}), styles });
`;

// ---------------------------------------------------------- token files ---

const files = {};
function load(rel) {
  if (!files[rel]) {
    const text = readFileSync(T(rel), 'utf8');
    files[rel] = { rel, text, tree: parseOrdered(text) };
  }
  return files[rel];
}

const changes = [];
const warnings = [];
const record = (file, kind, path, from, to) => changes.push({ file: file.rel, kind, path: path.join('.'), from, to });

const getAt = (tree, path) => path.reduce((n, k) => (n instanceof OJ ? n.get(k) : undefined), tree);
const isToken = n => n instanceof OJ && n.has('$value');
// Does any group on the way to path already carry a $type?
const inheritsType = (tree, path) => {
  let n = tree;
  for (const k of path.slice(0, -1)) { n = n instanceof OJ ? n.get(k) : undefined; if (n instanceof OJ && n.has('$type')) return true; }
  return false;
};
function insertToken(file, path, value, type, description) {
  let n = file.tree;
  for (const k of path.slice(0, -1)) {
    if (!(n.get(k) instanceof OJ)) n.set(k, new OJ());
    n = n.get(k);
  }
  const tok = new OJ([['$value', value]]);
  if (!inheritsType(file.tree, path)) tok.set('$type', type);
  if (description) tok.set('$description', description);
  n.set(path[path.length - 1], tok);
  record(file, '+', path, null, value);
}
function removeToken(file, path) {
  const parent = getAt(file.tree, path.slice(0, -1));
  const old = parent.get(path[path.length - 1]);
  parent.delete(path[path.length - 1]);
  record(file, '-', path, old instanceof OJ ? old.get('$value') : old, null);
}
function syncDescription(file, path, tok, desc) {
  const cur = tok.get('$description') || '';
  if (cur === (desc || '')) return;
  if (desc) tok.set('$description', desc); else tok.delete('$description');
  record(file, '~', [...path, '$description'], cur || null, desc || null);
}
function setValue(file, path, tok, value) {
  record(file, '~', path, tok.get('$value'), value);
  tok.set('$value', value);
}
const flatOf = rel => flattenTree(toPlain(load(rel).tree));
const refOf = name => '{' + name.split('/').join('.') + '}';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------ Primitives ---

function exportPrimitives(prim) {
  const colorF = load('primitive/color.json');
  const typoF = load('primitive/typography.json');
  const dimF = load('primitive/dimension.json');
  const seen = { [colorF.rel]: new Set(), [typoF.rel]: new Set(), [dimF.rel]: new Set() };

  for (const v of prim.vars) {
    const path = v.name.split('/');
    const file = path[0] === 'color' ? colorF
      : path[0] === 'font' && SYNCED_FONT_GROUPS.includes(path[1]) ? typoF
      : SYNCED_DIMENSION_GROUPS[path[0]] ? dimF : null;
    if (!file) { warnings.push(`Primitives/${v.name}: no token file for this name, skipped`); continue; }
    seen[file.rel].add(path.join('.'));
    const flat = flatOf(file.rel);
    const tok = getAt(file.tree, path);
    // 'dimension' groups (and font size / line height) are written as "<n>px".
    const group = path[0] === 'font' ? path[1] : path[0] === 'color' ? 'color' : 'dimension';

    let figValue;
    if (v.alias) figValue = refOf(v.alias);
    else if (group === 'color') figValue = v.value;
    else if (group === 'family') figValue = v.value;
    else if (group === 'weight') figValue = v.value;
    else figValue = `${v.value}px`;

    if (!isToken(tok)) {
      const type = { color: 'color', family: 'fontFamily', weight: 'fontWeight' }[group] || 'dimension';
      insertToken(file, path, group === 'family' && !v.alias ? [figValue] : figValue, type, v.description);
      continue;
    }
    const cur = tok.get('$value');
    if (v.alias) {
      if (cur !== figValue) setValue(file, path, tok, figValue);
    } else {
      const resolved = resolveValue(cur, [flat], file.rel);
      const equal =
        group === 'color' ? normalizeHex(resolved) === v.value :
        group === 'family' ? fontFamilyName(resolved) === v.value :
        group === 'weight' ? Number(resolved) === v.value :
        px(resolved, path.join('.')) === v.value;
      if (!equal) {
        if (group === 'family' && Array.isArray(cur)) setValue(file, path, tok, [v.value, ...cur.slice(1)]);
        else setValue(file, path, tok, figValue);
      }
    }
    syncDescription(file, path, tok, v.description);
  }

  // Repo tokens that Figma does not have (only in the synced groups).
  for (const file of [colorF, typoF, dimF]) {
    for (const [key, t] of flatOf(file.rel)) {
      const managed = file === colorF ? t.type === 'color'
        : file === dimF ? Boolean(SYNCED_DIMENSION_GROUPS[t.path[0]])
        : t.path[0] === 'font' && SYNCED_FONT_GROUPS.includes(t.path[1]);
      if (!managed || seen[file.rel].has(key)) continue;
      if (PRUNE) removeToken(file, t.path);
      else record(file, '?', t.path, t.value, null);
    }
  }
}

// -------------------------------------------------------------- Semantic ---

function exportSemantic(sem) {
  const rel = sem.mode === 'Dark' ? 'semantic/color.dark.json' : 'semantic/color.light.json';
  const file = load(rel);
  const seen = new Set();
  for (const v of sem.vars) {
    const path = v.name.split('/');
    seen.add(path.join('.'));
    let figValue;
    if (v.alias) {
      if (v.aliasCollection !== PRIMITIVES) warnings.push(`Semantic/${v.name}: aliases ${v.aliasCollection}/${v.alias}, not Primitives`);
      figValue = refOf(v.alias);
    } else {
      warnings.push(`Semantic/${v.name}: raw value ${v.value} instead of an alias, written as is`);
      figValue = v.value;
    }
    const tok = getAt(file.tree, path);
    if (!isToken(tok)) { insertToken(file, path, figValue, 'color', v.description); continue; }
    if (tok.get('$value') !== figValue) setValue(file, path, tok, figValue);
    syncDescription(file, path, tok, v.description);
  }
  for (const [key, t] of flatOf(rel)) {
    if (seen.has(key)) continue;
    if (PRUNE) removeToken(file, t.path);
    else record(file, '?', t.path, t.value, null);
  }
  return rel;
}

// ----------------------------------------------------------- Text styles ---

function exportTextStyles(styles) {
  const file = load('semantic/typography.json');
  const primFlat = flatOf('primitive/typography.json');
  const byGroup = group => [...primFlat.values()].filter(t => t.path[0] === 'font' && t.path[1] === group);
  const findRef = (group, test) => {
    const hit = byGroup(group).find(t => { try { return test(resolveValue(t.value, [primFlat], 'typography')); } catch { return false; } });
    return hit ? '{' + hit.path.join('.') + '}' : null;
  };
  const seen = new Set();

  for (const s of styles) {
    const path = s.name.split('/');
    seen.add(path.join('.'));
    const where = s.name;
    const weight = weightFromStyle(s.style);
    if (weight === null) warnings.push(`${where}: unknown weight for font style "${s.style}"`);
    if (s.lineHeight.unit !== 'PIXELS') warnings.push(`${where}: line height is ${s.lineHeight.unit}, only px is exported (kept as in repo)`);
    const lsEm = s.letterSpacing.unit === 'PERCENT' ? `${Math.round(s.letterSpacing.value * 100) / 10000}em` : `${s.letterSpacing.value}px`;
    const lsFig = letterSpacing(lsEm, where);

    // field -> { group, fig (comparable value), raw (value to write), test(resolved) }
    const fields = {
      fontFamily: { group: 'family', raw: s.family, test: r => fontFamilyName(r) === s.family },
      fontWeight: { group: 'weight', raw: weight, test: r => Number(r) === weight },
      fontSize: { group: 'size', raw: `${s.size}px`, test: r => px(r, where) === s.size },
      lineHeight: { group: 'line-height', raw: `${s.lineHeight.value}px`, test: r => px(r, where) === s.lineHeight.value, skip: s.lineHeight.unit !== 'PIXELS' },
      letterSpacing: { group: 'letter-spacing', raw: lsEm, test: r => same(letterSpacing(r, where), lsFig) },
    };

    const tok = getAt(file.tree, path);
    const curObj = isToken(tok) && tok.get('$value') instanceof OJ ? tok.get('$value') : null;
    const desired = new OJ();
    for (const [field, f] of Object.entries(fields)) {
      const cur = curObj ? curObj.get(field) : undefined;
      const boundRef = s.bound[field] ? refOf(s.bound[field]) : null;
      let value;
      if (f.skip && cur !== undefined) value = cur;
      else if (boundRef) value = boundRef;
      else {
        let keep = false;
        if (cur !== undefined) { try { keep = f.test(resolveValue(cur, [primFlat], where)); } catch { keep = false; } }
        value = keep ? cur : (findRef(f.group, f.test) || f.raw);
      }
      desired.set(field, value);
    }

    if (!curObj) {
      if (isToken(tok)) warnings.push(`${where}: repo value is not an object, replaced`);
      insertToken(file, path, desired, 'typography', s.description);
      continue;
    }
    for (const [field, value] of desired.entries) {
      if (!same(curObj.get(field), value)) {
        record(file, '~', [...path, field], curObj.get(field) ?? null, value);
        curObj.set(field, value);
      }
    }
    syncDescription(file, path, tok, s.description);
  }
  for (const [key, t] of flatOf('semantic/typography.json')) {
    if (t.type !== 'typography' || seen.has(key)) continue;
    if (PRUNE) removeToken(file, t.path);
    else record(file, '?', t.path, '(text style)', null);
  }
}

// ------------------------------------------------------------------ main ---

requireFigmaCli();
const fig = figmaEval(readCode);

if (fig.primitives) exportPrimitives(fig.primitives);
else warnings.push('No "Primitives" collection in Figma: primitive files not exported');
let semFile = null;
if (fig.semantic) semFile = exportSemantic(fig.semantic);
else warnings.push('No "Semantic" collection in Figma: semantic colors not exported');
exportTextStyles(fig.styles);

const show = v => (v instanceof OJ ? JSON.stringify(toPlain(v)) : JSON.stringify(v));
console.log(`\n== Figma -> repo${DRY_RUN ? ' (DRY RUN, no files written)' : ''}`);
console.log(`Read: Primitives ${fig.primitives ? fig.primitives.vars.length : 0} vars, Semantic ${fig.semantic ? fig.semantic.vars.length + ` vars (mode "${fig.semantic.mode}" -> ${semFile})` : 0}, ${fig.styles.length} text styles`);

const real = changes.filter(c => c.kind !== '?');
const missing = changes.filter(c => c.kind === '?');
for (const rel of Object.keys(files)) {
  const list = real.filter(c => c.file === rel);
  console.log(`\n${rel}: ${list.length ? list.length + ' change(s)' : 'no changes'}`);
  for (const c of list) {
    if (c.kind === '+') console.log(`  + ${c.path} = ${show(c.to)}`);
    else if (c.kind === '-') console.log(`  - ${c.path}`);
    else console.log(`  ~ ${c.path}: ${show(c.from)} -> ${show(c.to)}`);
  }
  const miss = missing.filter(c => c.file === rel);
  if (miss.length) console.log(`  In the repo but not in Figma (kept; --prune removes): ${miss.map(c => c.path).join(', ')}`);
}
for (const w of warnings) console.log(`! ${w}`);

if (!DRY_RUN) {
  // Only files with real changes are written: the writer uses the
  // JSON.stringify layout, so an untouched compact file must not be rewritten.
  for (const f of Object.values(files)) {
    if (!real.some(c => c.file === f.rel)) continue;
    const out = stringifyOrdered(f.tree) + '\n';
    writeFileSync(T(f.rel), out);
    console.log(`\nWrote ${f.rel}${stringifyOrdered(parseOrdered(f.text)) + '\n' !== f.text ? ' (layout normalised to 2-space JSON)' : ''}`);
  }
}

if (CHECK) {
  const differs = changes.length > 0;
  console.log(differs ? '\nCHECK FAILED: repo differs from Figma.' : '\nCHECK OK: repo matches Figma.');
  process.exit(differs ? 1 : 0);
}
