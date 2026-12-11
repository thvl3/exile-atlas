import { useState } from 'react';
import {
  ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, CircleDot, Compass,
  Gem as GemIcon, ListChecks, Minus, Plus, Route, Sparkles, Zap,
} from 'lucide-react';
import type { Gem, Stage, Workspace } from '../contract';
import './planner.css';

function ordinal(index: number) {
  return String(index + 1).padStart(2, '0');
}

function objectiveKey(stage: number, objective: number) {
  return `${stage}:${objective}`;
}

function ObjectiveList({ stage, progress, update, busy }: Workspace & { stage: Stage }) {
  return (
    <ul className="planner-objectives">
      {stage.objectives.map((objective, index) => {
        const key = objectiveKey(progress.stage, index);
        const checked = progress.checked.includes(key);
        return (
          <li key={key}>
            <label className="planner-objective">
              <input
                type="checkbox"
                checked={checked}
                disabled={busy}
                onChange={() => update({
                  checked: checked ? progress.checked.filter((entry) => entry !== key) : [...progress.checked, key],
                })}
              />
              <span className="planner-checkbox" aria-hidden="true"><Check size={12} strokeWidth={2.5} /></span>
              <span>{objective}</span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function ObjectiveHeading({ stage, progress }: Pick<Workspace, 'progress'> & { stage: Stage }) {
  const count = stage.objectives.reduce((sum, _, index) => (
    sum + Number(progress.checked.includes(objectiveKey(progress.stage, index)))
  ), 0);
  return (
    <>
      <div className="planner-section-heading">
        <h2><ListChecks size={16} /> Objectives</h2>
        <span className="planner-metric">{count} / {stage.objectives.length} complete</span>
      </div>
      <progress aria-label="Stage objectives completed" value={count} max={stage.objectives.length || 1} />
    </>
  );
}

function compatibleSupports(gems: Gem[], active: string) {
  return gems.filter((gem) => gem.support && gem.compatible.includes(active));
}

export function Guide(props: Workspace) {
  const { catalog, progress, update, busy } = props;
  const stage = catalog.stages[progress.stage];

  return (
    <div className="planner-guide">
      <header className="planner-page-title">
        <div>
          <p className="planner-eyebrow"><Compass size={14} /> Campaign guide</p>
          <h1>Leveling guide</h1>
          <p>Choose a stage to see its objectives and skill priorities.</p>
        </div>
        <span className="planner-patch">POE2 <strong>{catalog.version}</strong></span>
      </header>

      {stage ? (
        <div className="planner-guide-layout">
          <nav className="planner-stage-nav" aria-label="Guide stages">
            <h2 className="planner-eyebrow">Guide stages</h2>
            {catalog.stages.map((entry, index) => (
              <button
                type="button"
                className="planner-stage-button"
                aria-current={progress.stage === index ? 'step' : undefined}
                disabled={busy}
                key={index}
                onClick={() => { if (progress.stage !== index) update({ stage: index }); }}
              >
                <span className="planner-stage-number">{ordinal(index)}</span>
                <span><strong>{entry.title}</strong><small>Level {entry.level}</small></span>
                <ChevronRight size={14} />
              </button>
            ))}
          </nav>

          <div className="planner-stage-content">
            <header className="planner-stage-hero">
              <div className="planner-stage-orbit" aria-hidden="true"><Sparkles size={46} strokeWidth={0.85} /></div>
              <p className="planner-eyebrow">Stage {ordinal(progress.stage)} <span className="planner-divider">/</span> Level {stage.level}</p>
              <h2>{stage.title}</h2>
              {stage.notes && <p className="planner-stage-notes">{stage.notes}</p>}
            </header>

            <section className="planner-panel planner-checklist">
              <ObjectiveHeading stage={stage} progress={progress} />
              <ObjectiveList {...props} stage={stage} />
              {stage.objectives.length === 0 && <p className="planner-empty">No objectives for this stage.</p>}
            </section>

            <section className="planner-panel planner-priorities">
              <div className="planner-section-heading"><h2><Zap size={16} /> Skill priorities</h2></div>
              {stage.skills.length === 0 ? <p className="planner-empty">No skills listed for this stage.</p> : (
                <ul className="planner-priority-list">
                  {stage.skills.map((name) => {
                    const planned = progress.skills.find((skill) => skill.name === name);
                    const supports = compatibleSupports(catalog.gems, name);
                    return (
                      <li key={name}>
                        <div className="planner-priority-title">
                          <span className="planner-gem-icon"><Zap size={15} /></span>
                          <div><strong>{name}</strong><span>{planned ? 'In your plan' : 'Active skill'}</span></div>
                        </div>
                        {supports.length > 0 && (
                          <ul className="planner-chips" aria-label={`Compatible supports for ${name}`}>
                            {supports.map((support) => (
                              <li key={support.name} className={planned?.supports.includes(support.name) ? 'planner-chip-planned' : undefined}>
                                {planned?.supports.includes(support.name) && <Check size={12} aria-label="In your plan" />}{support.name}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <div className="planner-stage-pagination" aria-label="Stage navigation">
              <button className="planner-button" type="button" disabled={busy || progress.stage === 0} onClick={() => update({ stage: progress.stage - 1 })}>
                <ChevronLeft size={15} /> Previous stage
              </button>
              <button className="planner-button planner-button-accent" type="button" disabled={busy || progress.stage === catalog.stages.length - 1} onClick={() => update({ stage: progress.stage + 1 })}>
                Next stage <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      ) : <p className="planner-empty">No guide stage available.</p>}
    </div>
  );
}

export function Skills({ catalog, progress, update, busy }: Workspace) {
  const [selectedName, setSelectedName] = useState<string>();
  const activeGems = catalog.gems.filter((gem) => !gem.support);
  const gem = activeGems.find((entry) => entry.name === (selectedName ?? progress.skills[0]?.name)) ?? activeGems[0];
  const stage = catalog.stages[progress.stage];
  const planned = progress.skills.find((skill) => skill.name === gem?.name);
  const supports = gem ? compatibleSupports(catalog.gems, gem.name) : [];

  function toggleSkill(active: Gem) {
    update({ skills: planned
      ? progress.skills.filter((skill) => skill.name !== active.name)
      : [...progress.skills, { name: active.name, supports: [] }],
    });
  }

  function toggleSupport(support: Gem) {
    if (!planned) return;
    const next = planned.supports.includes(support.name)
      ? planned.supports.filter((name) => name !== support.name)
      : [...planned.supports, support.name];
    update({ skills: progress.skills.map((skill) => skill === planned ? { ...skill, supports: next } : skill) });
  }

  return (
    <div className="planner-skills">
      <header className="planner-page-title">
        <div>
          <p className="planner-eyebrow"><GemIcon size={14} /> Gem planner</p>
          <h1>Skills &amp; supports</h1>
          <p>Plan skills with selected compatible supports. Check sockets, attributes and Spirit in game.</p>
        </div>
        <span className="planner-patch"><strong>{progress.skills.length}</strong> {progress.skills.length === 1 ? 'SKILL' : 'SKILLS'} PLANNED</span>
      </header>

      {gem ? (
        <div className="planner-skills-layout">
          <section className="planner-panel planner-skill-list" aria-labelledby="planner-active-heading">
            <div className="planner-section-heading"><h2 id="planner-active-heading"><Zap size={16} /> Active skills</h2></div>
            {activeGems.map((entry) => {
              const skill = progress.skills.find((item) => item.name === entry.name);
              const priority = stage?.skills.includes(entry.name);
              return (
                <button
                  type="button" key={entry.name} className="planner-skill-button"
                  aria-pressed={gem.name === entry.name} onClick={() => setSelectedName(entry.name)}
                >
                  <span className="planner-gem-icon"><Zap size={15} /></span>
                  <span>
                    <strong>{entry.name}</strong>
                    <small>{skill ? `${skill.supports.length} ${skill.supports.length === 1 ? 'support' : 'supports'} planned` : priority ? 'Stage priority' : 'Active skill'}</small>
                  </span>
                  {skill ? <Check size={15} className="planner-skill-added" aria-label="In your plan" /> : <ChevronRight size={14} />}
                </button>
              );
            })}
          </section>

          <div className="planner-skill-content">
            <section className="planner-panel planner-selected-skill" aria-labelledby="planner-selected-heading">
              <div className="planner-selected-top">
                <span className="planner-gem-icon planner-gem-icon-large"><Zap size={25} strokeWidth={1.65} /></span>
                <div>
                  <p className="planner-eyebrow">{stage?.skills.includes(gem.name) ? 'Stage priority' : 'Active skill'}</p>
                  <h2 id="planner-selected-heading">{gem.name}</h2>
                </div>
                <button
                  className={`planner-button${planned ? '' : ' planner-button-accent'}`}
                  type="button" disabled={busy}
                  onClick={() => { setSelectedName(gem.name); toggleSkill(gem); }}
                >
                  {planned ? <><Minus size={15} /> Remove skill</> : <><Plus size={15} /> Add skill</>}
                </button>
              </div>
              {gem.description && <p className="planner-gem-description">{gem.description}</p>}
            </section>

            <section className="planner-panel planner-supports" aria-labelledby="planner-supports-heading">
              <div className="planner-section-heading">
                <h2 id="planner-supports-heading"><GemIcon size={16} /> Compatible supports</h2>
                <span className="planner-metric">{planned?.supports.length ?? 0} planned</span>
              </div>
              {supports.length === 0 ? <p className="planner-empty">No compatible supports listed for {gem.name}.</p> : (
                <>
                  {!planned && <p className="planner-support-hint">Add {gem.name} to your plan to choose supports.</p>}
                  <ul className="planner-support-list">
                    {supports.map((support) => {
                      const added = planned?.supports.includes(support.name);
                      return (
                        <li key={support.name}>
                          <span className="planner-gem-icon planner-support-icon"><GemIcon size={15} /></span>
                          <div><strong>{support.name}</strong>{support.description && <p>{support.description}</p>}</div>
                          <button
                            className={`planner-button planner-icon-button${added ? ' planner-support-added' : ''}`}
                            type="button" disabled={busy || !planned}
                            aria-label={`${added ? 'Remove' : 'Add'} ${support.name}`}
                            onClick={() => toggleSupport(support)}
                          >{added ? <Minus size={15} /> : <Plus size={15} />}</button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>
          </div>
        </div>
      ) : <p className="planner-empty">No active skills available.</p>}
    </div>
  );
}

export function Companion(props: Workspace) {
  const { catalog, progress, update, busy } = props;
  const stage = catalog.stages[progress.stage];
  const nextId = catalog.route.find((id) => !progress.allocated.includes(id));
  const next = nextId === undefined ? undefined : catalog.nodes.find((node) => node.id === nextId);

  return (
    <div className="planner-companion">
      <header className="planner-companion-header">
        <span className="planner-companion-mark"><Compass size={22} strokeWidth={1.5} /></span>
        <div><h1>Exile Atlas</h1><p>{catalog.build}</p></div>
        <span className="planner-eyebrow planner-companion-level">Lv. {progress.level}</span>
      </header>

      <div className="planner-companion-content">
        <section className="planner-panel planner-next-point">
          <div className="planner-section-heading">
            <h2><Route size={16} /> Next passive point</h2>
          </div>
          {next ? (
            <>
              <div className="planner-next-point-name"><span className="planner-gem-icon"><CircleDot size={16} /></span><strong>{next.name}</strong></div>
              {next.stats.length > 0 && <ul className="planner-point-stats">{next.stats.map((stat, index) => <li key={index}>{stat}</li>)}</ul>}
              <button className="planner-button planner-button-accent" type="button" disabled={busy} onClick={() => update({ allocated: [...progress.allocated, next.id] })}>
                <Plus size={15} /> Mark allocated
              </button>
            </>
          ) : <p className="planner-empty">{catalog.route.length > 0 ? 'Route complete.' : 'No passive route available.'}</p>}
        </section>

        {stage && (
          <section className="planner-panel planner-companion-objectives">
            <div className="planner-companion-stage">
              <p className="planner-eyebrow"><BookOpen size={13} /> Stage {ordinal(progress.stage)} <span className="planner-divider">/</span> Level {stage.level}</p>
              <p>{stage.title}</p>
            </div>
            <ObjectiveHeading stage={stage} progress={progress} />
            <ObjectiveList {...props} stage={stage} />
            {stage.objectives.length === 0 && <p className="planner-empty">No objectives for this stage.</p>}
          </section>
        )}
      </div>
    </div>
  );
}
