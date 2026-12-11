import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('data/manifests/native-ids.json', root), 'utf8'));
const [treePath, gemsPath, outputPath, ...extra] = process.argv.slice(2);
if (!treePath || !gemsPath || extra.length) {
  console.error('Usage: node tools/data-importer/native-ids.mjs <official-tree.json> <Gems.lua> [output.json]');
  process.exit(1);
}

const output = new URL(manifest.output, root);
const outputFile = outputPath ? resolve(outputPath) : fileURLToPath(output);
const projectionFile = fileURLToPath(new URL(manifest.projection.path, root));
if (outputFile === projectionFile || [treePath, gemsPath].some(path => resolve(path) === outputFile)) {
  throw new Error('The native ID catalog must not overwrite an input');
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function pinned(path, source) {
  const bytes = await readFile(path);
  if (digest(bytes) !== source.sha256) throw new Error(`Checksum mismatch for ${path}`);
  return bytes.toString('utf8');
}

const [tree, gems, projection] = await Promise.all([
  pinned(treePath, manifest.sources.passives).then(JSON.parse),
  pinned(gemsPath, manifest.sources.gems),
  pinned(projectionFile, manifest.projection).then(JSON.parse),
]);

function insert(map, id, value) {
  if (!id || map.has(id)) throw new Error(`Missing or duplicate native ID: ${id}`);
  map.set(id, value);
}

function stripTermMarkup(text) {
  return text.replace(/\[([^\]|]+)(?:\|([^\]]+))?\]/g, (_, term, label) => label ?? term);
}

const passiveNames = new Map();
const allocatable = new Map([...projection.nodes, ...projection.ascendancy.nodes]
  .filter(node => node.allocatable)
  .map(node => [node.id, node]));
for (const raw of Object.values(tree.nodes)) {
  if (!raw.id || !raw.name) continue;
  const node = allocatable.get(raw.skill);
  if (node) allocatable.delete(raw.skill);
  insert(passiveNames, raw.id, [node?.name ?? stripTermMarkup(raw.name), node?.id ?? null]);
}
if (allocatable.size) throw new Error('Projected allocatable passives lack official native IDs');

const ascendancies = new Map();
for (const character of tree.classes) {
  for (const entry of character.ascendancies ?? []) {
    if (entry.name) insert(ascendancies, entry.id, entry.name);
  }
}

// Read exact fields from the pinned generated text; never load or execute Lua.
// PoB's outer keys can differ from the BaseItemTypes ID; only gameId is authoritative here.
const skills = new Map();
const supports = new Map();
const records = gems.replaceAll('\r\n', '\n').matchAll(/^\t\["[^"\n]+"\] = \{\n([\s\S]*?)^\t\},$/gm);
let recordCount = 0;
for (const [, record] of records) {
  recordCount++;
  const name = /^\t\tname = ("[^"\n]+"),$/m.exec(record)?.[1];
  const gameId = /^\t\tgameId = "([^"\n]+)",$/m.exec(record)?.[1];
  const tier = /^\t\tTier = (\d+),$/m.exec(record)?.[1];
  if (!name || gameId === undefined || tier === undefined) throw new Error('Unrecognized generated gem record');
  if (Number(tier) === 0 || /^\t\t\tmeta = true,$/m.test(record) || /^\t\tgemType = "Meta",$/m.test(record)) continue;
  if (!/^Metadata\/Items\/Gems?\//.test(gameId)) throw new Error(`Unrecognized BaseItemTypes gem ID: ${gameId}`);
  insert(/^\t\t\tsupport = true,$/m.test(record) ? supports : skills, gameId, JSON.parse(name));
}
if (recordCount !== manifest.sources.gems.records) throw new Error(`Expected ${manifest.sources.gems.records} gem records; read ${recordCount}`);

// Sort bytewise by exact ID, with no host locale or filesystem ordering dependency.
function section(name, entries) {
  const lines = [...entries].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, value]) => `    ${JSON.stringify(id)}: ${JSON.stringify(value)}`);
  return `  ${JSON.stringify(name)}: {\n${lines.join(',\n')}\n  }`;
}

const json = `{\n${[section('passives', passiveNames), section('ascendancies', ascendancies), section('skills', skills), section('supports', supports)].join(',\n')}\n}\n`;
const sha256 = digest(json);
if (!outputPath && sha256 !== manifest.outputSha256) {
  throw new Error(`Native ID catalog checksum mismatch: generated ${sha256}`);
}
await writeFile(outputFile, json);
console.log(`${sha256}  ${outputPath ?? manifest.output} (${passiveNames.size} passives, ${ascendancies.size} ascendancies, ${skills.size} skills, ${supports.size} supports)`);
