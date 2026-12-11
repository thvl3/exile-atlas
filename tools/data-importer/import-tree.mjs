import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { buildTree } from './tree.mjs';

const [sourceFile, ...extra] = process.argv.slice(2);
if (extra.length || sourceFile === '--help' || sourceFile === '-h') {
  console.log('Usage: node tools/data-importer/import-tree.mjs [path/to/official/data.json]');
  process.exit(extra.length ? 1 : 0);
}

const manifest = JSON.parse(await readFile(new URL('../../data/manifests/tree.json', import.meta.url), 'utf8'));
let raw;
if (sourceFile) {
  raw = await readFile(sourceFile);
} else {
  const response = await fetch(manifest.url);
  if (!response.ok) throw new Error(`Official export download failed: HTTP ${response.status}`);
  raw = Buffer.from(await response.arrayBuffer());
}
const sha256 = createHash('sha256').update(raw).digest('hex');
if (sha256 !== manifest.sha256) throw new Error(`Official export checksum mismatch: got ${sha256}`);

const { start, nodes, route } = buildTree(JSON.parse(raw.toString('utf8')));
const output = `{
  "start": ${start},
  "nodes": [
${nodes.map(node => `    ${JSON.stringify(node)}`).join(',\n')}
  ],
  "route": ${JSON.stringify(route)}
}
`;
await writeFile(new URL(`../../${manifest.output}`, import.meta.url), output);
