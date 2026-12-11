import { Application, Container, Graphics, Sprite } from 'pixi.js';
import 'pixi.js/unsafe-eval';
import { createMedallions } from './medallions';
import { centerCamera, fitCamera, pickNode, worldPoint, zoomCamera } from './model';
import type { Atlas, Bounds, Camera, MapEdge, MapNode, Point } from './model';

const ink = {
  edge: 0x617a92, silver: 0x93adc4, dim: 0x7a6886, brass: 0xa47b4b,
  gold: 0xe4b574, pale: 0xffe0a3, ice: 0xc5f8ff, blue: 0x80c8fb, violet: 0xc8a7ff,
};
const SECTOR = 256;
const OVERVIEW_ZOOM = .66;

export interface MapLayers {
  allocated: ReadonlySet<number>;
  selected: number | undefined;
  next: number | undefined;
  preview: number | undefined;
  blocked: boolean;
  canSpend: boolean;
  reduceMotion: boolean;
  connector?: readonly number[];
}

interface MapEvents {
  pick: (id: number) => boolean;
  explore: () => void;
  zoom: (zoom: number) => void;
  status: (message: string) => void;
  camera: (position: Camera, viewport: Bounds) => void;
}

export interface MapView {
  capture: () => Camera;
  restore: (position: Camera) => void;
  center: (point: Point) => void;
  focus: (node: MapNode) => void;
  fit: (area: Bounds) => void;
  zoom: (factor: number) => void;
  spark: (node: MapNode) => void;
  setLayers: (layers: MapLayers) => void;
}

function paths(g: Graphics, edges: readonly MapEdge[], color: number, width: number, alpha = 1) {
  for (const { a, b } of edges) g.moveTo(a.x, a.y).lineTo(b.x, b.y);
  g.stroke({ color, width, alpha });
}

function diamond(g: Graphics, x: number, y: number, r: number) {
  g.poly([x, y - r, x + r, y, x, y + r, x - r, y]);
}

function drawMeridians(g: Graphics, atlas: Atlas) {
  const origin = atlas.byId.get(atlas.start);
  if (!origin) return;
  const { x, y } = origin;
  const span = Math.max(atlas.bounds.right - atlas.bounds.left, atlas.bounds.bottom - atlas.bounds.top);
  const radius = Math.min(900, Math.max(104, span * .4));

  g.circle(x, y, radius).circle(x, y, radius - 8)
    .circle(x, y, radius * .72).stroke({ color: ink.brass, alpha: .27, width: 1.1 });
  g.circle(x, y, 43).circle(x, y, 53).stroke({ color: ink.gold, alpha: .44, width: .9 });
  g.moveTo(x - radius, y).lineTo(x + radius, y).moveTo(x, y - radius).lineTo(x, y + radius)
    .stroke({ color: ink.brass, alpha: .25, width: .9 });

  for (let i = 0; i < 72; i++) {
    const a = Math.PI * i / 36, dx = Math.cos(a), dy = Math.sin(a);
    const inner = radius - (i % 6 === 0 ? 15 : 4);
    g.moveTo(x + dx * inner, y + dy * inner).lineTo(x + dx * radius, y + dy * radius);
  }
  g.stroke({ color: ink.brass, alpha: .6, width: .9 });

  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, dx = Math.cos(a), dy = Math.sin(a);
    const tip = i % 2 === 0 ? 61 : 37;
    g.poly([x + dx * 27, y + dy * 27, x + dx * 35 - dy * 3, y + dy * 35 + dx * 3,
      x + dx * tip, y + dy * tip, x + dx * 35 + dy * 3, y + dy * 35 - dx * 3]);
  }
  g.stroke({ color: ink.gold, alpha: .58, width: 1 });
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) diamond(g, x + dx * radius, y + dy * radius, 5);
  g.fill({ color: ink.gold, alpha: .6 });
}

function drawTerrain(g: Graphics, atlas: Atlas) {
  paths(g, atlas.edges, ink.edge, 3.5, .12);
  paths(g, atlas.edges, ink.edge, 1.35, .59);
}

function drawOverview(g: Graphics, atlas: Atlas) {
  for (const { x, y, radius, passive } of atlas.nodes) {
    if (passive.id === atlas.start || atlas.route.has(passive.id) || !passive.allocatable) continue;
    if (radius >= 7) diamond(g, x, y, radius * .57);
    else g.circle(x, y, radius * .72);
  }
  g.fill({ color: ink.silver, alpha: .66 });
  for (const { x, y, radius, passive } of atlas.nodes) {
    if (passive.id !== atlas.start && !passive.allocatable) diamond(g, x, y, radius * .64);
  }
  g.stroke({ color: ink.dim, width: 1.8 });
}

function drawRoute(g: Graphics, atlas: Atlas) {
  paths(g, atlas.routeEdges, ink.brass, 15, .08);
  paths(g, atlas.routeEdges, ink.gold, 6.6, .18);
  paths(g, atlas.routeEdges, ink.gold, 1.85, .85);
}

function drawProgress(g: Graphics, atlas: Atlas, { allocated, canSpend }: MapLayers) {
  g.clear();
  const edges: MapEdge[] = [];
  const available = new Set<MapNode>();
  function lightFrom(id: number) {
    const node = atlas.byId.get(id)!;
    for (const neighbor of node.passive.links) {
      const other = atlas.byId.get(neighbor);
      if (!other) continue;
      if (neighbor === atlas.start || allocated.has(neighbor)) {
        if (neighbor > id) edges.push({ a: node, b: other });
      } else if (canSpend && other.passive.allocatable) available.add(other);
    }
  }
  lightFrom(atlas.start);
  for (const id of allocated) lightFrom(id);
  paths(g, edges, ink.blue, 17, .11);
  paths(g, edges, ink.blue, 7, .3);
  paths(g, edges, ink.ice, 2.25);
  for (const { x, y, radius } of available) g.circle(x, y, radius + 4);
  g.stroke({ color: ink.blue, alpha: .82, width: 1.4 });
}

function drawPreview(g: Graphics, atlas: Atlas, index: number | undefined) {
  g.clear();
  if (index === undefined) return;
  const included = (id: number) => id === atlas.start || (atlas.route.get(id) ?? Infinity) <= index;
  const edges = atlas.routeEdges.filter(({ a, b }) => included(a.passive.id) && included(b.passive.id));
  paths(g, edges, ink.violet, 11, .17);
  paths(g, edges, ink.violet, 3.1, .83);
  for (const { x, y, radius, passive } of atlas.routeNodes) {
    if (included(passive.id)) g.circle(x, y, radius + 3.5);
  }
  g.stroke({ color: ink.violet, alpha: .86, width: 1.35 });
}

function drawConnector(g: Graphics, atlas: Atlas, path: readonly number[] | undefined, allocated: ReadonlySet<number>) {
  g.clear();
  if (!path) return;
  let previous: MapNode | undefined;
  for (const id of path) {
    const node = atlas.byId.get(id)!;
    if (!previous) {
      const anchor = node.passive.links.find(link => link === atlas.start || allocated.has(link));
      if (anchor !== undefined) previous = atlas.byId.get(anchor);
    }
    if (previous) g.moveTo(previous.x, previous.y).lineTo(node.x, node.y);
    previous = node;
  }
  g.stroke({ color: ink.violet, width: 3, cap: 'round' });
  for (const id of path) {
    const node = atlas.byId.get(id)!;
    g.rect(node.x - node.radius - 2, node.y - node.radius - 2, (node.radius + 2) * 2, (node.radius + 2) * 2);
  }
  g.stroke({ color: ink.violet, width: 1.35 });
}

function drawMarkers(g: Graphics, atlas: Atlas, layers: MapLayers, hovered: MapNode | undefined) {
  g.clear();
  const next = layers.next === undefined ? undefined : atlas.byId.get(layers.next);
  if (next) {
    const { x, y, radius } = next;
    const r = radius + 6.5;
    g.circle(x, y, r).stroke({ color: ink.pale, width: 1.35 });
    diamond(g, x, y - r - 4, 2.9);
    g.fill(ink.pale);
    if (layers.blocked) {
      g.circle(x, y, radius * .78).fill(0x261d17);
      const cross = radius * .55;
      g.moveTo(x - cross, y - cross).lineTo(x + cross, y + cross)
        .moveTo(x - cross, y + cross).lineTo(x + cross, y - cross)
        .stroke({ color: ink.pale, width: 1.8, cap: 'round' });
    }
  }
  if (hovered && hovered.passive.id !== layers.selected) {
    g.circle(hovered.x, hovered.y, hovered.radius + 6).stroke({ color: ink.ice, width: 1.3 });
  }
  const selected = layers.selected === undefined ? undefined : atlas.byId.get(layers.selected);
  if (selected) {
    const { x, y, radius } = selected;
    const r = radius + 11.5;
    for (let i = 0; i < 4; i++) {
      const angle = (i + .5) * Math.PI / 2;
      g.arc(x, y, r, angle - .32, angle + .32).stroke({ color: ink.violet, width: 1.4 });
    }
    diamond(g, x - r, y, 1.65);
    diamond(g, x + r, y, 1.65);
    diamond(g, x, y - r, 1.65);
    diamond(g, x, y + r, 1.65);
    g.fill(ink.violet);
  }
}

type Discharge = { node: MapNode; started: number; allocated: boolean };

function forks(g: Graphics, x: number, y: number, inner: number, length: number, phase: number) {
  for (let i = 0; i < 3; i++) {
    const angle = phase + i * 2.1, dx = Math.cos(angle), dy = Math.sin(angle);
    const reach = length * (1 - i * .16);
    const baseX = x + dx * inner, baseY = y + dy * inner;
    const jointX = baseX + reach * (.38 * dx - .14 * dy);
    const jointY = baseY + reach * (.38 * dy + .14 * dx);
    g.moveTo(baseX, baseY).lineTo(jointX, jointY)
      .lineTo(baseX + reach * (.63 * dx + .11 * dy), baseY + reach * (.63 * dy - .11 * dx))
      .lineTo(baseX + reach * dx, baseY + reach * dy)
      .moveTo(jointX, jointY)
      .lineTo(baseX + reach * (.58 * dx - .27 * dy), baseY + reach * (.58 * dy + .27 * dx));
  }
}

function drawDischarges(g: Graphics, discharges: Discharge[], now: number, zoom: number) {
  g.clear();
  let live = 0;
  for (const discharge of discharges) {
    const { node: { x, y, radius, passive }, started, allocated } = discharge;
    const life = Math.max(0, now - started) / (allocated ? 390 : 265);
    if (life >= 1) continue;
    discharges[live++] = discharge;
    const tail = 1 - life, spread = 1 - tail * tail;
    const size = 1 / zoom;
    const inner = radius + (3 + spread * 8) * size;
    const reach = (allocated ? 27 : 19) * (.42 + spread * .58) * size;
    const phase = passive.id * 2.39996 % (2 * Math.PI);
    const halo = allocated ? ink.blue : ink.violet;
    g.circle(x, y, inner + reach * .65)
      .stroke({ color: halo, width: size, alpha: .46 * tail * tail });
    forks(g, x, y, inner, reach, phase);
    g.stroke({ color: halo, width: 4 * size, alpha: .3 * tail, cap: 'round', join: 'round' });
    forks(g, x, y, inner, reach, phase);
    g.stroke({ color: ink.ice, width: 1.15 * size, alpha: .91 * tail * tail, cap: 'round', join: 'round' });
  }
  discharges.length = live;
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
  canvas.setAttribute('aria-label', 'Passive tree map. Arrows pan, plus and minus zoom, Home fits the tree, and Enter inspects a passive at the center. Search also selects a passive.');
  host.append(canvas);
  const world = app.stage.addChild(new Container());
  drawMeridians(world.addChild(new Graphics()), atlas);
  drawTerrain(world.addChild(new Graphics()), atlas);
  drawRoute(world.addChild(new Graphics()), atlas);
  const progress = world.addChild(new Graphics());
  const preview = world.addChild(new Graphics());
  const connector = world.addChild(new Graphics());
  const overview = world.addChild(new Graphics());
  drawOverview(overview, atlas);

  const stamps = createMedallions(atlas.nodes);
  const detail = world.addChild(new Container());
  const sectors = new Map<string, { left: number; top: number; group: Container }>();
  const recommended = world.addChild(new Container());
  const marked = world.addChild(new Container());
  const spent = new Map<number, Sprite>();
  for (const node of atlas.nodes) {
    const { id, allocatable } = node.passive;
    if (id === atlas.start) {
      marked.addChild(stamps.sprite(node, 'origin'));
    } else if (atlas.route.has(id)) {
      recommended.addChild(stamps.sprite(node, 'route'));
    } else {
      const left = Math.floor(node.x / SECTOR) * SECTOR;
      const top = Math.floor(node.y / SECTOR) * SECTOR;
      const key = `${left}:${top}`;
      let sector = sectors.get(key);
      if (!sector) {
        sector = { left, top, group: detail.addChild(new Container()) };
        sectors.set(key, sector);
      }
      sector.group.addChild(stamps.sprite(node, allocatable ? 'terrain' : 'unavailable'));
    }
  }
  const goal = world.addChild(new Container());
  let goalStamp: Sprite | undefined;
  const markers = world.addChild(new Graphics());
  const charge = world.addChild(new Graphics());
  const discharges: Discharge[] = [];
  const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  app.stage.eventMode = 'none';

  let size = { x: 0, y: 0 };
  let minimum = .1;
  let camera: Camera = { x: 0, y: 0, zoom: 1.45 };
  let fitArea: Bounds | undefined;
  let frame = 0;
  let zoomLabel = 0;
  let layers: MapLayers = { allocated: new Set(), selected: undefined, next: undefined, preview: undefined,
    blocked: false, canSpend: false, reduceMotion: true };
  let hasLayers = false;
  let renderedX = 0, renderedY = 0, renderedZoom = 0;
  let viewportWidth = 0, viewportHeight = 0;
  let hovered: MapNode | undefined;
  let lost = false;
  function capture(): Camera {
    const { x, y } = worldPoint(camera, { x: size.x / 2, y: size.y / 2 });
    return { x, y, zoom: camera.zoom };
  }
  function render() {
    if (frame || lost) return;
    frame = requestAnimationFrame(now => {
      frame = 0;
      const { x, y, zoom } = camera;
      const moved = x !== renderedX || y !== renderedY || zoom !== renderedZoom ||
        viewportWidth !== size.x || viewportHeight !== size.y;
      if (moved) {
        renderedX = x;
        renderedY = y;
        renderedZoom = zoom;
        viewportWidth = size.x;
        viewportHeight = size.y;
        world.position.set(x, y);
        world.scale.set(zoom);
        const left = -x / zoom, top = -y / zoom;
        const right = left + size.x / zoom, bottom = top + size.y / zoom;
        overview.visible = zoom < OVERVIEW_ZOOM;
        detail.visible = !overview.visible;
        if (detail.visible) {
          // Only submit detailed stamps in visible sectors. Padding preserves their outer halos.
          for (const sector of sectors.values()) {
            sector.group.visible = sector.left <= right + 34 && sector.top <= bottom + 34 &&
              sector.left + SECTOR >= left - 34 && sector.top + SECTOR >= top - 34;
          }
        }
        const label = Math.round(zoom * 100);
        if (label !== zoomLabel) events.zoom(zoomLabel = label);
        events.camera(capture(), { left, top, right, bottom });
      }
      if (discharges.length) {
        if (systemMotion.matches) clearDischarges();
        else drawDischarges(charge, discharges, now, camera.zoom);
      }
      app.render();
      if (discharges.length) render();
    });
  }
  function clearDischarges() {
    if (!discharges.length) return;
    discharges.length = 0;
    charge.clear();
  }
  function spark(node: MapNode, allocated = false) {
    if (lost || layers.reduceMotion || systemMotion.matches) return;
    const { x, y, zoom } = camera;
    const screenX = x + node.x * zoom, screenY = y + node.y * zoom;
    const reach = node.radius * zoom + 40;
    if (screenX < -reach || screenX > size.x + reach || screenY < -reach || screenY > size.y + reach) return;
    const discharge = { node, allocated, started: performance.now() };
    const previous = discharges.findIndex(active => active.node === node);
    if (previous < 0) discharges.push(discharge);
    else discharges[previous] = discharge;
    render();
  }
  systemMotion.addEventListener('change', event => {
    if (!event.matches || !discharges.length) return;
    clearDischarges();
    render();
  }, { signal });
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
      if (node && events.pick(node.passive.id)) spark(node);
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
      case 'Enter': {
        const node = pickNode(atlas, capture(), camera.zoom);
        if (node && events.pick(node.passive.id) && !event.repeat) spark(node);
        event.preventDefault();
        return;
      }
      default: return;
    }
    explore();
    event.preventDefault();
  }, { signal });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    clearDischarges();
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
    stamps.destroy();
  }, { once: true });

  return {
    capture,
    restore(position) {
      fitArea = undefined;
      camera = centerCamera(position, size, Math.max(minimum, position.zoom));
      render();
    },
    center(point) { explore(); camera = centerCamera(point, size, camera.zoom); render(); },
    // All navigation is immediate, including preview and minimap jumps.
    focus(node) { fitArea = undefined; camera = centerCamera(node, size, Math.max(camera.zoom, 1.35)); render(); },
    fit,
    zoom(factor) { explore(); zoomAt(factor, { x: size.x / 2, y: size.y / 2 }); },
    spark,
    setLayers(next) {
      const allocationsChanged = next.allocated !== layers.allocated;
      const progressChanged = allocationsChanged || next.canSpend !== layers.canSpend;
      const previewChanged = next.preview !== layers.preview;
      const connectorChanged = next.connector !== layers.connector || (next.connector !== undefined && allocationsChanged);
      const goalChanged = next.next !== layers.next;
      const markersChanged = goalChanged || next.selected !== layers.selected || next.blocked !== layers.blocked;
      const stopped = next.reduceMotion && discharges.length > 0;
      layers = next;
      if (stopped) clearDischarges();
      if (progressChanged) drawProgress(progress, atlas, next);
      if (allocationsChanged) {
        for (const [id, sprite] of spent) {
          if (next.allocated.has(id)) continue;
          spent.delete(id);
          sprite.destroy();
        }
        for (const id of next.allocated) {
          if (spent.has(id)) continue;
          const node = atlas.byId.get(id)!;
          spent.set(id, marked.addChild(stamps.sprite(node, 'allocated')));
          if (hasLayers) spark(node, true);
        }
      }
      if (goalChanged) {
        const node = next.next === undefined ? undefined : atlas.byId.get(next.next);
        goal.visible = !!node;
        if (node) {
          goalStamp = stamps.sprite(node, 'next', goalStamp);
          if (!goalStamp.parent) goal.addChild(goalStamp);
        }
      }
      if (previewChanged) drawPreview(preview, atlas, next.preview);
      if (connectorChanged) drawConnector(connector, atlas, next.connector, next.allocated);
      hasLayers = true;
      if (markersChanged) drawMarkers(markers, atlas, layers, hovered);
      if (progressChanged || previewChanged || connectorChanged || markersChanged || stopped) render();
    },
  };
}
