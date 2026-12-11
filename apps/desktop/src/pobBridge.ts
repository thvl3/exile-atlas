import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { PobFile, PobReport, PobState } from './contract';
import { request } from './bridge';

const native = isTauri();
const call = <T>(action:string, key = '', token = '') => request<T>('pob', {action, key, token});
export const listPob = () => call<PobFile[]>('list');
export const refreshPob = () => call<void>('refresh');
export const unlinkPob = () => call<void>('unlink');

// Bind consent to the bytes that produced the visible preview, not just a filename.
const digests = new WeakMap<PobReport, string>();
export async function previewPob(key:string) {
  const {report, token} = await call<{report:PobReport;token:string}>('preview', key);
  digests.set(report, token);
  return report;
}
export const linkPob = (key:string, report:PobReport) => call<void>('link', key, digests.get(report));

export function usePob(revision:number) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['pob-state', revision], queryFn: () => call<PobState>('state'),
    networkMode: 'always', gcTime: 0,
    refetchInterval: native ? false : 2000, refetchIntervalInBackground: true,
  });
  useEffect(() => {
    if (!native) return;
    let active = true;
    const update = async () => {
      const filter = {queryKey: ['pob-state']};
      await client.cancelQueries(filter);
      if (active) await client.invalidateQueries(filter);
    };
    let fallback: number | undefined;
    const subscription = listen('pob-changed', () => { if (active) void update(); })
      .then(stop => { if (active) void update(); return stop; })
      .catch(() => { if (active) fallback = window.setInterval(update, 5000); });
    return () => {
      active = false;
      window.clearInterval(fallback);
      void subscription.then(stop => stop?.());
    };
  }, [client]);
  return query;
}
