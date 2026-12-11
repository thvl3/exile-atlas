// @vitest-environment jsdom
import { useState } from 'react';
import type { ComponentType } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, GemAdvice, Guidance, Progress, Workspace } from '../contract';
import { Guide, Skills } from './index';
import { emptyInventory } from './Inventory';

const catalog: Catalog = {
  version: '1.0.0', build: 'Arc Stormweaver', start: 4, nodes: [], route: [],
  stages: [
    {
      title: 'Early campaign', level: 1, objectiveIds: ['light-staff', '0:0'], objectives: ['Check your staff', 'Find the camp'],
      skills: ['Spark'], loadout: [{ name: 'Spark', supports: ['Pierce'] }], notes: 'Start near the river.',
    },
    {
      title: 'Later campaign', level: 15, objectiveIds: ['later-camp'], objectives: ['Find the camp'],
      skills: ['Arc'], loadout: [{ name: 'Arc', supports: ['Considered Casting'] }], notes: 'Review the passive route.',
      granted: ['Sigil of Power'],
    },
    { title: 'First maps', level: 60, objectives: [], skills: [], loadout: [], notes: '' },
  ],
  gems: [
    { name: 'Arc', support: false, compatible: [], description: 'Chains between targets.' },
    { name: 'Spark', support: false, compatible: [], description: 'Launches sparks.' },
    { name: 'Considered Casting', support: true, compatible: ['Arc'], description: 'An Arc support in this fixture.', tier: 2, intelligence: 5 },
    { name: 'Pierce', support: true, compatible: ['Spark'], description: 'A Spark support in this fixture.' },
    { name: 'Rapid Casting', support: true, compatible: ['Arc'], description: '', tier: 1 },
    { name: 'Efficiency', support: true, compatible: ['Arc'], description: '', tier: 1 },
  ],
};

const initial: Progress = {
  revision: 1, name: 'Planner', level: 16, allocated: [], stage: 0, checked: [],
  skills: [{ name: 'Spark', supports: ['Pierce'] }],
  inventory: { ...emptyInventory, skillGems: { '4': 2, '5': 1 }, supportGems: { '1': 2 }, intelligence: 40 },
};

function Harness({ View, saved = initial, onEdit }: {
  View: ComponentType<Workspace>; saved?: Progress; onEdit?: Workspace['update'];
}) {
  const [progress, setProgress] = useState(saved);
  return <View catalog={catalog} progress={progress} busy={false} update={(patch) => {
    onEdit?.(patch);
    setProgress((previous) => ({ ...previous, ...patch, revision: previous.revision + 1 }));
  }} />;
}

const track = { spent: 0, budget: 0, remaining: 0, completed: 0, total: 0, next: [], blocked: '', connector: [] };
const gemAdvice: GemAdvice = {
  action: 'save', target: 'Arc', reason: 'Save the lower gems for existing skills.', prerequisite: 'Confirm Arc’s requirements.',
  edit: null, swap: null, swapReason: '', changes: [],
};
const guidance: Guidance = {
  action: '', targetId: null, reason: '', prerequisite: '', destination: 'skills', regular: track, ascendancy: track,
  migration: { stage: 0, retained: [], extra: [], missing: [], connectors: [], refunds: [] }, gem: gemAdvice,
};

function button(name: string | RegExp) {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}

afterEach(cleanup);

describe('Guide', () => {
  it('previews a future stage without saving and keeps reordered checklist keys tied to their objective', () => {
    const update = vi.fn();
    render(<Harness View={Guide} saved={{ ...initial, checked: ['0:0'] }} onEdit={update} />);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Find the camp' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Check your staff' }).checked).toBe(false);
    expect(within(screen.getByRole('list', { name: 'Target links for Spark' })).getByText('Linked')).toBeTruthy();

    fireEvent.click(button(/later campaign/i));
    expect(screen.getByText('Review the passive route.')).toBeTruthy();
    expect(screen.getByText('Sigil of Power')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Target links for Arc' })).getByText('Not linked')).toBeTruthy();
    const preview = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Find the camp' });
    expect(preview.checked).toBe(false);
    expect(preview.disabled).toBe(true);
    fireEvent.click(button('Previous stage'));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Find the camp' }).checked).toBe(true);
    expect(update).not.toHaveBeenCalled();

    fireEvent.click(button('Next stage'));
    fireEvent.click(button('Track this stage'));
    expect(update).toHaveBeenLastCalledWith({ stage: 1 });
    const active = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Find the camp' });
    expect(active.disabled).toBe(false);
    fireEvent.click(active);
    expect(update).toHaveBeenLastCalledWith({ checked: ['0:0', 'later-camp'] });
  });

  it('carries target links forward when a later stage lists no new loadout', () => {
    render(<Harness View={Guide} />);
    fireEvent.click(button(/first maps/i));
    const links = within(screen.getByRole('list', { name: 'Target links for Arc' }));
    expect(links.getByText('Considered Casting')).toBeTruthy();
    expect(links.getByText('Not linked')).toBeTruthy();
  });
});

describe('Skills', () => {
  it('requires known socket space for manual links and never consumes an uncut gem for an owned support', () => {
    const update = vi.fn();
    render(<Harness View={Skills} onEdit={update} />);
    fireEvent.click(button(/^Arc/));
    expect(screen.queryByRole('button', { name: 'Add Pierce' })).toBeNull();
    expect(button('Add Considered Casting').disabled).toBe(true);

    fireEvent.click(button('Track owned gem'));
    expect(button('Add Considered Casting').disabled).toBe(true);
    expect(screen.getByText(/Tier 2 support cut · 0 uncut tracked · \+5 Intelligence/)).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Support slots' }), { target: { value: '2' } });
    fireEvent.click(button('Save gem details'));

    fireEvent.click(button('Add Considered Casting'));
    fireEvent.click(button('Add Rapid Casting'));
    expect(button('Add Efficiency').disabled).toBe(true);
    expect(update).toHaveBeenLastCalledWith({ skills: [
      { name: 'Spark', supports: ['Pierce'] }, { name: 'Arc', supports: ['Considered Casting', 'Rapid Casting'] },
    ] });
    fireEvent.click(button('Remove Considered Casting'));
    expect(button('Add Efficiency').disabled).toBe(false);
    fireEvent.click(button('Stop tracking'));
    expect(update).toHaveBeenLastCalledWith({ skills: initial.skills, inventory: initial.inventory });
    fireEvent.click(button(/^Spark/));
    expect(button('Remove Pierce').disabled).toBe(false);
  });

  it('updates one inventory tier at a time and distinguishes zero from unknown totals', () => {
    const update = vi.fn();
    render(<Harness View={Skills} onEdit={update} />);
    const skills = within(screen.getByRole('form', { name: 'Uncut Skill Gems' }));
    fireEvent.change(skills.getByRole('combobox', { name: 'Level' }), { target: { value: '4' } });
    fireEvent.change(skills.getByRole('spinbutton', { name: 'Count' }), { target: { value: '1' } });
    fireEvent.click(skills.getByRole('button', { name: 'Save count' }));
    const inventory = { ...initial.inventory, skillGems: { '4': 1, '5': 1 } };
    expect(update).toHaveBeenLastCalledWith({ inventory });

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Spirit' }), { target: { value: '0' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Intelligence' }), { target: { value: '' } });
    fireEvent.click(button('Save totals'));
    expect(update).toHaveBeenLastCalledWith({ inventory: { ...inventory, intelligence: null, spirit: 0 } });
  });

  it('previews Arc costs and moved links, then commits the complete transition exactly once after confirmation', () => {
    const update = vi.fn();
    const swap = {
      skills: [{ name: 'Spark', supports: [] }, { name: 'Arc', supports: ['Rapid Casting'] }],
      inventory: { ...emptyInventory, skillGems: { '4': 2 }, supportGems: { '1': 2 }, intelligence: 40, levels: { Arc: 5 }, sockets: { Arc: 2 } },
      steps: ['Cut Arc, then move Rapid Casting from Spark.'],
    };
    render(<Harness View={Skills} onEdit={update} saved={{
      ...initial,
      skills: [{ name: 'Spark', supports: ['Rapid Casting'] }],
      guidance: { ...guidance, gem: { ...gemAdvice, action: 'swap', swap, swapReason: 'Keep Spark as a fallback.' } },
    }} />);
    fireEvent.click(button('Preview Spark to Arc'));
    expect(screen.getByText('1 × Level 5 Uncut Skill Gem')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Loadout changes' })).getByText('Arc: Rapid Casting')).toBeTruthy();
    fireEvent.click(button('Cancel'));
    expect(screen.queryByRole('button', { name: 'Confirm Arc transition' })).toBeNull();
    expect(update).not.toHaveBeenCalled();

    fireEvent.click(button('Preview Spark to Arc'));
    fireEvent.click(button('Confirm Arc transition'));
    expect(update.mock.calls).toEqual([[{ skills: swap.skills, inventory: swap.inventory }]]);
    expect(screen.queryByRole('button', { name: 'Confirm Arc transition' })).toBeNull();
  });

  it('invalidates a pending gem edit when a new saved snapshot changes the recommendation', () => {
    const update = vi.fn();
    const edit = { inventory: { ...emptyInventory, skillGems: { '4': 1 }, levels: { Spark: 4 } }, skills: initial.skills, steps: ['Upgrade Spark.'] };
    const first = { ...initial, guidance: { ...guidance, gem: { ...gemAdvice, action: 'upgrade', target: 'Spark', edit } } };
    const { rerender } = render(<Skills catalog={catalog} progress={first} busy={false} update={update} />);
    fireEvent.click(button('Review gem change'));
    expect(screen.getByText('Upgrade Spark.')).toBeTruthy();
    const next = { ...first, revision: 2, guidance: { ...guidance, gem: {
      ...gemAdvice, action: 'upgrade', target: 'Frost Bomb', edit: { ...edit, steps: ['Upgrade Frost Bomb.'] },
    } } };
    rerender(<Skills catalog={catalog} progress={next} busy={false} update={update} />);
    expect(screen.queryByRole('button', { name: 'Confirm gem change' })).toBeNull();
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(button('Review gem change'));
    expect(screen.getByText('Upgrade Frost Bomb.')).toBeTruthy();
  });
});
