import { useId, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FileSearch, Link2, RefreshCw, Unlink2 } from 'lucide-react';
import type { PobReport, Workspace } from '../contract';
import { linkPob, listPob, previewPob, refreshPob, unlinkPob, usePob } from '../pobBridge';
import './pob.css';

type Command = { kind: 'link'; key: string; report: PobReport } | { kind: 'sync' | 'unlink' };

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 16 });
const statLabel = (key: string) => key.replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/([a-z])([A-Z0-9])/g, '$1 $2');

function errorText(error: unknown) {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : 'The local service could not complete this action.';
}

function SavedTime({ value }: { value: number }) {
  const date = new Date(value);
  return <time dateTime={date.toISOString()}>{dateTime.format(date)}</time>;
}

function TextList({ lines }: { lines: string[] }) {
  return <ul className="pob-text-list">{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>;
}

function EvidenceList<T>({ rows, empty, render }: { rows: T[]; empty: string; render: (row: T) => ReactNode }) {
  const [limit, setLimit] = useState(20);
  if (!rows.length) return <p className="pob-meta pob-empty">{empty}</p>;
  return <>
    <ul className="pob-evidence-list">{rows.slice(0, limit).map((row, index) => <li key={index}>{render(row)}</li>)}</ul>
    {limit < rows.length && <button type="button" className="quartz pob-more" onClick={() => setLimit(limit + 20)}>Show more ({rows.length - limit} remaining)</button>}
  </>;
}

function NodeIds({ title, ids, names }: { title: string; ids: number[]; names?: ReadonlyMap<number, string> }) {
  const [limit, setLimit] = useState(30);
  return <div className="pob-node-section">
    <h4>{title} <span className="pob-meta">{ids.length}</span></h4>
    {ids.length ? <>
      <ul className="pob-nodes">{ids.slice(0, limit).map((id, index) => {
        const name = names?.get(id);
        return <li key={index}>{name && `${name} `}<code>#{id}</code></li>;
      })}</ul>
      {limit < ids.length && <button type="button" className="quartz pob-more" onClick={() => setLimit(limit + 30)}>Show more {title.toLowerCase()} ({ids.length - limit} remaining)</button>}
    </> : <p className="pob-meta">None reported.</p>}
  </div>;
}

function SnapshotFacts({ snapshot }: { snapshot: PobReport['snapshot'] }) {
  return <div className="pob-snapshot-facts">
    <div className="pob-character"><strong>{snapshot.className}{snapshot.ascendancy ? ` · ${snapshot.ascendancy}` : ''}</strong><span>Level {snapshot.level}{snapshot.autoLevel ? ' · Auto level in PoB' : ''}</span></div>
    <dl className="pob-counts">
      <div><dt>Tree version</dt><dd>{snapshot.treeVersion ?? 'Not reported'}</dd></div>
      <div><dt>Exported passives</dt><dd>{snapshot.nodes.length}</dd></div>
      <div><dt>Equipped items</dt><dd>{snapshot.items.length}</dd></div>
      <div><dt>Skill groups</dt><dd>{snapshot.groups.length}</dd></div>
    </dl>
  </div>;
}

function SnapshotEvidence({ report, catalog, preview = false, stale = false }: { report: PobReport; catalog: Workspace['catalog']; preview?: boolean; stale?: boolean }) {
  const { snapshot, analysis } = report;
  const [passivesOpen, setPassivesOpen] = useState(false);
  const names = useMemo(() => {
    if (!passivesOpen) return;
    const byId = new Map<number, string>();
    for (const node of catalog.nodes) byId.set(node.id, node.name);
    for (const node of catalog.ascendancy?.nodes ?? []) byId.set(node.id, node.name);
    return byId;
  }, [catalog, passivesOpen]);
  return <>
    {!preview && analysis.conflicts.length > 0 && <aside className="pob-caution" aria-label="Evidence conflicts">
      <h3>Evidence conflicts</h3><TextList lines={analysis.conflicts} />
    </aside>}
    {!stale && <div className="pob-advice">
      <p className="atlas-kicker">{preview ? 'Recommendation for this preview' : 'Recommendation from saved evidence'}</p>
      <h3>{analysis.advice.action}</h3>
      {analysis.advice.reason && <p>{analysis.advice.reason}</p>}
      {analysis.advice.prerequisite && <p><strong>Before you act:</strong> {analysis.advice.prerequisite}</p>}
      {analysis.advice.node != null && <p className="pob-meta">Passive <code>#{analysis.advice.node}</code></p>}
    </div>}
    <div className="pob-evidence">
      <details>
        <summary>Target discrepancies <span>{analysis.differences.length}</span></summary>
        <p className="pob-meta">Compared with <strong>{analysis.target}</strong> in Exile Atlas.</p>
        <EvidenceList rows={analysis.differences} empty="No discrepancies were reported from the available evidence." render={(row) => <>
          <p className="pob-meta">{row.kind}{row.node != null && <> · Passive <code>#{row.node}</code></>}</p>
          <strong>{row.subject}</strong>
          <dl className="pob-compare"><div><dt>PoB save</dt><dd>{row.current}</dd></div><div><dt>Atlas target</dt><dd>{row.target}</dd></div></dl>
          {row.reason && <p>{row.reason}</p>}
        </>} />
      </details>
      <details>
        <summary>Equipped gear <span>{snapshot.items.length}</span></summary>
        <EvidenceList rows={snapshot.items} empty="No equipped items were reported." render={(item) => <>
          <p className="pob-meta">{statLabel(item.slot)}</p>
          <strong>{item.name || item.base}</strong>
          <p className="pob-meta">{[item.rarity, item.base !== item.name ? item.base : ''].filter(Boolean).join(' · ')}</p>
          {item.properties.length > 0 && <><h4>Properties</h4><TextList lines={item.properties} /></>}
          {item.modifiers.length > 0 && <><h4>Modifiers</h4><TextList lines={item.modifiers} /></>}
        </>} />
      </details>
      <details>
        <summary>Skills &amp; supports <span>{snapshot.groups.length}</span></summary>
        <EvidenceList rows={snapshot.groups} empty="No skill groups were reported." render={(group) => <>
          <strong>{group.slot || 'Skill group'}</strong>
          <p className="pob-meta">{group.enabled ? 'Enabled' : 'Disabled'}{group.granted ? ' · Granted by item' : ''}</p>
          {group.gems.length > 0 ? <ul className="pob-gems">{group.gems.map((gem, index) => <li key={index}>
            {gem.name} <span className="pob-meta">{[
              gem.support ? 'Support' : 'Skill', gem.level != null && `Lvl ${gem.level}`,
              gem.quality != null && `${gem.quality}% quality`, !gem.enabled && 'Disabled',
            ].filter(Boolean).join(' · ')}</span>
          </li>)}</ul> : <p className="pob-meta">No gems reported in this group.</p>}
        </>} />
      </details>
      <details onToggle={(event) => setPassivesOpen(event.currentTarget.open)}>
        <summary>Passives <span>{snapshot.nodes.length} exported</span></summary>
        <p className="pob-meta">Exported IDs are evidence, not changes to your manual tree. Only IDs classified against the Atlas tree are named here.</p>
        {passivesOpen && <>
          <NodeIds title="Regular" ids={analysis.regular} names={names} />
          <NodeIds title="Ascendancy" ids={analysis.ascendancy} names={names} />
          <NodeIds title="Unclassified" ids={analysis.unknown} />
          <NodeIds title="Weapon-set passives" ids={snapshot.weaponNodes} />
          <NodeIds title="All exported tree IDs" ids={snapshot.nodes} />
          {Object.keys(snapshot.choices).length > 0 && <>
            <h4>Passive choices</h4>
            <dl className="pob-stats">{Object.entries(snapshot.choices).map(([choice, value]) => <div key={choice}><dt>{statLabel(choice)}</dt><dd>{value}</dd></div>)}</dl>
          </>}
        </>}
      </details>
      <details>
        <summary>PoB-sourced stats <span>{Object.keys(snapshot.stats).length}</span></summary>
        <p className="pob-meta">Values saved by PoB for this configuration. Exile Atlas did not calculate or verify them.</p>
        {Object.keys(snapshot.stats).length > 0 ? <dl className="pob-stats">{Object.entries(snapshot.stats).map(([stat, value]) => (
          <div key={stat}><dt>{statLabel(stat)}</dt><dd>{number.format(value)}</dd></div>
        ))}</dl> : <p className="pob-meta pob-empty">No stats were saved.</p>}
      </details>
    </div>
  </>;
}

export function PobBridge({ catalog, progress }: Workspace) {
  const id = useId();
  const [fileKey, setFileKey] = useState('');
  const state = usePob(progress.revision);
  const discovery = useQuery({ queryKey: ['pob-saves'], queryFn: listPob, networkMode: 'always', retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const preview = useMutation({ mutationFn: previewPob, networkMode: 'always' });
  const command = useMutation({
    mutationFn: (action: Command) => action.kind === 'link' ? linkPob(action.key, action.report) : action.kind === 'sync' ? refreshPob() : unlinkPob(),
    networkMode: 'always',
    onSuccess: async (_, action) => {
      await state.refetch();
      if (action.kind === 'link') {
        preview.reset();
        setFileKey('');
      }
    },
  });
  const files = discovery.data;
  const selected = files?.find(({ key }) => key === fileKey);
  const linked = state.data?.key;
  const report = state.data?.report;
  const sourceError = state.data?.error || report?.error;
  const pending = preview.isPending || command.isPending;
  const loadingSource = !state.data && state.isFetching;
  const chosenPreview = selected && preview.variables === selected.key ? preview.data : undefined;
  const status = loadingSource ? 'Checking link…' : state.isError || (!linked && (!state.data || sourceError)) ? 'Status unavailable'
    : linked && report ? sourceError ? 'Stale snapshot' : 'Linked · watching save'
    : linked ? 'Linked · no snapshot' : 'Not linked';

  return <div className="pob-page">
    <header className="pob-header">
      <div className="pob-title">
        <span className="pob-mark" aria-hidden="true"><Link2 size={22} /></span>
        <div><p className="atlas-kicker">Local character evidence</p><h1>PoB bridge</h1></div>
      </div>
      <p>Follow a saved Path of Building Community build for PoE 2. The bridge reads the save on disk, not the game or unsaved edits in PoB.</p>
    </header>
    {!loadingSource && !linked && !state.isError && !sourceError && <p className="pob-meta pob-intro">Choose a save to compare with your current target. Atlas won’t edit your PoB file.</p>}
    <div className="pob-grid">
      <section className="lens pob-panel" aria-labelledby={`${id}-source`}>
        <div className="pob-source">
          <div className="pob-heading"><h2 id={`${id}-source`}>PoB source</h2><span className="pob-status" data-tone={state.isError || sourceError ? 'caution' : linked && report ? 'linked' : undefined} role="status">{status}</span></div>
          {linked && <p className="pob-filename">{linked}</p>}
          {report && <dl className="pob-dates">
            <div><dt>File saved</dt><dd><SavedTime value={report.savedAt} /></dd></div>
            <div><dt>Last successful sync</dt><dd><SavedTime value={report.syncedAt} /></dd></div>
          </dl>}
          {!linked && state.data && !state.isError && <p className="pob-meta">Your manually recorded Atlas progress stays separate.</p>}
          {linked && !report && !sourceError && <p className="pob-meta">There is no readable snapshot yet. Save the build in PoB, then sync if needed.</p>}
          {sourceError && <p className="pob-alert" role="alert">{report ? 'Showing the last readable snapshot. ' : ''}{sourceError}</p>}
          {state.isError && <p className="pob-alert" role="alert">{report ? 'Could not check for newer data. ' : ''}{errorText(state.error)}</p>}
          {(linked || state.isError) && <div className="pob-actions">
            {linked && <>
              <button className="quartz" type="button" disabled={pending} onClick={() => command.mutate({ kind: 'sync' })}><RefreshCw size={14} aria-hidden="true" />Sync now</button>
              <button className="quartz" type="button" disabled={pending} onClick={() => command.mutate({ kind: 'unlink' })}><Unlink2 size={14} aria-hidden="true" />Unlink save</button>
            </>}
            {state.isError && <button className="quartz" type="button" disabled={state.isFetching || pending} onClick={() => void state.refetch()}>Retry status</button>}
          </div>}
          {command.isError && command.variables?.kind !== 'link' && <p className="pob-alert" role="alert">{errorText(command.error)}</p>}
          {command.isPending && command.variables?.kind !== 'link' && <p className="pob-operation" role="status">{command.variables?.kind === 'sync' ? 'Syncing save…' : 'Unlinking save…'}</p>}
        </div>
        {report && <div className="pob-snapshot" aria-label="Latest saved snapshot" role="region">
          <p className="atlas-kicker">{sourceError || state.isError ? 'Last readable PoB snapshot' : 'Latest saved PoB snapshot'}</p>
          <SnapshotFacts snapshot={report.snapshot} />
          {report.snapshot.warnings.length > 0 && <aside className="pob-caution" aria-label="Snapshot warnings">
            <h3>Snapshot warnings</h3><TextList lines={report.snapshot.warnings} />
          </aside>}
          <SnapshotEvidence report={report} catalog={catalog} stale={Boolean(sourceError || state.isError)} />
        </div>}
      </section>
      <section className="lens pob-panel pob-discovery" aria-labelledby={`${id}-discovery`}>
        <div className="pob-heading"><h2 id={`${id}-discovery`}><FileSearch size={18} aria-hidden="true" />PoB save discovery</h2></div>
        <ol className="pob-instructions">
          <li>In Path of Building Community (PoE 2), open <strong>Import/Export Build</strong> and use <strong>Character Import</strong>.</li>
          <li>Import both <strong>Passive Tree and Jewels</strong> and <strong>Items and Skills</strong>.</li>
          <li>Save under <strong>Documents\Path of Building (PoE2)\Builds</strong>, then preview and link the XML here.</li>
        </ol>
        <p className="pob-meta">Save future edits to the same file. Atlas picks them up automatically while either Atlas window is open, and keeps the last readable snapshot when closed.</p>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!selected || pending || discovery.isFetching) return;
          if (command.variables?.kind === 'link') command.reset();
          preview.mutate(selected.key);
        }}>
          <label htmlFor={`${id}-file`}>PoB save file</label>
          <select id={`${id}-file`} value={selected?.key ?? ''} disabled={!files?.length || pending || discovery.isFetching} onChange={(event) => {
            setFileKey(event.currentTarget.value);
            preview.reset();
            command.reset();
          }}>
            <option value="" disabled>Choose a save</option>
            {files?.map(({ key }) => <option key={key} value={key}>{key}{key === linked ? ' (linked)' : ''}</option>)}
          </select>
          {selected && <p className="pob-meta">File saved <SavedTime value={selected.savedAt} /> · {number.format(selected.bytes)} bytes</p>}
          <div className="pob-actions">
            <button type="button" className="quartz" disabled={pending || discovery.isFetching} onClick={() => { preview.reset(); void discovery.refetch(); }}><RefreshCw size={14} aria-hidden="true" />Scan for saves</button>
            <button type="submit" className={linked ? 'quartz' : 'prism'} disabled={!selected || pending || discovery.isFetching}>Preview save</button>
          </div>
        </form>
        {discovery.isFetching && <p className="pob-operation" role="status">Scanning for PoB saves…</p>}
        {discovery.isError && <p className="pob-alert" role="alert">{errorText(discovery.error)}</p>}
        {files?.length === 0 && !discovery.isFetching && !discovery.isError && <p className="pob-meta">No PoB saves found. Save an XML build in the PoB Builds folder and scan again.</p>}
        {preview.isPending && <p className="pob-operation" role="status">Reading save preview…</p>}
        {preview.isError && <p className="pob-alert" role="alert">{errorText(preview.error)}</p>}
        {chosenPreview && selected && <div className="pob-preview" aria-label="Save preview" role="region">
          <p className="atlas-kicker" role="status">Save preview · read only</p>
          <h3>{selected.key}</h3>
          <p className="pob-meta">Previewed file saved <SavedTime value={chosenPreview.savedAt} /></p>
          <SnapshotFacts snapshot={chosenPreview.snapshot} />
          {chosenPreview.snapshot.warnings.length > 0 && <aside className="pob-caution" aria-label="Preview warnings"><h4>Preview warnings</h4><TextList lines={chosenPreview.snapshot.warnings} /></aside>}
          {chosenPreview.analysis.conflicts.length > 0 && <aside className="pob-caution" aria-label="Preview conflicts"><h4>Preview conflicts</h4><TextList lines={chosenPreview.analysis.conflicts} /></aside>}
          <details className="pob-preview-evidence">
            <summary>Inspect snapshot details</summary>
            <SnapshotEvidence report={chosenPreview} catalog={catalog} preview />
          </details>
          {selected.key === linked ? <p className="pob-consent">This is already your linked save. Use Sync now to read it again.</p> : <>
            <p className="pob-consent" id={`${id}-consent`}>Linking lets configured MCP clients read snapshots from this save, including future updates. It never overwrites your manual Atlas profile.{linked && ' This replaces the current link.'}</p>
            <div className="pob-actions"><button type="button" className="prism" aria-describedby={`${id}-consent`} disabled={pending || state.isError || !state.data} onClick={() => command.mutate({ kind: 'link', key: selected.key, report: chosenPreview })}><Link2 size={14} aria-hidden="true" />{linked ? 'Replace linked save' : 'Link save'}</button></div>
          </>}
          {command.isPending && command.variables?.kind === 'link' && <p className="pob-operation" role="status">Linking save…</p>}
          {command.isError && command.variables?.kind === 'link' && <p className="pob-alert" role="alert">{errorText(command.error)}</p>}
        </div>}
      </section>
    </div>
  </div>;
}
