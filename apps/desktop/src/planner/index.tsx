import { useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Compass, ListChecks, Zap } from 'lucide-react';
import type { Catalog, Progress, Stage, Workspace } from '../contract';
import { GemArt } from '../GemArt';
import { usePreferences } from '../shell/preferences';
import './planner.css';
import './gem-sockets.css';

export { Companion } from './Companion';
export { Skills } from './Skills';

function StageObjectives({ stage, index, preview, progress, update, busy }: Workspace & {
  stage: Stage; index: number; preview: boolean;
}) {
  const objectives = stage.objectives.map((label, position) => {
    const id = stage.objectiveIds?.[position] ?? `${index}:${position}`;
    return { label, id, checked: progress.checked.includes(id) };
  });
  const count = objectives.filter((objective) => objective.checked).length;
  return (
    <section className="planner-panel planner-checklist lens">
      <div className="planner-section-heading">
        <h2><ListChecks size={16} /> Objectives</h2>
        <span className="planner-metric">{count} / {objectives.length} complete</span>
      </div>
      {objectives.length ? (
        <>
          <progress aria-label="Stage objectives completed" value={count} max={objectives.length} />
          <ul className="planner-objectives">
            {objectives.map(({ label, id, checked }) => (
              <li key={id}>
                <label className="planner-objective">
                  <input
                    type="checkbox" checked={checked} disabled={preview || busy}
                    onChange={() => update({
                      checked: checked ? progress.checked.filter((entry) => entry !== id) : [...progress.checked, id],
                    })}
                  />
                  <span className="planner-checkbox" aria-hidden="true"><Check size={12} strokeWidth={2.5} /></span>
                  <span>{label}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="planner-empty">No objectives for this stage.</p>}
    </section>
  );
}

function stageLoadout(stages: Stage[], index: number) {
  for (let i = index; i >= 0; i--) {
    const links = stages[i].loadout;
    if (links?.length) return links;
  }
  return undefined;
}

function StageLoadout({ catalog, index, progress }: { catalog: Catalog; index: number; progress: Workspace['progress'] }) {
  const loadout = stageLoadout(catalog.stages, index);
  const targets = loadout ?? catalog.stages[index].skills.map((name) => ({ name, supports: [] }));
  const extras = progress.skills.filter((skill) => !targets.some((target) => target.name === skill.name));
  if (!targets.length && !extras.length) return null;

  return (
    <section className="planner-panel planner-priorities lens">
      <div className="planner-section-heading"><h2><Zap size={16} /> {loadout ? 'Target loadout' : 'Skill priorities'}</h2></div>
      {loadout && <p className="planner-empty">Links are in priority order. Keep using your current setup until you can make the changes in game.</p>}
      <ul className="planner-priority-list">
        {targets.map(({ name, supports }) => {
          const tracked = progress.skills.find((skill) => skill.name === name);
          const level = progress.inventory?.levels[name];
          const capacity = progress.inventory?.sockets[name];
          const outside = loadout ? tracked?.supports.filter((support) => !supports.includes(support)) ?? [] : [];
          return (
            <li key={name}>
              <div className="planner-priority-title">
                <span className="planner-gem-icon" aria-hidden="true"><GemArt name={name} size={34} /></span>
                <div>
                  <strong>{name}</strong>
                  <span>{tracked ? `Tracked${level ? ` · Gem level ${level}` : ''} · ${tracked.supports.length} / ${capacity ?? '?'} support sockets` : 'Not tracked'}</span>
                </div>
              </div>
              {supports.length > 0 && (
                <ol className="planner-link-list" aria-label={`Target links for ${name}`}>
                  {supports.map((support) => {
                    const linked = tracked?.supports.includes(support);
                    const elsewhere = linked ? [] : progress.skills.filter((skill) => skill.supports.includes(support)).map((skill) => skill.name);
                    return (
                      <li key={support} data-linked={linked || undefined}>
                        <div className="planner-target-link">
                          <span className="planner-gem-icon" aria-hidden="true"><GemArt name={support} size={24} /></span>
                          <div>
                            <strong>{support}</strong>
                            <span>{linked ? 'Linked' : elsewhere.length ? `Linked to ${elsewhere.join(', ')}` : 'Not linked'}</span>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              {outside.length > 0 && <p className="planner-detail">Other tracked links: {outside.join(', ')}.</p>}
            </li>
          );
        })}
      </ul>
      {extras.length > 0 && (
        <p className="planner-detail">Also tracked: {extras.map(({ name, supports }) => [name, ...supports].join(' + ')).join('; ')}.</p>
      )}
    </section>
  );
}

function StepList({ title, items, ordered }: { title: string; items?: string[]; ordered?: boolean }) {
  if (!items?.length) return null;
  const List = ordered ? 'ol' : 'ul';
  return (
    <section className="planner-stage-detail">
      <h3>{title}</h3>
      <List>{items.map((item) => <li key={item}>{item}</li>)}</List>
    </section>
  );
}

export function Guide(props: Workspace) {
  const { catalog, progress, update, busy } = props;
  const openGuidance = usePreferences((state) => state.openGuidance);
  const [selection, selectStage] = useState<{ index: number; stage: number; version: Progress['guideVersion'] }>();
  const index = selection && selection.stage === progress.stage && selection.version === progress.guideVersion ? selection.index : progress.stage;
  const stage = catalog.stages[index];
  const preview = index !== progress.stage;
  const advice = progress.guidance?.gem;

  function inspect(index: number) {
    selectStage(index === progress.stage ? undefined : { index, stage: progress.stage, version: progress.guideVersion });
  }

  return (
    <div className="planner-guide">
      <header className="planner-page-title">
        <div>
          <p className="planner-eyebrow"><Compass size={14} /> Campaign guide</p>
          <h1>Leveling guide</h1>
          <p>Inspect any stage without changing the one you’re tracking.</p>
        </div>
        <span className="planner-patch">POE2 <strong>{catalog.version}</strong></span>
      </header>

      {stage ? (
        <div className="planner-guide-layout">
          <nav className="planner-stage-nav" aria-label="Guide stages">
            <h2 className="planner-eyebrow">Guide stages</h2>
            <ol className="planner-stage-route">
              {catalog.stages.map((entry, position) => (
                <li key={entry.title}>
                  <button
                    type="button" className="planner-stage-button" aria-current={progress.stage === position ? 'step' : undefined}
                    aria-pressed={position === index} onClick={() => inspect(position)}
                  >
                    <span className="planner-stage-number">{String(position + 1).padStart(2, '0')}</span>
                    <span><strong>{entry.title}</strong><small>{progress.stage === position ? 'Tracked stage' : `Level ${entry.level} guide marker`}</small></span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <div className="planner-stage-content">
            <header className="planner-stage-hero lens" data-preview={preview || undefined}>
              <div className="planner-stage-orbit" aria-hidden="true"><Compass size={88} strokeWidth={0.5} /></div>
              <p className="planner-eyebrow">{preview ? 'Preview · ' : ''}Stage {String(index + 1).padStart(2, '0')} <span className="planner-divider">/</span> Level {stage.level} guide marker</p>
              <h2>{stage.title}</h2>
              {stage.checkpoint ? <p className="planner-detail">Guide target: {stage.checkpoint} planned regular passives. This is not an earned point count.</p> : null}
              {stage.notes && <p className="planner-stage-notes">{stage.notes}</p>}
            </header>

            {preview ? (
              <section className="planner-panel planner-stage-preview lens" aria-label="Stage preview">
                <p>Preview only. Your tracked stage is <strong>{catalog.stages[progress.stage]?.title}</strong>.</p>
                <div className="planner-actions">
                  <button type="button" className="planner-button quartz" onClick={() => inspect(progress.stage)}>Back to tracked stage</button>
                  <button type="button" className="planner-button prism" disabled={busy} onClick={() => update({ stage: index })}>Track this stage</button>
                </div>
              </section>
            ) : advice?.reason && (
              <section className="planner-panel planner-stage-advice lens" aria-label="Gem guidance">
                <div className="planner-section-heading"><h2><Zap size={16} /> Next gem step{advice.target ? ` · ${advice.target}` : ''}</h2></div>
                <p>{advice.reason}</p>
                {advice.prerequisite && <p className="planner-detail">{advice.prerequisite}</p>}
                <div className="planner-actions"><button type="button" className="planner-button prism" onClick={() => openGuidance('skills')}>Open Skills <ArrowRight size={15} /></button></div>
              </section>
            )}

            <div className="planner-journal">
              <StageObjectives {...props} stage={stage} index={index} preview={preview} />
              <StageLoadout catalog={catalog} index={index} progress={progress} />

              <div className="planner-journal-main">
                {!!(stage.shopping?.length || stage.requirements?.length || stage.upgrades?.length || stage.fallback) && (
                  <section className="planner-panel planner-field-notes">
                    <div className="planner-section-heading"><h2><ListChecks size={16} /> Gems and sockets</h2></div>
                    <StepList title="Shopping order" items={stage.shopping} ordered />
                    <StepList title="Socket & upgrade priorities" items={stage.upgrades} ordered />
                    <StepList title="Requirements to check in game" items={stage.requirements} />
                    {stage.fallback && <div className="planner-stage-detail"><h3>Fallback</h3><p>{stage.fallback}</p></div>}
                  </section>
                )}

                {!!(stage.packs || stage.boss || stage.gear?.length || stage.granted?.length) && (
                  <section className="planner-panel planner-field-notes">
                    <div className="planner-section-heading"><h2><Compass size={16} /> How to play this stage</h2></div>
                    {stage.packs && <div className="planner-stage-detail"><h3>Packs</h3><p>{stage.packs}</p></div>}
                    {stage.boss && <div className="planner-stage-detail"><h3>Bosses</h3><p>{stage.boss}</p></div>}
                    <StepList title="Equipment priorities" items={stage.gear} ordered />
                    <StepList title="Optional weapon-granted skills (not gem cuts)" items={stage.granted} />
                  </section>
                )}
              </div>
            </div>

            {index === catalog.stages.length - 1 && (
              <section className="planner-panel lens">
                <div className="planner-section-heading"><h2>End of current guide</h2></div>
                <p className="planner-detail">This guide plans {catalog.route.length} regular passives. Reaching its last stage does not complete the campaign or allocate those points.</p>
                <div className="planner-actions"><button type="button" className="planner-button prism" onClick={() => openGuidance('tree')}>Plan on the passive tree</button></div>
              </section>
            )}

            <div className="planner-stage-pagination" aria-label="Stage navigation">
              <button className="planner-button quartz" type="button" disabled={index === 0} onClick={() => inspect(index - 1)}>
                <ChevronLeft size={15} /> Previous stage
              </button>
              <button className="planner-button quartz" type="button" disabled={index === catalog.stages.length - 1} onClick={() => inspect(index + 1)}>
                Next stage <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      ) : <p className="planner-empty">No guide stage available.</p>}
    </div>
  );
}
