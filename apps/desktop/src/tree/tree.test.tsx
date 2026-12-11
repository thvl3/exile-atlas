// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getConnector } from '../bridge';
import type { Guidance, Track, Workspace } from '../contract';
import { usePreferences } from '../shell/preferences';
import { createAtlas } from './model';
import type { Atlas, Camera } from './model';
import type { createMap, MapView } from './map';
import Tree from './index';

vi.mock('../bridge', () => ({ getConnector: vi.fn() }));
const maps: MapView[] = [];
vi.mock('./map', () => ({
  createMap(_host: HTMLElement, _atlas: Atlas, events: Parameters<typeof createMap>[2]) {
    let camera: Camera = { x: 0, y: 0, zoom: 1 };
    function move(position: Camera) {
      camera = position;
      events.camera(camera, { left: camera.x - 20, top: camera.y - 20, right: camera.x + 20, bottom: camera.y + 20 });
    }
    const map: MapView = {
      capture: () => camera,
      restore: move,
      center: point => move({ ...point, zoom: camera.zoom }),
      focus: node => move({ x: node.x, y: node.y, zoom: 1.45 }),
      fit: area => move({ x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2, zoom: .3 }),
      zoom: factor => move({ ...camera, zoom: camera.zoom * factor }),
      spark() {},
      setLayers() {},
    };
    maps.push(map);
    return Promise.resolve(map);
  },
}));

const regular: Track = { spent: 0, budget: 2, remaining: 2, completed: 0, total: 2,
  next: [2, 3], blocked: '', connector: [] };
const ascendancy: Track = { ...regular, budget: 0, remaining: 0, next: [12, 13],
  blocked: 'Confirm your first trial reward.' };

function guidance(regularPatch: Partial<Track> = {}, ascendancyPatch: Partial<Track> = {}): Guidance {
  return {
    action: 'Mark Spell Damage', targetId: 2, reason: 'Start on the spell branch.',
    prerequisite: '', destination: 'tree',
    regular: { ...regular, ...regularPatch }, ascendancy: { ...ascendancy, ...ascendancyPatch },
    migration: { stage: 0, retained: [], extra: [], missing: [], connectors: [], refunds: [] },
    gem: { action: '', target: '', reason: '', prerequisite: '', edit: null, swap: null, swapReason: '', changes: [] },
  };
}
function fixture(): Workspace {
  return {
    catalog: {
      version: '1.0.0', build: 'Test route', start: 1, route: [2, 3], stages: [], gems: [],
      nodes: [
        { id: 1, name: 'Sorceress', kind: 'start', x: 0, y: 0, links: [2], stats: [], allocatable: false },
        { id: 2, name: 'Spell Damage', kind: 'small', x: 0, y: 100, links: [1, 3, 4], stats: [], allocatable: true },
        { id: 3, name: 'Lightning Damage', kind: 'notable', x: 0, y: 200, links: [2], stats: [], allocatable: true },
        { id: 4, name: 'Attribute', kind: 'attribute', x: 100, y: 100, links: [2, 5], stats: [], allocatable: true },
        { id: 5, name: 'Off-route Keystone', kind: 'keystone', x: 200, y: 100, links: [4], stats: [], allocatable: true },
      ],
      ascendancy: {
        start: 11, route: [12, 13], nodes: [
          { id: 11, name: 'Stormweaver', kind: 'start', x: 0, y: 0, links: [12], stats: [], allocatable: false },
          { id: 12, name: 'Storm Magic', kind: 'small', x: 0, y: 100, links: [11, 13], stats: [], allocatable: true },
          { id: 13, name: 'Constant Gale', kind: 'notable', x: 0, y: 200, links: [12], stats: [], allocatable: true },
        ],
      },
    },
    progress: { revision: 0, name: 'Sorceress', level: 3, guideVersion: 2, allocated: [], stage: 0,
      checked: [], skills: [], guidance: guidance() },
    update: vi.fn(),
    busy: false,
  };
}

beforeEach(() => {
  localStorage.clear();
  maps.length = 0;
  usePreferences.setState({ treeKind: 'regular', treeFocus: null });
  vi.mocked(getConnector).mockReset();
});
afterEach(cleanup);

function search(tree: RenderResult, query: string) {
  const input = tree.getByRole('combobox', { name: 'Search passives' });
  fireEvent.change(input, { target: { value: query } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

it('keeps previews read-only and advances to the server recommendation only after a saved mark', () => {
  const workspace = fixture();
  const tree = render(<Tree {...workspace} />);
  const guide = within(tree.getByRole('region', { name: 'Guided route' }));
  const details = within(tree.getByRole('complementary', { name: 'Passive details' }));
  fireEvent.click(guide.getByRole('button', { name: 'Preview next route point' }));
  expect(details.getByRole('heading', { name: 'Lightning Damage' })).toBeTruthy();
  expect(guide.getByRole<HTMLButtonElement>('button', { name: 'Mark point' }).disabled).toBe(true);
  expect(workspace.update).not.toHaveBeenCalled();

  fireEvent.click(guide.getByRole('button', { name: 'Exit preview' }));
  fireEvent.click(guide.getByRole('button', { name: 'Mark point' }));
  expect(workspace.update).toHaveBeenCalledWith({ allocated: [2] });
  expect(details.getByRole('heading', { name: 'Spell Damage' })).toBeTruthy();

  tree.rerender(<Tree {...workspace} progress={{ ...workspace.progress, revision: 1, allocated: [2],
    guidance: guidance({ spent: 1, remaining: 1, completed: 1, next: [3] }) }} />);
  expect(details.getByRole('heading', { name: 'Lightning Damage' })).toBeTruthy();
  expect(guide.getByRole<HTMLButtonElement>('button', { name: 'Mark point' }).disabled).toBe(false);

  search(tree, 'spell');
  fireEvent.click(details.getByRole('button', { name: 'Refund passive' }));
  expect(workspace.update).toHaveBeenLastCalledWith({ allocated: [] });
});

it('restores the camera on Escape and keeps separate positions when switching trees', async () => {
  const workspace = fixture();
  const tree = render(<Tree {...workspace} />);
  await waitFor(() => expect(tree.getByRole('button', { name: 'Zoom in' }).hasAttribute('disabled')).toBe(false));
  fireEvent.click(tree.getByRole('button', { name: 'Zoom in' }));
  const regularCamera = maps[0].capture();
  fireEvent.click(tree.getByRole('button', { name: 'Preview next route point' }));
  fireEvent.click(tree.getByRole('button', { name: 'Zoom out' }));
  expect(maps[0].capture()).not.toEqual(regularCamera);
  fireEvent.keyDown(tree.getByRole('slider', { name: 'Preview route point' }), { key: 'Escape' });
  expect(maps[0].capture()).toEqual(regularCamera);

  fireEvent.click(tree.getByRole('button', { name: 'Ascendancy' }));
  await waitFor(() => expect(tree.getByRole('button', { name: 'Zoom out' }).hasAttribute('disabled')).toBe(false));
  fireEvent.click(tree.getByRole('button', { name: 'Zoom out' }));
  const ascendancyCamera = maps[1].capture();
  fireEvent.click(tree.getByRole('button', { name: 'Regular' }));
  await waitFor(() => expect(maps[2]?.capture()).toEqual(regularCamera));
  fireEvent.click(tree.getByRole('button', { name: 'Ascendancy' }));
  await waitFor(() => expect(maps[3]?.capture()).toEqual(ascendancyCamera));
  expect(workspace.update).not.toHaveBeenCalled();
});

it('gates Ascendancy marking on confirmed trial points and writes to the separate graph', () => {
  const workspace = fixture();
  const tree = render(<Tree {...workspace} />);
  fireEvent.click(tree.getByRole('button', { name: 'Ascendancy' }));
  const guide = within(tree.getByRole('region', { name: 'Guided route' }));
  expect(guide.getByText('Confirm your first trial reward.')).toBeTruthy();
  expect(guide.getByRole<HTMLButtonElement>('button', { name: 'Mark point' }).disabled).toBe(true);
  tree.rerender(<Tree {...workspace} progress={{ ...workspace.progress, trials: 1,
    guidance: guidance({}, { budget: 2, remaining: 2, blocked: '' }) }} />);
  fireEvent.click(guide.getByRole('button', { name: 'Mark point' }));
  expect(workspace.update).toHaveBeenCalledWith({ ascendancy: [12] });
});

it('opens and focuses the contextual passive without spending, even when the graph has to switch', async () => {
  const workspace = fixture();
  const tree = render(<Tree {...workspace} />);
  act(() => { usePreferences.getState().openGuidance('ascendancy', 13); });
  const details = within(tree.getByRole('complementary', { name: 'Passive details' }));
  expect(details.getByRole('heading', { name: 'Constant Gale' })).toBeTruthy();
  const { x, y } = createAtlas(workspace.catalog.ascendancy!).byId.get(13)!;
  await waitFor(() => expect(maps.at(-1)?.capture()).toMatchObject({ x, y }));
  expect(workspace.update).not.toHaveBeenCalled();
});

it('lets original-guide profiles inspect Stormweaver without applying the newer route', () => {
  const workspace = fixture();
  const tree = render(<Tree {...workspace} progress={{ ...workspace.progress, guideVersion: 1,
    guidance: guidance({}, { next: [], total: 0, blocked: 'The original guide has no Stormweaver route.' }) }} />);
  fireEvent.click(tree.getByRole('button', { name: 'Ascendancy' }));
  const guide = within(tree.getByRole('region', { name: 'Guided route' }));
  expect(guide.getByText('The original guide has no Stormweaver route.')).toBeTruthy();
  expect(guide.queryByRole('slider')).toBeNull();
  search(tree, '#13');
  expect(within(tree.getByRole('complementary', { name: 'Passive details' }))
    .getByRole('heading', { name: 'Constant Gale' })).toBeTruthy();
});

it('requires an explicit attribute when adding a node and supports corrections without spending a point', () => {
  const workspace = fixture();
  const progress = { ...workspace.progress, allocated: [2], guidance: guidance({ next: [3], remaining: 1 }) };
  const tree = render(<Tree {...workspace} progress={progress} />);
  const details = within(tree.getByRole('complementary', { name: 'Passive details' }));
  search(tree, '#4');
  expect(details.getByRole<HTMLButtonElement>('button', { name: 'Allocate passive' }).disabled).toBe(true);
  fireEvent.change(details.getByRole('combobox', { name: 'Attribute choice' }), { target: { value: 'Intelligence' } });
  fireEvent.click(details.getByRole('button', { name: 'Allocate passive' }));
  expect(workspace.update).toHaveBeenLastCalledWith({ allocated: [2, 4], choices: { '4': 'Intelligence' } });

  const saved = { ...progress, revision: 1, allocated: [2, 4], guidance: guidance({ next: [3], remaining: 0 }) };
  tree.rerender(<Tree {...workspace} progress={saved} />);
  expect(details.getByText(/Recorded attribute: unresolved/)).toBeTruthy();
  expect(details.getByRole<HTMLButtonElement>('button', { name: 'Record attribute' }).disabled).toBe(true);
  fireEvent.change(details.getByRole('combobox', { name: 'Attribute choice' }), { target: { value: 'Dexterity' } });
  fireEvent.click(details.getByRole('button', { name: 'Record attribute' }));
  expect(workspace.update).toHaveBeenLastCalledWith({ choices: { '4': 'Dexterity' } });

  tree.rerender(<Tree {...workspace} progress={{ ...saved, revision: 2, choices: { '4': 'Dexterity' } }} />);
  expect(details.getByText('Recorded attribute: Dexterity.')).toBeTruthy();
  fireEvent.change(details.getByRole('combobox', { name: 'Attribute choice' }), { target: { value: 'Strength' } });
  fireEvent.click(details.getByRole('button', { name: 'Record attribute' }));
  expect(workspace.update).toHaveBeenLastCalledWith({ choices: { '4': 'Strength' } });
});

it('previews a manual connector, blocks an unaffordable or incomplete choice, and confirms only the legal ordered edit', async () => {
  const workspace = fixture();
  vi.mocked(getConnector).mockResolvedValue([4, 5]);
  const saved = { ...workspace.progress, allocated: [2], guidance: guidance({ spent: 1, remaining: 1, next: [3] }) };
  const tree = render(<Tree {...workspace} progress={saved} />);
  const details = within(tree.getByRole('complementary', { name: 'Passive details' }));
  search(tree, '#5');
  fireEvent.click(details.getByRole('button', { name: 'Preview connection' }));
  const preview = within(await details.findByRole('region', { name: 'Connector preview' }));
  expect(preview.getByText('2 points including the target · 1 available')).toBeTruthy();
  expect(preview.getByRole<HTMLButtonElement>('button', { name: 'Confirm connector' }).disabled).toBe(true);
  fireEvent.click(preview.getByRole('button', { name: 'Cancel' }));
  expect(workspace.update).not.toHaveBeenCalled();

  tree.rerender(<Tree {...workspace} progress={{ ...saved, revision: 1,
    guidance: guidance({ spent: 1, remaining: 2, budget: 3, next: [3] }) }} />);
  fireEvent.click(details.getByRole('button', { name: 'Preview connection' }));
  const ready = within(await details.findByRole('region', { name: 'Connector preview' }));
  expect(ready.getByRole<HTMLButtonElement>('button', { name: 'Confirm connector' }).disabled).toBe(true);
  fireEvent.change(ready.getByRole('combobox', { name: 'Attribute for point #4' }), { target: { value: 'Dexterity' } });
  fireEvent.click(ready.getByRole('button', { name: 'Confirm connector' }));
  expect(workspace.update).toHaveBeenCalledExactlyOnceWith({ allocated: [2, 4, 5], choices: { '4': 'Dexterity' } });
});
