// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Catalog, Guidance, Passive, Progress, Track } from '../contract';
import { PointControls } from './PointControls';
import { usePreferences } from './preferences';
import { Onboarding, Overview } from './screens';

const catalog: Catalog = { version: '1.0.0', build: 'Arc Stormweaver', start: 1, nodes: [], route: [], gems: [], stages: [] };
afterEach(() => {
  cleanup();
  usePreferences.getState().go('overview');
  usePreferences.getState().setTreeKind('regular');
  usePreferences.persist.clearStorage();
});

it('requires the selected build and a nonblank name before creating a character', () => {
  const create = vi.fn();
  render(<Onboarding catalog={catalog} busy={false} create={create} />);
  const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Character name' });
  const submit = screen.getByRole('button', { name: 'Create character' });
  expect(name.matches(':disabled')).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: /Arc Stormweaver/ }));
  fireEvent.change(name, { target: { value: '   ' } });
  fireEvent.click(submit);
  expect(create).not.toHaveBeenCalled();
  fireEvent.change(name, { target: { value: ' Vesper ' } });
  fireEvent.click(submit);
  expect(create).toHaveBeenCalledExactlyOnceWith('Vesper');
});

it('shows the required GGG notice before onboarding is completed without losing setup input', () => {
  render(<Onboarding catalog={catalog} busy={false} create={vi.fn()} />);
  fireEvent.click(screen.getByRole('radio', { name: /Arc Stormweaver/ }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Character name' }), { target: { value: 'Vesper' } });
  fireEvent.click(screen.getByRole('button', { name: 'About & settings' }));
  expect(screen.getByText("This product isn't affiliated with or endorsed by Grinding Gear Games in any way.")).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to character setup' }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: /Arc Stormweaver/ }).checked).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Character name' }).value).toBe('Vesper');
});

function passive(id: number, name: string): Passive {
  return { id, name, stats: [], x: 0, y: 0, kind: 'small', links: [], allocatable: true };
}

const track: Track = { spent: 0, budget: 0, remaining: 0, completed: 0, total: 2, next: [], blocked: '', connector: [] };
const guidance: Guidance = {
  action: 'Inspect Constant Gale',
  destination: 'ascendancy',
  targetId: 9,
  reason: 'This is your next planned Ascendancy passive.',
  prerequisite: 'Confirm the first earned trial reward.',
  regular: { ...track, total: 26, completed: 26, spent: 26, budget: 23 },
  ascendancy: { ...track, next: [8, 9] },
  migration: { stage: 1, retained: [2], extra: [3], missing: [4], connectors: [5], refunds: [3] },
  gem: { action: '', target: '', reason: '', prerequisite: '', edit: null, swap: null, swapReason: '', changes: [] },
};
const progress: Progress = {
  revision: 5, guideVersion: 1, name: 'Vesper', level: 24, allocated: [2, 3], stage: 0,
  checked: ['keep'], skills: [], guidance,
};
const plan: Catalog = {
  ...catalog,
  nodes: [passive(2, 'Retained name'), passive(3, 'Extra name'), passive(4, 'Missing name'), passive(5, 'Connector name')],
  route: [2, 3],
  stages: [{
    title: 'Campaign stage', level: 1, objectives: ['Unfinished objective', 'Reordered checked objective'],
    objectiveIds: ['new', 'keep'], skills: [], notes: '',
  }],
  ascendancy: { start: 7, nodes: [passive(8, 'Minor passive'), passive(9, 'Constant Gale')], route: [8, 9] },
};

it('takes the overview action to the recommended graph and passive without saving', () => {
  const update = vi.fn();
  render(<Overview catalog={plan} progress={progress} busy={false} update={update} go={vi.fn()} />);
  expect(screen.getByRole('heading', { level: 1, name: 'Inspect Constant Gale' })).toBeTruthy();
  expect(screen.getByText('Confirm the first earned trial reward.', { exact: false })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show on Ascendancy tree' }));
  expect(usePreferences.getState()).toMatchObject({ page: 'tree', treeKind: 'ascendancy', treeFocus: { id: 9 } });
  expect(update).not.toHaveBeenCalled();
});

it('does not confuse a finished passive route with the active stage and uses stable objective keys', () => {
  render(<Overview catalog={plan} progress={progress} busy={false} update={vi.fn()} go={vi.fn()} />);
  expect(screen.getByRole('button', { name: /End of current guide.*26 planned points are allocated.*Plan manually/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Current stage · 1\/2 objectives.*Unfinished objective/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Review point budgets' })).toBeTruthy();
});

it('cancels an unsaved guide preview and requires review after an external change', () => {
  const update = vi.fn();
  const props = { catalog: plan, busy: false, update, go: vi.fn() };
  const { rerender } = render(<Overview {...props} progress={progress} />);
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Preview updated guide' }));
  open();
  const preview = screen.getByRole('region', { name: 'Original guide' });
  expect(within(preview).getByText('Connector name')).toBeTruthy();
  expect(within(preview).getByText('Suggested refunds (optional) · 1')).toBeTruthy();
  expect(within(preview).getByText(/will track stage 2/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('heading', { name: 'Updated guide preview' })).toBeNull();
  expect(update).not.toHaveBeenCalled();

  open();
  rerender(<Overview {...props} progress={{ ...progress, revision: 6 }} />);
  expect(screen.queryByRole('button', { name: 'Switch to updated guide' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review refreshed preview' }));
  fireEvent.click(screen.getByRole('button', { name: 'Switch to updated guide' }));
  expect(update).toHaveBeenCalledExactlyOnceWith({ guideVersion: 2, stage: 1 });
});

it('distinguishes unknown rewards from zero and requires explicit confirmation without editing allocations', () => {
  const update = vi.fn();
  const props = { catalog: plan, busy: false, update };
  const { rerender } = render(<PointControls {...props} progress={progress} />);
  const regular = screen.getByRole('region', { name: 'Regular points' });
  const ascendancy = screen.getByRole('region', { name: 'Ascendancy points' });
  expect(within(regular).getByRole('status').textContent).toContain('3 points exceed the confirmed budget');
  expect(within(ascendancy).getByText('Minor passive → Constant Gale')).toBeTruthy();
  expect(within(ascendancy).getByText('Reward unknown')).toBeTruthy();
  fireEvent.change(within(ascendancy).getByRole('combobox', { name: 'Confirmed trial rewards' }), { target: { value: '1' } });
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(within(ascendancy).getByRole('button', { name: 'Save confirmed trial rewards' }));
  expect(update).toHaveBeenNthCalledWith(1, { trials: 1 });

  const quest = within(regular).getByRole('spinbutton', { name: 'Quest reward points' });
  const saveQuest = within(regular).getByRole('button', { name: 'Save quest reward points' });
  fireEvent.change(quest, { target: { value: '0' } });
  fireEvent.click(saveQuest);
  expect(update).toHaveBeenNthCalledWith(2, { questPoints: 0 });
  rerender(<PointControls {...props} progress={{ ...progress, trials: 1, questPoints: 0 }} />);
  expect(within(ascendancy).getByText('Reward confirmed')).toBeTruthy();
  fireEvent.change(quest, { target: { value: '' } });
  fireEvent.click(saveQuest);
  expect(update).toHaveBeenNthCalledWith(3, { questPoints: null });

  fireEvent.change(within(regular).getByRole('spinbutton', { name: 'Manual total points' }), { target: { value: '27' } });
  fireEvent.click(within(regular).getByRole('button', { name: 'Save manual total points' }));
  expect(update).toHaveBeenNthCalledWith(4, { manualPoints: 27 });
});
