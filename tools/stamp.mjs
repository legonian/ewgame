// Sets one build stamp in every game file, so the game can tell when a
// browser or host mixes files from different builds.
// Run before each release: node tools/stamp.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const now = new Date();
const p = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.${p(now.getHours())}${p(now.getMinutes())}`;

const files = [
  ...readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => join(root, 'js', f)),
  join(root, 'index.html'),
  join(root, 'style.css'),
];

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const next = text
    .replace(/export const BUILD = '[^']*';/, `export const BUILD = '${stamp}';`)
    .replace(/const WANT = '[^']*';/, `const WANT = '${stamp}';`)
    .replace(/--build: "[^"]*";/, `--build: "${stamp}";`);
  if (next === text && !text.includes(stamp)) throw new Error(`no build stamp in ${file}`);
  writeFileSync(file, next);
}
console.log(`build ${stamp}: ${files.length} files stamped`);
