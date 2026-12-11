import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AlertCircle, BookOpen, Check, GitFork, Layers, LayoutGrid, Monitor, PanelLeftClose, PanelLeftOpen, Redo2, RefreshCw, Settings2, Undo2,
} from 'lucide-react';
import { isCompanion, openCompanion } from './bridge';
import type { Workspace } from './contract';
import { Companion, Guide, Skills } from './planner';
import Tree from './tree';
import { createCharacter } from './shell/history';
import type { HistoryMove } from './shell/history';
import { usePreferences } from './shell/preferences';
import type { Page } from './shell/preferences';
import { Brand, Onboarding, Overview, Settings } from './shell/screens';
import { useWorkspace } from './shell/useWorkspace';
import './base.css';

const navigation = [
  { id: 'overview', label: 'Character overview', icon: LayoutGrid },
  { id: 'guide', label: 'Leveling guide', icon: BookOpen },
  { id: 'tree', label: 'Passive tree', icon: GitFork },
  { id: 'skills', label: 'Skills', icon: Layers },
  { id: 'settings', label: 'About & settings', icon: Settings2 },
] as const;

function readableError(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'The local desktop service did not return an error message.';
}

function ErrorStrip({ label, error, action, onAction }: { label: string; error: unknown; action: string; onAction: () => void }) {
  return (
    <div className="atlas-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <p><strong>{label}</strong> {readableError(error)}</p>
      <button type="button" className="atlas-text-button" onClick={onAction}>{action}</button>
    </div>
  );
}

function LaunchFrame({ children, version }: { children: ReactNode; version?: string }) {
  return (
    <div className="atlas-launch">
      {!isCompanion && <header className="atlas-launch-head"><Brand />{version && <span className="atlas-version">PoE 2 <strong>{version}</strong></span>}</header>}
      {children}
    </div>
  );
}

function LevelControl({ level, busy, setLevel }: { level: number; busy: boolean; setLevel: (level: number) => void }) {
  const [draft, setDraft] = useState<{ from: number; value: string }>();
  if (draft && draft.from !== level) setDraft(undefined);
  const value = draft?.from === level ? draft.value : String(level);
  const number = Number(value);
  const changed = Number.isInteger(number) && number >= 1 && number <= 100 && number !== level;
  return (
    <form className="atlas-level" onSubmit={(event) => {
      event.preventDefault();
      if (!busy && changed) setLevel(number);
    }}>
      <label htmlFor="atlas-character-level">Level</label>
      <input
        id="atlas-character-level" aria-label="Character level" type="number" min={1} max={100} step={1} required
        value={value} onChange={(event) => setDraft({ from: level, value: event.target.value })} readOnly={busy}
        onKeyDown={(event) => { if (event.key === 'Escape') setDraft(undefined); }}
      />
      <button type="submit" title="Save character level" aria-label="Save character level" disabled={busy || !changed}><Check size={15} aria-hidden="true" /></button>
    </form>
  );
}

function Sidebar({ page, go, collapsed, toggle }: { page: Page; go: (page: Page) => void; collapsed: boolean; toggle: () => void }) {
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return (
    <aside className="atlas-sidebar">
      <div className="atlas-sidebar-head"><Brand compact={collapsed} /></div>
      <nav aria-label="Workspace" className="atlas-navigation">
        {!collapsed && <p className="atlas-kicker">Workspace</p>}
        {navigation.map(({ id, label, icon: Icon }) => (
          <button type="button" key={id} aria-label={label} title={label} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
            <Icon size={17} strokeWidth={1.65} aria-hidden="true" />{!collapsed && <span>{label}</span>}
          </button>
        ))}
      </nav>
      <div className="atlas-sidebar-foot">
        <button type="button" aria-label={toggleLabel} title={toggleLabel} aria-expanded={!collapsed} onClick={toggle}>
          {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <><PanelLeftClose size={17} aria-hidden="true" /><span>Collapse</span></>}
        </button>
      </div>
    </aside>
  );
}

function Desktop({ workspace, notices, canUndo, canRedo, move, refresh, refreshing, localStatus }: {
  workspace: Workspace; notices: ReactNode; canUndo: boolean; canRedo: boolean; move: (kind: HistoryMove) => void;
  refresh: () => Promise<void>; refreshing: boolean; localStatus: string;
}) {
  const { catalog, progress, busy, update } = workspace;
  const page = usePreferences((state) => state.page);
  const go = usePreferences((state) => state.go);
  const collapsed = usePreferences((state) => state.collapsed);
  const toggle = usePreferences((state) => state.toggleSidebar);
  const companion = useMutation({ mutationFn: openCompanion, networkMode: 'always' });

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || busy) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return;
      const key = event.key.toLowerCase();
      const kind = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && !event.shiftKey ? 'redo' : undefined;
      if (kind && (kind === 'undo' ? canUndo : canRedo)) {
        event.preventDefault();
        move(kind);
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [busy, canUndo, canRedo, move]);

  const title = navigation.find((item) => item.id === page)?.label;
  const stage = catalog.stages[progress.stage];

  return (
    <div className="atlas-workspace" data-collapsed={collapsed}>
      <a className="atlas-skip" href="#workspace-content">Skip to workspace</a>
      <Sidebar page={page} go={go} collapsed={collapsed} toggle={toggle} />
      <div className="atlas-workspace-main">
        <header className="atlas-toolbar" aria-label="Character controls">
          <div className="atlas-active-character">
            <strong title={progress.name}>{progress.name}</strong>
            <span title={catalog.build}>{catalog.build}</span>
          </div>
          <LevelControl level={progress.level} busy={busy} setLevel={(level) => update({ level })} />
          <div className="atlas-active-stage" title={stage.title}><span className="atlas-kicker">Current stage</span><strong>{stage.title}</strong></div>
          <div className="atlas-toolbar-actions">
            <span className="atlas-version">PoE 2 <strong>{catalog.version}</strong></span>
            <div className="atlas-history" role="group" aria-label="Edit history">
              <button type="button" className="atlas-icon-button" onClick={() => move('undo')} title="Undo (Ctrl+Z)" aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" disabled={!canUndo || busy}><Undo2 size={17} aria-hidden="true" /></button>
              <button type="button" className="atlas-icon-button" onClick={() => move('redo')} title="Redo (Ctrl+Shift+Z)" aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Control+Y Meta+Shift+Z" disabled={!canRedo || busy}><Redo2 size={17} aria-hidden="true" /></button>
            </div>
            <button type="button" className="atlas-icon-button" onClick={() => { void refresh(); }} title="Reload saved progress" aria-label="Reload saved progress" disabled={refreshing || busy}><RefreshCw size={16} aria-hidden="true" /></button>
            <button type="button" className="atlas-companion-button" aria-label="Open companion" title="Open companion" disabled={companion.isPending} onClick={() => companion.mutate()}><Monitor size={16} aria-hidden="true" /><span>Companion</span></button>
          </div>
        </header>
        {notices}
        {companion.isError && <ErrorStrip label="Could not open companion." error={companion.error} action="Dismiss" onAction={companion.reset} />}
        <main className="atlas-content" id="workspace-content" key={page} aria-label={title} tabIndex={-1}>
          {page === 'overview' && <Overview {...workspace} go={go} />}
          {page === 'guide' && <Guide {...workspace} />}
          {page === 'tree' && <Tree {...workspace} />}
          {page === 'skills' && <Skills {...workspace} />}
          {page === 'settings' && <Settings catalog={catalog} />}
        </main>
        <footer className="atlas-status"><span><i aria-hidden="true" /> Local workspace</span><span role="status">{localStatus}</span></footer>
      </div>
    </div>
  );
}

export default function App() {
  const reducedMotion = usePreferences((state) => state.reducedMotion);
  const { catalog, progress, busy, saveFailed, saveError, dismissSaveError, submit, update, move, refresh, canUndo, canRedo, syncError, retrySync } = useWorkspace();
  const current = progress.data;
  const data = catalog.data;
  const notices = <>
    {catalog.isError && <ErrorStrip label="Could not read bundled game data." error={catalog.error} action="Retry" onAction={() => { void catalog.refetch(); }} />}
    {progress.isError && <ErrorStrip label="Could not read saved progress." error={progress.error} action="Retry" onAction={() => { void progress.refetch(); }} />}
    {saveFailed && <ErrorStrip label="Change not saved." error={saveError} action="Dismiss" onAction={dismissSaveError} />}
    {syncError != null && <ErrorStrip label="Live progress sync is unavailable." error={syncError} action="Reconnect" onAction={retrySync} />}
  </>;
  let screen: ReactNode;
  if (!data || current === undefined) {
    const failed = catalog.isError || progress.isError;
    screen = <LaunchFrame version={data?.version}>
      {notices}
      <main className="atlas-launch-state" role="status">
        <p className="atlas-kicker">Local workspace</p>
        <h1>{failed ? 'Workspace unavailable' : 'Opening Exile Atlas…'}</h1>
        <p>{failed ? 'The workspace could not be loaded. Retry the failed read above.' : 'Reading bundled game data and saved progress.'}</p>
      </main>
    </LaunchFrame>;
  } else if (!current) {
    screen = <LaunchFrame version={data.version}>
      {notices}
      {isCompanion ? <main className="atlas-launch-state"><h1>No character yet</h1><p>Create a character in the main window to see its progression here.</p></main> :
        <Onboarding catalog={data} busy={busy} create={(name) => submit(createCharacter(name))} />}
    </LaunchFrame>;
  } else {
    const workspace: Workspace = { catalog: data, progress: current, update, busy };
    screen = isCompanion ? <div className="atlas-companion-root">{notices}<Companion {...workspace} /></div> :
      <Desktop workspace={workspace} notices={notices} canUndo={canUndo} canRedo={canRedo} move={move} refresh={refresh} refreshing={progress.isFetching}
        localStatus={busy ? 'Saving…' : saveFailed ? 'Change not saved' : progress.isFetching ? 'Checking progress…' : progress.isError || syncError != null ? 'Sync unavailable' : 'Progress saved'} />;
  }
  return <div className="atlas-app" data-reduce-motion={reducedMotion}>{screen}</div>;
}
