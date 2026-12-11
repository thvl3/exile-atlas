import { replaceEqualDeep } from '@tanstack/react-query';
import type { Progress } from '../contract';

export type HistoryMove = 'undo' | 'redo';
export type ProgressCommand =
  | { kind: 'create'; next: Progress }
  | { kind: 'edit' | HistoryMove; before: Progress; next: Progress }
  | { kind: 'approve'; before: Progress; id: string };

export interface ProgressHistory {
  revision: number;
  undo: Progress[];
  redo: Progress[];
}

const HISTORY_LIMIT = 100;

export function createCharacter(name: string): Extract<ProgressCommand, {kind:'create'}> {
  return {
    kind: 'create',
    next: { revision: 0, name, level: 1, allocated: [], stage: 0, checked: [], skills: [], guideVersion: 2 },
  };
}

export function editProgress(before: Progress, patch: Partial<Progress>): ProgressCommand | undefined {
  const next = replaceEqualDeep(before, { ...before, ...patch, revision: before.revision });
  if (next !== before) return { kind: 'edit', before, next };
}

export function moveHistory(
  history: ProgressHistory | undefined,
  before: Progress,
  kind: HistoryMove,
): ProgressCommand | undefined {
  if (history?.revision !== before.revision) return;
  const target = history[kind].at(-1);
  if (target) return { kind, before, next: { ...target, revision: before.revision } };
}

export function recordSave(
  history: ProgressHistory | undefined,
  command: ProgressCommand,
  saved: Progress,
): ProgressHistory {
  const revision = saved.revision;
  if (command.kind === 'create') return { revision, undo: [], redo: [] };

  const prior = history?.revision === command.before.revision ? history : undefined;
  const undo = prior?.undo ?? [];
  const redo = prior?.redo ?? [];
  switch (command.kind) {
    case 'undo': return { revision, undo: undo.slice(0, -1), redo: [...redo, command.before] };
    case 'redo': return { revision, undo: [...undo, command.before], redo: redo.slice(0, -1) };
    case 'approve':
    case 'edit': return { revision, undo: [...undo.slice(1 - HISTORY_LIMIT), command.before], redo: [] };
  }
}
