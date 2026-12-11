const route = [
  4739, 18845, 55807, 6686, 51184, // Spell damage and mana regeneration → Raw Power
  29502, 36302, // Practiced Signs
  22314, 22821, 3823, // Elemental Force
  3242, 59636, // Open Mind
  47307, 2254, 14666, 9642, // Pure Energy and Dampening Shield
  47555, 39886, 56935, 57710, 4456, 4776, 14363, 61338, // Breath of Lightning
  51968, 51335, // Affliction Enforcer
];

function plainText(text) {
  return text.replace(/\[([^\]|]+)(?:\|([^\]]+))?\]/g, (_, term, label) => label ?? term);
}

function nodeKind(node, variant) {
  if (node.classStartIndex) return 'start';
  if (node.isMastery) return 'mastery';
  if (node.isJewelSocket) return 'jewel';
  if (variant?.isKeystone ?? node.isKeystone) return 'keystone';
  if (variant?.isNotable ?? node.isNotable) return 'notable';
  if (node.isGenericAttribute) return 'attribute';
  return 'small';
}

export function projectTree(source, className) {
  const classIndex = source.classes.findIndex(entry => entry.name === className);
  if (classIndex === -1) throw new Error(`Unknown class: ${className}`);
  const overrides = source.classes[classIndex].overridePairs;
  const nodes = new Map();
  let start;

  for (const node of Object.values(source.nodes)) {
    if (!node.id || !node.name || node.ascendancyId || node.unlockConstraint || node.isBlighted) continue;
    const id = node.skill;
    if (node.classStartIndex?.includes(classIndex)) {
      if (start !== undefined) throw new Error(`Multiple starts for ${className}`);
      start = id;
    }
    const variantId = overrides?.[id];
    const variant = variantId === undefined ? undefined : source.skillOverrides[variantId];
    if (variantId !== undefined && !variant) throw new Error(`Missing override ${variantId} for passive ${id}`);
    const kind = nodeKind(node, variant);
    const name = kind === 'start'
      ? (id === start ? className : node.classStartIndex.map(index => source.classes[index].name).join(' / '))
      : plainText(variant?.name ?? node.name);

    nodes.set(id, {
      id, name,
      stats: (variant?.stats ?? node.stats).map(plainText),
      x: node.x, y: node.y,
      kind, links: [],
      allocatable: kind !== 'start' && kind !== 'mastery',
    });
  }
  if (start === undefined) throw new Error(`Missing start for ${className}`);

  for (const node of nodes.values()) {
    if (!node.allocatable && node.id !== start) continue;
    // in/out describe two ends of the same undirected connections. The export also lists self-links.
    const raw = source.nodes[node.id];
    const links = new Set();
    for (const side of [raw.in, raw.out]) {
      for (const key of side) {
        const id = Number(key);
        if (id !== node.id && (id === start || nodes.get(id)?.allocatable)) links.add(id);
      }
    }
    node.links = [...links].sort((a, b) => a - b);
  }

  return { start, nodes: [...nodes.values()].sort((a, b) => a.id - b.id) };
}

export function buildTree(source) {
  const tree = projectTree(source, 'Sorceress');
  const nodes = new Map(tree.nodes.map(node => [node.id, node]));
  const allocated = new Set([tree.start]);
  for (const id of route) {
    const node = nodes.get(id);
    if (!node?.allocatable || allocated.has(id) || !node.links.some(link => allocated.has(link))) {
      throw new Error(`Route cannot allocate passive ${id} at point ${allocated.size}`);
    }
    allocated.add(id);
  }
  return { ...tree, route };
}
