import { describe, expect, it } from 'vitest';
import type { Catalog, Passive } from '../contract';
import { canRefund, centerCamera, createAtlas, fitCamera, nodeState, pickNode,
  searchNodes, worldPoint, zoomCamera } from './model';

const passives: Passive[] = [
  { id: 10, name: 'Sorceress', kind: 'start', links: [20], x: 800, y: -400, stats: [], allocatable: false },
  { id: 20, name: 'Spark', kind: 'small', links: [10, 30, 40, 50], x: 800, y: -300, stats: [], allocatable: true },
  { id: 30, name: 'Spark Radius', kind: 'small', links: [20, 40], x: 900, y: -200, stats: [], allocatable: true },
  { id: 40, name: 'Arc Spark', kind: 'notable', links: [20, 30], x: 700, y: -200, stats: [], allocatable: true },
  { id: 50, name: 'Mastery', kind: 'mastery', links: [20], x: 880, y: -300, stats: [], allocatable: false },
];
const catalog: Catalog = {
  version: '1.0.0', build: 'Example', start: 10, nodes: [passives[3], passives[1], passives[4], passives[0], passives[2]],
  route: [20, 30, 40], stages: [], gems: [],
};
const atlas = createAtlas(catalog);

function mapNode(id: number) {
  return atlas.byId.get(id)!;
}

describe('passive atlas interactions', () => {
  it('ranks exact and prefix search matches, independent of tree order, and supports node IDs', () => {
    expect(searchNodes(atlas, '   SpArk ').map(node => node.passive.id)).toEqual([20, 30, 40]);
    expect(searchNodes(atlas, '#40').map(node => node.passive.id)).toEqual([40]);
    expect(searchNodes(atlas, '  ')).toEqual([]);
  });

  it('distinguishes origin, connected, locked and decorative passives as allocation changes', () => {
    const empty = new Set<number>();
    expect(nodeState(atlas, mapNode(10), empty)).toBe('origin');
    expect(nodeState(atlas, mapNode(20), empty)).toBe('available');
    expect(nodeState(atlas, mapNode(30), empty)).toBe('locked');
    expect(nodeState(atlas, mapNode(30), new Set([20]))).toBe('available');
    expect(nodeState(atlas, mapNode(50), new Set([20]))).toBe('unavailable');
  });

  it('does not offer a refund that severs the allocated path, but accepts alternate connections', () => {
    const allocated = [20, 30, 40];
    expect(canRefund(atlas, 20, allocated)).toBe(false);
    expect(canRefund(atlas, 30, allocated)).toBe(true);
    expect(canRefund(atlas, 10, allocated)).toBe(false);
  });

  it('blocks a refund when the alternate connection was allocated after the node it would support', () => {
    const branch = createAtlas({ ...catalog, nodes: catalog.nodes.map(node =>
      node.id === 10 ? { ...node, links: [20, 40] } :
      node.id === 40 ? { ...node, links: [...node.links, 10] } : node) });
    expect(canRefund(branch, 20, [20, 30, 40])).toBe(false);
    expect(canRefund(branch, 20, [20, 40, 30])).toBe(true);
  });

  it('keeps the same node under the cursor as the user zooms after panning', () => {
    const camera = { x: 234, y: -48, zoom: 1.2 };
    const node = mapNode(40);
    const cursor = { x: camera.x + node.x * camera.zoom, y: camera.y + node.y * camera.zoom };
    const zoomed = zoomCamera(camera, cursor, 1.8, .2);
    expect(pickNode(atlas, worldPoint(zoomed, cursor), zoomed.zoom)?.passive.id).toBe(40);
    const anchor = worldPoint(zoomed, cursor);
    expect(anchor.x).toBeCloseTo(node.x);
    expect(anchor.y).toBeCloseTo(node.y);
    expect(pickNode(atlas, { x: 300, y: 300 }, zoomed.zoom)).toBeUndefined();
  });

  it('fits all passives inside a narrow viewport and centers the selected point', () => {
    const size = { x: 145, y: 310 };
    const fit = fitCamera(atlas.bounds, size);
    for (const node of atlas.nodes) {
      expect(fit.x + node.x * fit.zoom).toBeGreaterThan(0);
      expect(fit.x + node.x * fit.zoom).toBeLessThan(size.x);
      expect(fit.y + node.y * fit.zoom).toBeGreaterThan(0);
      expect(fit.y + node.y * fit.zoom).toBeLessThan(size.y);
    }
    const selected = mapNode(30);
    const focused = centerCamera(selected, size, 2);
    const center = worldPoint(focused, { x: size.x / 2, y: size.y / 2 });
    expect(pickNode(atlas, center, focused.zoom)?.passive.id).toBe(30);
  });
});
