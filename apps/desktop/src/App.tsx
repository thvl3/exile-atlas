import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertCircle, BookOpen, Check, Gem, GitCompareArrows, Orbit, Waypoints, Crown, Monitor, PanelLeftClose, PanelLeftOpen, Redo2, RefreshCw, Settings2, Undo2, Cable,
} from 'lucide-react';
import { isCompanion, nativeCompanion, onNavigate, openCompanion, proposalWaiting } from './bridge';
import { Insights } from './insights';
import { PobBridge } from './pob';
import { usePob } from './pobBridge';
import type { Workspace } from './contract';
import { Companion, Guide, Skills } from './planner';
import { CompanionChrome } from './planner/Companion';
import Tree from './tree';
import { createCharacter } from './shell/history';
import type { HistoryMove } from './shell/history';
import { PointControls } from './shell/PointControls';
import { usePreferences } from './shell/preferences';
import type { Page } from './shell/preferences';
import { Brand, Onboarding, Overview, Settings } from './shell/screens';
import { useWorkspace } from './shell/useWorkspace';
import './base.css';
import { CrystalLight } from './CrystalLight';
import './crystal.css';

const navigation = [
  { id: 'overview', label: 'Character overview', icon: Crown },
  { id: 'guide', label: 'Leveling guide', icon: BookOpen },
  { id: 'tree', label: 'Passive tree', icon: Waypoints },
  { id: 'points', label: 'Points & trials', icon: Orbit },
  { id: 'skills', label: 'Skills', icon: Gem },
  { id: 'review', label: 'Build review', icon: GitCompareArrows },
  { id: 'pob', label: 'PoB bridge', icon: Cable },
  { id: 'settings', label: 'About & settings', icon: Settings2 },
] as const;

function readableError(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'The local desktop service did not return an error message.';
}

function ErrorStrip({ label, error, action, onAction, onDismiss }: {
  label: string; error: unknown; action?: string; onAction?: () => void; onDismiss?: () => void;
}) {
  return (
    <div className="atlas-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <p><strong>{label}</strong> {readableError(error)}</p>
      {action && <button type="button" className="atlas-text-button" onClick={onAction} disabled={!onAction}>{action}</button>}
      {onDismiss && <button type="button" className="atlas-text-button" onClick={onDismiss}>Dismiss</button>}
    </div>
  );
}

function LaunchFrame({ children, version }: { children: ReactNode; version?: string }) {
  return (
    <div className="atlas-launch">
      {isCompanion ? <CompanionChrome /> : <header className="atlas-launch-head"><Brand />{version && <span className="atlas-version">PoE 2 <strong>{version}</strong></span>}</header>}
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
  const inbox = useQuery({
    queryKey: ['assistant-inbox'], queryFn: proposalWaiting, enabled: page !== 'review',
    retry: false, networkMode: 'always', refetchOnWindowFocus: 'always',
  });
  useEffect(() => {
    if (page === 'review') return;
    const check = () => { void inbox.refetch({ cancelRefetch:false }); };
    window.addEventListener('focus',check);
    return () => window.removeEventListener('focus',check);
  }, [page, inbox.refetch]);
  return (
    <aside className="atlas-sidebar">
      <div className="atlas-sidebar-head"><Brand compact={collapsed} /></div>
      <nav aria-label="Workspace" className="atlas-navigation">
        {!collapsed && <p className="atlas-kicker">Character</p>}
        {navigation.map(({ id, label, icon: Icon }) => (
          <button type="button" key={id} aria-label={label} title={label} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
            <Icon size={19} strokeWidth={1.55} aria-hidden="true" />{!collapsed && <span>{id === 'overview' ? 'Overview' : label}</span>}
            {id === 'review' && page !== id && inbox.data && !inbox.isError &&
              <i className="atlas-inbox-indicator" title="Assistant proposal waiting" aria-label="Assistant proposal waiting" />}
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

interface HistoryControls {
  canUndo: boolean;
  canRedo: boolean;
  move: (kind: HistoryMove) => void;
}

function SessionHistory({ busy, canUndo, canRedo, move }: HistoryControls & { busy: boolean }) {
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

  return (
    <div className="atlas-history" role="group" aria-label="Edits in this window">
      <button type="button" className="atlas-icon-button" onClick={() => move('undo')} title="Undo in this window (Ctrl+Z)" aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" disabled={!canUndo || busy}><Undo2 size={17} aria-hidden="true" /></button>
      <button type="button" className="atlas-icon-button" onClick={() => move('redo')} title="Redo in this window (Ctrl+Shift+Z)" aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Control+Y Meta+Shift+Z" disabled={!canRedo || busy}><Redo2 size={17} aria-hidden="true" /></button>
    </div>
  );
}

function Desktop({ workspace, notices, canUndo, canRedo, move, approve, refresh, refreshing, localStatus, dismissMigrationError }: HistoryControls & {
  approve: (id: string) => void;
  workspace: Workspace; notices: ReactNode; refresh: () => Promise<void>; refreshing: boolean; localStatus: string;
  dismissMigrationError?: () => void;
}) {
  const { catalog, progress, busy, update } = workspace;
  const page = usePreferences((state) => state.page);
  const go = usePreferences((state) => state.go);
  const collapsed = usePreferences((state) => state.collapsed);
  const toggle = usePreferences((state) => state.toggleSidebar);
  const companion = useMutation({ mutationFn: openCompanion, networkMode: 'always' });
  const content = useRef<HTMLElement>(null);
  const previousPage = useRef(page);

  useEffect(() => {
    if (previousPage.current !== page && document.activeElement === document.body) content.current?.focus();
    previousPage.current = page;
  }, [page]);

  const title = navigation.find((item) => item.id === page)?.label;
  const stage = catalog.stages[progress.stage];

  return (
    <div className="atlas-workspace" data-collapsed={collapsed}>
      <a className="atlas-skip" href="#workspace-content">Skip to workspace</a>
      <Sidebar page={page} go={go} collapsed={collapsed} toggle={toggle} />
      <div className="atlas-workspace-main">
        <header className="atlas-toolbar" aria-label="Character controls">
          <span className="atlas-portrait" aria-hidden="true" />
          <div className="atlas-active-character">
            <strong title={progress.name}>{progress.name}</strong>
            <span title={catalog.build}>{catalog.build}</span>
          </div>
          <LevelControl level={progress.level} busy={busy} setLevel={(level) => update({ level })} />
          <div className="atlas-active-stage" title={stage.title}><span className="atlas-kicker">Current stage</span><strong>{stage.title}</strong></div>
          <div className="atlas-toolbar-actions">
            <span className="atlas-version">PoE 2 <strong>{catalog.version}</strong></span>
            <SessionHistory busy={busy} canUndo={canUndo} canRedo={canRedo} move={move} />
            <button type="button" className="atlas-icon-button" onClick={() => { void refresh(); }} title="Reload saved progress" aria-label="Reload saved progress" disabled={refreshing || busy}><RefreshCw size={16} aria-hidden="true" /></button>
            <button type="button" className="atlas-companion-button quartz" aria-label="Open companion" title="Open companion" disabled={companion.isPending} onClick={() => companion.mutate()}><Monitor size={16} aria-hidden="true" /><span>Companion</span></button>
          </div>
        </header>
        {notices}
        {companion.isError && <ErrorStrip label="Could not open companion." error={companion.error} action="Dismiss" onAction={companion.reset} />}
        <main className="atlas-content" id="workspace-content" key={page} aria-label={title} tabIndex={-1} ref={content}>
          {page === 'overview' && <Overview {...workspace} go={go} dismissMigrationError={dismissMigrationError} />}
          {page === 'guide' && <Guide {...workspace} />}
          {page === 'tree' && <Tree {...workspace} />}
          {page === 'points' && <div className="atlas-points-page">
            <header className="atlas-page-head">
              <p className="atlas-kicker">Character progression</p>
              <h1>Points & trials</h1>
              <p>Confirm your in-game rewards before planning how to spend them.</p>
            </header>
            <PointControls {...workspace} />
          </div>}
          {page === 'skills' && <Skills {...workspace} />}
          {page === 'review' && <Insights {...workspace} approve={approve} />}
          {page === 'pob' && <PobBridge {...workspace} />}
          {page === 'settings' && <Settings catalog={catalog} />}
        </main>
        <footer className="atlas-status"><span><i aria-hidden="true" /> Local workspace</span><span role="status">{localStatus}</span></footer>
      </div>
    </div>
  );
}

function LinkedCompanion(workspace: Workspace) {
  const pob = usePob(workspace.progress.revision);
  return <Companion {...workspace} pob={pob.data?.report} syncError={pob.isError ? readableError(pob.error) : pob.data?.error} />;
}

export default function App() {
  const reducedMotion = usePreferences((state) => state.reducedMotion);
  const {
    catalog, effectiveCatalog, progress, busy, saveFailed, saveError, saveStale, retrySave, dismissSaveError, dismissMigrationError,
    submit, update, move, approve, refresh, canUndo, canRedo, syncError, retrySync,
  } = useWorkspace();
  const current = progress.data;
  const data = effectiveCatalog;
  const [navigationError, setNavigationError] = useState<unknown>(null);
  const [navigationAttempt, setNavigationAttempt] = useState(0);
  const navigate = useEffectEvent((destination: string) => {
    const guidance = current?.guidance;
    usePreferences.getState().openGuidance(destination, guidance?.destination === destination ? guidance.targetId : null);
  });

  useEffect(() => {
    if (isCompanion) return;
    let closed = false;
    let unsubscribe: (() => void) | undefined;
    void onNavigate((destination) => {
      if (!closed) navigate(destination);
    }).then((stop) => {
      if (closed) stop();
      else unsubscribe = stop;
    }).catch((error: unknown) => {
      if (!closed) setNavigationError(error);
    });
    return () => { closed = true; unsubscribe?.(); };
  }, [navigationAttempt]);

  const notices = <>
    {catalog.isError && <ErrorStrip label="Could not read bundled game data." error={catalog.error} action="Retry" onAction={() => { void catalog.refetch(); }} />}
    {progress.isError && <ErrorStrip label="Could not read saved progress." error={progress.error} action="Retry" onAction={() => { void progress.refetch(); }} />}
    {saveFailed && (saveStale
      ? <ErrorStrip label="Change not saved." error="The saved revision has changed. This edit will not be retried against newer progress. Review what is saved before making the edit again."
        action="Reload" onAction={progress.isFetching ? undefined : () => { void refresh(); }} onDismiss={dismissSaveError} />
      : <ErrorStrip label="Change not saved." error={saveError} action="Retry save" onAction={retrySave} onDismiss={dismissSaveError} />)}
    {syncError != null && <ErrorStrip label="Live progress sync is unavailable." error={syncError} action="Reconnect" onAction={retrySync} />}
    {navigationError != null && <ErrorStrip label="Companion navigation is unavailable." error={navigationError} action="Reconnect"
      onAction={() => { setNavigationError(null); setNavigationAttempt((attempt) => attempt + 1); }} />}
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
        <Onboarding catalog={data} busy={busy} create={(name) => {
          usePreferences.getState().go('overview');
          submit(createCharacter(name));
        }} />}
    </LaunchFrame>;
  } else {
    const workspace: Workspace = { catalog: data, progress: current, update, busy };
    screen = isCompanion ? <div className="atlas-companion-root">
      {notices}
      <div className="atlas-companion-body"><LinkedCompanion {...workspace} /></div>
      <div className="atlas-companion-history">
        <span role="status">{busy ? 'Saving…' : saveFailed ? 'Change not saved' : 'Edits in this window'}</span>
        <SessionHistory busy={busy} canUndo={canUndo} canRedo={canRedo} move={move} />
        {nativeCompanion && <span className="atlas-resize" title="Drag to resize" aria-hidden="true"
          onPointerDown={event => {
            if (event.button === 0) void nativeCompanion?.startResizeDragging('SouthEast').catch(setNavigationError);
          }} />}
      </div>
    </div> :
      <Desktop workspace={workspace} notices={notices} canUndo={canUndo} canRedo={canRedo} move={move} approve={approve} refresh={refresh}
        refreshing={progress.isFetching} dismissMigrationError={dismissMigrationError}
        localStatus={busy ? 'Saving…' : saveFailed ? 'Change not saved' : progress.isFetching ? 'Checking progress…' : progress.isError || syncError != null ? 'Sync unavailable' : 'Progress saved'} />;
  }
  return <div className="atlas-app" data-companion={isCompanion || undefined} data-reduce-motion={reducedMotion}>
    {screen}
    <CrystalLight reduced={reducedMotion} />
  </div>;
}
