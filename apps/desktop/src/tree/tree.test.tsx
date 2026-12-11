// @vitest-environment jsdom
import { fireEvent, render, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Workspace } from '../contract';
import Tree from './index';

it('previews a later point without saving and advances only after a saved mark', () => {
  const update = vi.fn();
  const workspace: Workspace = {
    catalog: {
      version: '1.0.0', build: 'Test route', start: 1, route: [2, 3], stages: [], gems: [],
      nodes: [
        { id: 1, name: 'Sorceress', kind: 'start', x: 0, y: 0, links: [2], stats: [], allocatable: false },
        { id: 2, name: 'Spell Damage', kind: 'small', x: 0, y: 100, links: [1, 3], stats: [], allocatable: true },
        { id: 3, name: 'Lightning Damage', kind: 'notable', x: 0, y: 200, links: [2], stats: [], allocatable: true },
      ],
    },
    progress: { revision: 0, name: 'Sorceress', level: 1, allocated: [], stage: 0, checked: [], skills: [] },
    update, busy: false,
  };
  const { getByRole, rerender, unmount } = render(<Tree {...workspace} />);
  try {
    const guide = within(getByRole('region', { name: 'Guided route' }));
    const details = within(getByRole('complementary', { name: 'Passive details' }));
    fireEvent.click(guide.getByRole('button', { name: 'Preview next route point' }));
    expect(details.getByRole('heading').textContent).toBe('Lightning Damage');
    expect((guide.getByRole('button', { name: 'Mark point' }) as HTMLButtonElement).disabled).toBe(true);
    expect(update).not.toHaveBeenCalled();

    fireEvent.click(guide.getByRole('button', { name: 'Return to next point' }));
    fireEvent.click(guide.getByRole('button', { name: 'Mark point' }));
    expect(update).toHaveBeenCalledWith({ allocated: [2] });
    expect(details.getByRole('heading').textContent).toBe('Spell Damage');

    rerender(<Tree {...workspace} progress={{ ...workspace.progress, revision: 1, allocated: [2] }} />);
    expect(details.getByRole('heading').textContent).toBe('Lightning Damage');
    expect((guide.getByRole('button', { name: 'Mark point' }) as HTMLButtonElement).disabled).toBe(false);

    const search = getByRole('combobox', { name: 'Search passives' });
    fireEvent.change(search, { target: { value: 'spell' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(details.getByRole('button', { name: 'Refund passive' })).toBeTruthy();
    fireEvent.click(details.getByRole('button', { name: 'Refund passive' }));
    expect(update).toHaveBeenLastCalledWith({ allocated: [] });
  } finally {
    unmount();
  }
});
