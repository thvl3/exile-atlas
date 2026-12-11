import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Gem, Maximize2, Minimize2, Minus, Settings2, X } from 'lucide-react';
import { nativeCompanion, resetPlacement, setCompanionMode, setFrost, setOpacity, showMain } from '../bridge';
import type { PobReport, Stage, Track, Workspace } from '../contract';
import { GemArt } from '../GemArt';
import { guidanceLabels } from '../shell/preferences';
import { actionLabels } from './gemLabels';
import './companion.css';
import './gem-sockets.css';

const storage = 'exile-atlas:companion:';
const modes = ['compact', 'expanded'] as const;
const finishes = ['frosted', 'clear'] as const;
const defaultTint = 46;
const opacities = [40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100] as const;
const shortcutKeys = ['', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
type ShortcutKey = (typeof shortcutKeys)[number];
const resize = (mode: (typeof modes)[number]) => setCompanionMode(mode === 'expanded');

function savedChoice<T extends string | number>(name: string, choices: readonly T[], fallback: T) {
  const saved = localStorage.getItem(storage + name);
  return choices.find((choice) => String(choice) === saved) ?? fallback;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function useWindowPreference<T extends string | number>(
  name: string, choices: readonly T[], fallback: T, apply: (value: T) => Promise<void>,
) {
  const [value, setValue] = useState(() => savedChoice(name, choices, fallback));
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setPending(true);
    setError('');
    void apply(value).then(() => {
      if (!current) return;
      localStorage.setItem(storage + name, String(value));
      setPending(false);
    }, (cause: unknown) => {
      if (!current) return;
      setError(errorMessage(cause));
      setPending(false);
    });
    return () => { current = false; };
  }, [apply, attempt, name, value]);
  return { value, setValue, pending, error, retry: () => setAttempt((previous) => previous + 1) };
}

function AtlasSigil() {
  return <svg viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="12" fill="none" stroke="currentColor" strokeWidth=".65" />
    <path d="M18 2v32M2 18h32M8.5 8.5l19 19m0-19-19 19" fill="none" stroke="currentColor" strokeWidth=".6" />
    <path d="m18 5 3 10 10 3-10 3-3 10-3-10-10-3 10-3Z" fill="var(--sidebar)" stroke="currentColor" strokeWidth="1" />
    <path d="m18 11 1.5 5.5L25 18l-5.5 1.5L18 25l-1.5-5.5L11 18l5.5-1.5Z" fill="var(--ice, var(--blue))" />
  </svg>;
}

function Meridian() {
  return <svg className="companion-meridian" viewBox="0 0 170 150" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth=".75">
      <circle cx="130" cy="61" r="49" />
      <circle cx="130" cy="61" r="55" strokeDasharray="1 4" />
      <ellipse cx="130" cy="61" rx="49" ry="22" transform="rotate(-32 130 61)" />
      <ellipse cx="130" cy="61" rx="49" ry="22" transform="rotate(59 130 61)" />
      <path d="M130 0v121M66 61h104M88 19l84 84m0-84-84 84M50 115l23-25 44-8 28-43 15-8" />
    </g>
    <g fill="currentColor">
      <circle cx="50" cy="115" r="1.5" />
      <circle cx="73" cy="90" r="2" />
      <circle cx="117" cy="82" r="1.5" />
      <circle cx="145" cy="39" r="2" />
      <path d="m160 26 1.1 3.9L165 31l-3.9 1.1L160 36l-1.1-3.9L155 31l3.9-1.1Z" />
    </g>
  </svg>;
}

function RouteReadout({ label, track }: { label: string; track: Track }) {
  return <div className="companion-route">
    <dt>{label}</dt>
    <dd>{track.completed} / {track.total}<meter aria-hidden="true" max={track.total || 1} value={track.completed} /></dd>
  </div>;
}

function Checklist({ stage, progress, busy, update }: Pick<Workspace, 'progress' | 'busy' | 'update'> & { stage: Stage }) {
  const idFor = (index: number) => stage.objectiveIds?.[index] ?? `${progress.stage}:${index}`;
  const completed = stage.objectives.reduce((count, _, index) => count + Number(progress.checked.includes(idFor(index))), 0);
  return (
    <details className="companion-checklist">
      <summary>Stage checklist <span>{completed} / {stage.objectives.length}</span></summary>
      <h2>{stage.title}</h2>
      {stage.objectives.length > 0 ? (
        <ul>
          {stage.objectives.map((objective, index) => {
            const id = idFor(index);
            const checked = progress.checked.includes(id);
            return (
              <li key={id}>
                <label>
                  <input type="checkbox" checked={checked} disabled={busy} onChange={({ currentTarget }) => update({
                    checked: currentTarget.checked ? [...progress.checked, id] : progress.checked.filter((key) => key !== id),
                  })} />
                  <span>{objective}</span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : <p>No objectives for this stage.</p>}
    </details>
  );
}

function ShortcutSelect({ label, value, change }: { label: string; value: ShortcutKey; change: (value: ShortcutKey) => void }) {
  return (
    <label className="companion-setting">
      <span>{label}</span>
      <select aria-describedby="companion-shortcut-hint" value={value} onChange={(event) => {
        const choice = shortcutKeys.find((key) => key === event.currentTarget.value);
        if (choice !== undefined) change(choice);
      }}>
        {shortcutKeys.map((key) => <option key={key} value={key}>{key ? `Alt+${key}` : 'Off'}</option>)}
      </select>
    </label>
  );
}

export function CompanionChrome({build, level, children}: {
  build?: string; level?: number; children?: React.ReactNode;
}) {
  const [error, setError] = useState('');
  return <>
    <header className="companion-header" data-tauri-drag-region="deep">
      <span className="companion-mark"><AtlasSigil /></span>
      <div className="companion-brand"><h1>Exile Atlas</h1>{build && <p>{build}</p>}</div>
      {level && <p className="companion-level">Lv. {level}</p>}
      {children}
      {nativeCompanion && <button type="button" className="companion-icon" aria-label="Minimize companion" title="Minimize companion"
        onClick={() => nativeCompanion?.minimize().catch(cause => setError(errorMessage(cause)))}>
        <Minus size={16} aria-hidden />
      </button>}
      <button type="button" className="companion-icon companion-close" aria-label="Close companion" title="Close companion"
        onClick={() => nativeCompanion ? nativeCompanion.close().catch(cause => setError(errorMessage(cause))) : window.close()}>
        <X size={16} aria-hidden />
      </button>
    </header>
    {error && <p className="companion-notice" role="alert">{error}</p>}
  </>;
}

export function Companion({ catalog, progress, busy, update, pob, syncError }: Workspace & {
  pob?: PobReport | null; syncError?: string | null;
}) {
  const { guidance } = progress;
  const stale = syncError || pob?.error;
  const advice = stale
    ? { action: 'Check the PoB save', reason: stale, prerequisite: 'Last snapshot unavailable or out of date. Save again in PoB.' }
    : pob?.analysis.advice;
  const current = advice ?? guidance;
  const stage = catalog.stages[progress.stage];
  const mode = useWindowPreference('mode', modes, 'compact', resize);
  const opacity = useWindowPreference('opacity', opacities, 100, setOpacity);
  const finish = useWindowPreference('finish', finishes, 'clear', setFrost);
  const [tint, setTint] = useState(() => {
    const saved = Number(localStorage.getItem(storage + 'tint'));
    return saved >= 10 && saved <= 100 ? saved : defaultTint;
  });
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--companion-tint', `${tint}%`);
    localStorage.setItem(storage + 'tint', String(tint));
  }, [tint]);
  const expanded = mode.value === 'expanded';
  const [settings, setSettings] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const settingsHeading = useRef<HTMLHeadingElement>(null);
  const [modeKey, setModeKey] = useState(() => savedChoice('shortcut-mode', shortcutKeys, ''));
  const [actionKey, setActionKey] = useState(() => savedChoice('shortcut-action', shortcutKeys, ''));
  const [shortcutError, setShortcutError] = useState('');
  const [navigationError, setNavigationError] = useState('');
  const [placement, setPlacement] = useState({ pending: false, message: '', failed: false });
  const destination = advice ? 'pob' : guidance?.destination ?? 'guide';
  const toggleLabel = expanded ? 'Compact mode' : 'Expanded mode';
  const resizePending = mode.pending;
  const setMode = mode.setValue;
  const toggleMode = useCallback(() => {
    if (!resizePending) setMode(expanded ? 'compact' : 'expanded');
  }, [expanded, resizePending, setMode]);
  const navigate = useCallback(() => {
    setNavigationError('');
    void showMain(destination).catch((cause: unknown) => setNavigationError(errorMessage(cause)));
  }, [destination]);

  // Make shortcuts active in the same commit that re-enables their buttons.
  useLayoutEffect(() => {
    if (!modeKey && !actionKey) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || !event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || event.location === 3) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      if (event.key === modeKey && modeKey && !resizePending) {
        event.preventDefault();
        toggleMode();
      } else if (event.key === actionKey && actionKey) {
        event.preventDefault();
        navigate();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actionKey, modeKey, navigate, resizePending, toggleMode]);

  useEffect(() => {
    if (settings) settingsHeading.current?.focus();
  }, [settings]);

  function changeShortcut(binding: 'mode' | 'action', key: ShortcutKey) {
    const other = binding === 'mode' ? actionKey : modeKey;
    if (key && key === other) {
      setShortcutError(`Alt+${key} is already assigned to ${binding === 'mode' ? 'Open current action' : 'Switch companion size'}. Choose another shortcut.`);
      return;
    }
    setShortcutError('');
    (binding === 'mode' ? setModeKey : setActionKey)(key);
    localStorage.setItem(storage + `shortcut-${binding}`, key);
  }

  async function resetWindowPlacement() {
    setPlacement({ pending: true, message: '', failed: false });
    try {
      await resetPlacement();
      setPlacement({ pending: false, message: 'Window placement reset.', failed: false });
    } catch (cause) {
      setPlacement({ pending: false, message: `Could not reset placement: ${errorMessage(cause)}`, failed: true });
    }
  }

  const showAscendancy = guidance && (destination === 'ascendancy' || (!guidance.regular.next.length && guidance.ascendancy.next.length > 0));
  const track = showAscendancy ? guidance?.ascendancy : guidance?.regular;
  const nodes = showAscendancy ? catalog.ascendancy?.nodes : catalog.nodes;
  const gem = guidance?.gem;

  return (
    <main className="companion" data-mode={mode.value}>
      <CompanionChrome build={pob ? `PoB · ${pob.snapshot.className}${pob.snapshot.autoLevel ? ' · Auto level' : ''}` : catalog.build} level={pob?.snapshot.level ?? progress.level}>
        <button type="button" className="companion-icon" aria-label={toggleLabel} title={toggleLabel} disabled={mode.pending}
          aria-keyshortcuts={modeKey ? `Alt+${modeKey}` : undefined} onClick={toggleMode}>
          {expanded ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
        </button>
        <button type="button" className="companion-icon" aria-label="Companion settings" title="Companion settings" aria-expanded={settings}
          aria-controls="companion-settings" ref={settingsButton} onClick={() => setSettings((open) => !open)}>
          <Settings2 size={16} aria-hidden="true" />
        </button>
      </CompanionChrome>
      <div className="companion-scroll">
      {mode.error && <div className="companion-notice"><p role="alert">Could not resize the companion: {mode.error}</p><button type="button" className="quartz" onClick={mode.retry}>Retry size</button></div>}
      <section id="companion-settings" hidden={!settings} className="companion-settings" aria-label="Companion settings" onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setSettings(false);
          settingsButton.current?.focus();
        }
      }}>
        <h2 ref={settingsHeading} tabIndex={-1}>Window settings</h2>
        {nativeCompanion && <div className="companion-setting">
          <span>Desktop glass</span>
          <div className="companion-finish" role="group" aria-label="Desktop glass">
            {finishes.map(option => <button key={option} type="button" aria-pressed={option === finish.value}
              disabled={finish.pending} onClick={() => finish.setValue(option)}>{option === 'clear' ? 'Clear' : 'Frosted'}</button>)}
          </div>
        </div>}
        {finish.error && <div className="companion-notice"><p role="alert">Could not change desktop glass: {finish.error}</p><button type="button" className="quartz" onClick={finish.retry}>Retry glass</button></div>}
        <div className="companion-setting">
          <label htmlFor="glass-tint">Glass tint</label>
          <input id="glass-tint" type="range" min="10" max="100" value={tint} aria-valuetext={`${tint}%`}
            onChange={event => setTint(event.currentTarget.valueAsNumber)} />
          <span className="companion-tint-value">{tint}%</span>
        </div>
        <p className="companion-hint">Lower the tint to see through the glass without dimming text.</p>
        <label className="companion-setting">
          <span>Window opacity</span>
          <select value={opacity.value} disabled={opacity.pending} onChange={(event) => {
            const value = opacities.find((percent) => String(percent) === event.currentTarget.value);
            if (value !== undefined) opacity.setValue(value);
          }}>
            {opacities.map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
          </select>
        </label>
        {opacity.error && <div className="companion-notice"><p role="alert">Could not set opacity: {opacity.error}</p><button type="button" className="quartz" onClick={opacity.retry}>Retry opacity</button></div>}
        <div className="companion-window-buttons">
          <button type="button" className="quartz" disabled={opacity.pending || (opacity.value === 100 && tint === defaultTint)}
            onClick={() => { opacity.setValue(100); setTint(defaultTint); }}>Reset opacity</button>
          <button type="button" className="quartz" disabled={placement.pending} onClick={() => { void resetWindowPlacement(); }}>Reset window placement</button>
        </div>
        {placement.message && <p role={placement.failed ? 'alert' : 'status'}>{placement.message}</p>}
        <p className="companion-hint" id="companion-shortcut-hint">Shortcuts work only while the companion window has focus.</p>
        <ShortcutSelect label="Switch companion size" value={modeKey} change={(key) => changeShortcut('mode', key)} />
        <ShortcutSelect label="Open current action" value={actionKey} change={(key) => changeShortcut('action', key)} />
        {shortcutError && <p role="alert">{shortcutError}</p>}
      </section>

      <section className="companion-current" aria-label="Current guidance">
        <div className="companion-instruction">
          <Meridian />
          <div className="companion-copy" aria-live="polite">
            <p className="companion-kicker">{stale ? 'PoB · Sync interrupted' : pob
              ? `PoB · Saved ${new Date(pob.savedAt).toLocaleString(undefined, {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}`
              : 'Next action'}</p>
            <h2>{current?.action ?? 'Guidance unavailable'}</h2>
            <p className="companion-reason">{current?.reason ?? 'Open the guide in the main window to continue.'}</p>
          </div>
          <button type="button" className="companion-action prism" onClick={navigate} aria-keyshortcuts={actionKey ? `Alt+${actionKey}` : undefined}>
            {destination === 'pob' ? 'Open PoB bridge' : guidanceLabels[destination]} <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </div>
        {!advice && guidance && <dl className="companion-progress" aria-label="Route progress">
          <RouteReadout label="Passive route" track={guidance.regular} />
          <RouteReadout label="Ascendancy route" track={guidance.ascendancy} />
        </dl>}
        <div aria-live="polite">
          {current?.prerequisite && <p className="companion-prerequisite companion-where">{current.prerequisite}</p>}
        </div>
        {navigationError && <div className="companion-notice"><p role="alert">Could not open the main window: {navigationError}</p></div>}
      </section>
      {advice && <p className="companion-hint">Manual guide · {catalog.build}</p>}
      {stage && <Checklist stage={stage} progress={progress} busy={busy} update={update} />}
      {expanded && (
        <div className="companion-preview">
          {track && <section>
            <h2>Upcoming {showAscendancy ? 'Ascendancy' : 'passive'} points</h2>
            {track.next.length > 0 ? <ol>{track.next.map((id) => <li key={id}>{nodes?.find((node) => node.id === id)?.name ?? `Point ${id}`}</li>)}</ol>
              : <p>No further planned points on this route.</p>}
            {track.blocked && track.blocked !== guidance?.prerequisite && track.blocked !== guidance?.reason && <p>{track.blocked}</p>}
          </section>}
          {gem && <section>
            <h2>Next gem</h2>
            <div className="companion-gem">
              <div className="companion-gem-art planner-gem-icon" aria-hidden="true">
                {gem.target ? <GemArt name={gem.target} size={38} /> : <Gem size={25} strokeWidth={1.25} />}
              </div>
              <div className="companion-gem-copy">
                <p><strong>{actionLabels[gem.action] ?? gem.action}</strong></p>
                {gem.target && <p className="companion-gem-target">Target: {gem.target}</p>}
                {gem.reason && <p>{gem.reason}</p>}
                {gem.prerequisite && <p className="companion-prerequisite">{gem.prerequisite}</p>}
              </div>
            </div>
          </section>}
          {(stage?.packs || stage?.boss || stage?.notes) && <section>
            <h2>Rotation</h2>
            {stage.packs && <p><strong>Packs:</strong> {stage.packs}</p>}
            {stage.boss && <p><strong>Bosses:</strong> {stage.boss}</p>}
            {!stage.packs && !stage.boss && <p>{stage.notes}</p>}
          </section>}
          {stage?.gear?.[0] && <section><h2>Gear priority</h2><p>{stage.gear[0]}</p></section>}
        </div>
      )}
      </div>
    </main>
  );
}
