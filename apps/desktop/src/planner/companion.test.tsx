// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPlacement, setCompanionMode, setOpacity, showMain } from '../bridge';
import type { Catalog, Passive, Progress, Workspace } from '../contract';
import { Companion } from './Companion';

vi.mock('../bridge', () => ({
  resetPlacement: vi.fn(),
  nativeCompanion: null,
  setFrost: vi.fn(async () => {}),
  setCompanionMode: vi.fn(),
  setOpacity: vi.fn(),
  showMain: vi.fn(),
}));

function point(id: number, name: string): Passive {
  return { id, name, stats: [], x: 0, y: 0, kind: 'normal', links: [], allocatable: true };
}

const catalog: Catalog = {
  version: '1.0.0', build: 'Arc Stormweaver', start: 1,
  nodes: [point(2, 'Spell damage'), point(3, 'Focus')], route: [2, 3], gems: [],
  ascendancy: {
    start: 10, nodes: [point(11, 'Arcane Surge effect'), point(12, 'Constant Gale'), point(13, 'Strike Twice')],
    route: [11, 12, 13],
  },
  stages: [{
    title: 'Late Act 1 · Switch to Arc', level: 14, skills: ['Spark'], notes: '',
    objectives: ['Find the camp', 'Talk to the merchant'], objectiveIds: ['find-camp', 'meet-merchant'],
    packs: 'Cast Arc into groups.', boss: 'Cast near Orb of Storms.', gear: ['Prioritize spell gem levels.'],
  }],
};

const initial: Progress = {
  revision: 3, name: 'Planner', level: 16, allocated: [2], stage: 0, checked: ['meet-merchant', 'previous-stage'],
  skills: [{ name: 'Spark', supports: [] }], guideVersion: 2,
  guidance: {
    action: 'Confirm trial rewards', targetId: null, reason: 'No Ascendancy points have been confirmed.',
    prerequisite: 'Record awarded points after choosing Stormweaver.', destination: 'points',
    regular: { spent: 1, budget: 2, remaining: 1, completed: 1, total: 2, next: [3], blocked: '', connector: [] },
    ascendancy: { spent: 0, budget: 0, remaining: 0, completed: 0, total: 3, next: [11, 12, 13], blocked: 'No points earned', connector: [] },
    migration: { stage: 0, retained: [], extra: [], missing: [], connectors: [], refunds: [] },
    gem: { action: 'Move Pierce', target: 'Arc', reason: 'Use a free socket.', prerequisite: 'Equip Arc first.', edit: null, swap: null, swapReason: '', changes: [] },
  },
};

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  vi.mocked(setCompanionMode).mockResolvedValue(undefined);
  vi.mocked(setOpacity).mockResolvedValue(undefined);
  vi.mocked(showMain).mockResolvedValue(undefined);
  vi.mocked(resetPlacement).mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('Companion', () => {
  it('shows the shared action and confirmed counts instead of allocating the next passive', () => {
    const update = vi.fn<Workspace['update']>();
    const { rerender } = render(<Companion catalog={catalog} progress={initial} busy={false} update={update} />);

    expect(screen.getByRole('heading', { name: 'Confirm trial rewards' })).toBeTruthy();
    expect(screen.getByText('No Ascendancy points have been confirmed.')).toBeTruthy();
    expect(screen.getByText('Record awarded points after choosing Stormweaver.')).toBeTruthy();
    const routes = within(screen.getByLabelText('Route progress'));
    expect(routes.getByText('1 / 2')).toBeTruthy();
    expect(routes.getByText('0 / 3')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Next gem' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review point budgets' }));
    expect(showMain).toHaveBeenCalledWith('points');
    expect(update).not.toHaveBeenCalled();

    const guidance = initial.guidance!;
    rerender(<Companion catalog={catalog} progress={{ ...initial, guidance: {
      ...guidance, action: 'Allocate Arcane Surge effect', targetId: 11, destination: 'ascendancy', prerequisite: '',
      reason: 'Two trial points are confirmed.', ascendancy: { ...guidance.ascendancy, budget: 2, remaining: 2, blocked: '' },
    } }} busy={false} update={update} />);
    expect(screen.queryByRole('heading', { name: 'Confirm trial rewards' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Allocate Arcane Surge effect' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show on Ascendancy tree' }));
    expect(showMain).toHaveBeenLastCalledWith('ascendancy');
  });

  it('adds the ordered Ascendancy preview, current gem, rotations and gear only in expanded mode', async () => {
    const progress: Progress = { ...initial, guidance: { ...initial.guidance!, destination: 'ascendancy' } };
    render(<Companion catalog={catalog} progress={progress} busy={false} update={vi.fn()} />);
    const expand = screen.getByRole('button', { name: 'Expanded mode' }) as HTMLButtonElement;
    await waitFor(() => expect(expand.disabled).toBe(false));
    expect(screen.queryByText('Constant Gale')).toBeNull();
    fireEvent.click(expand);

    const upcoming = screen.getByRole('heading', { name: 'Upcoming Ascendancy points' }).parentElement!;
    expect(within(upcoming).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Arcane Surge effect', 'Constant Gale', 'Strike Twice',
    ]);
    expect(screen.getByText('Move Pierce')).toBeTruthy();
    expect(screen.getByText('Target: Arc')).toBeTruthy();
    expect(screen.getByText('Cast Arc into groups.', { exact: false })).toBeTruthy();
    expect(screen.getByText('Cast near Orb of Storms.', { exact: false })).toBeTruthy();
    expect(screen.getByText('Prioritize spell gem levels.')).toBeTruthy();
    await waitFor(() => expect(setCompanionMode).toHaveBeenLastCalledWith(true));

    const compact = screen.getByRole('button', { name: 'Compact mode' }) as HTMLButtonElement;
    await waitFor(() => expect(compact.disabled).toBe(false));
    fireEvent.click(compact);
    expect(screen.queryByRole('heading', { name: 'Rotation' })).toBeNull();
    await waitFor(() => expect(setCompanionMode).toHaveBeenLastCalledWith(false));
  });

  it('checks objectives by stable ID without changing progress outside the stage', () => {
    const update = vi.fn<Workspace['update']>();
    function Character() {
      const [progress, setProgress] = useState(initial);
      return <Companion catalog={catalog} progress={progress} busy={false} update={(patch) => {
        update(patch);
        setProgress((previous) => ({ ...previous, ...patch }));
      }} />;
    }
    render(<Character />);
    fireEvent.click(screen.getByText('Stage checklist', { selector: 'summary' }));
    const merchant = screen.getByRole('checkbox', { name: 'Talk to the merchant' }) as HTMLInputElement;
    const camp = screen.getByRole('checkbox', { name: 'Find the camp' }) as HTMLInputElement;
    expect(merchant.checked).toBe(true);
    expect(camp.checked).toBe(false);

    fireEvent.click(camp);
    expect(update).toHaveBeenLastCalledWith({ checked: ['meet-merchant', 'previous-stage', 'find-camp'] });
    expect(screen.getByText('2 / 2', { selector: 'summary span' })).toBeTruthy();
    fireEvent.click(merchant);
    expect(update).toHaveBeenLastCalledWith({ checked: ['previous-stage', 'find-camp'] });
  });

  it('rejects a duplicate shortcut, ignores shortcuts in form fields, and remembers valid assignments', async () => {
    const view = <Companion catalog={catalog} progress={initial} busy={false} update={vi.fn()} />;
    const { unmount } = render(view);
    fireEvent.click(screen.getByRole('button', { name: 'Companion settings' }));
    const mode = screen.getByRole('combobox', { name: 'Switch companion size' }) as HTMLSelectElement;
    const action = screen.getByRole('combobox', { name: 'Open current action' }) as HTMLSelectElement;
    fireEvent.change(mode, { target: { value: '1' } });
    fireEvent.change(action, { target: { value: '1' } });
    expect(screen.getByRole('alert').textContent).toContain('Alt+1 is already assigned to Switch companion size');
    expect(action.value).toBe('');
    fireEvent.change(action, { target: { value: '2' } });
    fireEvent.keyDown(action, { key: '2', altKey: true });
    expect(showMain).not.toHaveBeenCalled();
    unmount();

    render(view);
    const expand = screen.getByRole('button', { name: 'Expanded mode' }) as HTMLButtonElement;
    await waitFor(() => expect(expand.disabled).toBe(false));
    fireEvent.keyDown(window, { key: '1', altKey: true, ctrlKey: true });
    expect(screen.queryByRole('heading', { name: 'Next gem' })).toBeNull();
    fireEvent.keyDown(window, { key: '1', altKey: true });
    expect(screen.getByRole('heading', { name: 'Next gem' })).toBeTruthy();
    fireEvent.keyDown(window, { key: '2', altKey: true });
    expect(showMain).toHaveBeenCalledExactlyOnceWith('points');
  });

  it('remembers glass tint independently of text opacity and resets both', async () => {
    const view = <Companion catalog={catalog} progress={initial} busy={false} update={vi.fn()} />;
    const { unmount } = render(view);
    fireEvent.click(screen.getByRole('button', { name: 'Companion settings' }));
    const tint = screen.getByRole('slider', { name: 'Glass tint' }) as HTMLInputElement;
    const original = tint.value;
    fireEvent.change(tint, { target: { value: '15' } });
    expect((screen.getByLabelText('Window opacity') as HTMLSelectElement).value).toBe('100');
    unmount();
    render(view);
    fireEvent.click(screen.getByRole('button', { name: 'Companion settings' }));
    const restored = screen.getByRole('slider', { name: 'Glass tint' }) as HTMLInputElement;
    expect(restored.value).toBe('15');
    const reset = screen.getByRole('button', { name: 'Reset opacity' }) as HTMLButtonElement;
    await waitFor(() => expect(reset.disabled).toBe(false));
    fireEvent.click(reset);
    expect(restored.value).toBe(original);
  });

  it('restores persisted opacity, can reset it, and reports when placement reset fails', async () => {
    const view = <Companion catalog={catalog} progress={initial} busy={false} update={vi.fn()} />;
    const { unmount } = render(view);
    fireEvent.click(screen.getByRole('button', { name: 'Companion settings' }));
    const opacity = screen.getByRole('combobox', { name: 'Window opacity' }) as HTMLSelectElement;
    await waitFor(() => expect(opacity.disabled).toBe(false));
    fireEvent.change(opacity, { target: { value: '60' } });
    await waitFor(() => expect(opacity.disabled).toBe(false));
    unmount();

    render(view);
    fireEvent.click(screen.getByRole('button', { name: 'Companion settings' }));
    expect((screen.getByRole('combobox', { name: 'Window opacity' }) as HTMLSelectElement).value).toBe('60');
    const resetOpacity = screen.getByRole('button', { name: 'Reset opacity' }) as HTMLButtonElement;
    await waitFor(() => expect(resetOpacity.disabled).toBe(false));
    fireEvent.click(resetOpacity);
    await waitFor(() => expect(setOpacity).toHaveBeenLastCalledWith(100));

    const resetWindow = screen.getByRole('button', { name: 'Reset window placement' });
    vi.mocked(resetPlacement).mockRejectedValueOnce('No usable monitor');
    fireEvent.click(resetWindow);
    expect((await screen.findByRole('alert')).textContent).toContain('No usable monitor');
    fireEvent.click(resetWindow);
    expect((await screen.findByRole('status')).textContent).toBe('Window placement reset.');
  });
});
