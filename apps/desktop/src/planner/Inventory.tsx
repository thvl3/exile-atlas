import { useState } from 'react';
import type { FormEvent } from 'react';
import { Gem as GemIcon } from 'lucide-react';
import type { Inventory } from '../contract';
import { GemArt } from '../GemArt';

export const attributes = [
  ['intelligence', 'Intelligence'], ['dexterity', 'Dexterity'], ['strength', 'Strength'], ['spirit', 'Spirit'],
] as const;

export const emptyInventory: Inventory = {
  skillGems: {}, supportGems: {}, levels: {}, sockets: {},
  intelligence: null, dexterity: null, strength: null, spirit: null,
};

const gemKinds = [
  { field: 'skillGems', label: 'Uncut Skill Gems', singular: 'Uncut Skill Gem', rank: 'Level', max: 20 },
  { field: 'supportGems', label: 'Uncut Support Gems', singular: 'Uncut Support Gem', rank: 'Tier', max: 5 },
] as const;

export function inventoryCosts(before: Inventory, after: Inventory) {
  return gemKinds.flatMap(({ field, rank, singular }) => Object.entries(before[field]).flatMap(([tier, owned]) => {
    const used = owned - (after[field][tier] ?? 0);
    return used > 0 ? [`${used} × ${rank} ${tier} ${singular}${used === 1 ? '' : 's'}`] : [];
  }));
}

function GemCounts({ kind, gems, busy, save }: {
  kind: typeof gemKinds[number]; gems: Record<string, number>; busy: boolean; save: (gems: Record<string, number>) => void;
}) {
  const [tier, setTier] = useState('1');
  const count = gems[tier] ?? 0;
  const stocked = Object.entries(gems).filter(([, amount]) => amount > 0);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = (event.currentTarget.elements.namedItem('count') as HTMLInputElement).valueAsNumber;
    if (value === count) return;
    const next = { ...gems };
    if (value === 0) delete next[tier];
    else next[tier] = value;
    save(next);
  }

  return (
    <form className="planner-inventory-group" aria-label={kind.label} onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>{kind.label}</legend>
        <div className="planner-stock">
          <span className="planner-gem-icon" aria-hidden="true"><GemArt name={kind.singular} size={30} /></span>
          <p className="planner-detail">{stocked.length ? stocked.map(([entry, amount]) => `${kind.rank} ${entry}: ${amount}`).join(' · ') : 'None recorded'}</p>
        </div>
        <div className="planner-fields">
          <label>{kind.rank}
            <select value={tier} onChange={(event) => setTier(event.target.value)}>
              {Array.from({ length: kind.max }, (_, index) => <option key={index + 1}>{index + 1}</option>)}
            </select>
          </label>
          <label>Count
            <input type="number" name="count" key={`${tier}:${count}`} defaultValue={count} min={0} max={4_294_967_295} step={1} required />
          </label>
          <button type="submit" className="planner-button quartz">Save count</button>
        </div>
      </fieldset>
    </form>
  );
}

export function InventoryEditor({ inventory, busy, save }: {
  inventory: Inventory; busy: boolean; save: (inventory: Inventory) => void;
}) {
  function submitAttributes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const next = { ...inventory };
    for (const [field] of attributes) {
      const value = values.get(field);
      next[field] = value === '' ? null : Number(value);
    }
    if (attributes.some(([field]) => next[field] !== inventory[field])) save(next);
  }

  return (
    <section className="planner-panel planner-inventory lens" aria-labelledby="planner-inventory-heading">
      <div className="planner-section-heading"><h2 id="planner-inventory-heading"><GemIcon size={16} /> Gem inventory</h2></div>
      <p className="planner-detail">Record the uncut gems you have in game. Updating these counts does not change your loadout.</p>
      <div className="planner-count-grid">
        {gemKinds.map((kind) => (
          <GemCounts key={kind.field} {...{ kind, busy }} gems={inventory[kind.field]} save={(gems) => save({ ...inventory, [kind.field]: gems })} />
        ))}
      </div>
      <form className="planner-inventory-group planner-attribute-form" aria-label="Character totals" onSubmit={submitAttributes}>
        <fieldset disabled={busy}>
          <legend>Character totals</legend>
          <p className="planner-detail">Copy totals from your character sheet with your gear equipped. Enter total Spirit before reservations. Blank means unknown.</p>
          <div className="planner-fields">
            {attributes.map(([field, label]) => (
              <label key={`${field}:${inventory[field]}`}>{label}
                <input type="number" name={field} defaultValue={inventory[field] ?? ''} placeholder="Unknown" min={0} max={4_294_967_295} step={1} />
              </label>
            ))}
            <button className="planner-button quartz" type="submit">Save totals</button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

export function SkillRecord({ name, inventory, busy, save }: {
  name: string; inventory: Inventory; busy: boolean; save: (inventory: Inventory) => void;
}) {
  const level = inventory.levels[name];
  const sockets = inventory.sockets[name];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const old = [level, sockets];
    const fields = ['levels', 'sockets'] as const;
    const next = { ...inventory };
    let changed = false;
    fields.forEach((field, index) => {
      const value = values.get(field);
      const amount = value === '' ? undefined : Number(value);
      if (amount === old[index]) return;
      changed = true;
      const entries = { ...inventory[field] };
      if (amount === undefined) delete entries[name];
      else entries[name] = amount;
      next[field] = entries;
    });
    if (changed) save(next);
  }

  return (
    <form className="planner-inventory-group planner-skill-record" aria-label={`${name} gem record`} onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>Actual gem level and sockets</legend>
        <p className="planner-detail">Record the gem’s own level before gear bonuses and its total support slots. Leave unknown values blank.</p>
        <div className="planner-fields">
          <label>Gem level<input name="levels" type="number" key={`${name}:${level}`} defaultValue={level} placeholder="Unknown" min={1} max={20} step={1} /></label>
          <label>Support slots<input name="sockets" type="number" key={`${name}:${sockets}`} defaultValue={sockets} placeholder="Unknown" min={2} max={5} step={1} /></label>
          <button className="planner-button quartz" type="submit">Save gem details</button>
        </div>
      </fieldset>
    </form>
  );
}
