// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { linkPob, listPob, previewPob, refreshPob, unlinkPob } from '../pobBridge';
import type { PobReport, PobState, Workspace } from '../contract';
import { PobBridge } from '.';

const { readPob } = vi.hoisted(() => ({ readPob: vi.fn<() => Promise<PobState>>() }));
vi.mock('../pobBridge', () => ({
  usePob: (revision: number) => useQuery({ queryKey: ['pob-test', revision], queryFn: readPob, retry: false }),
  linkPob: vi.fn(), listPob: vi.fn(), previewPob: vi.fn(), refreshPob: vi.fn(), unlinkPob: vi.fn(),
}));

const first = { key: 'First.xml', savedAt: Date.UTC(2026, 0, 1), bytes: 1234 };
const second = { key: 'Second.xml', savedAt: Date.UTC(2026, 0, 2), bytes: 4321 };
const unlinked: PobState = { key: null, report: null, error: null };
const report: PobReport = {
  savedAt: first.savedAt, syncedAt: Date.UTC(2026, 0, 1, 0, 1), generation: 1, error: null,
  snapshot: {
    className: 'Sorceress', ascendancy: 'Stormweaver', level: 26, autoLevel: false, treeVersion: '0_4',
    nodes: [42, 87, 543], weaponNodes: [91], choices: { travelChoice: 'Intelligence' },
    items: [{ slot: 'Ring1', name: 'Rune Loop', base: 'Sapphire Ring', rarity: 'Rare', properties: ['Requires Level 12'], modifiers: ['+19% to Cold Resistance'] }],
    groups: [{ slot: 'Weapon 1', enabled: false, granted: true, gems: [
      { name: 'Spark', level: 3, quality: 0, enabled: true, support: false },
      { name: 'Arcane Tempo', level: null, quality: null, enabled: false, support: true },
    ] }],
    stats: { TotalDPS: 157.25 }, warnings: ['One accessory could not be read.'],
  },
  analysis: {
    target: 'Act Two · Arc route', conflicts: ['One exported passive is not in the Atlas tree.'],
    differences: [{ priority: 1, kind: 'skill', subject: 'Spark', current: 'Level 3', target: 'Level 5', reason: 'Raise the gem level before the next stage.', node: null }],
    advice: { action: 'Check skill levels in PoB', reason: 'A skill falls behind the target.', prerequisite: 'Check the required level.', node: null },
    regular: [42], ascendancy: [87], unknown: [543],
  },
};
const linked: PobState = { key: first.key, report, error: null };

function openBridge() {
  const client = new QueryClient();
  const workspace: Workspace = {
    progress: { revision: 4, name: 'Manual ranger', level: 18, allocated: [], stage: 0, checked: [], skills: [] },
    catalog: {
      version: '0.4.0', build: 'Arc route', start: 1, route: [], stages: [], gems: [],
      nodes: [
        { id: 42, name: 'Lightning Flow', kind: 'notable', stats: [], x: 0, y: 0, links: [], allocatable: true },
        { id: 543, name: 'Unrelated Atlas node', kind: 'normal', stats: [], x: 1, y: 2, links: [], allocatable: true },
      ],
      ascendancy: { start: 85, route: [], nodes: [{ id: 87, name: 'Constant Gale', kind: 'notable', stats: [], x: 0, y: 0, links: [], allocatable: true }] },
    },
    update: vi.fn(), busy: false,
  };
  render(<QueryClientProvider client={client}><PobBridge {...workspace} /></QueryClientProvider>);
  return { client, update: workspace.update };
}

beforeEach(() => {
  vi.resetAllMocks();
  readPob.mockResolvedValue(unlinked);
  vi.mocked(listPob).mockResolvedValue([first, second]);
  vi.mocked(previewPob).mockResolvedValue({ ...report, syncedAt: 0, generation: 0 });
});
afterEach(cleanup);

it('discloses MCP access before linking and requires another preview when switching saves', async () => {
  const { update } = openBridge();
  const discovery = within(screen.getByRole('region', { name: 'PoB save discovery' }));
  const select = discovery.getByRole('combobox', { name: 'PoB save file' });
  const previewButton = discovery.getByRole('button', { name: 'Preview save' });
  expect(discovery.getByText('Passive Tree and Jewels')).toBeTruthy();
  expect(discovery.getByText('Items and Skills')).toBeTruthy();
  expect(await screen.findByText('Not linked')).toBeTruthy();
  await discovery.findByRole('option', { name: first.key });

  fireEvent.change(select, { target: { value: first.key } });
  fireEvent.click(previewButton);
  const preview = within(await discovery.findByRole('region', { name: 'Save preview' }));
  expect(preview.getByText('Sorceress · Stormweaver')).toBeTruthy();
  expect(preview.getByText(/configured MCP clients read snapshots/).textContent).toMatch(/never overwrites your manual Atlas profile/);
  expect(linkPob).not.toHaveBeenCalled();

  fireEvent.change(select, { target: { value: second.key } });
  expect(discovery.queryByRole('button', { name: 'Link save' })).toBeNull();
  vi.mocked(linkPob).mockImplementation(async () => { readPob.mockResolvedValue({ ...linked, key: second.key }); });
  fireEvent.click(previewButton);
  fireEvent.click(await discovery.findByRole('button', { name: 'Link save' }));
  const source = within(screen.getByRole('region', { name: 'PoB source' }));
  expect(await source.findByText(second.key)).toBeTruthy();
  expect(await source.findByText('Linked · watching save')).toBeTruthy();
  expect(linkPob).toHaveBeenCalledExactlyOnceWith(second.key, expect.objectContaining({ snapshot: report.snapshot }));
  expect(update).not.toHaveBeenCalled();
});

it('offers rescanning after discovery failure and will not link a save whose preview fails', async () => {
  vi.mocked(listPob).mockRejectedValueOnce('PoB Builds folder is unavailable.');
  vi.mocked(previewPob).mockRejectedValueOnce('Invalid PoB save.');
  openBridge();
  const discovery = within(screen.getByRole('region', { name: 'PoB save discovery' }));
  expect((await discovery.findByRole('alert')).textContent).toBe('PoB Builds folder is unavailable.');
  fireEvent.click(discovery.getByRole('button', { name: 'Scan for saves' }));
  await discovery.findByRole('option', { name: first.key });
  fireEvent.change(discovery.getByRole('combobox'), { target: { value: first.key } });
  fireEvent.click(discovery.getByRole('button', { name: 'Preview save' }));
  expect((await discovery.findByRole('alert')).textContent).toBe('Invalid PoB save.');
  expect(discovery.queryByRole('button', { name: 'Link save' })).toBeNull();
  expect(linkPob).not.toHaveBeenCalled();
});

it('keeps last good details visible during a watcher error, recovers after sync, and removes the source on unlink', async () => {
  readPob.mockResolvedValue(linked);
  const { client, update } = openBridge();
  const source = within(screen.getByRole('region', { name: 'PoB source' }));
  expect(await source.findByText('Linked · watching save')).toBeTruthy();
  readPob.mockResolvedValue({ ...linked, report: { ...report, error: 'The save could not be read.' } });
  await act(async () => { await client.invalidateQueries({ queryKey: ['pob-test'] }); });
  expect(await source.findByText('Stale snapshot')).toBeTruthy();
  expect(source.getByRole('alert').textContent).toBe('Showing the last readable snapshot. The save could not be read.');
  expect(source.getByText('Level 26')).toBeTruthy();
  expect(source.getByText('Last successful sync').nextElementSibling?.firstElementChild?.getAttribute('datetime')).toBe(new Date(report.syncedAt).toISOString());

  const changed: PobReport = { ...report, snapshot: { ...report.snapshot, level: 27 } };
  vi.mocked(refreshPob).mockImplementation(async () => { readPob.mockResolvedValue({ ...linked, report: changed }); });
  fireEvent.click(source.getByRole('button', { name: 'Sync now' }));
  expect(await source.findByText('Level 27')).toBeTruthy();
  expect(source.queryByRole('alert')).toBeNull();
  await waitFor(() => expect((source.getByRole('button', { name: 'Unlink save' }) as HTMLButtonElement).disabled).toBe(false));
  vi.mocked(unlinkPob).mockImplementation(async () => { readPob.mockResolvedValue(unlinked); });
  fireEvent.click(source.getByRole('button', { name: 'Unlink save' }));
  expect(await source.findByText('Not linked')).toBeTruthy();
  expect(source.queryByRole('region', { name: 'Latest saved snapshot' })).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it('shows comparison evidence, classifies passives without naming unknown IDs, and labels PoB stats as unverified', async () => {
  readPob.mockResolvedValue(linked);
  openBridge();
  const snapshot = within(await screen.findByRole('region', { name: 'Latest saved snapshot' }));
  expect(snapshot.getByText('One accessory could not be read.')).toBeTruthy();
  expect(snapshot.getByText('One exported passive is not in the Atlas tree.')).toBeTruthy();
  expect(snapshot.getByText('Check skill levels in PoB')).toBeTruthy();

  fireEvent.click(snapshot.getByText(/Target discrepancies/, { selector: 'summary' }));
  expect(snapshot.getByText('Act Two · Arc route')).toBeTruthy();
  expect(snapshot.getByText('PoB save').nextElementSibling?.textContent).toBe('Level 3');
  expect(snapshot.getByText('Atlas target').nextElementSibling?.textContent).toBe('Level 5');
  fireEvent.click(snapshot.getByText(/Equipped gear/, { selector: 'summary' }));
  expect(snapshot.getByText('+19% to Cold Resistance')).toBeTruthy();
  fireEvent.click(snapshot.getByText(/Skills & supports/, { selector: 'summary' }));
  expect(snapshot.getByText('Disabled · Granted by item')).toBeTruthy();
  expect(snapshot.getByText('Support · Disabled')).toBeTruthy();
  fireEvent.click(snapshot.getByText(/^Passives/, { selector: 'summary' }));
  expect(await snapshot.findByText('Lightning Flow')).toBeTruthy();
  expect(snapshot.getByText('Constant Gale')).toBeTruthy();
  expect(within(snapshot.getByRole('heading', { name: 'Unclassified 1' }).parentElement!).getByText('#543')).toBeTruthy();
  expect(snapshot.queryByText('Unrelated Atlas node')).toBeNull();
  expect(snapshot.getByText('#91')).toBeTruthy();
  expect(snapshot.getByText('Intelligence')).toBeTruthy();
  fireEvent.click(snapshot.getByText(/PoB-sourced stats/, { selector: 'summary' }));
  expect(snapshot.getByText('Total DPS').nextElementSibling?.textContent).toBe(new Intl.NumberFormat().format(157.25));
  expect(snapshot.getByText(/did not calculate or verify/)).toBeTruthy();
});
