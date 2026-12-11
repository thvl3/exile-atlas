// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCatalog, getProgress, onChange, saveProgress } from '../bridge';
import type { Catalog, Progress } from '../contract';
import { createCharacter } from './history';
import { useWorkspace } from './useWorkspace';

vi.mock('../bridge', () => ({ getCatalog: vi.fn(), getProgress: vi.fn(), onChange: vi.fn(), saveProgress: vi.fn() }));

const catalog: Catalog = {
  version: '1.0.0', build: 'Arc Stormweaver', start: 1, nodes: [], route: [], gems: [],
  stages: [{ title: 'Act 1', level: 1, objectives: ['Find a staff'], skills: [], notes: '' }],
};
let persisted: Progress | null;
let notify: () => void;

function mountWorkspace() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return renderHook(useWorkspace, {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  persisted = null;
  vi.mocked(getCatalog).mockResolvedValue(catalog);
  vi.mocked(getProgress).mockImplementation(async () => persisted);
  vi.mocked(onChange).mockImplementation(async (listener) => { notify = listener; return () => {}; });
  vi.mocked(saveProgress).mockImplementation(async (next) => {
    if (next.revision !== (persisted?.revision ?? 0)) throw new Error('Revision conflict');
    persisted = { ...next, revision: next.revision + 1 };
    notify();
    return persisted;
  });
});
afterEach(cleanup);

describe('local progress', () => {
  it('persists level-one creation and uses the latest durable revision when undoing and redoing edits', async () => {
    const { result } = mountWorkspace();
    await waitFor(() => expect(result.current.progress.data).toBeNull());
    act(() => result.current.submit(createCharacter('Vesper')));
    await waitFor(() => expect(result.current.progress.data).toMatchObject({ revision: 1, name: 'Vesper', level: 1, stage: 0, allocated: [], checked: [], skills: [] }));
    act(() => result.current.update({ level: 14, checked: ['0:0'] }));
    await waitFor(() => expect(result.current.canUndo).toBe(true));
    act(() => result.current.move('undo'));
    await waitFor(() => expect(persisted).toMatchObject({ revision: 3, level: 1, checked: [] }));
    await waitFor(() => expect(result.current.canRedo).toBe(true));
    act(() => result.current.move('redo'));
    await waitFor(() => expect(result.current.progress.data).toMatchObject({ revision: 4, level: 14, checked: ['0:0'] }));
  });

  it('supersedes stale undo history after a change in another window', async () => {
    persisted = createCharacter('Vesper').next;
    const { result } = mountWorkspace();
    await waitFor(() => expect(result.current.progress.data?.level).toBe(1));
    act(() => result.current.update({ level: 8 }));
    await waitFor(() => expect(result.current.canUndo).toBe(true));
    act(() => {
      persisted = { ...persisted!, revision: 2, level: 15 };
      notify();
    });
    await waitFor(() => expect(result.current.progress.data?.level).toBe(15));
    act(() => result.current.move('undo'));
    expect(persisted).toMatchObject({ revision: 2, level: 15 });
    expect(result.current.canUndo).toBe(false);
  });

  it('keeps the last committed edit and its undo history when a save is rejected', async () => {
    persisted = createCharacter('Vesper').next;
    const { result } = mountWorkspace();
    await waitFor(() => expect(result.current.progress.data?.level).toBe(1));
    act(() => result.current.update({ level: 6 }));
    await waitFor(() => expect(result.current.canUndo).toBe(true));
    vi.mocked(saveProgress).mockRejectedValueOnce(new Error('Storage is read-only'));
    act(() => result.current.move('undo'));
    await waitFor(() => expect(result.current.saveFailed).toBe(true));
    expect(result.current.progress.data).toMatchObject({ revision: 1, level: 6 });
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
    act(() => result.current.move('undo'));
    await waitFor(() => expect(result.current.progress.data).toMatchObject({ revision: 2, level: 1 }));
  });
});
