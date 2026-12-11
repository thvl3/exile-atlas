import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { Catalog, Progress } from './contract';

const preview = import.meta.env.DEV && !isTauri();
const events = preview ? new BroadcastChannel('atlas-preview') : null;
export const isCompanion = preview ? location.hash === '#companion' : getCurrentWindow().label === 'companion';

async function request<T>(command: string, progress?: Progress): Promise<T> {
  if (!preview) return invoke<T>(command, progress ? {progress} : {});
  const response = await fetch(`/__atlas/${command}`, {
    method: 'POST', headers: {'X-Atlas':'preview'}, body: JSON.stringify(progress),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export const getCatalog = () => request<Catalog>('catalog');
export const getProgress = () => request<Progress | null>('load');
export async function saveProgress(progress: Progress) {
  const saved = await request<Progress>('save', progress);
  events?.postMessage('changed');
  return saved;
}
export async function openCompanion() {
  if (!preview) return invoke<void>('companion');
  if (!window.open('/#companion', 'companion', 'width=460,height=700')) throw new Error('Allow popups for companion mode');
}
export async function onChange(listener: () => void) {
  if (!events) return listen('progress-changed', listener);
  events.addEventListener('message', listener);
  return () => events.removeEventListener('message', listener);
}
