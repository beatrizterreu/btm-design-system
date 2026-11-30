// Shared helpers for figma-sync.mjs and figma-export.mjs.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const tokenPath = p => join(ROOT, 'tokens', p);
export const FIGMA_CLI_DIR = process.env.FIGMA_CLI_DIR || join(homedir(), 'Projects/figma-cli');
export const FIGMA_CLI = join(FIGMA_CLI_DIR, 'src/index.js');
export const EXPECTED_FILE = process.env.FIGMA_FILE || 'BTM';

export const PRIMITIVES = 'Primitives';
export const SEMANTIC = 'Semantic';
export const TEXT_STYLE_PREFIX = 'text-style/';

// Typography groups in primitive/typography.json that live in Figma.
// letter-spacing is not a variable: it is applied to text styles in percent.
export const SYNCED_FONT_GROUPS = ['family', 'weight', 'size', 'line-height'];

// Groups in primitive/dimension.json that live in Figma (FLOAT, px), with the
// Figma scopes that make them show up in the right pickers. duration and
// easing stay code-only: Figma has no variable type for them.
export const SYNCED_DIMENSION_GROUPS = {
  radius: ['CORNER_RADIUS'],
  space: ['GAP'],
  'border-width': ['STROKE_FLOAT'],
};

// Figma names weights by style name; the usual spellings per weight.
export const WEIGHT_STYLES = {
  100: ['Thin'], 200: ['ExtraLight', 'Extra Light'], 300: ['Light'], 400: ['Regular'],
  500: ['Medium'], 600: ['SemiBold', 'Semi Bold'], 700: ['Bold'], 800: ['ExtraBold', 'Extra Bold'], 900: ['Black'],
};
export function weightFromStyle(style) {
  const s = style.replace(/\s*Italic$/i, '').trim();
  for (const [w, names] of Object.entries(WEIGHT_STYLES)) if (names.includes(s)) return Number(w);
  return null;
}

// ---------------------------------------------------------------- tokens ---

// Flatten a DTCG file into a Map "a.b.c" -> { path, type, value, description }.
// $type is inherited from parent groups.
export function flatten(file) {
  const tree = JSON.parse(readFileSync(file, 'utf8'));
  return flattenTree(tree);
}

export function flattenTree(tree) {
  const flat = new Map();
  (function walk(node, path, inheritedType) {
    const type = node.$type || inheritedType;
    for (const [key, child] of Object.entries(node)) {
      if (key.startsWith('$') || typeof child !== 'object' || child === null || Array.isArray(child)) continue;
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

export const aliasRef = v => (typeof v === 'string' && v.match(/^\{(.+)\}$/) || [])[1] || null;

// Follow {alias} chains through any of the given token maps.
export function resolveValue(v, maps, where, seen = new Set()) {
  const ref = aliasRef(v);
  if (!ref) return v;
  const hit = maps.map(m => m.get(ref)).find(Boolean);
  if (!hit || seen.has(ref)) throw new Error(`Unresolvable alias ${v} in ${where}`);
  seen.add(ref);
  return resolveValue(hit.value, maps, where, seen);
}

export function normalizeHex(v) {
  if (typeof v !== 'string') return null;
  let h = v.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{3}$/.test(h)) h = h.split('').map(c => c + c).join('');
  if (/^[0-9A-F]{6}([0-9A-F]{2})?$/.test(h)) return '#' + (h.endsWith('FF') && h.length === 8 ? h.slice(0, 6) : h);
  return null;
}

export function hexToRgba(hex) {
  const h = hex.slice(1);
  const n = i => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
}

export function px(v, where) {
  if (typeof v === 'number') return v;
  const m = typeof v === 'string' && v.trim().match(/^(-?\d+(?:\.\d+)?)px$/);
  if (!m) throw new Error(`${where}: expected a px value, got ${JSON.stringify(v)}`);
  return Number(m[1]);
}

// "-0.02em" -> { unit: 'PERCENT', value: -2 }
export function letterSpacing(v, where) {
  const m = typeof v === 'string' && v.trim().match(/^(-?\d*(?:\.\d+)?)(em|px|%)$/);
  if (!m) throw new Error(`${where}: unsupported letter spacing ${JSON.stringify(v)}`);
  const n = Number(m[1]);
  if (m[2] === 'em') return { unit: 'PERCENT', value: Math.round(n * 10000) / 100 };
  if (m[2] === '%') return { unit: 'PERCENT', value: n };
  return { unit: 'PIXELS', value: n };
}

// Inter's vertical metrics (hhea ascender / descender, as a share of the font
// size). Browsers and Figma both centre the font's content area in the line
// box, so the baseline sits at  halfLeading + ascender * size.
// Used to place Figma line layers where CSS draws underlines (decision 17).
export const INTER_METRICS = { ascender: 0.96875, descender: 0.2421875 };
export function baselineFromTop(size, lineHeight, m = INTER_METRICS) {
  const content = (m.ascender + m.descender) * size;
  return (lineHeight - content) / 2 + m.ascender * size;
}
export const descentPx = (size, m = INTER_METRICS) => m.descender * size;

export const fontFamilyName = v => (Array.isArray(v) ? v[0] : String(v).split(',')[0].trim().replace(/^["']|["']$/g, ''));

// ------------------------------------------------- order-preserving JSON ---
// JSON.parse moves integer-like keys ("12", "50") in front of the others,
// which would reorder token files on write. OJ keeps the original order.

export class OJ {
  constructor(entries = []) { this.entries = entries; }
  has(k) { return this.entries.some(e => e[0] === k); }
  get(k) { const e = this.entries.find(e => e[0] === k); return e ? e[1] : undefined; }
  set(k, v) { const e = this.entries.find(e => e[0] === k); if (e) e[1] = v; else this.entries.push([k, v]); }
  delete(k) { this.entries = this.entries.filter(e => e[0] !== k); }
  keys() { return this.entries.map(e => e[0]); }
}

export function parseOrdered(text) {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i])) i++; };
  const fail = m => { throw new Error(`JSON parse error at ${i}: ${m}`); };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '{') {
      i++; const o = new OJ(); ws();
      if (text[i] === '}') { i++; return o; }
      for (;;) {
        ws(); const k = str(); ws();
        if (text[i++] !== ':') fail('expected :');
        o.entries.push([k, value()]); ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i++] === '}') return o;
        fail('expected , or }');
      }
    }
    if (c === '[') {
      i++; const a = []; ws();
      if (text[i] === ']') { i++; return a; }
      for (;;) {
        a.push(value()); ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i++] === ']') return a;
        fail('expected , or ]');
      }
    }
    if (c === '"') return str();
    const m = text.slice(i).match(/^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/);
    if (!m) fail('unexpected token');
    i += m[0].length;
    return JSON.parse(m[0]);
  };
  const str = () => {
    if (text[i] !== '"') fail('expected string');
    let j = i + 1;
    while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
    const s = JSON.parse(text.slice(i, j + 1));
    i = j + 1;
    return s;
  };
  const v = value(); ws();
  if (i !== text.length) fail('trailing data');
  return v;
}

// Same layout as JSON.stringify(value, null, 2).
export function stringifyOrdered(v, indent = '') {
  const next = indent + '  ';
  if (v instanceof OJ) {
    if (!v.entries.length) return '{}';
    return '{\n' + v.entries.map(([k, x]) => next + JSON.stringify(k) + ': ' + stringifyOrdered(x, next)).join(',\n') + '\n' + indent + '}';
  }
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    return '[\n' + v.map(x => next + stringifyOrdered(x, next)).join(',\n') + '\n' + indent + ']';
  }
  return JSON.stringify(v);
}

// Plain-object view of an OJ tree, for flattenTree/resolveValue.
export function toPlain(v) {
  if (v instanceof OJ) return Object.fromEntries(v.entries.map(([k, x]) => [k, toPlain(x)]));
  if (Array.isArray(v)) return v.map(toPlain);
  return v;
}

// ------------------------------------------------------------ figma-cli ---

export function figmaEval(code) {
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
export const FIGMA_HELPERS = `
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

export function requireFigmaCli() {
  try { readFileSync(FIGMA_CLI); } catch {
    console.error(`figma-cli not found at ${FIGMA_CLI}. Set FIGMA_CLI_DIR.`);
    process.exit(1);
  }
}
