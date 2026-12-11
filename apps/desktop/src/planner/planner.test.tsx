// @vitest-environment jsdom
import { useState } from 'react';
import type { ComponentType } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Catalog, Progress, Workspace } from '../contract';
import { Companion, Guide, Skills } from './index';

const catalog: Catalog = {
  version: '1.0.0',
  build: 'Arc Stormweaver',
  start: 4,
  nodes: [
    { id: 4, name: 'Sorceress', x: 0, y: 0, stats: [], kind: 'start', links: [11, 31], allocatable: false },
    { id: 31, name: 'Focus', x: 2, y: 2, stats: [], kind: 'normal', links: [4], allocatable: true },
    { id: 22, name: 'Lightning affinity', x: 2, y: 0, stats: ['Increased Lightning Damage'], kind: 'normal', links: [11], allocatable: true },
    { id: 11, name: 'Spell damage', x: 1, y: 0, stats: [], kind: 'normal', links: [4, 22], allocatable: true },
  ],
  route: [11, 22, 31],
  stages: [
    { title: 'Early campaign', level: 1, objectives: ['Find the camp'], skills: ['Spark'], notes: 'Start near the river.' },
    { title: 'Later campaign', level: 15, objectives: ['Find the camp'], skills: ['Arc'], notes: 'Review the passive route.' },
  ],
  gems: [
    { name: 'Arc', support: false, compatible: [], description: 'Chains between targets.' },
    { name: 'Spark', support: false, compatible: [], description: 'Launches sparks.' },
    { name: 'Considered Casting', support: true, compatible: ['Arc'], description: 'An Arc support in this fixture.' },
    { name: 'Pierce', support: true, compatible: ['Spark'], description: 'A Spark support in this fixture.' },
  ],
};

const initial: Progress = {
  revision: 1, name: 'Planner', level: 16, allocated: [11, 31], stage: 0, checked: [],
  skills: [{ name: 'Spark', supports: ['Pierce'] }],
};

function Harness({ View, saved = initial }: { View: ComponentType<Workspace>; saved?: Progress }) {
  const [progress, setProgress] = useState(saved);
  return <View catalog={catalog} progress={progress} busy={false} update={(patch) => setProgress((previous) => ({ ...previous, ...patch }))} />;
}

afterEach(cleanup);

describe('Guide', () => {
  it('switches priorities and isolates identical objective text by stage', () => {
    render(<Harness View={Guide} />);
    expect(screen.getByRole('heading', { name: 'Early campaign' })).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Compatible supports for Spark' })).getByText('Pierce')).toBeTruthy();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Find the camp' }));
    fireEvent.click(screen.getByRole('button', { name: /later campaign/i }));
    expect(screen.getByText('Review the passive route.')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Compatible supports for Arc' })).getByText('Considered Casting')).toBeTruthy();
    expect(screen.queryByText('Pierce')).toBeNull();
    expect((screen.getByRole('checkbox', { name: 'Find the camp' }) as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Previous stage' }));
    const objective = screen.getByRole('checkbox', { name: 'Find the camp' }) as HTMLInputElement;
    expect(objective.checked).toBe(true);
    fireEvent.click(objective);
    expect(screen.getByText('0 / 1 complete')).toBeTruthy();
  });
});

describe('Skills', () => {
  it('adds and removes only compatible supports without altering another skill', () => {
    render(<Harness View={Skills} />);
    fireEvent.click(screen.getByRole('button', { name: /^Arc/ }));
    expect(screen.queryByRole('button', { name: 'Add Pierce' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Add Considered Casting' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Considered Casting' }));
    expect(screen.getByRole('button', { name: 'Remove Considered Casting' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Considered Casting' }));
    expect((screen.getByRole('button', { name: 'Add Considered Casting' }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Add Considered Casting' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove skill' }));
    expect((screen.getByRole('button', { name: 'Add Considered Casting' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    expect(screen.queryByRole('button', { name: 'Remove Considered Casting' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Spark/ }));
    expect(screen.getByRole('button', { name: 'Remove Pierce' })).toBeTruthy();
  });
});

describe('Companion', () => {
  it('marks the first missing route point and updates the current stage checklist', () => {
    render(<Harness View={Companion} saved={{ ...initial, stage: 1, checked: ['0:0'] }} />);
    expect(screen.getByText('Lightning affinity')).toBeTruthy();
    expect(screen.getByText('Increased Lightning Damage')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark allocated' }));
    expect(screen.getByText('Route complete.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark allocated' })).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Find the camp' }));
    expect(screen.getByText('1 / 1 complete')).toBeTruthy();
  });
});
