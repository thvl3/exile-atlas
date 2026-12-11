import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, Shield, Swords } from 'lucide-react';
import { GemArt } from '../GemArt';
import { RouteSeal } from './RouteSeal';
import { AssistantSetup } from './AssistantSetup';
import { Switch } from 'radix-ui';
import type { Catalog, Graph, Workspace } from '../contract';
import { guidanceLabels, usePreferences } from './preferences';
import type { Page } from './preferences';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="atlas-brand" aria-label="Exile Atlas">
      <img className="atlas-brand-mark" src="/art/astrolabe.svg" width="44" height="44" alt="" />
      {!compact && <span>Exile <strong>Atlas</strong></span>}
    </div>
  );
}

export function Onboarding({ catalog, busy, create }: { catalog: Catalog; busy: boolean; create: (name: string) => void }) {
  const [selected, setSelected] = useState(false);
  const [name, setName] = useState('');
  const [showSettings, setShowSettings] = useState(false);

  return (
    <main className="atlas-launch-scroll">
      <div className="atlas-onboarding lens">
        {showSettings ? <Settings catalog={catalog} /> : <>
          <p className="atlas-kicker">Character setup</p>
          <h1>Begin your atlas</h1>
          <p className="atlas-onboard-intro">Choose your guide and name your character.</p>
          <form className="atlas-setup" onSubmit={(event) => {
            event.preventDefault();
            if (selected && name.trim() && !busy) create(name.trim());
          }}>
            <fieldset className="atlas-setup-step" disabled={busy}>
              <legend><span>01</span> Select a build</legend>
              <label className="atlas-build-option" data-selected={selected}>
                <input type="radio" name="build" value={catalog.build} checked={selected} onChange={() => setSelected(true)} />
                <GemArt name="Arc" size={50} />
                <span className="atlas-build-label"><strong>{catalog.build}</strong><span>Sorceress · Lightning spells</span></span>
                <span className="atlas-build-check" aria-hidden="true">{selected && <Check size={14} />}</span>
              </label>
              <p>Start with Spark, then transition to Arc. Follow {catalog.route.length} regular points through your first maps.</p>
            </fieldset>
            <fieldset className="atlas-setup-step" disabled={!selected || busy}>
              <legend><span>02</span> Create a level-one Sorceress</legend>
              <label className="atlas-field-label" htmlFor="atlas-character-name">Character name</label>
              <input className="atlas-input" id="atlas-character-name" type="text" value={name} onChange={(event) => setName(event.target.value)} required autoComplete="off" spellCheck={false} />
              <button type="submit" className="atlas-primary prism" disabled={!name.trim()}>{busy ? 'Creating character…' : 'Create character'} <ArrowRight size={16} aria-hidden="true" /></button>
            </fieldset>
          </form>
        </>}
        <footer className="atlas-launch-footer">
          <span><Shield size={13} aria-hidden="true" /> Progress is stored on this device.</span>
          <button type="button" className="atlas-text-button" onClick={() => setShowSettings((shown) => !shown)}>{showSettings ? 'Back to character setup' : 'About & settings'}</button>
        </footer>
      </div>
    </main>
  );
}

function names(graph: Graph, ids: readonly number[]) {
  return ids.map((id) => graph.nodes.find((node) => node.id === id)?.name ?? `Passive ${id}`);
}

function GuideMigration({ catalog, progress, busy, update, onCancel }: Workspace & { onCancel?: () => void }) {
  const [previewRevision, setPreviewRevision] = useState<number>();
  const previewButton = useRef<HTMLButtonElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const migration = progress.guidance?.migration;
  const previewing = previewRevision !== undefined;
  const outdated = previewing && previewRevision !== progress.revision;

  useEffect(() => {
    if (previewing) previewHeading.current?.focus();
  }, [previewing]);

  if (!migration) return null;

  const preview = [
    ['Retained passives', migration.retained],
    ['Extra allocated passives', migration.extra],
    ['Missing route passives', migration.missing],
    ['Connection steps', migration.connectors],
    ['Suggested refunds (optional)', migration.refunds],
  ] as const;

  return (
    <section className="atlas-migration" aria-labelledby="atlas-migration-heading">
      <h2 id="atlas-migration-heading">Original guide</h2>
      <p>This character still follows the original {catalog.route.length}-point route. Switching guides changes recommendations only.</p>
      {!previewing ? <button type="button" className="atlas-secondary quartz" ref={previewButton} disabled={busy}
        onClick={() => setPreviewRevision(progress.revision)}>Preview updated guide</button> : <>
        <h3 tabIndex={-1} ref={previewHeading}>Updated guide preview</h3>
        <p>Your allocations, attribute choices, gems and checklist keys will be kept. Nothing will change in game.</p>
        <p>The updated guide will track stage {migration.stage + 1}. When an older stage was split, the guide starts at the earlier step so it doesn’t assume you finished the later one.</p>
        <dl>
          {preview.map(([label, ids]) => <div key={label}>
            <dt>{label} · {ids.length}</dt>
            <dd>{ids.length ? names(catalog, ids).join(' · ') : 'None'}</dd>
          </div>)}
        </dl>
        {outdated && <p role="status">Saved progress changed. Review the refreshed preview before switching.</p>}
        <div className="atlas-migration-actions">
          <button type="button" className="atlas-secondary quartz" disabled={busy}
            onClick={() => {
              setPreviewRevision(undefined);
              onCancel?.();
              requestAnimationFrame(() => previewButton.current?.focus());
            }}>Cancel</button>
          {outdated ? <button type="button" className="atlas-secondary quartz" disabled={busy}
            onClick={() => setPreviewRevision(progress.revision)}>Review refreshed preview</button> :
            <button type="button" className="atlas-primary prism" disabled={busy}
              onClick={() => update({ guideVersion: 2, stage: migration.stage })}>Switch to updated guide</button>}
        </div>
      </>}
    </section>
  );
}

export function Overview(workspace: Workspace & { go: (page: Page) => void; dismissMigrationError?: () => void }) {
  const { catalog, progress, go, dismissMigrationError } = workspace;
  const openGuidance = usePreferences((state) => state.openGuidance);
  const stage = catalog.stages[progress.stage];
  const guidance = progress.guidance;
  const regular = guidance?.regular;
  const ascendancy = guidance?.ascendancy;
  const regularEnd = !!regular && regular.total > 0 && regular.completed === regular.total;
  const hasDiscrepancy = (regular && regular.spent > regular.budget) || (ascendancy && ascendancy.spent > ascendancy.budget);
  const currentObjectives = stage?.objectives.map((objective, index) => ({
    objective, checked: progress.checked.includes(stage.objectiveIds?.[index] ?? `${progress.stage}:${index}`),
  }));

  const targets = stage?.skills ?? [];
  const skillNames = progress.skills.length ? progress.skills.map(skill => skill.name) : targets;
  const stageDone = currentObjectives?.filter(({ checked }) => checked).length ?? 0;
  const firstOpen = currentObjectives?.find(({ checked }) => !checked);
  return (
    <div className="atlas-overview">
      <header className="atlas-page-head atlas-next-action">
        <div className="atlas-action-content">
          <p className="atlas-kicker">Next action</p>
          <h1>{guidance?.action || 'Check your saved progress'}</h1>
          {guidance ? <>
            <p>{guidance.reason}</p>
            {guidance.prerequisite && <p className="atlas-prerequisite">{guidance.prerequisite}</p>}
            <button className="atlas-primary prism" type="button" onClick={() => openGuidance(guidance.destination, guidance.targetId)}>
              {guidanceLabels[guidance.destination]} <ArrowRight size={17} aria-hidden />
            </button>
          </> : <p>No recommendation is available for this saved snapshot. You can still inspect the guide and tree.</p>}
        </div>
        <div className="atlas-overview-character">
          <strong>{progress.name}</strong>
          <span>Level {progress.level} Sorceress</span>
        </div>
      </header>
      {hasDiscrepancy && guidance?.destination !== 'points' && <p className="atlas-overview-reconcile">
        Some allocations exceed the confirmed point budget. <button className="atlas-text-button" type="button" onClick={() => go('points')}>Review point budgets</button>
      </p>}
      {(progress.guideVersion ?? 1) === 1 && <GuideMigration {...workspace} onCancel={dismissMigrationError} />}
      {stage && currentObjectives && <button className="atlas-chapter lens" type="button" onClick={() => go('guide')}>
        <span className="atlas-book"><BookOpen size={22} strokeWidth={1.4} aria-hidden /></span>
        <span className="atlas-chapter-name">
          <span className="atlas-kicker">Current stage · {stageDone}/{currentObjectives.length} objectives</span>
          <strong>{stage.title}</strong>
          <span className="atlas-objective-meter" aria-hidden>{currentObjectives.map(({checked},i)=><i key={i} data-checked={checked} />)}</span>
        </span>
        <span className="atlas-objective">{firstOpen?.objective ?? 'All objectives complete for this stage.'}</span>
        <span className="atlas-ledger-link">Open guide <ArrowRight size={16} aria-hidden /></span>
      </button>}
      <div className="atlas-ledger lens">
        <section className="atlas-record">
          <h2>Passive atlas</h2>
          {regular && <button className="atlas-ledger-row" type="button" onClick={() => openGuidance('tree',regular.next[0])}>
            <RouteSeal track={regular} />
            <span className="atlas-record-copy"><span className="atlas-kicker">Regular route · {regular.completed}/{regular.total} planned points</span>
              <strong>{regularEnd ? 'End of current guide' : `${regular.spent} allocated · ${regular.remaining} available`}</strong>
              <span>{regularEnd ? `All ${regular.total} planned points are allocated. This is not a campaign completion marker.`
                : regular.next.length ? `Upcoming: ${names(catalog, regular.next).join(' → ')}` : null}</span>
              {!regularEnd && regular.blocked && <span>{regular.blocked}</span>}
              <span className="atlas-ledger-link">{regularEnd ? 'Plan manually' : 'Open tree'} <ArrowRight size={15} aria-hidden /></span>
            </span>
          </button>}
          {ascendancy && catalog.ascendancy && <button className="atlas-ledger-row" type="button" onClick={() => openGuidance('ascendancy',ascendancy.next[0])}>
            <RouteSeal track={ascendancy} ascendant />
            <span className="atlas-record-copy"><span className="atlas-kicker">Ascendancy · {ascendancy.completed}/{ascendancy.total} planned points</span>
              <strong>{ascendancy.spent} allocated · {ascendancy.remaining} available</strong>
              {ascendancy.next.length > 0 && <span>Upcoming: {names(catalog.ascendancy, ascendancy.next).join(' → ')}</span>}
              {ascendancy.blocked && <span>{ascendancy.blocked}</span>}
              <span className="atlas-ledger-link">Open Ascendancy <ArrowRight size={15} aria-hidden /></span>
            </span>
          </button>}
        </section>
        <section className="atlas-record atlas-loadout">
          <h2>{progress.skills.length ? 'Skill loadout' : 'Stage skills'}</h2>
          <button type="button" className="atlas-skill-plan" onClick={() => go('skills')}>
            <span className="atlas-kicker">{progress.skills.length ? `${progress.skills.length} tracked` : 'Recommended · none tracked yet'}</span>
            {skillNames.map(name => {
              const skill = progress.skills.find(item => item.name === name);
              const intended = stage?.loadout?.find(item => item.name === name);
              const links = skill ? skill.supports : intended?.supports;
              return <span className="atlas-spell" key={name}>
                <GemArt name={name} size={48} />
                <span><strong>{name}</strong><span>{links?.join(' · ') || (skill ? 'No supports tracked' : 'Active skill')}</span></span>
              </span>;
            })}
            <span className="atlas-ledger-link">Open skills <ArrowRight size={15} aria-hidden /></span>
          </button>
        </section>
      </div>
    </div>
  );
}

export function Settings({ catalog }: { catalog: Catalog }) {
  const reducedMotion = usePreferences((state) => state.reducedMotion);
  const setReducedMotion = usePreferences((state) => state.setReducedMotion);

  return (
    <div className="atlas-settings">
      <header className="atlas-page-head">
        <p className="atlas-kicker">Exile Atlas</p>
        <h1>About & settings</h1>
      </header>
      <section aria-labelledby="atlas-display-heading">
        <h2 id="atlas-display-heading">Display</h2>
        <div className="atlas-setting-row">
          <div><label htmlFor="atlas-reduced-motion">Reduce motion</label><p id="atlas-motion-help">Minimize animation. The system’s reduced-motion preference is always respected.</p></div>
          <Switch.Root className="atlas-switch" id="atlas-reduced-motion" checked={reducedMotion} onCheckedChange={setReducedMotion} aria-describedby="atlas-motion-help"><Switch.Thumb /></Switch.Root>
        </div>
      </section>
      <AssistantSetup />
      <section aria-labelledby="atlas-about-heading">
        <h2 id="atlas-about-heading">About</h2>
        <div className="atlas-setting-row">
          <div><strong>Path of Exile 2</strong><p>Bundled game data</p></div>
          <span className="atlas-mono"><Swords size={13} aria-hidden="true" /> {catalog.version}</span>
        </div>
        <p className="atlas-notice">Undo and redo are local to this window’s session. An edit in another window clears this window’s history. History cannot restore an allocation beyond your confirmed budget or make a recorded attribute choice unknown again.</p>
        <p className="atlas-notice">This product isn't affiliated with or endorsed by Grinding Gear Games in any way.</p>
      </section>
    </div>
  );
}
