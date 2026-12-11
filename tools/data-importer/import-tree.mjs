import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { buildTree, validateRoutes } from './tree.mjs';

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

const tree = buildTree(JSON.parse(raw.toString('utf8')));
const routes = JSON.parse(await readFile(new URL('../../data/routes.json', import.meta.url), 'utf8'));
validateRoutes(tree, routes, manifest.release);

function graphFields({ start, nodes }, indent) {
  return `${indent}"start": ${start},
${indent}"nodes": [
${nodes.map(node => `${indent}  ${JSON.stringify(node)}`).join(',\n')}
${indent}]`;
}

const output = `{
${graphFields(tree, '  ')},
  "ascendancy": {
${graphFields(tree.ascendancy, '    ')}
  }
}
`;
await writeFile(new URL(`../../${manifest.output}`, import.meta.url), output);
