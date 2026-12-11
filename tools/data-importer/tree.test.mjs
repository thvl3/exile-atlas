import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { projectTree } from './tree.mjs';

const catalog = JSON.parse(await readFile(new URL('../../data/tree.json', import.meta.url), 'utf8'));
const nodes = new Map(catalog.nodes.map(node => [node.id, node]));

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

test('the official regular tree is traversable and the Arc route works in order', () => {
  for (const node of nodes.values()) {
    assert.equal(new Set(node.links).size, node.links.length, `${node.id} has duplicate links`);
    for (const link of node.links) {
      assert.ok(nodes.get(link)?.links.includes(node.id), `${node.id} → ${link} is not symmetric`);
    }
  }
  const reached = new Set([catalog.start]);
  for (const id of reached) for (const link of nodes.get(id).links) reached.add(link);
  assert.equal(reached.size, 1 + catalog.nodes.filter(node => node.allocatable).length);

  assert.ok(catalog.route.length >= 20);
  const allocated = new Set([catalog.start]);
  for (const id of catalog.route) {
    const node = nodes.get(id);
    assert.ok(node?.allocatable && !allocated.has(id), `${id} is not a new allocatable node`);
    assert.ok(node.links.some(link => allocated.has(link)), `${node.name} is not reachable yet`);
    allocated.add(id);
  }
  const breath = nodeFor('Breath of Lightning');
  assert.ok(allocated.has(breath.id));
  assert.ok(breath.stats.includes('Damage Penetrates 15% Lightning Resistance'));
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
