// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Catalog } from '../contract';
import { Onboarding } from './screens';

const catalog: Catalog = { version: '1.0.0', build: 'Arc Stormweaver', start: 1, nodes: [], route: [], gems: [], stages: [] };
afterEach(cleanup);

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
