import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { Build, Catalog, Item, Progress, Review } from './contract';

const preview = import.meta.env.DEV && !isTauri();
const events = preview ? new BroadcastChannel('atlas-preview') : null;
export const isCompanion = preview ? location.hash === '#companion' : getCurrentWindow().label === 'companion';

export async function request<T>(command: string, args?: Record<string,unknown>): Promise<T> {
  if (!preview) return invoke<T>(command, args);
  const values = args && Object.values(args);
  const response = await fetch(`/__atlas/${command}`, {
    method: 'POST', headers: {'X-Atlas':'preview'}, body: JSON.stringify(values?.length === 1 ? values[0] : values),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export const getCatalog = () => request<Catalog>('catalog');
export const getProgress = () => request<Progress | null>('load');
export async function saveProgress(progress: Progress) {
  const saved = await request<Progress>('save', {progress:{...progress, guidance:undefined}});
  events?.postMessage('changed');
  return saved;
}
export async function openCompanion() {
  if (!preview) return invoke<void>('companion');
  if (!window.open('/#companion', 'companion', 'width=460,height=700')) throw new Error('Allow popups for companion mode');
}
export async function onChange(listener: () => void) {
  if (!events) return listen('progress-changed', listener);
  const changed = (e:MessageEvent) => { if (e.data === 'changed') listener(); };
  events.addEventListener('message', changed);
  return () => events.removeEventListener('message', changed);
}

export const getConnector = (progress:Progress, target:number) =>
  request<number[]>('connector', {progress:{...progress, guidance:undefined}, target});
export const previewBuild = (text:string) => request<Build>('preview_build', {text});
export const previewItem = (text:string) => request<Item>('preview_item', {text});
export const getReview = () => request<Review>('review');
export const proposalWaiting = () => request<boolean>('proposal_waiting');
export const dismissProposal = (id:string) => request<void>('dismiss_proposal', {id});
export async function approveProposal(id:string, revision:number) {
  const saved = await request<Progress>('approve_proposal', {id,revision});
  events?.postMessage('changed');
  return saved;
}

// Apply opacity to the WebView contents, not WS_EX_LAYERED: native acrylic
// and transparent WebView2 windows must remain compositor-managed.
export async function setOpacity(percent:number) {
  document.documentElement.style.setProperty('--companion-opacity', String(percent / 100));
}

export const nativeCompanion = isCompanion && !preview ? getCurrentWindow() : null;
export async function setFrost(mode: 'clear' | 'frosted') {
  if (nativeCompanion) await invoke<void>('frost', {enabled:mode === 'frosted'});
}

export async function setCompanionMode(expanded:boolean) {
  if (!preview) return invoke<void>('companion_mode',{expanded});
  window.resizeTo(expanded ? 460 : 420, expanded ? 700 : 310);
}

export async function resetPlacement() {
  if (!preview) return invoke<void>('reset_placement');
  window.moveTo(24,24);
}

export async function showMain(destination:string) {
  if (!events) return invoke<void>('show_main',{destination});
  events.postMessage({destination});
  window.opener?.focus();
}

export async function onNavigate(callback:(destination:string)=>void) {
  if (!events) return listen<string>('navigate', ({payload})=>callback(payload));
  const navigate = (e:MessageEvent) => {if (typeof e.data?.destination === 'string') callback(e.data.destination);};
  events.addEventListener('message',navigate);
  return () => events.removeEventListener('message',navigate);
}
