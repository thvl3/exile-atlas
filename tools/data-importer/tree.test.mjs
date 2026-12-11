import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildTree, projectTree, validateRoutes } from './tree.mjs';

const [treeFile, routeFile, manifestFile] = await Promise.all(
  ['tree.json', 'routes.json', 'manifests/tree.json']
    .map(path => readFile(new URL(`../../data/${path}`, import.meta.url))),
);
const catalog = JSON.parse(treeFile);
const routes = JSON.parse(routeFile);
const manifest = JSON.parse(manifestFile);
const nodes = new Map(catalog.nodes.map(node => [node.id, node]));
const ascendancyNodes = new Map(catalog.ascendancy.nodes.map(node => [node.id, node]));

function nodeFor(name) {
  return catalog.nodes.find(node => node.name === name);
}

test('Sorceress uses the official shared origin and non-Witch passive stats', () => {
  assert.deepEqual(nodes.get(catalog.start), {
    id: 54447,
    name: 'Sorceress',
    stats: [],
    x: 0.005,
    y: -1490.58,
    kind: 'start',
    links: [4739, 44871],
    allocatable: false,
  });
  assert.deepEqual(nodes.get(4739).stats, ['10% increased Spell Damage']);
  assert.deepEqual(nodeFor('Raw Power').stats, ['20% increased Spell Damage', '+10 to Intelligence']);
  assert.deepEqual(nodes.get(47555).stats, ['+5 to any Attribute']);
});

test('masteries, other class origins, and alternate trees cannot shortcut allocations', () => {
  // This decorative mastery touches both notables in the upstream export.
  const mastery = nodes.get(5726);
  assert.equal(mastery.allocatable, false);
  assert.deepEqual(mastery.links, []);
  for (const name of ['Elemental Force', 'Affliction Enforcer']) {
    const notable = nodeFor(name);
    assert.ok(!notable.links.includes(mastery.id));
  }
  assert.ok(!nodeFor('Elemental Force').links.includes(nodeFor('Affliction Enforcer').id));
  assert.equal(nodes.get(47175).allocatable, false);
  assert.deepEqual(nodes.get(47175).links, []);
  assert.ok(!nodes.has(40721), 'Stormweaver ascendancy uses its own points');
  assert.ok(!nodes.has(21218), 'Oracle can unlock this passive; Sorceress cannot');
  assert.ok(!nodes.has(37846), 'anointment-only passive is not on the tree');
  assert.ok(!nodes.get(35653).links.includes(35653), 'export self-link must not be retained');
  assert.ok(nodes.get(35653).links.includes(65468), 'normal connection is retained');
});

test('published topology and separate routes match their recorded digests', () => {
  const sha256 = file => createHash('sha256').update(file).digest('hex');
  assert.equal(sha256(treeFile), manifest.outputSha256);
  assert.equal(sha256(routeFile), manifest.routes.sha256);
});

test('both passive trees have reciprocal edges and are traversable from their own origins', () => {
  for (const [graphNodes, origin] of [[nodes, catalog.start], [ascendancyNodes, catalog.ascendancy.start]]) {
    for (const node of graphNodes.values()) {
      assert.equal(new Set(node.links).size, node.links.length, `${node.id} has duplicate links`);
      for (const link of node.links) {
        assert.ok(graphNodes.get(link)?.links.includes(node.id), `${node.id} → ${link} is not symmetric`);
      }
    }
    const reached = new Set([origin]);
    for (const id of reached) for (const link of graphNodes.get(id).links) reached.add(link);
    assert.equal(reached.size, 1 + [...graphNodes.values()].filter(node => node.allocatable).length);
  }
  for (const id of ascendancyNodes.keys()) assert.ok(!nodes.has(id), `shared passive ${id}`);
});

test('legacy, current, and Stormweaver routes are valid ordered allocations', () => {
  validateRoutes(catalog, routes, manifest.release);
  const breath = nodeFor('Breath of Lightning');
  assert.ok(routes.legacy26.includes(breath.id));
  assert.ok(breath.stats.includes('Damage Penetrates 15% Lightning Resistance'));
  const barrier = nodeFor('Patient Barrier');
  assert.equal(routes.regular89.at(-1), barrier.id);
  assert.ok(barrier.stats.includes('20% slower start of Energy Shield Recharge'));
});

test('Stormweaver pairs spend Ascendancy points and Force of Will follows Constant Gale', () => {
  assert.deepEqual(ascendancyNodes.get(catalog.ascendancy.start), {
    id: 40721,
    name: 'Stormweaver',
    stats: [],
    x: -3808.09,
    y: -17801.5,
    kind: 'start',
    links: [12488, 13673, 44484, 49759, 64789, 65413],
    allocatable: false,
  });
  assert.deepEqual(routes.stormweaver8.map(id => ascendancyNodes.get(id).name), [
    'Mana Regeneration', 'Constant Gale', 'Shock Chance', 'Strike Twice',
    'Remnant Range', "Storm's Recollection", 'Mana Regeneration', 'Force of Will',
  ]);
  assert.deepEqual(ascendancyNodes.get(7246).links, [8867, 39204]);
  assert.ok(ascendancyNodes.get(39204).stats.includes('20% of Damage is taken from Mana before Life'));
});

test('route validation rejects wrong origins, point types, repeats and disconnected prefixes', () => {
  const withFirst = (route, id) => [id, ...route.slice(1)];
  const cases = [
    [{ regularRoot: 47175 }, /legacy26 origin/],
    [{ legacy26: withFirst(routes.legacy26, 40721) }, /legacy26 point 1:.*not allocatable/],
    [{ legacy26: withFirst(routes.legacy26, 21218) }, /legacy26 point 1:.*not allocatable/],
    [{ regular89: withFirst(routes.regular89, 54447) }, /regular89 point 1:.*free origin/],
    [{ regular89: [4739, ...withFirst(routes.regular89.slice(1), 4739)] }, /regular89 point 2: repeated/],
    [{ stormweaver8: withFirst(routes.stormweaver8, 4739) }, /stormweaver8 point 1:.*not allocatable/],
    [{ stormweaver8: [...routes.stormweaver8.slice(-2), ...routes.stormweaver8.slice(0, -2)] },
      /stormweaver8 point 1: passive 7246 is disconnected/],
  ];
  for (const [change, error] of cases) {
    assert.throws(() => validateRoutes(catalog, { ...routes, ...change }, manifest.release), error);
  }
});

test('projection takes Stormweaver from the Sorceress class and drops all cross-tree edges', () => {
  const base = { x: 0, y: 0, stats: [], in: [], out: [] };
  const source = {
    classes: [
      { name: 'Witch', ascendancies: [{ id: 'Witch1', name: 'Infernalist' }] },
      { name: 'Sorceress', ascendancies: [{ id: 'Sorceress1', name: 'Stormweaver' }] },
    ],
    nodes: {
      1: { ...base, id: 'origin', skill: 1, name: 'WITCH', classStartIndex: [0, 1], out: ['2', '3', '5'] },
      2: { ...base, id: 'spell', skill: 2, name: 'Spell Damage', in: ['1'] },
      3: {
        ...base, id: 'storm', skill: 3, name: 'Stormweaver', ascendancyId: 'Sorceress1',
        isAscendancyStart: true, in: ['1'], out: ['4'],
      },
      4: { ...base, id: 'mana', skill: 4, name: 'Mana', ascendancyId: 'Sorceress1', in: ['3'] },
      5: {
        ...base, id: 'witch', skill: 5, name: 'Infernalist', ascendancyId: 'Witch1',
        isAscendancyStart: true, in: ['1'],
      },
    },
  };
  const tree = buildTree(source);
  const adjacency = graph => graph.nodes.map(({ id, links }) => [id, links]);
  assert.deepEqual(adjacency(tree), [[1, [2]], [2, [1]]]);
  assert.equal(tree.ascendancy.start, 3);
  assert.equal(tree.ascendancy.nodes[0].allocatable, false);
  assert.deepEqual(adjacency(tree.ascendancy), [[3, [4]], [4, [3]]]);
});

test('a class variant replaces displayed stats without taking over its graph identity', () => {
  const source = {
    classes: [{ name: 'Witch', overridePairs: { 4739: 17306 } }, { name: 'Sorceress' }],
    nodes: {
      54447: {
        skill: 54447, id: 'witch595', name: 'WITCH', classStartIndex: [0, 1],
        stats: [], x: 0.005, y: -1490.58, in: [], out: ['4739'],
      },
      4739: {
        skill: 4739, id: 'spells18', name: 'Spell Damage',
        stats: ['10% increased [Spell] Damage'], x: -138.055, y: -1693.96,
        in: ['54447'], out: [],
      },
    },
    skillOverrides: {
      17306: {
        skill: 17306, id: 'spell_and_minion_damage1', name: 'Spell and Minion Damage',
        stats: ['10% increased [Spell] Damage', '[Minion|Minions] deal 10% increased Damage'],
      },
    },
  };
  assert.deepEqual(projectTree(source, 'Witch').nodes.find(node => node.id === 4739), {
    id: 4739,
    name: 'Spell and Minion Damage',
    stats: ['10% increased Spell Damage', 'Minions deal 10% increased Damage'],
    x: -138.055,
    y: -1693.96,
    kind: 'small',
    links: [54447],
    allocatable: true,
  });
});
