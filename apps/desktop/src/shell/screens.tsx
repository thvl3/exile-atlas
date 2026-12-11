import { useState } from 'react';
import { ArrowRight, BookOpen, Check, Compass, GitFork, Layers, Shield, Swords, Zap } from 'lucide-react';
import { Switch } from 'radix-ui';
import type { Catalog, Workspace } from '../contract';
import { usePreferences } from './preferences';
import type { Page } from './preferences';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="atlas-brand" aria-label="Exile Atlas">
      <span className="atlas-brand-mark"><Compass size={22} strokeWidth={1.35} aria-hidden="true" /></span>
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
      <div className="atlas-onboarding">
        {showSettings ? <Settings catalog={catalog} /> : <>
          <p className="atlas-kicker">Character setup</p>
          <h1>Begin your atlas</h1>
          <p className="atlas-onboard-intro">Choose a build and create a character to track its leveling plan, passive tree and skills.</p>
          <form className="atlas-setup" onSubmit={(event) => {
            event.preventDefault();
            if (selected && name.trim() && !busy) create(name.trim());
          }}>
            <fieldset className="atlas-setup-step" disabled={busy}>
              <legend><span>01</span> Select a build</legend>
              <label className="atlas-build-option" data-selected={selected}>
                <input type="radio" name="build" value={catalog.build} checked={selected} onChange={() => setSelected(true)} />
                <span className="atlas-build-glyph"><Zap size={22} strokeWidth={1.5} aria-hidden="true" /></span>
                <span className="atlas-build-label"><strong>{catalog.build}</strong><span>Sorceress · Lightning spells</span></span>
                <span className="atlas-build-check" aria-hidden="true">{selected && <Check size={14} />}</span>
              </label>
              <p>Start with Spark, then transition to Arc. Follow the build’s route through the campaign and into early maps.</p>
            </fieldset>
            <fieldset className="atlas-setup-step" disabled={!selected || busy}>
              <legend><span>02</span> Create a level-one Sorceress</legend>
              <label className="atlas-field-label" htmlFor="atlas-character-name">Character name</label>
              <input className="atlas-input" id="atlas-character-name" type="text" value={name} onChange={(event) => setName(event.target.value)} required autoComplete="off" spellCheck={false} />
              <button type="submit" className="atlas-primary" disabled={!name.trim()}>{busy ? 'Creating character…' : 'Create character'} <ArrowRight size={16} aria-hidden="true" /></button>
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

export function Overview({ catalog, progress, go }: Workspace & { go: (page: Page) => void }) {
  const stage = catalog.stages[progress.stage];
  const allocated = new Set(progress.allocated);
  const next = catalog.route.find((id) => !allocated.has(id));
  const nextPassive = next === undefined ? undefined : catalog.nodes.find((node) => node.id === next);
  const remaining = stage.objectives.filter((_, index) => !progress.checked.includes(`${progress.stage}:${index}`));

  return (
    <div className="atlas-overview">
      <header className="atlas-page-head">
        <p className="atlas-kicker">Character overview</p>
        <h1>{progress.name}</h1>
        <p>{catalog.build} <span aria-hidden="true">/</span> Level {progress.level} Sorceress</p>
      </header>
      <div className="atlas-ledger">
        <button className="atlas-ledger-row" type="button" onClick={() => go('guide')}>
          <BookOpen size={20} aria-hidden="true" />
          <span><span className="atlas-kicker">Current stage · {stage.objectives.length - remaining.length}/{stage.objectives.length} objectives</span><strong>{stage.title}</strong><span>{remaining[0] ?? 'All objectives complete for this stage.'}</span></span>
          <span className="atlas-ledger-link">Open guide <ArrowRight size={15} aria-hidden="true" /></span>
        </button>
        <button className="atlas-ledger-row" type="button" onClick={() => go('tree')}>
          <GitFork size={20} aria-hidden="true" />
          <span><span className="atlas-kicker">Passive tree · {allocated.size} allocated</span><strong>{nextPassive ? nextPassive.name : 'Build route complete'}</strong><span>{nextPassive ? 'Next passive on the build route' : 'All passives on the build route are allocated.'}</span></span>
          <span className="atlas-ledger-link">Open tree <ArrowRight size={15} aria-hidden="true" /></span>
        </button>
        <button className="atlas-ledger-row" type="button" onClick={() => go('skills')}>
          <Layers size={20} aria-hidden="true" />
          <span><span className="atlas-kicker">Skill loadout · {progress.skills.length} tracked</span><strong>{progress.skills.length ? progress.skills.map((skill) => skill.name).join(' · ') : 'No skills tracked yet'}</strong><span>Plan your skills and supports for {stage.title}.</span></span>
          <span className="atlas-ledger-link">Open skills <ArrowRight size={15} aria-hidden="true" /></span>
        </button>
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
      <section aria-labelledby="atlas-about-heading">
        <h2 id="atlas-about-heading">About</h2>
        <div className="atlas-setting-row">
          <div><strong>Path of Exile 2</strong><p>Bundled game data</p></div>
          <span className="atlas-mono"><Swords size={13} aria-hidden="true" /> {catalog.version}</span>
        </div>
        <p className="atlas-notice">This product isn't affiliated with or endorsed by Grinding Gear Games in any way.</p>
      </section>
    </div>
  );
}
