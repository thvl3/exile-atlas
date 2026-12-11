import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FileUp, GitCompareArrows, Inbox, Package, RefreshCw } from 'lucide-react';
import { dismissProposal, getReview, previewBuild, previewItem } from '../bridge';
import type { Build, BuildEntry, Comparison, Item, Pending, Workspace } from '../contract';
import { usePreferences } from '../shell/preferences';
import './insights.css';

const BUILD_LIMIT = 256 * 1024;
const ITEM_LIMIT = 16 * 1024;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : 'The local service could not complete this action.';
}

function slotLabel(slot: string) {
  return slot.replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}

function useImport<T>(parse: (text: string) => Promise<T>, limit: number, saved?: string | null) {
  const [draft, setDraft] = useState('');
  const [submitted, setSubmitted] = useState<string>();
  const [inputError, setInputError] = useState('');
  const tooLarge = `This import exceeds the ${limit / 1024} KiB limit.`;
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: async (source: string | File) => {
      if (typeof source !== 'string') {
        if (!source.name.toLowerCase().endsWith('.build')) throw new Error('Choose a PoE 2 .build file.');
        if (source.size > limit) throw new Error(tooLarge);
      }
      const raw = typeof source === 'string' ? source : await source.text();
      if (raw.length > limit || new TextEncoder().encode(raw).length > limit) throw new Error(tooLarge);
      if (!raw.trim()) throw new Error('Paste non-empty import text.');
      return { raw, value: await parse(raw) };
    },
    onSuccess: ({ raw }) => setDraft(raw),
  });
  const reset = mutation.reset;

  useEffect(() => {
    if (submitted !== undefined && saved === submitted) {
      setDraft('');
      setSubmitted(undefined);
      reset();
    }
  }, [reset, saved, submitted]);

  function edit(text: string) {
    mutation.reset();
    setSubmitted(undefined);
    if (text.length > limit) {
      setDraft('');
      setInputError(tooLarge);
    } else {
      setDraft(text);
      setInputError('');
    }
  }

  function preview(source: string | File) {
    setInputError('');
    setSubmitted(undefined);
    mutation.mutate(source);
  }

  return {
    draft, edit, preview, setSubmitted, pending: mutation.isPending, result: mutation.data,
    error: inputError || (mutation.isError ? errorText(mutation.error) : ''),
  };
}

function TextList({ lines }: { lines: string[] }) {
  return <ul className="review-text-list">{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>;
}

function LevelWindow({ from, to }: { from: number; to: number }) {
  return <span className="review-window">{from === to ? `Level ${from}` : `Levels ${from}–${to}`}</span>;
}

function Entry({ entry }: { entry: BuildEntry }) {
  return <>
    <div className="review-entry"><strong>{entry.name ?? entry.id}</strong><LevelWindow from={entry.from} to={entry.to} />{entry.weaponSet != null && <span className="review-window">Weapon set {entry.weaponSet}</span>}</div>
    {entry.note && <p>{entry.note}</p>}
  </>;
}

function BuildDetails({ build }: { build: Build }) {
  return <div className="review-build-details">
    {(build.author || build.ascendancy) && <p className="review-meta">{[build.ascendancy, build.author && `By ${build.author}`].filter(Boolean).join(' · ')}</p>}
    {build.description && <p className="review-description">{build.description}</p>}
    <details>
      <summary>Passives <span>{build.passives.length}</span></summary>
      {build.passives.length ? <ul className="review-build-list">{build.passives.map((entry, index) => <li key={index}><Entry entry={entry} /></li>)}</ul> : <p>No passive targets.</p>}
    </details>
    <details>
      <summary>Skills &amp; supports <span>{build.skills.length}</span></summary>
      {build.skills.length ? <ul className="review-build-list">{build.skills.map(({ gem, supports }, index) => (
        <li key={index}><Entry entry={gem} />
          {supports.length > 0 && <ul aria-label="Supports" className="review-build-supports">{supports.map((support, i) => <li key={i}><Entry entry={support} /></li>)}</ul>}
        </li>
      ))}</ul> : <p>No skill targets.</p>}
    </details>
    <details>
      <summary>Equipment targets <span>{build.slots.length}</span></summary>
      {build.slots.length ? <ul className="review-build-list">{build.slots.map(({ id, slot, unique, note, from, to }, index) => (
        <li key={index}>
          <div className="review-entry"><strong>{slot ? slotLabel(slot) : id}{unique ? ` · ${unique}` : ''}</strong><LevelWindow from={from} to={to} /></div>
          {note && <p>{note}</p>}
        </li>
      ))}</ul> : <p>No equipment targets.</p>}
    </details>
    {build.warnings.length > 0 && <details open><summary>Build import notes <span>{build.warnings.length}</span></summary><TextList lines={build.warnings} /></details>}
  </div>;
}

function TargetImport({ progress, busy, update }: Workspace) {
  const id = useId();
  const form = useImport(previewBuild, BUILD_LIMIT, progress.target);
  const disabled = busy || form.pending;
  const result = form.result;
  return <section id="review-target" tabIndex={-1} className="review-station" aria-labelledby={`${id}-title`}>
    <div className="review-station-heading"><FileUp size={19} aria-hidden="true" /><h2 id={`${id}-title`}>Comparison target</h2></div>
    <p>Import a PoE 2 <code>.build</code> to compare against. It never replaces your leveling guide.</p>
    <form onSubmit={(event) => { event.preventDefault(); if (!disabled && form.draft) form.preview(form.draft); }}>
      <label className="review-field-label" htmlFor={`${id}-file`}>Open .build file</label>
      <input id={`${id}-file`} className="review-file" type="file" accept=".build" disabled={disabled} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) form.preview(file);
      }} />
      <label className="review-field-label" htmlFor={`${id}-paste`}>Paste .build content</label>
      <textarea id={`${id}-paste`} rows={3} spellCheck={false} value={form.draft} disabled={disabled} onChange={(event) => form.edit(event.target.value)} />
      <div className="review-actions"><button type="submit" className="quartz" disabled={disabled || !form.draft}>Preview build</button></div>
    </form>
    {form.pending && <p role="status">Reading build preview…</p>}
    {form.error && <p className="review-error" role="alert">{form.error}</p>}
    {result && <div className="review-preview">
      <p className="atlas-kicker" role="status">{result.raw === progress.target ? 'Already the comparison target' : 'Build preview · not saved'}</p>
      <h3>{result.value.name}</h3>
      <BuildDetails build={result.value} />
      <div className="review-actions"><button type="button" className="prism" disabled={disabled || result.raw === progress.target} onClick={() => {
        form.setSubmitted(result.raw);
        update({ target: result.raw });
      }}>Set comparison target</button></div>
    </div>}
    {progress.target && <div className="review-actions"><button type="button" className="quartz" disabled={disabled} onClick={() => update({ target: null })}>Clear comparison target</button></div>}
  </section>;
}

function ItemDetails({ item }: { item: Item }) {
  return <div className="review-item">
    <strong>{item.name}</strong>
    <p className="review-meta">{[item.rarity, item.itemClass, item.base !== item.name && item.base].filter(Boolean).join(' · ')}</p>
    <dl>{([
      ['Properties', item.properties], ['Requirements', item.requirements], ['Modifiers', item.modifiers], ['Flags', item.flags],
    ] as const).map(([label, lines]) => lines.length > 0 && <div key={label}><dt>{label}</dt><dd><TextList lines={lines} /></dd></div>)}</dl>
  </div>;
}

function EquipmentImport({ progress, busy, update, items }: Workspace & { items?: Comparison['items'] }) {
  const id = useId();
  const [chosenSlot, setChosenSlot] = useState('');
  const equipment = progress.equipment;
  const form = useImport(previewItem, ITEM_LIMIT, equipment?.[chosenSlot]);
  const result = form.result;
  const slots = result?.value.slots ?? [];
  const slot = slots.includes(chosenSlot) ? chosenSlot : slots.length === 1 ? slots[0] : '';
  const current = items?.[slot];
  const disabled = busy || form.pending;
  return <section id="review-equipment" tabIndex={-1} className="review-station" aria-labelledby={`${id}-title`}>
    <div className="review-station-heading"><Package size={19} aria-hidden="true" /><h2 id={`${id}-title`}>Copied equipment</h2></div>
    <p>Copy an equipment item in PoE 2, then paste its text. Only explicitly saved items are compared.</p>
    <form onSubmit={(event) => { event.preventDefault(); if (!disabled && form.draft) form.preview(form.draft); }}>
      <label className="review-field-label" htmlFor={`${id}-paste`}>Paste copied item</label>
      <textarea id={`${id}-paste`} rows={4} spellCheck={false} value={form.draft} disabled={disabled} onChange={(event) => {
        setChosenSlot('');
        form.edit(event.target.value);
      }} />
      <div className="review-actions"><button type="submit" className="quartz" disabled={disabled || !form.draft}>Preview item</button></div>
    </form>
    {form.pending && <p role="status">Reading item preview…</p>}
    {form.error && <p className="review-error" role="alert">{form.error}</p>}
    {result && <div className="review-preview">
      <p className="atlas-kicker" role="status">Item preview · not saved</p>
      {slots.length > 0 ? <>
        <label className="review-field-label" htmlFor={`${id}-slot`}>Equipment slot</label>
        <select id={`${id}-slot`} aria-describedby={`${id}-slot-note`} value={slot} disabled={disabled} onChange={(event) => setChosenSlot(event.target.value)}>
          <option value="" disabled>Choose a slot</option>
          {slots.map((candidate) => <option key={candidate} value={candidate}>{slotLabel(candidate)}{equipment?.[candidate] ? ' (occupied)' : ''}</option>)}
        </select>
        <p id={`${id}-slot-note`} className="review-meta">Slots match the copied item class; full loadout legality isn’t checked.</p>
      </> : <p>This item has no supported equipment slot.</p>}
      <div className="review-pair">
        <div><h3>Copied item</h3><ItemDetails item={result.value} /></div>
        {slot && <div><h3>Current in {slotLabel(slot)}</h3>{current ? <ItemDetails item={current} /> : <p>{equipment?.[slot] ? 'Saved item unavailable. Refresh the review to inspect it before replacing it.' : 'Slot is empty.'}</p>}</div>}
      </div>
      {slot && result.raw === equipment?.[slot] && <p>This item is already saved in this slot.</p>}
      <div className="review-actions"><button type="button" className="prism" disabled={disabled || !slot || result.raw === equipment?.[slot] || (!!equipment?.[slot] && !current)} onClick={() => {
        setChosenSlot(slot);
        form.setSubmitted(result.raw);
        update({ equipment: { ...equipment, [slot]: result.raw } });
      }}>Save equipment</button></div>
    </div>}
    <h3 className="review-saved-heading">Saved equipment</h3>
    {!equipment || !Object.keys(equipment).length ? <p>No equipment has been copied into this character.</p> : (
      <ul className="review-saved">
        {Object.keys(equipment).map((savedSlot) => {
          const item = items?.[savedSlot];
          return <li key={savedSlot}>
            {item ? <details><summary>{slotLabel(savedSlot)} <strong>{item.name}</strong></summary><ItemDetails item={item} /></details> : <p>{slotLabel(savedSlot)} · Saved item</p>}
            <button type="button" className="quartz" disabled={disabled} aria-label={`Remove ${slotLabel(savedSlot)} equipment`} onClick={() => {
              const next = { ...equipment };
              delete next[savedSlot];
              update({ equipment: next });
            }}>Remove</button>
          </li>;
        })}
      </ul>
    )}
  </section>;
}

function DifferenceList({ comparison, catalog }: { comparison: Comparison; catalog: Workspace['catalog'] }) {
  const openGuidance = usePreferences((state) => state.openGuidance);
  const [visible, setVisible] = useState(24);
  return <>
    <div className="review-reference">
      <p className="atlas-kicker">{comparison.source === 'native' ? 'Imported target' : 'Leveling guide target'}</p>
      <h2>{comparison.name}</h2>
      {comparison.build ? <BuildDetails build={comparison.build} /> : <p>Comparing your character with the current leveling guide stage.</p>}
    </div>
    <div className="review-comparison-body">
      <div className="review-comparison-heading"><h2>Differences</h2><span>{comparison.differences.length}</span></div>
      <p>Ordered by review priority. Nothing is changed automatically.</p>
      {comparison.warnings.length > 0 && <details className="review-limits" open><summary>Comparison limits <span>{comparison.warnings.length}</span></summary><TextList lines={comparison.warnings} /></details>}
      {comparison.differences.length === 0 ? <p className="review-empty">No differences found in the data that can be compared.</p> : (
        <ol className="review-differences">{comparison.differences.slice(0, visible).map(({ kind, subject, current, target, reason, node }, index) => (
          <li key={index}>
            <p className="atlas-kicker">{kind.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ')}</p>
            <h3>{subject}</h3>
            <dl className="review-pair"><div><dt>Current</dt><dd>{current}</dd></div><div><dt>Target</dt><dd>{target}</dd></div></dl>
            <p>{reason}</p>
            {node != null && <button type="button" className="quartz" aria-label={`Show ${subject} on tree`} onClick={() => {
              const isAscendancy = catalog.ascendancy?.nodes.some((passive) => passive.id === node);
              openGuidance(isAscendancy ? 'ascendancy' : 'tree', node);
            }}>Show on tree</button>}
          </li>
        ))}</ol>
      )}
      {visible < comparison.differences.length &&
        <button type="button" className="quartz" onClick={() => setVisible(count => count + 24)}>
          Show more differences · {comparison.differences.length - visible} remaining
        </button>}
    </div>
  </>;
}

function Proposal({ proposal, disabled, approve, refresh }: { proposal: Pending; disabled: boolean; approve: (id: string) => void; refresh: () => Promise<unknown> }) {
  const reject = useMutation({ mutationFn: dismissProposal, networkMode: 'always', onSuccess: () => refresh() });
  return <div className="review-preview review-proposal">
    <p className="atlas-kicker">Pending approval · revision {proposal.preview.revision}</p>
    <ol className="review-deltas">{proposal.preview.changes.map(({ label, before, after }, index) => (
      <li key={index}><h3>{label}</h3><dl className="review-pair"><div><dt>Before</dt><dd>{before}</dd></div><div><dt>After</dt><dd>{after}</dd></div></dl></li>
    ))}</ol>
    {reject.isError && <p className="review-error" role="alert">{errorText(reject.error)}</p>}
    <div className="review-actions">
      <button type="button" className="prism" disabled={disabled || reject.isPending} onClick={() => approve(proposal.id)}>Approve proposal</button>
      <button type="button" className="quartz" disabled={disabled || reject.isPending} onClick={() => reject.mutate(proposal.id)}>Reject proposal</button>
    </div>
  </div>;
}

export function Insights({ approve, ...workspace }: Workspace & { approve: (id: string) => void }) {
  const { busy, catalog, progress } = workspace;
  const revision = progress.revision;
  const review = useQuery({ queryKey: ['review', revision], queryFn: getReview, retry: false, networkMode: 'always', refetchOnWindowFocus: 'always' });
  const { refetch } = review;
  useEffect(() => {
    const focus = () => { void refetch({ cancelRefetch: false }); };
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, [refetch]);
  const live = !review.isError && review.data?.revision === revision ? review.data : undefined;
  const pending = live?.pending?.preview.revision === revision ? live.pending : undefined;

  return <div className="review-page">
    <header className="review-header">
      <div className="review-header-title"><span className="review-mark"><GitCompareArrows size={24} strokeWidth={1.4} aria-hidden="true" /></span><div><p className="atlas-kicker">Character comparison</p><h1>Build review</h1></div></div>
      <p>Compare your saved character with a guide or an imported build, and review proposed changes before they affect your plan.</p>
    </header>
    <nav className="review-jump" aria-label="Jump to review section">
      <a href="#review-report">Comparison report</a>
      <a href="#review-inbox">Assistant inbox</a>
      <a href="#review-target">Comparison target</a>
      <a href="#review-equipment">Copied equipment</a>
    </nav>
    <div className="review-grid">
      <section id="review-report" tabIndex={-1} className="lens review-report" aria-label="Comparison report">
        {live ? <DifferenceList comparison={live.comparison} catalog={catalog} /> : <div className="review-reference">
          <h2>Comparison report</h2>
          {review.isError ? <p className="review-error" role="alert">Unable to load the review: {errorText(review.error)}</p> : (
            <p role="status">{review.isFetching ? 'Loading character comparison…' : 'The saved character changed while this page was loading. Refresh the review after the character syncs.'}</p>
          )}
        </div>}
      </section>
      <div className="lens review-workbench">
        <section id="review-inbox" tabIndex={-1} className="review-station" aria-labelledby="review-assistant-heading">
          <div className="review-station-heading"><Inbox size={19} aria-hidden="true" /><h2 id="review-assistant-heading">Assistant inbox</h2></div>
          <p>Review each change before approving. Saving any other edit clears the pending proposal. Connect Codex or ChatGPT in About &amp; settings.</p>
          <div className="review-actions"><button type="button" className="quartz" disabled={review.isFetching} onClick={() => { void refetch(); }}><RefreshCw size={14} aria-hidden="true" />Refresh review</button></div>
          {!live ? <p role="status">{review.isFetching ? 'Checking the inbox…' : 'Refresh the review to check the inbox.'}</p> : pending ? (
            <Proposal key={pending.id} proposal={pending} disabled={busy || review.isFetching} approve={approve} refresh={refetch} />
          ) : <p role="status">{live.pending ? 'This proposal is for a different revision and cannot be approved.' : 'No proposal awaiting review.'}</p>}
        </section>
        <TargetImport {...workspace} />
        <EquipmentImport {...workspace} items={live?.comparison.items} />
      </div>
    </div>
  </div>;
}
