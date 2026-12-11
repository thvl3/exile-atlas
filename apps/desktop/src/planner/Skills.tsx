import { useState } from 'react';
import { Check, ChevronRight, Gem as GemIcon, Link2, Minus, Plus, Zap } from 'lucide-react';
import type { Gem, GemEdit, Inventory, Workspace } from '../contract';
import { GemArt } from '../GemArt';
import { attributes, emptyInventory, InventoryEditor, inventoryCosts, SkillRecord } from './Inventory';
import { actionLabels } from './gemLabels';

function GemRecommendation({ progress, busy, update, inventory }: Pick<Workspace, 'progress' | 'busy' | 'update'> & { inventory: Inventory }) {
  const [review, setReview] = useState<{ revision: number; kind: 'edit' | 'swap'; edit: GemEdit }>();
  const advice = progress.guidance?.gem;
  if (!advice) return null;
  const { edit, swap } = advice;
  const current = review && review.revision === progress.revision && review.edit === advice[review.kind] ? review : undefined;
  const costs = current ? inventoryCosts(inventory, current.edit.inventory) : [];
  const loadoutChanges = current?.edit.skills.filter((skill) => {
    const before = progress.skills.find((item) => item.name === skill.name);
    return !before || before.supports.length !== skill.supports.length || before.supports.some((support, index) => support !== skill.supports[index]);
  });
  const removed = current ? progress.skills.filter((skill) => !current.edit.skills.some((item) => item.name === skill.name)) : [];
  const isSwap = current?.kind === 'swap';

  return (
    <section className="planner-panel planner-recommendation lens" aria-labelledby="planner-recommendation-heading">
      <div className="planner-recommendation-lead">
        {advice.target && (
          <span className="planner-gem-icon planner-recommendation-art" aria-hidden="true"><GemArt name={advice.target} size={52} /></span>
        )}
        <div>
          <div className="planner-section-heading"><h2 id="planner-recommendation-heading"><Zap size={16} /> {actionLabels[advice.action] ?? 'Next gem step'}</h2></div>
          {advice.target && <p className="planner-recommendation-target">{advice.target}</p>}
          <p>{advice.reason}</p>
          {advice.prerequisite && <p className="planner-detail">{advice.prerequisite}</p>}
        </div>
      </div>
      {edit && (
        <div className="planner-actions">
          <button className="planner-button prism" type="button" disabled={busy}
            aria-expanded={current?.kind === 'edit'} onClick={() => setReview({ revision: progress.revision, kind: 'edit', edit })}
          >Review gem change</button>
        </div>
      )}
      {(swap || advice.swapReason) && (
        <div className="planner-swap">
          {advice.action !== 'swap' && <h3>Spark to Arc transition</h3>}
          {advice.swapReason && <p>{advice.swapReason}</p>}
          {swap && (
            <div className="planner-actions">
              <button className={`planner-button ${advice.action === 'swap' ? 'prism' : 'quartz'}`} type="button" disabled={busy}
                aria-expanded={current?.kind === 'swap'} onClick={() => setReview({ revision: progress.revision, kind: 'swap', edit: swap })}
              >Preview Spark to Arc</button>
            </div>
          )}
        </div>
      )}
      {current && (
        <section className="planner-gem-review" aria-labelledby="planner-gem-review-heading">
          <h3 id="planner-gem-review-heading">{isSwap ? 'Review Spark to Arc' : 'Review gem change'}</h3>
          <ol>{current.edit.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          <p><strong>Inventory cost:</strong> {costs.length ? costs.join(' · ') : 'No uncut gems consumed'}</p>
          {!!(loadoutChanges?.length || removed.length) && (
            <ul aria-label="Loadout changes">
              {loadoutChanges?.map(({ name, supports }) => <li key={name}>{name}: {supports.length ? supports.join(' + ') : 'No supports linked'}</li>)}
              {removed.map(({ name }) => <li key={name}>{name}: Stop tracking</li>)}
            </ul>
          )}
          <p className="planner-detail">Make the change in game, then confirm to record it as one undoable edit. The planner does not interact with the game.</p>
          <div className="planner-actions">
            <button className="planner-button quartz" type="button" disabled={busy} onClick={() => setReview(undefined)}>Cancel</button>
            <button className="planner-button prism" type="button" disabled={busy}
              onClick={() => update({ skills: current.edit.skills, inventory: current.edit.inventory })}
            >{isSwap ? 'Confirm Arc transition' : 'Confirm gem change'}</button>
          </div>
        </section>
      )}
    </section>
  );
}

function GemRequirements({ gem, inventory }: { gem: Gem; inventory: Inventory }) {
  const requirements = attributes.flatMap(([key, label]) => {
    const cost = gem[key];
    if (!cost) return [];
    return [`${gem.support ? '+' : ''}${cost} ${label}${inventory[key] == null ? ' (total unknown)' : ''}`];
  });
  const cut = gem.tier && (gem.support ? `Tier ${gem.tier} support cut · ${inventory.supportGems[String(gem.tier)] ?? 0} uncut tracked`
    : `Level ${gem.tier} uncut ${gem.spirit ? 'Spirit' : 'Skill'} gem`);
  const lines = [cut, gem.level ? `Character level ${gem.level}` : '', ...requirements].filter(Boolean);
  return lines.length ? <p className="planner-requirements">{lines.join(' · ')}</p> : null;
}

export function Skills({ catalog, progress, update, busy }: Workspace) {
  const [selectedName, setSelectedName] = useState<string>();
  const inventory = progress.inventory ?? emptyInventory;
  const activeGems = catalog.gems.filter((gem) => !gem.support);
  const gem = activeGems.find((entry) => entry.name === (selectedName ?? progress.skills[0]?.name)) ?? activeGems[0];
  const stage = catalog.stages[progress.stage];
  const planned = progress.skills.find((skill) => skill.name === gem?.name);
  const supports = gem ? catalog.gems.filter((entry) => entry.support && entry.compatible.includes(gem.name)) : [];
  const capacity = gem ? inventory.sockets[gem.name] : undefined;
  const noSpace = capacity !== undefined && (planned?.supports.length ?? 0) >= capacity;
  const blocked = capacity === undefined ? 'Record the gem’s actual support slots before adding a link.'
    : noSpace ? 'All tracked support slots are filled. Remove a link or record a socket upgrade first.' : '';

  function toggleSkill(active: Gem) {
    setSelectedName(active.name);
    if (!planned) {
      update({ skills: [...progress.skills, { name: active.name, supports: [] }] });
      return;
    }
    const levels = { ...inventory.levels };
    const sockets = { ...inventory.sockets };
    delete levels[active.name];
    delete sockets[active.name];
    update({ skills: progress.skills.filter((skill) => skill !== planned), inventory: { ...inventory, levels, sockets } });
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
          <p>Track your setup and review what to cut, keep or upgrade next.</p>
        </div>
        <span className="planner-patch"><strong>{progress.skills.length}</strong> {progress.skills.length === 1 ? 'SKILL' : 'SKILLS'} TRACKED</span>
      </header>

      <GemRecommendation {...{ progress, busy, update, inventory }} />

      <div className="planner-skills-layout" data-empty={!gem || undefined}>
        {gem ? <>
          <section className="planner-panel planner-skill-list" aria-labelledby="planner-active-heading">
            <div className="planner-section-heading">
              <h2 id="planner-active-heading"><Zap size={16} /> Active gems</h2>
              <span className="planner-metric">{activeGems.length}</span>
            </div>
            {activeGems.map((entry) => {
              const skill = progress.skills.find((item) => item.name === entry.name);
              const priority = stage?.skills.includes(entry.name);
              return (
                <button type="button" key={entry.name} className="planner-skill-button"
                  aria-pressed={gem.name === entry.name} onClick={() => setSelectedName(entry.name)}
                >
                  <span className="planner-gem-icon" aria-hidden="true"><GemArt name={entry.name} size={36} /></span>
                  <span>
                    <strong>{entry.name}</strong>
                    <small>{skill ? `Tracked · ${skill.supports.length} linked` : priority ? 'Stage priority' : 'Not tracked'}</small>
                  </span>
                  {skill ? <Check size={15} className="planner-skill-added" aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                </button>
              );
            })}
          </section>

          <div className="planner-skill-content">
            <section className="planner-panel planner-selected-skill lens" aria-labelledby="planner-selected-heading">
              <div className="planner-selected-top">
                <span className="planner-gem-icon planner-gem-icon-large" aria-hidden="true"><GemArt name={gem.name} size={76} /></span>
                <div>
                  <p className="planner-eyebrow">{stage?.skills.includes(gem.name) ? 'Stage priority' : 'Active gem'}</p>
                  <h2 id="planner-selected-heading">{gem.name}</h2>
                </div>
                <button className={`planner-button ${planned ? 'quartz' : 'prism'}`} type="button" disabled={busy} onClick={() => toggleSkill(gem)}>
                  {planned ? <><Minus size={15} /> Stop tracking</> : <><Plus size={15} /> Track owned gem</>}
                </button>
              </div>
              {gem.description && <p className="planner-gem-description">{gem.description}</p>}
              <GemRequirements {...{ gem, inventory }} />
              <p className="planner-detail">Manual tracking records what you already own or have linked. It does not spend uncut gems.</p>
              {planned && <SkillRecord name={gem.name} {...{ inventory, busy }} save={(inventory) => update({ inventory })} />}
            </section>

            <section className="planner-panel planner-supports lens" aria-labelledby="planner-supports-heading">
              <div className="planner-section-heading">
                <h2 id="planner-supports-heading"><Link2 size={16} /> Compatible supports</h2>
                <span className="planner-metric">{planned?.supports.length ?? 0} / {capacity ?? '?'} support sockets</span>
              </div>
              {!!(capacity || planned?.supports.length) && (
                <ol className="planner-socket-line" aria-label={`Tracked support sockets for ${gem.name}`}>
                  {Array.from({ length: Math.max(capacity ?? 0, planned?.supports.length ?? 0) }, (_, index) => {
                    const name = planned?.supports[index];
                    return (
                      <li key={index} data-filled={!!name || undefined}>
                        <span className="planner-gem-icon" aria-hidden="true">
                          {name ? <GemArt name={name} size={32} /> : <span className="planner-socket-empty" />}
                        </span>
                        <small>{name ?? 'Open socket'}</small>
                      </li>
                    );
                  })}
                </ol>
              )}
              {supports.length === 0 ? <p className="planner-empty">No compatible supports listed for {gem.name}.</p> : (
                <>
                  {!planned ? <p className="planner-support-hint">Track {gem.name} before recording links.</p>
                    : blocked ? <p className="planner-support-hint" id="planner-support-check">{blocked}</p>
                    : <p className="planner-support-hint">Track your character totals to check support requirements.</p>}
                  <ul className="planner-support-list">
                    {supports.map((support) => {
                      const added = planned?.supports.includes(support.name);
                      return (
                        <li key={support.name} data-linked={added || undefined}>
                          <span className="planner-gem-icon planner-support-icon" aria-hidden="true"><GemArt name={support.name} size={40} /></span>
                          <div>
                            <div className="planner-support-name">
                              <strong>{support.name}</strong>
                              {added && <span className="planner-linked-label">Linked</span>}
                            </div>
                            {support.description && <p>{support.description}</p>}
                            <GemRequirements gem={support} inventory={inventory} />
                          </div>
                          <button className="planner-button planner-icon-button quartz"
                            type="button" disabled={busy || !planned || (!added && !!blocked)}
                            aria-label={`${added ? 'Remove' : 'Add'} ${support.name}`}
                            aria-describedby={planned && !added && blocked ? 'planner-support-check' : undefined}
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
        </> : <p className="planner-empty">No active skills available.</p>}
        <InventoryEditor {...{ inventory, busy }} save={(inventory) => update({ inventory })} />
      </div>
    </div>
  );
}
