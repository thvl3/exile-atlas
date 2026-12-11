import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { approveProposal, getCatalog, getProgress, onChange, saveProgress } from '../bridge';
import type { Progress } from '../contract';
import { editProgress, moveHistory, recordSave } from './history';
import type { HistoryMove, ProgressCommand, ProgressHistory } from './history';

const progressFilter = { queryKey: ['progress'] as const, exact: true };

function isRevisionConflict(error: unknown) {
  const message = error instanceof Error ? error.message : error;
  return typeof message === 'string' && message.startsWith('Revision conflict');
}

export function useWorkspace() {
  const client = useQueryClient();
  const [history, setHistory] = useState<ProgressHistory>();
  const [syncError, setSyncError] = useState<unknown>(null);
  const [syncAttempt, setSyncAttempt] = useState(0);
  const [subscribed, setSubscribed] = useState(false);
  const saving = useRef(false);
  const refreshAfterSave = useRef(false);
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: getCatalog, staleTime: Infinity, networkMode: 'always' });
  const progress = useQuery({
    queryKey: progressFilter.queryKey,
    queryFn: getProgress,
    enabled: subscribed,
    networkMode: 'always',
    refetchOnWindowFocus: () => !saving.current,
    refetchOnReconnect: () => !saving.current,
  });

  const refresh = useCallback(async () => {
    if (!saving.current) {
      // An event can arrive during the first read, before the cache has a revision.
      await client.cancelQueries(progressFilter);
      if (!saving.current) {
        await client.invalidateQueries(progressFilter);
        return;
      }
    }
    refreshAfterSave.current = true;
  }, [client]);

  useEffect(() => {
    let closed = false;
    let unsubscribe: (() => void) | undefined;
    void onChange(() => { if (!closed) void refresh(); }).then((stop) => {
      if (closed) stop();
      else {
        unsubscribe = stop;
        setSubscribed(true);
        if (syncAttempt > 0) void refresh();
      }
    }).catch((error: unknown) => {
      if (!closed) {
        setSyncError(error);
        // A failed subscription must not prevent opening saved progress.
        setSubscribed(true);
      }
    });
    return () => { closed = true; unsubscribe?.(); };
  }, [refresh, syncAttempt]);

  const { mutate, isPending: busy, isError: saveFailed, error: saveError, variables, reset: dismissSaveError } = useMutation({
    mutationFn: (command: ProgressCommand) => command.kind === 'approve'
      ? approveProposal(command.id, command.before.revision)
      : saveProgress(command.next),
    networkMode: 'always',
    onMutate: () => client.cancelQueries(progressFilter),
    onSuccess: (saved, command) => {
      const cached = client.getQueryData<Progress | null>(progressFilter.queryKey);
      if (cached == null || cached.revision <= saved.revision) {
        client.setQueryData(['assistant-inbox'], false);
        client.setQueryData(progressFilter.queryKey, saved);
        setHistory((prior) => recordSave(prior, command, saved));
      }
    },
    onSettled: (_saved, error) => {
      saving.current = false;
      if (refreshAfterSave.current || error) {
        refreshAfterSave.current = false;
        void refresh();
      }
    },
  });

  const submit = useCallback((command: ProgressCommand) => {
    if (saving.current) return;
    saving.current = true;
    mutate(command);
  }, [mutate]);

  const current = progress.data;
  const guideVersion = current ? current.guideVersion ?? 1 : 2;
  const rawCatalog = catalog.data;
  const effectiveCatalog = useMemo(() => {
    if (!rawCatalog || guideVersion !== 1 || !rawCatalog.legacyRoute || !rawCatalog.legacyStages) return rawCatalog;
    return { ...rawCatalog, route: rawCatalog.legacyRoute, stages: rawCatalog.legacyStages };
  }, [guideVersion, rawCatalog]);
  const update = useCallback((patch: Partial<Progress>) => {
    if (!current) return;
    const command = editProgress(current, patch);
    if (command) submit(command);
  }, [current, submit]);
  const move = useCallback((kind: HistoryMove) => {
    if (!current) return;
    const command = moveHistory(history, current, kind);
    if (command) submit(command);
  }, [current, history, submit]);

  const approve = useCallback((id:string) => {
    if (current) submit({kind:'approve', before:current, id});
  }, [current, submit]);
  const expectedRevision = variables?.kind === 'approve' ? variables.before.revision : variables?.next.revision;
  const activeHistory = history?.revision === current?.revision ? history : undefined;
  const saveStale = saveFailed && (isRevisionConflict(saveError)
    || (current !== undefined && expectedRevision !== (current?.revision ?? 0)));
  const retrySave = saveFailed && !saveStale && !progress.isFetching && !progress.isError && variables
    ? () => {
      const latest = client.getQueryData<Progress | null>(progressFilter.queryKey);
      if (latest !== undefined && expectedRevision === (latest?.revision ?? 0)) submit(variables);
    }
    : undefined;
  const dismissMigrationError = saveFailed && variables?.kind === 'edit'
    && variables.next.guideVersion !== variables.before.guideVersion ? dismissSaveError : undefined;
  return {
    catalog, effectiveCatalog, progress, busy, saveFailed, saveError, dismissSaveError, dismissMigrationError, saveStale, retrySave,
    submit, update, move, approve, refresh, canUndo: !!activeHistory?.undo.length, canRedo: !!activeHistory?.redo.length,
    syncError, retrySync: () => { setSyncError(null); setSyncAttempt((attempt) => attempt + 1); },
  };
}
