import { useId, useState } from 'react';
import type { Track, Workspace } from '../contract';

const MAX_COUNT = 0xffff_ffff;

function ConfirmedNumber({ label, value, busy, help, options, save }: {
  label: string; value: number | null | undefined; busy: boolean; help: string; options?: readonly number[];
  save: (value: number | null) => void;
}) {
  const id = useId();
  const saved = value == null ? '' : String(value);
  const [draft, setDraft] = useState<{ from: string; value: string }>();
  if (draft && draft.from !== saved) setDraft(undefined);
  const text = draft?.from === saved ? draft.value : saved;
  const number = text === '' ? null : Number(text);
  const valid = number == null || (Number.isInteger(number) && number >= 0 && number <= MAX_COUNT);
  const change = (value: string) => setDraft({ from: saved, value });

  return (
    <form className="atlas-point-field" onSubmit={(event) => {
      event.preventDefault();
      if (!busy && valid && number !== (value ?? null)) save(number);
    }}>
      <label htmlFor={id}>{label}</label>
      <p id={`${id}-help`}>{help}</p>
      <div>
        {options ? <select id={id} className="atlas-input" value={text} disabled={busy}
          aria-describedby={`${id}-help`} onChange={(event) => change(event.target.value)}>
          <option value="">Unknown</option>
          {options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select> : <input id={id} className="atlas-input" type="number" min={0} max={MAX_COUNT} step={1}
          placeholder="Unknown" value={text} readOnly={busy} aria-describedby={`${id}-help`}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Escape') setDraft(undefined); }} />}
        <button type="submit" className="atlas-secondary quartz" disabled={busy || !valid || number === (value ?? null)}
          aria-label={`Save ${label.toLowerCase()}`}>Save</button>
      </div>
    </form>
  );
}

const trialCounts = [0, 1, 2, 3, 4] as const;

function Budget({ track }: { track: Track | undefined }) {
  if (!track) return <p>Point budget unavailable.</p>;
  const discrepancy = track.spent - track.budget;
  return <>
    <p className="atlas-budget-count">{track.spent} allocated / {track.budget} confirmed · {track.remaining} available</p>
    {discrepancy > 0 && <p className="atlas-discrepancy" role="status">
      {discrepancy} {discrepancy === 1 ? 'point exceeds' : 'points exceed'} the confirmed budget. Saved allocations stay in place.
      Verify your earned points below, or remove nodes from your plan if they are not allocated in game.
    </p>}
  </>;
}

export function PointControls({ catalog, progress, update, busy }: Workspace) {
  const id = useId();
  const graph = catalog.ascendancy;
  const trials = progress.trials;
  return (
    <div className="atlas-point-controls">
      <section aria-labelledby={`${id}-regular`}>
        <h2 id={`${id}-regular`}>Regular points</h2>
        <Budget track={progress.guidance?.regular} />
        <ConfirmedNumber label="Quest reward points" value={progress.questPoints} busy={busy}
          help="Count passive points you have actually claimed, not quests completed. Leave blank if unknown; enter 0 if you have confirmed none."
          save={(questPoints) => update({ questPoints })} />
        <ConfirmedNumber label="Manual total points" value={progress.manualPoints} busy={busy}
          help="Optional total earned, including points already allocated. This replaces the level and quest total. Clear it to use confirmed rewards again."
          save={(manualPoints) => update({ manualPoints })} />
      </section>
      <section aria-labelledby={`${id}-ascendancy`}>
        <h2 id={`${id}-ascendancy`}>Ascendancy points</h2>
        <Budget track={progress.guidance?.ascendancy} />
        <ConfirmedNumber label="Confirmed trial rewards" value={trials} busy={busy} options={trialCounts}
          help="Count only trial rewards that granted you an Ascendancy point pair. Repeating a trial without earning points does not count."
          save={(count) => update({ trials: count })} />
        {graph && graph.route.length > 0 && <>
          <h3>Stormweaver trial pairs</h3>
          {(progress.guideVersion ?? 1) === 1 && <p>These pairs are from the updated guide; the original guide leaves Ascendancy planning manual.</p>}
          <ol className="atlas-trial-pairs">
            {trialCounts.slice(1).map((reward) => {
              const ids = graph.route.slice((reward - 1) * 2, reward * 2);
              if (ids.length !== 2) return null;
              const unlocked = trials != null && trials >= reward;
              return <li key={reward}>
                <span>{ids.map((id) => graph.nodes.find((node) => node.id === id)?.name ?? `Passive ${id}`).join(' → ')}</span>
                <span>{trials == null ? 'Reward unknown' : unlocked ? 'Reward confirmed' : 'Reward not confirmed'}</span>
              </li>;
            })}
          </ol>
          <p>Force of Will takes damage from Mana before Life. Before choosing it, check whether you have enough free Mana to keep casting under pressure.</p>
        </>}
      </section>
    </div>
  );
}
