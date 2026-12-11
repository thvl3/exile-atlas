// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dismissProposal, getReview, previewBuild, previewItem } from '../bridge';
import type { Build, Catalog, Item, Pending, Progress, Review, Workspace } from '../contract';
import { usePreferences } from '../shell/preferences';
import { Insights } from '.';

vi.mock('../bridge', () => ({ getReview: vi.fn(), previewBuild: vi.fn(), previewItem: vi.fn(), dismissProposal: vi.fn() }));

const progress: Progress = { revision: 4, name: 'Sable', level: 25, allocated: [], stage: 0, checked: [], skills: [] };
const catalog: Catalog = {
  version: '0.4.0', build: 'Arc route', start: 1, nodes: [], route: [], stages: [], gems: [],
  ascendancy: { start: 41, route: [42], nodes: [{ id: 42, name: 'Constant Gale', x: 0, y: 0, kind: 'notable', links: [], allocatable: true, stats: [] }] },
};
const build: Build = {
  name: 'Stormglass', author: 'Sable', description: 'Compare this at level 25.', ascendancy: 'Stormweaver', warnings: [],
  passives: [{ id: 'node-42', name: 'Constant Gale', node: 42, from: 25, to: 40, weaponSet: 2, note: 'After the trial' }],
  skills: [], slots: [],
};
const copied: Item = {
  name: 'Rune Loop', base: 'Sapphire Ring', rarity: 'Rare', itemClass: 'Rings',
  properties: [], requirements: ['Level 12'], modifiers: ['+19% to Cold Resistance'], flags: [], slots: ['Ring1', 'Ring2'],
};
const saved: Item = { ...copied, name: 'Ice Knot', modifiers: ['+8% to Cold Resistance'] };
const pending: Pending = {
  id: 'proposal-1', preview: { revision: 4, changes: [
    { label: 'Character level', before: '25', after: '26' },
    { label: 'Skills', before: 'Spark', after: 'Spark\nArc' },
  ] },
};
const guide: Review = {
  revision: 4, comparison: { name: 'Act Two · Arc route', source: 'guide', build: null, items: {}, differences: [], warnings: [] }, pending: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getReview).mockResolvedValue(guide);
});
afterEach(() => {
  cleanup();
  usePreferences.getState().go('overview');
  usePreferences.getState().setTreeKind('regular');
  usePreferences.persist.clearStorage();
});

function openReview(props: Partial<Workspace> = {}) {
  const client = new QueryClient();
  const update = vi.fn();
  const approve = vi.fn();
  const init = { catalog, progress, busy: false, update, approve, ...props };
  const { rerender } = render(<QueryClientProvider client={client}><Insights {...init} /></QueryClientProvider>);
  return { update, approve, show: (next: Partial<Workspace>) => rerender(<QueryClientProvider client={client}><Insights {...init} {...next} /></QueryClientProvider>) };
}

it('checks the file size, previews a local build without editing progress, then sets and clears only the comparison target', async () => {
  const { update, show } = openReview();
  const input = screen.getByLabelText('Open .build file');
  const large = new File(['a'.repeat(262145)], 'oversize.build');
  const readLarge = vi.fn();
  Object.defineProperty(large, 'text', { value: readLarge });
  fireEvent.change(input, { target: { files: [large] } });
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'This import exceeds the 256 KiB limit.');
  expect(readLarge).not.toHaveBeenCalled();
  expect(previewBuild).not.toHaveBeenCalled();

  const raw = 'native build content';
  const file = new File([raw], 'stormglass.build');
  Object.defineProperty(file, 'text', { value: async () => raw });
  vi.mocked(previewBuild).mockResolvedValue(build);
  fireEvent.change(input, { target: { files: [file] } });
  const target = within(screen.getByRole('region', { name: 'Comparison target' }));
  await target.findByRole('heading', { name: 'Stormglass' });
  expect(screen.getByRole('heading', { name: guide.comparison.name })).toBeTruthy();
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(target.getByText('Passives', { exact: false, selector: 'summary' }));
  expect(target.getByText('Constant Gale')).toBeTruthy();
  expect(target.getByText('Levels 25–40')).toBeTruthy();
  expect(target.getByText('Weapon set 2')).toBeTruthy();
  fireEvent.click(target.getByRole('button', { name: 'Set comparison target' }));
  expect(update).toHaveBeenCalledExactlyOnceWith({ target: raw });

  vi.mocked(getReview).mockResolvedValue({ revision: 5, comparison: { ...guide.comparison, name: build.name, source: 'native', build }, pending: null });
  show({ progress: { ...progress, revision: 5, target: raw } });
  expect(await within(screen.getByRole('region', { name: 'Comparison report' })).findByRole('heading', { name: 'Stormglass' })).toBeTruthy();
  expect(target.getByRole<HTMLInputElement>('textbox', { name: 'Paste .build content' }).value).toBe('');
  fireEvent.click(target.getByRole('button', { name: 'Clear comparison target' }));
  expect(update).toHaveBeenLastCalledWith({ target: null });
});

it('bounds a pasted build by UTF-8 size and does not allow saving an outdated preview after a paste changes', async () => {
  const { update } = openReview();
  const paste = screen.getByRole('textbox', { name: 'Paste .build content' });
  const preview = screen.getByRole('button', { name: 'Preview build' });
  fireEvent.change(paste, { target: { value: 'é'.repeat(131073) } });
  fireEvent.click(preview);
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'This import exceeds the 256 KiB limit.');
  expect(previewBuild).not.toHaveBeenCalled();

  vi.mocked(previewBuild).mockResolvedValueOnce(build).mockRejectedValueOnce('Unsupported build schema version.');
  fireEvent.change(paste, { target: { value: 'valid import' } });
  fireEvent.click(preview);
  expect(await screen.findByRole('button', { name: 'Set comparison target' })).toBeTruthy();
  fireEvent.change(paste, { target: { value: 'different import' } });
  expect(screen.queryByRole('button', { name: 'Set comparison target' })).toBeNull();
  fireEvent.click(preview);
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Unsupported build schema version.');
  expect(update).not.toHaveBeenCalled();
});

it('requires an eligible slot, shows the exact current and copied modifiers, and saves or removes only that slot', async () => {
  const raw = 'copied game text';
  const equipment = { Ring2: 'old ring text', Boots: 'old boots text' };
  vi.mocked(getReview).mockResolvedValue({ ...guide, comparison: { ...guide.comparison, items: { Ring2: saved } } });
  vi.mocked(previewItem).mockResolvedValue(copied);
  const { update, show } = openReview({ progress: { ...progress, equipment } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Paste copied item' }), { target: { value: raw } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview item' }));
  const select = await screen.findByRole('combobox', { name: 'Equipment slot' });
  const saveButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Save equipment' });
  expect(saveButton.disabled).toBe(true);
  expect(within(select).queryByRole('option', { name: /Boots/ })).toBeNull();
  fireEvent.change(select, { target: { value: 'Ring2' } });
  expect(screen.getByRole('heading', { name: 'Current in Ring 2' })).toBeTruthy();
  expect(screen.getByText('+19% to Cold Resistance')).toBeTruthy();
  expect(screen.getAllByText('+8% to Cold Resistance').some((node) => !node.closest('details'))).toBe(true);
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(saveButton);
  expect(update).toHaveBeenCalledExactlyOnceWith({ equipment: { ...equipment, Ring2: raw } });

  show({ progress: { ...progress, revision: 5, equipment: { ...equipment, Ring2: raw } } });
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Paste copied item' }).value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Ring 2 equipment' }));
  expect(update).toHaveBeenLastCalledWith({ equipment: { Boots: 'old boots text' } });
});

it('shows the comparison evidence and navigates to an Ascendancy discrepancy without adjusting progress', async () => {
  vi.mocked(getReview).mockResolvedValue({ ...guide, comparison: { ...guide.comparison,
    warnings: ['Weapon set allocations are not tracked.'],
    differences: [{ priority: 1, kind: 'missing-passive', subject: 'Constant Gale', current: 'Not allocated', target: 'Allocate after trial', reason: 'Trial reward unknown.', node: 42 }],
  } });
  const { update } = openReview();
  const showTree = await screen.findByRole('button', { name: 'Show Constant Gale on tree' });
  expect(screen.getByText('Not allocated')).toBeTruthy();
  expect(screen.getByText('Allocate after trial')).toBeTruthy();
  expect(screen.getByText('Trial reward unknown.')).toBeTruthy();
  expect(screen.getByText('Weapon set allocations are not tracked.')).toBeTruthy();
  fireEvent.click(showTree);
  expect(usePreferences.getState()).toMatchObject({ page: 'tree', treeKind: 'ascendancy', treeFocus: { id: 42 } });
  expect(update).not.toHaveBeenCalled();
});

it('refreshes an empty inbox explicitly or on focus, shows all deltas, and approves or rejects only the displayed proposal', async () => {
  const { approve, update } = openReview();
  const inbox = within(screen.getByRole('region', { name: 'Assistant inbox' }));
  expect(await inbox.findByText('No proposal awaiting review.')).toBeTruthy();
  vi.mocked(getReview).mockResolvedValue({ ...guide, pending });
  fireEvent.click(inbox.getByRole('button', { name: 'Refresh review' }));
  const accept = await inbox.findByRole('button', { name: 'Approve proposal' });
  expect(inbox.getByText('25')).toBeTruthy();
  expect(inbox.getByText('26')).toBeTruthy();
  expect(inbox.getByText('Spark')).toBeTruthy();
  expect(inbox.getByText('Spark Arc')).toBeTruthy();
  expect(approve).not.toHaveBeenCalled();
  fireEvent.click(accept);
  expect(approve).toHaveBeenCalledExactlyOnceWith('proposal-1');
  expect(update).not.toHaveBeenCalled();

  const replacement = { ...pending, id: 'proposal-2', preview: { ...pending.preview, changes: [{ label: 'Trial reward', before: 'Unknown', after: 'Earned' }] } };
  vi.mocked(getReview).mockResolvedValue({ ...guide, pending: replacement });
  fireEvent(window, new Event('focus'));
  expect(await inbox.findByText('Trial reward')).toBeTruthy();
  vi.mocked(dismissProposal).mockResolvedValue(undefined);
  vi.mocked(getReview).mockResolvedValue(guide);
  fireEvent.click(inbox.getByRole('button', { name: 'Reject proposal' }));
  expect(await inbox.findByText('No proposal awaiting review.')).toBeTruthy();
  expect(vi.mocked(dismissProposal).mock.calls.map(([id]) => id)).toEqual(['proposal-2']);
});

it('hides old review data after a revision change and cannot approve a proposal from a different revision', async () => {
  vi.mocked(getReview).mockResolvedValue({ ...guide, pending });
  const { approve, show } = openReview();
  expect(await screen.findByRole('button', { name: 'Approve proposal' })).toBeTruthy();
  show({ progress: { ...progress, revision: 5 } });
  expect(screen.queryByText(guide.comparison.name)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Approve proposal' })).toBeNull();
  expect(await screen.findByText(/saved character changed/)).toBeTruthy();
  vi.mocked(getReview).mockResolvedValue({ ...guide, revision: 5, pending });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh review' }));
  await waitFor(() => expect(screen.getByText(/proposal is for a different revision/)).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'Approve proposal' })).toBeNull();
  expect(approve).not.toHaveBeenCalled();
});
