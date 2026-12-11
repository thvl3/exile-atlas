import { Application, Container, Graphics } from 'pixi.js';
import 'pixi.js/unsafe-eval';
import { centerCamera, fitCamera, nodeState, pickNode, worldPoint, zoomCamera } from './model';
import type { Atlas, Bounds, Camera, MapEdge, MapNode, Point } from './model';

const ink = {
  edge: 0x31445c, base: 0x43546b, small: 0x73849a, major: 0x91a1b6,
  dim: 0x5a5671, route: 0x987748, gold: 0xe5b971, pale: 0xffdda0,
  sky: 0x91ceff, blue: 0x619fdd, violet: 0xbf9be9, dark: 0x121c2b,
};

export interface MapLayers {
  allocated: ReadonlySet<number>;
  selected: number | undefined;
  next: number | undefined;
  preview: number | undefined;
}

interface MapEvents {
  pick: (id: number) => void;
  explore: () => void;
  zoom: (zoom: number) => void;
  status: (message: string) => void;
}

export interface MapView {
  focus: (node: MapNode) => void;
  fit: (area: Bounds) => void;
  zoom: (factor: number) => void;
  setLayers: (layers: MapLayers) => void;
}

function trace(g: Graphics, { a, b }: MapEdge) {
  g.moveTo(a.x, a.y).lineTo(b.x, b.y);
}

function glyph(g: Graphics, node: MapNode, scale = 1) {
  const { x, y, radius, passive: { kind } } = node;
  const r = radius * scale;
  if (kind === 'keystone' || kind === 'jewel') {
    g.poly([x, y - r, x + r, y, x, y + r, x - r, y]);
  } else if (kind === 'start') {
    g.poly([x, y-r, x+r*.87, y-r*.5, x+r*.87, y+r*.5,
      x, y+r, x-r*.87, y+r*.5, x-r*.87, y-r*.5]);
  } else if (kind === 'attribute') {
    g.rect(x - r * .8, y - r * .8, r * 1.6, r * 1.6);
  } else {
    g.circle(x, y, r);
  }
}

function drawTerrain(g: Graphics, atlas: Atlas) {
  for (const edge of atlas.edges) trace(g, edge);
  g.stroke({ color: ink.edge, alpha: .78, width: 1.45 });
  for (const node of atlas.nodes) glyph(g, node);
  g.fill(ink.dark).stroke({ color: ink.base, width: 1.1 });
  for (const node of atlas.nodes) if (node.passive.allocatable) glyph(g, node, .48);
  g.fill(ink.small);
  for (const node of atlas.nodes) if (node.radius >= 7 && node.passive.allocatable) glyph(g, node, .79);
  g.stroke({ color: ink.major, alpha: .7, width: .9 });
  for (const node of atlas.nodes) if (!node.passive.allocatable) glyph(g, node, .64);
  g.stroke({ color: ink.dim, width: .95 });
}

function drawRoute(g: Graphics, atlas: Atlas) {
  for (const edge of atlas.routeEdges) trace(g, edge);
  g.stroke({ color: ink.route, alpha: .24, width: 7 });
  for (const edge of atlas.routeEdges) trace(g, edge);
  g.stroke({ color: ink.route, width: 2.15 });
  for (const node of atlas.routeNodes) glyph(g, node, 1.04);
  g.fill(ink.dark).stroke({ color: ink.gold, width: 1.35 });
}

function drawProgress(g: Graphics, atlas: Atlas, allocated: ReadonlySet<number>) {
  g.clear();
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const available = new Set<MapNode>();
  for (const id of [atlas.start, ...allocated]) {
    const node = atlas.byId.get(id)!;
    nodes.push(node);
    for (const neighbor of node.passive.links) {
      const other = atlas.byId.get(neighbor)!;
      const state = nodeState(atlas, other, allocated);
      if (state === 'origin' || state === 'allocated') {
        if (neighbor > id) edges.push({ a: node, b: other });
      } else if (state === 'available') {
        available.add(other);
      }
    }
  }
  for (const edge of edges) trace(g, edge);
  g.stroke({ color: ink.blue, alpha: .28, width: 7 });
  for (const edge of edges) trace(g, edge);
  g.stroke({ color: ink.sky, width: 2.5 });
  for (const node of available) g.circle(node.x, node.y, node.radius + 3);
  g.stroke({ color: ink.blue, alpha: .75, width: 1.1 });
  for (const node of nodes) glyph(g, node, 1.16);
  g.fill({ color: ink.blue, alpha: .25 }).stroke({ color: ink.sky, width: 1.35 });
  for (const node of nodes) glyph(g, node, .58);
  g.fill(ink.sky);
}

function drawPreview(g: Graphics, atlas: Atlas, index: number | undefined) {
  g.clear();
  if (index === undefined) return;
  const included = (id: number) => id === atlas.start || (atlas.route.get(id) ?? Infinity) <= index;
  const edges = atlas.routeEdges.filter(({ a, b }) => included(a.passive.id) && included(b.passive.id));
  for (const edge of edges) trace(g, edge);
  g.stroke({ color: ink.violet, alpha: .58, width: 3.15 });
  for (const node of atlas.routeNodes) if (included(node.passive.id)) glyph(g, node, 1.23);
  g.stroke({ color: ink.violet, alpha: .75, width: 1.3 });
}

function drawMarkers(g: Graphics, atlas: Atlas, layers: MapLayers, hovered: MapNode | undefined) {
  g.clear();
  const next = layers.next === undefined ? undefined : atlas.byId.get(layers.next);
  if (next) {
    const { x, y, radius } = next;
    g.circle(x, y, radius + 9).fill({ color: ink.gold, alpha: .15 });
    g.circle(x, y, radius + 5).stroke({ color: ink.pale, width: 1.8 });
    glyph(g, next, .62);
    g.fill(ink.pale);
  }
  if (hovered && hovered.passive.id !== layers.selected) {
    g.circle(hovered.x, hovered.y, hovered.radius + 6).stroke({ color: ink.major, width: 1.5 });
  }
  const selected = layers.selected === undefined ? undefined : atlas.byId.get(layers.selected);
  if (selected) {
    const { x, y, radius } = selected;
    const r = radius + 10;
    g.circle(x, y, r).stroke({ color: ink.violet, width: 1.45 });
    g.moveTo(x - r - 5, y).lineTo(x - r + 2, y)
      .moveTo(x + r - 2, y).lineTo(x + r + 5, y)
      .moveTo(x, y - r - 5).lineTo(x, y - r + 2)
      .moveTo(x, y + r - 2).lineTo(x, y + r + 5)
      .stroke({ color: ink.violet, width: 1.5 });
  }
}

export async function createMap(host: HTMLDivElement, atlas: Atlas, events: MapEvents, signal: AbortSignal): Promise<MapView | undefined> {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, stencil: true });
  if (!context) throw new Error('WebGL2 is unavailable');
  const app = new Application();
  await app.init({ canvas, context, preference: 'webgl', autoStart: false, backgroundAlpha: 0,
    resolution: Math.min(devicePixelRatio, 2), autoDensity: true });
  if (signal.aborted) {
    app.destroy({ removeView: true }, { children: true, context: true });
    return;
  }

  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Passive tree map. Arrow keys pan, plus and minus zoom, Home fits the tree. Use passive search to select a node by keyboard.');
  host.append(canvas);
  const world = app.stage.addChild(new Container());
  const terrain = world.addChild(new Graphics());
  const route = world.addChild(new Graphics());
  const progress = world.addChild(new Graphics());
  const preview = world.addChild(new Graphics());
  const markers = world.addChild(new Graphics());
  drawTerrain(terrain, atlas);
  drawRoute(route, atlas);
  app.stage.eventMode = 'none';

  let size = { x: 0, y: 0 };
  let minimum = .1;
  let camera: Camera = { x: 0, y: 0, zoom: 1.45 };
  let fitArea: Bounds | undefined;
  let frame = 0;
  let zoomLabel = 0;
  let layers: MapLayers = { allocated: new Set(), selected: undefined, next: undefined, preview: undefined };
  let hovered: MapNode | undefined;
  let lost = false;
  function render() {
    if (frame || lost) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      world.position.set(camera.x, camera.y);
      world.scale.set(camera.zoom);
      app.render();
      const label = Math.round(camera.zoom * 100);
      if (label !== zoomLabel) events.zoom(zoomLabel = label);
    });
  }
  function resize() {
    const next = { x: host.clientWidth, y: host.clientHeight };
    if (!next.x || !next.y || (next.x === size.x && next.y === size.y)) return;
    const center = worldPoint(camera, { x: size.x / 2, y: size.y / 2 });
    size = next;
    minimum = Math.min(.22, fitCamera(atlas.bounds, size).zoom);
    camera = fitArea ? fitCamera(fitArea, size) : centerCamera(center, size, Math.max(minimum, camera.zoom));
    app.renderer.resize(size.x, size.y);
    render();
  }
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);

  const local = (event: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  function highlight(node: MapNode | undefined) {
    if (node === hovered) return;
    hovered = node;
    canvas.title = node?.passive.name ?? '';
    canvas.style.cursor = node ? 'pointer' : '';
    drawMarkers(markers, atlas, layers, hovered);
    render();
  }
  function explore() {
    fitArea = undefined;
    events.explore();
  }
  function zoomAt(factor: number, point: Point) {
    camera = zoomCamera(camera, point, factor, minimum);
    render();
  }
  function fit(area: Bounds) {
    fitArea = area;
    camera = fitCamera(area, size);
    render();
  }
  function pan(dx: number, dy: number) {
    camera.x += dx;
    camera.y += dy;
    render();
  }

  const pointers = new Map<number, Point>();
  let dragStart: Point | undefined;
  let moved = false;
  function startDrag() {
    if (moved) return;
    moved = true;
    highlight(undefined);
    canvas.classList.add('atlas-tree-dragging');
    explore();
  }
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    const point = local(event);
    if (pointers.size === 0) { dragStart = point; moved = false; }
    pointers.set(event.pointerId, point);
    canvas.setPointerCapture(event.pointerId);
    if (pointers.size === 2) startDrag();
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    const point = local(event);
    const old = pointers.get(event.pointerId);
    if (!old) {
      if (!pointers.size) highlight(pickNode(atlas, worldPoint(camera, point), camera.zoom));
      return;
    }
    pointers.set(event.pointerId, point);
    if (pointers.size === 2) {
      for (const [id, other] of pointers) {
        if (id === event.pointerId) continue;
        const oldDistance = Math.hypot(other.x - old.x, other.y - old.y);
        if (oldDistance > 0) zoomAt(Math.hypot(other.x - point.x, other.y - point.y) / oldDistance,
          { x: (other.x + old.x) / 2, y: (other.y + old.y) / 2 });
        pan((point.x - old.x) / 2, (point.y - old.y) / 2);
      }
    } else if (moved) {
      pan(point.x - old.x, point.y - old.y);
    } else if (dragStart && Math.hypot(point.x - dragStart.x, point.y - dragStart.y) >= 4) {
      startDrag();
      pan(point.x - dragStart.x, point.y - dragStart.y);
    }
  }, { signal });
  function release(event: PointerEvent) {
    if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
    canvas.classList.remove('atlas-tree-dragging');
    if (event.type === 'pointerup' && !moved) {
      const node = pickNode(atlas, worldPoint(camera, local(event)), camera.zoom);
      if (node) events.pick(node.passive.id);
    }
  }
  canvas.addEventListener('pointerup', release, { signal });
  canvas.addEventListener('pointercancel', release, { signal });
  canvas.addEventListener('lostpointercapture', release, { signal });
  canvas.addEventListener('pointerleave', () => highlight(undefined), { signal });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    explore();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.y : 1);
    zoomAt(Math.exp(-Math.max(-250, Math.min(250, delta)) * .002), local(event));
  }, { passive: false, signal });
  canvas.addEventListener('keydown', event => {
    const step = event.shiftKey ? 150 : 52;
    switch (event.key) {
      case 'ArrowLeft': pan(step, 0); break;
      case 'ArrowRight': pan(-step, 0); break;
      case 'ArrowUp': pan(0, step); break;
      case 'ArrowDown': pan(0, -step); break;
      case '+': case '=': zoomAt(1.25, { x: size.x / 2, y: size.y / 2 }); break;
      case '-': zoomAt(.8, { x: size.x / 2, y: size.y / 2 }); break;
      case 'Home': explore(); fit(atlas.bounds); event.preventDefault(); return;
      default: return;
    }
    explore();
    event.preventDefault();
  }, { signal });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    cancelAnimationFrame(frame);
    frame = 0;
    events.status('The graphics context was lost. Waiting for the graphics driver to restore it.');
  }, { signal });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    events.status('');
    render();
  }, { signal });
  signal.addEventListener('abort', () => {
    resizeObserver.disconnect();
    cancelAnimationFrame(frame);
    app.destroy({ removeView: true }, { children: true, context: true });
  }, { once: true });

  return {
    focus(node) { fitArea = undefined; camera = centerCamera(node, size, Math.max(camera.zoom, 1.35)); render(); },
    fit,
    zoom(factor) { explore(); zoomAt(factor, { x: size.x / 2, y: size.y / 2 }); },
    setLayers(next) {
      if (next.allocated !== layers.allocated) drawProgress(progress, atlas, next.allocated);
      if (next.preview !== layers.preview) drawPreview(preview, atlas, next.preview);
      const changed = next.selected !== layers.selected || next.next !== layers.next;
      layers = next;
      if (changed) drawMarkers(markers, atlas, layers, hovered);
      render();
    },
  };
}
