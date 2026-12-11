// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { approveProposal, getCatalog, getProgress, onChange, saveProgress } from '../bridge';
import type { Catalog, Progress } from '../contract';
import { createCharacter } from './history';
import { useWorkspace } from './useWorkspace';

vi.mock('../bridge', () => ({ approveProposal: vi.fn(), getCatalog: vi.fn(), getProgress: vi.fn(), onChange: vi.fn(), saveProgress: vi.fn() }));

const catalog: Catalog = {
  version: '1.0.0', build: 'Arc Stormweaver', start: 1, nodes: [], route: [4, 2], gems: [],
  stages: [
    { title: 'Act 1', level: 1, objectives: ['Find a staff'], skills: [], notes: '' },
    { title: 'Act 1 continued', level: 1, objectives: ['Find a staff'], skills: [], notes: '', objectiveIds: ['0:0'] },
  ],
  legacyRoute: [2, 3], legacyStages: [{ title: 'Original Act 1', level: 1, objectives: ['Find a staff'], skills: [], notes: '' }],
};
let persisted: Progress | null;
const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) listener();
}

function mountWorkspace() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return renderHook(useWorkspace, {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  persisted = null;
  listeners.clear();
  vi.mocked(getCatalog).mockResolvedValue(catalog);
  vi.mocked(getProgress).mockImplementation(async () => persisted);
  vi.mocked(onChange).mockImplementation(async (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  });
  vi.mocked(saveProgress).mockImplementation(async (next) => {
    if (next.revision !== (persisted?.revision ?? 0)) throw new Error('Revision conflict');
    persisted = { ...next, revision: next.revision + 1 };
    notify();
    return persisted;
  });
});
afterEach(cleanup);

describe('local progress', () => {
  it('records an approved proposal as one reversible edit without replaying approval', async () => {
    persisted = {...createCharacter('Vesper').next, revision: 3};
    const {result} = mountWorkspace();
    await waitFor(() => expect(result.current.progress.data?.revision).toBe(3));
    vi.mocked(approveProposal).mockImplementationOnce(async () => {
      persisted = {...persisted!, revision: 4, level: 14, checked: ['0:0']};
      return persisted;
    });
    act(() => result.current.approve('proposal'));
    await waitFor(() => expect(result.current.canUndo).toBe(true));
    expect(approveProposal).toHaveBeenCalledWith('proposal', 3);
    act(() => result.current.move('undo'));
    await waitFor(() => expect(result.current.canRedo).toBe(true));
    expect(persisted).toMatchObject({level:1, checked:[], revision:5});
    act(() => result.current.move('redo'));
    await waitFor(() => expect(persisted).toMatchObject({level:14,checked:['0:0'],revision:6}));
    expect(approveProposal).toHaveBeenCalledTimes(1);
  });
  it('persists level-one creation and uses the latest durable revision when undoing and redoing edits', async () => {
    const { result } = mountWorkspace();
    await waitFor(() => expect(result.current.progress.data).toBeNull());
    expect(result.current.effectiveCatalog?.route).toEqual(catalog.route);
    act(() => result.current.submit(createCharacter('Vesper')));
    await waitFor(() => expect(result.current.progress.data).toMatchObject({ revision: 1, guideVersion: 2, name: 'Vesper', level: 1, stage: 0, allocated: [], checked: [], skills: [] }));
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
    await waitFor(() => expect(result.current.retrySave).toBeTypeOf('function'));
    act(() => result.current.retrySave?.());
    await waitFor(() => {
      expect(result.current.progress.data).toMatchObject({ revision: 2, level: 1 });
      expect(result.current.canRedo).toBe(true);
    });
  });

  it('reloads a winning save after rejecting a stale edit, without replaying its old patch', async () => {
    persisted = { ...createCharacter('Vesper').next, revision: 1 };
    const { result } = mountWorkspace();
    await waitFor(() => expect(result.current.progress.data?.revision).toBe(1));
    persisted = { ...persisted, revision: 2, checked: ['0:0'] };
    act(() => result.current.update({ level: 8 }));
    await waitFor(() => {
      expect(result.current.saveStale).toBe(true);
      expect(result.current.progress.data).toMatchObject({ revision: 2, level: 1, checked: ['0:0'] });
    });
    expect(result.current.retrySave).toBeUndefined();
    act(() => result.current.update({ level: 9 }));
    await waitFor(() => expect(persisted).toMatchObject({ revision: 3, level: 9, checked: ['0:0'] }));
  });

  it('keeps the original route and stages until migration commits, then syncs undo and redo to another window', async () => {
    const original = {
      ...createCharacter('Vesper').next, revision: 1, guideVersion: 1, allocated: [2, 3, 8],
      checked: ['0:0'], choices: { '2': 'Intelligence' }, skills: [{ name: 'Spark', supports: [] }],
    };
    persisted = original;
    const main = mountWorkspace();
    const companion = mountWorkspace();
    await waitFor(() => expect(main.result.current.effectiveCatalog?.route).toEqual([2, 3]));
    expect(main.result.current.effectiveCatalog?.stages[0].title).toBe('Original Act 1');
    await waitFor(() => expect(companion.result.current.progress.data?.revision).toBe(1));
    vi.mocked(saveProgress).mockRejectedValueOnce(new Error('Storage is read-only'));
    act(() => main.result.current.update({ guideVersion: 2, stage: 1 }));
    await waitFor(() => expect(main.result.current.retrySave).toBeTypeOf('function'));
    expect(main.result.current.effectiveCatalog?.route).toEqual([2, 3]);
    expect(persisted).toEqual(original);
    act(() => main.result.current.dismissMigrationError?.());
    await waitFor(() => expect(main.result.current.retrySave).toBeUndefined());
    act(() => main.result.current.update({ guideVersion: 2, stage: 1 }));
    await waitFor(() => {
      expect(companion.result.current.effectiveCatalog?.route).toEqual([4, 2]);
      expect(companion.result.current.progress.data?.stage).toBe(1);
    });
    expect(companion.result.current.effectiveCatalog?.stages[1].title).toBe('Act 1 continued');
    expect(persisted).toEqual({ ...original, revision: 2, guideVersion: 2, stage: 1 });
    await waitFor(() => expect(main.result.current.canUndo && !main.result.current.busy).toBe(true));
    act(() => main.result.current.move('undo'));
    await waitFor(() => expect(companion.result.current.effectiveCatalog?.route).toEqual([2, 3]));
    await waitFor(() => expect(main.result.current.canRedo && !main.result.current.busy).toBe(true));
    act(() => main.result.current.move('redo'));
    await waitFor(() => expect(companion.result.current.effectiveCatalog?.route).toEqual([4, 2]));
    expect(persisted).toEqual({ ...original, revision: 4, guideVersion: 2, stage: 1 });
  });
});
