function plainText(text) {
  return text.replace(/\[([^\]|]+)(?:\|([^\]]+))?\]/g, (_, term, label) => label ?? term);
}

function nodeKind(node, variant) {
  if (node.classStartIndex || node.isAscendancyStart) return 'start';
  if (node.isMastery) return 'mastery';
  if (node.isJewelSocket) return 'jewel';
  if (variant?.isKeystone ?? node.isKeystone) return 'keystone';
  if (variant?.isNotable ?? node.isNotable) return 'notable';
  if (node.isGenericAttribute) return 'attribute';
  return 'small';
}

function projectGraph(source, className, ascendancyName) {
  const classIndex = source.classes.findIndex(entry => entry.name === className);
  if (classIndex === -1) throw new Error(`Unknown class: ${className}`);
  const character = source.classes[classIndex];
  const ascendancy = ascendancyName === undefined
    ? undefined
    : character.ascendancies?.find(entry => entry.name === ascendancyName);
  if (ascendancyName !== undefined && !ascendancy) {
    throw new Error(`Unknown ascendancy for ${className}: ${ascendancyName}`);
  }
  const graphName = ascendancyName ?? className;
  const overrides = (ascendancy ?? character).overridePairs;
  const nodes = new Map();
  let start;

  for (const node of Object.values(source.nodes)) {
    if (!node.id || !node.name || node.ascendancyId !== ascendancy?.id || node.unlockConstraint || node.isBlighted) continue;
    const id = node.skill;
    if (ascendancy ? node.isAscendancyStart : node.classStartIndex?.includes(classIndex)) {
      if (start !== undefined) throw new Error(`Multiple starts for ${graphName}`);
      start = id;
    }
    const variantId = overrides?.[id];
    const variant = variantId === undefined ? undefined : source.skillOverrides[variantId];
    if (variantId !== undefined && !variant) throw new Error(`Missing override ${variantId} for passive ${id}`);
    const kind = nodeKind(node, variant);
    const name = id === start ? graphName : kind === 'start'
      ? node.classStartIndex.map(index => source.classes[index].name).join(' / ')
      : plainText(variant?.name ?? node.name);

    nodes.set(id, {
      id, name,
      stats: (variant?.stats ?? node.stats).map(plainText),
      x: node.x, y: node.y,
      kind, links: [],
      allocatable: kind !== 'start' && kind !== 'mastery',
    });
  }
  if (start === undefined) throw new Error(`Missing start for ${graphName}`);

  for (const node of nodes.values()) {
    if (!node.allocatable && node.id !== start) continue;
    // in/out are undirected for allocations. Filter self-links, reference markers,
    // and the class-to-Ascendancy link, which is not an allocation edge.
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

export function projectTree(source, className) {
  return projectGraph(source, className);
}

export function buildTree(source) {
  const tree = projectTree(source, 'Sorceress');
  return { ...tree, ascendancy: projectGraph(source, 'Sorceress', 'Stormweaver') };
}

function validateRoute(graph, root, route, label, size) {
  if (graph.start !== root) throw new Error(`${label} origin ${root} does not match ${graph.start}`);
  if (route.length !== size) throw new Error(`${label} must contain ${size} points; got ${route.length}`);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const allocated = new Set([root]);
  for (const id of route) {
    const point = allocated.size;
    const node = nodes.get(id);
    if (allocated.has(id)) throw new Error(`${label} point ${point}: repeated or free origin passive ${id}`);
    if (!node?.allocatable) throw new Error(`${label} point ${point}: passive ${id} is not allocatable in this tree`);
    if (!node.links.some(link => allocated.has(link))) {
      throw new Error(`${label} point ${point}: passive ${id} is disconnected`);
    }
    allocated.add(id);
  }
}

export function validateRoutes(tree, routes, release) {
  if (routes.version !== release) throw new Error(`Routes target ${routes.version}; expected ${release}`);
  validateRoute(tree, routes.regularRoot, routes.legacy26, 'legacy26', 26);
  validateRoute(tree, routes.regularRoot, routes.regular89, 'regular89', 89);
  validateRoute(tree.ascendancy, routes.ascendancyRoot, routes.stormweaver8, 'stormweaver8', 8);
}
