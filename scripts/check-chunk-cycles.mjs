/**
 * Fails if any built JS chunks form a static import cycle (A -> ... -> A).
 *
 * Rolldown's `codeSplitting` groups with `includeDependenciesRecursively: false`
 * can otherwise produce circular chunk imports whose evaluation order depends
 * on which screen opens first. Run after `pnpm build` (or pass a custom assets
 * directory, e.g. `dist-native/assets`).
 *
 *   node scripts/check-chunk-cycles.mjs [dist/assets]
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const assetsDir = path.resolve(process.argv[2] ?? 'dist/assets');
const files = readdirSync(assetsDir)
  .filter((name) => name.endsWith('.js'))
  .sort();

if (files.length === 0) {
  console.error(`No .js chunks found in ${assetsDir}. Run pnpm build first.`);
  process.exit(1);
}

// Match static `import ... from "./chunk.js"`, `import "./chunk.js"`, and
// `export ... from "./chunk.js"` (ignoring dynamic `import("./chunk.js")`).
const STATIC_IMPORT =
  /(?:^|[;\n}])\s*(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']\.\/([^"']+\.js)["']/g;

const edges = new Map();
for (const file of files) {
  const code = readFileSync(path.join(assetsDir, file), 'utf8');
  const targets = new Set();
  for (const match of code.matchAll(STATIC_IMPORT)) {
    const target = match[1];
    if (target) targets.add(target);
  }
  edges.set(file, [...targets].sort());
}

const WHITE = 0;
const GRAY = 1;
const BLACK = 2;
const color = new Map();
const stack = [];
const cycles = [];

function visit(node) {
  color.set(node, GRAY);
  stack.push(node);
  for (const next of edges.get(node) ?? []) {
    const state = color.get(next) ?? WHITE;
    if (state === GRAY) {
      const start = stack.indexOf(next);
      cycles.push([...stack.slice(start), next]);
    } else if (state === WHITE && edges.has(next)) {
      visit(next);
    }
  }
  stack.pop();
  color.set(node, BLACK);
}

for (const file of files) {
  if ((color.get(file) ?? WHITE) === WHITE) visit(file);
}

if (cycles.length > 0) {
  console.error(`Found ${cycles.length} static chunk import cycle(s) in ${assetsDir}:`);
  for (const cycle of cycles) console.error(`  ${cycle.join(' -> ')}`);
  process.exit(1);
}

console.log(`Chunk graph clean: ${files.length} chunks, 0 static import cycles (${assetsDir}).`);
