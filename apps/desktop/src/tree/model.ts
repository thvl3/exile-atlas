import type { Graph, Passive } from '../contract';

export interface Point { x: number; y: number }
export interface Bounds { left: number; top: number; right: number; bottom: number }
export interface Camera extends Point { zoom: number }
export interface MapNode extends Point { passive: Passive; radius: number; search: string }
export interface MapEdge { a: MapNode; b: MapNode }

export interface Atlas {
  start: number;
  nodes: MapNode[];
  edges: MapEdge[];
  byId: Map<number, MapNode>;
  cells: Map<string, MapNode[]>;
  route: Map<number, number>;
  routeNodes: MapNode[];
  routeEdges: MapEdge[];
  bounds: Bounds;
  routeBounds: Bounds;
}

const CELL = 64;
export const MAX_ZOOM = 4;

function bounds(nodes: readonly Point[]): Bounds {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of nodes) {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  return nodes.length ? { left, top, right, bottom } : { left: 0, top: 0, right: 0, bottom: 0 };
}

function radius(kind: string) {
  switch (kind) {
    case 'start': return 13;
    case 'keystone': return 10;
    case 'jewel': case 'mastery': return 8;
    case 'notable': return 7.5;
    case 'attribute': return 4.5;
    default: return 4;
  }
}

export function createAtlas(catalog: Graph): Atlas {
  const raw = new Map(catalog.nodes.map(node => [node.id, node]));
  const anchor = raw.get(catalog.start) ?? { x: 0, y: 0 };
  const distances: number[] = [];
  for (const node of catalog.nodes) {
    for (const id of node.links) {
      if (id <= node.id) continue;
      const other = raw.get(id);
      if (other) {
        const distance = Math.hypot(node.x - other.x, node.y - other.y);
        if (distance > 0) distances.push(distance);
      }
    }
  }
  distances.sort((a, b) => a - b);
  const scale = 36 / (distances[distances.length >> 1] ?? 36);
  const cells = new Map<string, MapNode[]>();
  const nodes = catalog.nodes.map(passive => {
    const x = (passive.x - anchor.x) * scale, y = (passive.y - anchor.y) * scale;
    const node = { x, y, passive, radius: radius(passive.kind), search: passive.name.toLowerCase() };
    const key = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
    const bucket = cells.get(key);
    if (bucket) bucket.push(node);
    else cells.set(key, [node]);
    return node;
  });
  const byId = new Map(nodes.map(node => [node.passive.id, node]));
  const route = new Map(catalog.route.map((id, i) => [id, i]));
  const edges: MapEdge[] = [];
  for (const a of nodes) {
    for (const id of a.passive.links) {
      if (id <= a.passive.id) continue;
      const b = byId.get(id);
      if (b) edges.push({ a, b });
    }
  }
  const routeNodes = nodes.filter(node => route.has(node.passive.id) || node.passive.id === catalog.start);
  const routeEdges = edges.filter(({ a, b }) =>
    (route.has(a.passive.id) || a.passive.id === catalog.start) &&
    (route.has(b.passive.id) || b.passive.id === catalog.start));

  return { start: catalog.start, nodes, edges, byId, cells, route, routeNodes, routeEdges,
    bounds: bounds(nodes), routeBounds: bounds(routeNodes) };
}

export function pickNode(atlas: Atlas, point: Point, zoom: number): MapNode | undefined {
  // Cap the target size at overview scale so empty space remains draggable.
  const reach = Math.min(26, 10 / zoom);
  const extent = Math.max(13, reach);
  let closest = Infinity;
  let match: MapNode | undefined;
  for (let x = Math.floor((point.x - extent) / CELL); x <= Math.floor((point.x + extent) / CELL); x++) {
    for (let y = Math.floor((point.y - extent) / CELL); y <= Math.floor((point.y + extent) / CELL); y++) {
      const bucket = atlas.cells.get(`${x},${y}`);
      if (!bucket) continue;
      for (const node of bucket) {
        const dx = node.x - point.x, dy = node.y - point.y;
        const distance = dx * dx + dy * dy;
        const limit = Math.max(node.radius, reach);
        if (distance < closest && distance <= limit * limit) {
          closest = distance;
          match = node;
        }
      }
    }
  }
  return match;
}

export function fitCamera(area: Bounds, size: Point): Camera {
  const padding = Math.min(36, size.x / 6, size.y / 6);
  const zoom = Math.min(1.6, (size.x - padding * 2) / Math.max(28, area.right - area.left),
    (size.y - padding * 2) / Math.max(28, area.bottom - area.top));
  return { x: (size.x - (area.left + area.right) * zoom) / 2,
    y: (size.y - (area.top + area.bottom) * zoom) / 2, zoom };
}

export function centerCamera(point: Point, size: Point, zoom: number): Camera {
  return { x: size.x / 2 - point.x * zoom, y: size.y / 2 - point.y * zoom, zoom };
}

export function worldPoint(camera: Camera, screen: Point): Point {
  return { x: (screen.x - camera.x) / camera.zoom, y: (screen.y - camera.y) / camera.zoom };
}

export function zoomCamera(camera: Camera, origin: Point, factor: number, minimum: number): Camera {
  const zoom = Math.max(minimum, Math.min(MAX_ZOOM, camera.zoom * factor));
  if (zoom === camera.zoom) return camera;
  const world = worldPoint(camera, origin);
  return { x: origin.x - world.x * zoom, y: origin.y - world.y * zoom, zoom };
}

export function searchNodes(atlas: Atlas, input: string): MapNode[] {
  const term = input.trim().toLowerCase();
  if (!term) return [];
  const id = /^#?\d+$/.test(term) ? atlas.byId.get(Number(term.replace(/^#/, ''))) : undefined;
  if (id) return [id];
  const exact: MapNode[] = [], prefix: MapNode[] = [], includes: MapNode[] = [];
  for (const node of atlas.nodes) {
    const group = node.search === term ? exact : node.search.startsWith(term) ? prefix : node.search.includes(term) ? includes : undefined;
    if (group && group.length < 8) group.push(node);
  }
  return [...exact, ...prefix, ...includes].slice(0, 8);
}

export function minimapBounds(area: Bounds): Bounds {
  const width = Math.max(area.right - area.left, (area.bottom - area.top) * 5 / 3, 36) * 1.1;
  const height = width * 3 / 5;
  const left = (area.left + area.right - width) / 2;
  const top = (area.top + area.bottom - height) / 2;
  return { left, top, right: left + width, bottom: top + height };
}

export type NodeState = 'origin' | 'allocated' | 'available' | 'locked' | 'unavailable';

// These graph checks drive hints and controls only; Rust validates each saved snapshot.

export function nodeState(atlas: Atlas, node: MapNode, allocated: ReadonlySet<number>): NodeState {
  const { id, links, allocatable } = node.passive;
  if (id === atlas.start) return 'origin';
  if (allocated.has(id)) return 'allocated';
  if (!allocatable) return 'unavailable';
  return links.some(link => link === atlas.start || allocated.has(link)) ? 'available' : 'locked';
}

export function canRefund(atlas: Atlas, id: number, ordered: readonly number[]): boolean {
  // A valid saved allocation has to remain connected at every ordered prefix.
  // A later alternate connection cannot support an earlier step.
  const connected = new Set([atlas.start]);
  let removed = false;
  for (const retained of ordered) {
    if (retained === id) {
      removed = true;
      continue;
    }
    if (!atlas.byId.get(retained)?.passive.links.some(link => connected.has(link))) return false;
    connected.add(retained);
  }
  return removed;
}
