import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { MouseEvent, Ref } from 'react';
import { ArrowDownRight, Check, ChevronLeft, ChevronRight, Crosshair,
  LocateFixed, Maximize2, Minus, Plus, Route, Search, Undo2, X } from 'lucide-react';
import type { Graph, Workspace } from '../contract';
import { getConnector } from '../bridge';
import { PointControls } from '../shell/PointControls';
import { usePreferences } from '../shell/preferences';
import type { TreeKind } from '../shell/preferences';
import { canRefund, createAtlas, MAX_ZOOM, minimapBounds, nodeState, searchNodes } from './model';
import type { Atlas, Bounds, Camera, MapNode, NodeState } from './model';
import type { MapView } from './map';
import type * as Renderer from './map';
import { passiveRim, passiveSigil } from './sigils';
import './tree.css';

const stateNames: Record<NodeState, string> = {
  origin: 'Class origin', allocated: 'Allocated', available: 'Connected',
  locked: 'Not connected', unavailable: 'Not allocatable',
};
const kindNames: Record<string, string> = {
  start: 'Class origin', small: 'Small passive', attribute: 'Attribute passive',
  notable: 'Notable passive', keystone: 'Keystone', jewel: 'Jewel socket', mastery: 'Mastery marker',
};

type Connection = { id: number; revision: number; ids?: number[]; error?: string };
const EMPTY: number[] = [];
// Switching graphs during startup should reuse the in-flight Pixi module import.
let renderer: Promise<typeof Renderer> | undefined;
const ATTRIBUTES = ['Intelligence', 'Strength', 'Dexterity'];
const FORCE_OF_WILL = 39204;
const MANA_NOTE = 'Force of Will diverts damage to Mana before Life. Leave enough mana to keep casting after taking hits; wait if sustained fights already empty your mana.';

function PassiveSearch({ atlas, onPick }: { atlas: Atlas; onPick: (node: MapNode) => void }) {
  const list = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const results = useMemo(() => searchNodes(atlas, query), [atlas, query]);
  const expanded = open && !!query.trim();
  const input = useRef<HTMLInputElement>(null);
  function choose(node: MapNode) {
    setQuery(node.passive.name);
    setOpen(false);
    setActive(0);
    onPick(node);
  }
  return <div className="atlas-tree-search" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <Search size={16} aria-hidden />
    <input ref={input} placeholder="Find a passive…" value={query} role="combobox" aria-label="Search passives"
      aria-expanded={expanded} aria-autocomplete="list" aria-controls={expanded ? list : undefined}
      aria-activedescendant={expanded && results[active] ? `${list}-${active}` : undefined}
      spellCheck={false} autoComplete="off" onFocus={() => setOpen(true)} onChange={event => {
        setQuery(event.target.value);
        setActive(0);
        setOpen(true);
      }} onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          event.preventDefault(); setOpen(false);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (!results.length) return;
          event.preventDefault();
          setOpen(true);
          if (open) setActive(index => (index + results.length + (event.key === 'ArrowDown' ? 1 : -1)) % results.length);
        } else if (event.key === 'Enter' && expanded && results[active]) {
          event.preventDefault(); choose(results[active]);
        }
      }} />
    {query && <button type="button" className="atlas-tree-clear quartz" aria-label="Clear passive search" onClick={() => {
      setQuery(''); setActive(0); input.current?.focus();
    }}><X size={14} aria-hidden /></button>}
    {expanded && <div className="atlas-tree-results lens">
      <ul id={list} role="listbox" aria-label="Matching passives">
        {results.map((node, index) => <li key={node.passive.id} id={`${list}-${index}`}
          role="option" aria-selected={active === index} onMouseEnter={() => setActive(index)}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(node)}>
          <span>{node.passive.name}<small>{kindNames[node.passive.kind] ?? 'Passive'}</small></span>
          <code>#{node.passive.id}</code>
        </li>)}
      </ul>
      {!results.length && <p role="status">No passives match “{query.trim()}”.</p>}
    </div>}
  </div>;
}

function readCamera(key: string): Camera | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Camera | null;
    if (value && Number.isFinite(value.x) && Number.isFinite(value.y) &&
        Number.isFinite(value.zoom) && value.zoom > 0 && value.zoom <= MAX_ZOOM) return value;
  } catch {
    // Camera preferences are optional; storage failure does not prevent planning.
  }
}

function saveCamera(key: string, camera: Camera) {
  try { localStorage.setItem(key, JSON.stringify(camera)); } catch { /* optional preference */ }
}

function updateViewport(rect: SVGRectElement | null, { left, top, right, bottom }: Bounds) {
  if (!rect) return;
  rect.setAttribute('x', String(left));
  rect.setAttribute('y', String(top));
  rect.setAttribute('width', String(right - left));
  rect.setAttribute('height', String(bottom - top));
}

function Minimap({ atlas, view, viewport, fit }: {
  atlas: Atlas; view?: MapView; viewport: Ref<SVGRectElement>; fit: (area: Bounds) => void;
}) {
  const { left, top, right, bottom } = useMemo(() => minimapBounds(atlas.bounds), [atlas]);
  const width = right - left, height = bottom - top;
  const origin = atlas.byId.get(atlas.start);
  const edges = useMemo(() => atlas.edges.map(({ a, b }) => `M${a.x},${a.y}L${b.x},${b.y}`).join(''), [atlas]);
  const route = useMemo(() => atlas.routeEdges.map(({ a, b }) => `M${a.x},${a.y}L${b.x},${b.y}`).join(''), [atlas]);
  function jump(event: MouseEvent<HTMLButtonElement>) {
    if (!view) return;
    if (!event.detail) { fit(atlas.bounds); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    view.center({ x: left + width * (event.clientX - rect.left) / rect.width,
      y: top + height * (event.clientY - rect.top) / rect.height });
  }
  return <div className="atlas-tree-inset lens">
    <div aria-hidden className="atlas-tree-inset-label"><Crosshair size={12} /> Chart navigator</div>
    <button type="button" className="atlas-tree-minimap" aria-label="Minimap: click to pan, press Enter to fit the tree"
      title="Minimap · click to pan, Enter to fit" disabled={!view} onClick={jump}>
      <svg viewBox={`${left} ${top} ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
        <path d={edges} className="atlas-tree-minimap-terrain" />
        <path d={route} className="atlas-tree-minimap-route" />
        {origin && <circle cx={origin.x} cy={origin.y} r={width * .014} className="atlas-tree-minimap-origin" />}
        <rect ref={viewport} className="atlas-tree-minimap-viewport" />
      </svg>
    </button>
  </div>;
}

function NodePlate({ node, state, guided }: { node: MapNode; state: NodeState; guided: boolean }) {
  const { id, kind } = node.passive;
  return <div className="atlas-tree-node-art" data-state={state} data-guided={guided} aria-hidden>
    <svg viewBox="0 0 200 120" fill="none" stroke="currentColor">
      <g className="atlas-tree-plate-etching">
        <path d="M0 60h200M100 0v120M15 60c29-42 141-42 170 0-29 42-141 42-170 0Z" />
        <circle cx="100" cy="60" r="49" />
        <circle cx="100" cy="60" r="43" strokeDasharray="1 3.5" />
        <path d="M66 26l68 68m0-68L66 94M21 55v10m-5-5h10m153-5v10m-5-5h10M96 11l4-4 4 4-4 4ZM96 109l4-4 4 4-4 4Z" />
      </g>
      <g className="atlas-tree-plate-ornament" transform="translate(68 28) scale(1.3333)">
        <path className="atlas-tree-plate-rim" d={passiveRim(kind)} />
        <circle cx="24" cy="24" r="15.5" className="atlas-tree-plate-orbit" />
        <path d={passiveSigil(kind, id)} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      </g>
    </svg>
  </div>;
}

function AttributePicker({ label, value, onChange, disabled, control }: {
  label: string; value: string; onChange: (value: string) => void; disabled: boolean; control?: Ref<HTMLSelectElement>;
}) {
  return <label className="atlas-tree-attribute">
    {label}
    <select ref={control} className="atlas-input" value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
      <option value="">Choose an attribute</option>
      {ATTRIBUTES.map(attribute => <option key={attribute}>{attribute}</option>)}
    </select>
  </label>;
}

function ConnectorPreview({ nodes, remaining, busy, confirm, cancel }: {
  nodes: MapNode[]; remaining: number; busy: boolean;
  confirm: (choices: Record<string, string>) => void; cancel: () => void;
}) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const missing = nodes.some(({ passive }) => passive.kind === 'attribute' && !choices[passive.id]);
  return <section className="atlas-tree-connector" aria-label="Connector preview">
    <h3 ref={heading} tabIndex={-1}>Connector preview</h3>
    <p>{nodes.length} points including the target · {remaining} available</p>
    <ol>{nodes.map(({ passive }) => <li key={passive.id}>
      {passive.name}
      {passive.kind === 'attribute' && <AttributePicker label={`Attribute for point #${passive.id}`}
        value={choices[passive.id] ?? ''} disabled={busy}
        onChange={value => setChoices(old => ({ ...old, [passive.id]: value }))} />}
    </li>)}</ol>
    {nodes.length > remaining && <p role="status">Confirm more earned points before marking this path.</p>}
    {nodes.some(({ passive }) => passive.id === FORCE_OF_WILL) && <p>{MANA_NOTE}</p>}
    <p>Only confirm after allocating these passives in game. This keeps your existing points.</p>
    <div className="atlas-tree-connector-actions">
      <button type="button" className="atlas-tree-action prism" disabled={busy || missing || nodes.length > remaining}
        onClick={() => confirm(choices)}>Confirm connector</button>
      <button type="button" className="atlas-tree-action quartz" onClick={cancel}>Cancel</button>
    </div>
  </section>;
}

export default function Tree(workspace: Workspace) {
  const requested = usePreferences(state => state.treeKind);
  const setKind = usePreferences(state => state.setTreeKind);
  const { catalog, progress } = workspace;
  const kind = requested === 'ascendancy' && catalog.ascendancy ? 'ascendancy' : 'regular';
  const graph = kind === 'ascendancy' ? catalog.ascendancy! : catalog;
  return <TreeWorkspace key={`${kind}:${catalog.version}:${progress.guideVersion ?? 1}`}
    workspace={workspace} kind={kind} graph={graph} changeKind={setKind} />;
}

function TreeWorkspace({ workspace, kind, graph, changeKind }: {
  workspace: Workspace; kind: TreeKind; graph: Graph; changeKind: (kind: TreeKind) => void;
}) {
  const { catalog, progress, update, busy } = workspace;
  const treeFocus = usePreferences(state => state.treeFocus);
  const consumeTreeFocus = usePreferences(state => state.consumeTreeFocus);
  const openGuidance = usePreferences(state => state.openGuidance);
  const reduceMotion = usePreferences(state => state.reducedMotion);
  const route = kind === 'ascendancy' && (progress.guideVersion ?? 1) === 1 ? EMPTY : graph.route;
  const { start, nodes } = graph;
  const atlas = useMemo(() => createAtlas({ start, nodes, route }), [start, nodes, route]);
  const allocations = kind === 'regular' ? progress.allocated : progress.ascendancy ?? EMPTY;
  const allocated = useMemo(() => new Set(allocations), [allocations]);
  const track = progress.guidance?.[kind];
  const nextId = track?.next[0];
  const nextIndex = nextId === undefined ? undefined : atlas.route.get(nextId);
  const remaining = track?.remaining ?? 0;
  const routeLength = route.length;
  const automatic = nextId ?? route.at(-1) ?? start;
  const [picked, setPicked] = useState<number>();
  const [preview, setPreview] = useState<number>();
  const [mounted, setMounted] = useState<{ atlas: Atlas; view: MapView }>();
  const [mapStatus, setMapStatus] = useState('');
  const [zoom, setZoom] = useState(0);
  const [connection, setConnection] = useState<Connection>();
  const [choiceDraft, setChoiceDraft] = useState<{ id: number; revision: number; value: string }>();
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<SVGRectElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const attributeControl = useRef<HTMLSelectElement>(null);
  const showAttribute = useRef(false);
  const request = useRef(0);
  const follows = useRef(true);
  const previewCamera = useRef<{ saved?: Camera } | null>(null);
  const pendingFocus = useRef<MapNode | undefined>(undefined);
  const initialFocus = useRef(automatic);
  initialFocus.current = automatic;
  const cameraKey = `exile-atlas:camera:${catalog.version}:${start}`;
  const view = mounted?.atlas === atlas ? mounted.view : undefined;
  const isPreview = preview !== undefined;
  const current = preview ?? nextIndex ?? routeLength - 1;
  const guideNode = atlas.byId.get(route[current]);
  const selected = atlas.byId.get(isPreview ? route[current] : picked ?? automatic);
  const selectedId = selected?.passive.id;
  const selectedState = selected && nodeState(atlas, selected, allocated);
  const refundAllowed = useMemo(() => selectedState === 'allocated' && selectedId !== undefined &&
    canRefund(atlas, selectedId, allocations), [atlas, allocations, selectedId, selectedState]);
  const attribute = selected?.passive.kind === 'attribute';
  const savedChoice = selectedId === undefined ? '' : progress.choices?.[selectedId] ?? '';
  const choice = choiceDraft && choiceDraft.id === selectedId && choiceDraft.revision === progress.revision
    ? choiceDraft.value : savedChoice;
  const activeConnection = !isPreview && connection?.id === selectedId &&
    connection?.revision === progress.revision ? connection : undefined;
  const connectorIds = activeConnection?.ids;
  const guideState = guideNode && nodeState(atlas, guideNode, allocated);
  const blocked = Boolean(track?.blocked) || guideState === 'locked' || remaining <= 0;
  const complete = track !== undefined && track.completed === track.total && track.total > 0;

  useEffect(() => {
    const element = host.current!;
    const controller = new AbortController();
    const { signal } = controller;
    let map: MapView | undefined;
    let timer: number | undefined;
    function persist() {
      const camera = previewCamera.current ? previewCamera.current.saved : map?.capture();
      if (camera) saveCamera(cameraKey, camera);
    }
    window.addEventListener('pagehide', persist, { signal });
    renderer ??= import('./map').catch(error => {
      renderer = undefined;
      throw error;
    });
    void renderer.then(({ createMap }) => {
      if (signal.aborted) return;
      setMapStatus('');
      return createMap(element, atlas, {
        pick(id) {
          if (previewCamera.current) return false;
          follows.current = false;
          ++request.current;
          setConnection(undefined);
          setPicked(id);
          return true;
        },
        explore() { if (!previewCamera.current) follows.current = false; },
        status: setMapStatus,
        zoom: setZoom,
        camera(position, area) {
          updateViewport(viewport.current, area);
          if (previewCamera.current) return;
          window.clearTimeout(timer);
          timer = window.setTimeout(() => saveCamera(cameraKey, position), 250);
        },
      }, signal);
    }).then(created => {
      if (!created || signal.aborted) return;
      map = created;
      const saved = readCamera(cameraKey);
      const target = pendingFocus.current ?? atlas.byId.get(initialFocus.current);
      if (saved && !pendingFocus.current) map.restore(saved);
      else if (target) map.focus(target);
      else map.fit(atlas.bounds);
      pendingFocus.current = undefined;
      if (previewCamera.current) previewCamera.current.saved = map.capture();
      setMounted({ atlas, view: map });
    }).catch(error => {
      if (!signal.aborted) setMapStatus(`The passive map could not start (${error instanceof Error ? error.message : String(error)}). Search and route controls are still available.`);
    });
    return () => {
      window.clearTimeout(timer);
      persist();
      controller.abort();
      ++request.current;
    };
  }, [atlas, cameraKey]);

  useEffect(() => {
    view?.setLayers({ allocated, selected: selectedId, next: nextId, preview, blocked, reduceMotion,
      canSpend: remaining > 0, connector: connectorIds });
  }, [view, allocated, selectedId, nextId, preview, blocked, reduceMotion, remaining, connectorIds]);

  useEffect(() => {
    if (view && preview !== undefined && guideNode) view.focus(guideNode);
  }, [view, preview, guideNode]);

  const previousNext = useRef(automatic);
  useEffect(() => {
    if (previousNext.current === automatic) return;
    previousNext.current = automatic;
    if (!follows.current || previewCamera.current) return;
    const node = atlas.byId.get(automatic);
    if (node) view?.focus(node);
  }, [atlas, automatic, view]);

  function clearConnection() {
    ++request.current;
    setConnection(undefined);
  }

  function exitPreview() {
    const previous = previewCamera.current;
    if (!previous) return;
    previewCamera.current = null;
    if (previous.saved) view?.restore(previous.saved);
    setPreview(undefined);
  }

  function exitPreviewToSlider() {
    exitPreview();
    slider.current?.focus();
  }

  function focus(node: MapNode) {
    if (view) view.focus(node);
    else pendingFocus.current = node;
  }

  function select(node: MapNode) {
    exitPreview();
    clearConnection();
    follows.current = false;
    setPicked(node.passive.id);
    focus(node);
    if (isPreview || selectedId !== node.passive.id) view?.spark(node);
  }

  useEffect(() => {
    if (!treeFocus) return;
    const node = atlas.byId.get(treeFocus.id);
    if (!node) return;
    select(node);
    consumeTreeFocus(treeFocus);
  }, [treeFocus, atlas, consumeTreeFocus, view]);

  useEffect(() => {
    if (!showAttribute.current || !attribute) return;
    showAttribute.current = false;
    attributeControl.current?.focus();
  }, [selectedId, attribute]);

  function previewPoint(index: number) {
    if (!atlas.byId.has(route[index])) return;
    if (!previewCamera.current) {
      previewCamera.current = { saved: view?.capture() };
      clearConnection();
    }
    setPreview(index);
  }

  function focusNext() {
    exitPreview();
    clearConnection();
    follows.current = true;
    setPicked(undefined);
    const node = atlas.byId.get(automatic);
    if (node) {
      focus(node);
      if (selectedId !== node.passive.id) view?.spark(node);
    }
  }

  function fit(area: Bounds) {
    if (!isPreview) follows.current = false;
    view?.fit(area);
  }

  function allocationPatch(ids: number[]) {
    return kind === 'regular' ? { allocated: ids } : { ascendancy: ids };
  }

  function mark(node: MapNode, selectedAttribute?: string) {
    if (isPreview || busy || remaining < 1 || nodeState(atlas, node, allocated) !== 'available') return;
    const { id, kind: passiveKind } = node.passive;
    if (passiveKind === 'attribute' && !selectedAttribute) {
      if (selectedId === id) attributeControl.current?.focus();
      else {
        showAttribute.current = true;
        select(node);
      }
      return;
    }
    const patch = allocationPatch([...allocations, id]);
    if (selectedAttribute) update({ ...patch, choices: { ...progress.choices, [id]: selectedAttribute } });
    else update(patch);
  }

  function refund() {
    if (isPreview || busy || !refundAllowed || selectedId === undefined) return;
    const patch = allocationPatch(allocations.filter(id => id !== selectedId));
    if (savedChoice) {
      const choices = { ...progress.choices };
      delete choices[selectedId];
      update({ ...patch, choices });
    } else update(patch);
  }

  async function previewConnector(node: MapNode) {
    if (isPreview || busy) return;
    select(node);
    const id = node.passive.id;
    const revision = progress.revision;
    const serial = request.current;
    const proposed = id === nextId ? track?.connector : undefined;
    if (proposed?.length) {
      setConnection({ id, revision, ids: [...proposed, id] });
      return;
    }
    setConnection({ id, revision });
    try {
      const ids = await getConnector(progress, id);
      if (request.current === serial) setConnection({ id, revision, ids });
    } catch (error) {
      if (request.current === serial) setConnection({ id, revision,
        error: error instanceof Error ? error.message : String(error) });
    }
  }

  function confirmConnector(choices: Record<string, string>) {
    if (isPreview || busy || !connectorIds?.length || connectorIds.length > remaining) return;
    const patch = allocationPatch([...allocations, ...connectorIds]);
    update(Object.keys(choices).length ? { ...patch, choices: { ...progress.choices, ...choices } } : patch);
    clearConnection();
  }

  const matchingAction = progress.guidance && guideNode && progress.guidance.targetId === guideNode.passive.id
    ? progress.guidance : undefined;
  const guideReason = matchingAction?.reason || track?.blocked;
  const guidePrerequisite = matchingAction?.prerequisite;
  const connectorCost = track?.connector.length ? track.connector.length + 1 : 0;

  return <section className="atlas-tree" aria-label="Passive tree planner" onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && isPreview) {
      event.preventDefault();
      exitPreviewToSlider();
    }
  }}>
    <header className="atlas-tree-header lens">
      <div className="atlas-tree-title">
        <span className="atlas-tree-seal"><svg viewBox="0 0 48 48" width="30" height="30" aria-hidden>
          <circle cx="24" cy="24" r="15" fill="none" stroke="currentColor" strokeWidth=".7" />
          <path d={passiveSigil('start', 0)} fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg></span>
        <div><span className="atlas-tree-kicker">BUILD ATLAS <span> / </span> {catalog.version}</span>
          <h1>{kind === 'regular' ? 'Passive Tree' : 'Stormweaver'}</h1></div>
      </div>
      <PassiveSearch atlas={atlas} onPick={select} />
      <div className="atlas-tree-total"><span className="atlas-tree-kicker">GUIDED ROUTE</span>
        <strong>{track ? track.completed : '—'}<span> / {routeLength}</span></strong></div>
    </header>
    <div className="atlas-tree-strip">
      <div className="atlas-tree-switch" role="group" aria-label="Tree graph">
        <button type="button" aria-pressed={kind === 'regular'} onClick={() => changeKind('regular')}>Regular</button>
        <button type="button" aria-pressed={kind === 'ascendancy'} onClick={() => changeKind('ascendancy')}
          disabled={!catalog.ascendancy}>Ascendancy</button>
      </div>
      <p>{track
        ? <>{track.spent} / {track.budget} spent <span>·</span> {track.spent > track.budget
          ? <strong>{track.spent - track.budget} over budget</strong> : `${remaining} available`}</>
        : 'Point budget unavailable'}</p>
    </div>

    <div className="atlas-tree-workarea">
      <div className="atlas-tree-mapcolumn">
        <section className="atlas-tree-guide lens" data-preview={isPreview} aria-label="Guided route">
          <div className="atlas-tree-guide-heading">
            <span className="atlas-tree-guide-icon"><Route size={18} aria-hidden /></span>
            <div>
              <h2 aria-live="polite">{isPreview ? 'Route preview' : complete ? 'End of current guide' : matchingAction?.action || 'Guided route'}</h2>
              <p>{isPreview ? 'Read-only · saved allocations stay unchanged' :
                complete ? `${track.completed} guided points marked. You can continue planning manually on the tree.` :
                guideReason || (nextId === undefined ? 'No recommendation is available yet.' : 'Next recommended point')}</p>
              {!isPreview && guidePrerequisite && guidePrerequisite !== guideReason && <p>{guidePrerequisite}</p>}
              {!isPreview && matchingAction?.destination === 'points' &&
                <button type="button" className="atlas-tree-locate" onClick={() => openGuidance('points')}>Review point budgets</button>}
            </div>
            {complete && !isPreview
              ? <button type="button" className="atlas-tree-follow quartz" disabled={!view} onClick={() => fit(atlas.bounds)}>
                <Maximize2 size={15} aria-hidden /> Explore tree</button>
              : <button type="button" className="atlas-tree-follow quartz" disabled={nextId === undefined || isPreview}
                onClick={focusNext}><LocateFixed size={15} aria-hidden /> Focus next</button>}
          </div>
          {guideNode && <>
            <div className="atlas-tree-guide-point">
              <button type="button" className="atlas-tree-guide-name" onClick={() => {
                if (isPreview) focus(guideNode);
                else select(guideNode);
              }} title="Locate this route point">
                <span className="atlas-tree-kicker">POINT {String(current + 1).padStart(2, '0')} / {routeLength}</span>
                <strong>{guideNode.passive.name}</strong>
                <ArrowDownRight size={14} aria-hidden />
              </button>
              {!isPreview && nextId !== undefined && guideState === 'locked' ?
                <button type="button" className="atlas-tree-action quartz" disabled={busy} onClick={() => void previewConnector(guideNode)}>
                  Preview connector{connectorCost ? ` · ${connectorCost} points` : ''}</button> :
                <button type="button" className="atlas-tree-action prism"
                  disabled={isPreview || busy || nextId === undefined || guideState !== 'available' || blocked}
                  onClick={() => mark(guideNode, guideNode.passive.id === selectedId ? choice : undefined)}>
                  {guideState === 'allocated' ? <Check size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
                  {guideState === 'allocated' ? 'Marked' : 'Mark point'}
                </button>}
            </div>
            {!isPreview && guideNode.passive.id === FORCE_OF_WILL && <p className="atlas-tree-route-note">{MANA_NOTE}</p>}
            {!isPreview && (track?.next.length ?? 0) > 1 && <ul className="atlas-tree-upcoming" aria-label="Upcoming route points">
              {track!.next.slice(1).map(id => {
                const node = atlas.byId.get(id);
                const index = atlas.route.get(id);
                return node && index !== undefined && <li key={id}>
                  <button type="button" className="atlas-tree-locate" onClick={() => {
                    previewPoint(index);
                    slider.current?.focus();
                  }}>{node.passive.name}</button>
                </li>;
              })}
            </ul>}
            <div className="atlas-tree-scrubber">
              <span className="atlas-tree-kicker" aria-hidden>ROUTE TIMELINE</span>
              <button type="button" className="quartz" aria-label="Preview previous route point" title="Previous route point" disabled={current <= 0}
                onClick={() => previewPoint(current - 1)}><ChevronLeft size={17} aria-hidden /></button>
              <input ref={slider} type="range" className="atlas-tree-range" min={1} max={routeLength} value={current + 1}
                aria-label="Preview route point" aria-valuetext={`Point ${current + 1} of ${routeLength}: ${guideNode.passive.name}`}
                onChange={event => previewPoint(event.currentTarget.valueAsNumber - 1)} />
              <button type="button" className="quartz" aria-label="Preview next route point" title="Next route point" disabled={current >= routeLength - 1}
                onClick={() => previewPoint(current + 1)}><ChevronRight size={17} aria-hidden /></button>
            </div>
          </>}
          {isPreview && <button type="button" className="atlas-tree-return quartz" onClick={exitPreviewToSlider}>
            <Crosshair size={13} aria-hidden /> Exit preview</button>}
        </section>
        <div className="atlas-tree-board">
          <div className="atlas-tree-canvas" ref={host} />
          <div className="atlas-tree-maplabel" aria-hidden>
            <span>{kind === 'regular' ? 'I' : 'II'}</span>
            <div><b>{kind === 'regular' ? 'Passive' : 'Ascendancy'} atlas</b><small>CONSTELLATION CHART</small></div>
          </div>
          <div className="atlas-tree-map-tools lens" role="group" aria-label="Map controls">
            <button type="button" className="quartz" title="Fit guided route" aria-label="Fit guided route" disabled={!view || !routeLength}
              onClick={() => fit(atlas.routeBounds)}><Route size={16} aria-hidden /></button>
            <button type="button" className="quartz" title="Fit entire tree" aria-label="Fit entire tree" disabled={!view}
              onClick={() => fit(atlas.bounds)}><Maximize2 size={15} aria-hidden /></button>
            <span aria-hidden />
            <button type="button" className="quartz" title="Zoom in" aria-label="Zoom in" disabled={!view} onClick={() => view?.zoom(1.25)}><Plus size={17} aria-hidden /></button>
            <button type="button" className="quartz" title="Zoom out" aria-label="Zoom out" disabled={!view} onClick={() => view?.zoom(.8)}><Minus size={17} aria-hidden /></button>
            <output aria-label="Map zoom">{zoom ? `${zoom}%` : '—'}</output>
          </div>
          <Minimap atlas={atlas} view={view} viewport={viewport} fit={fit} />
          <div className="atlas-tree-map-footer" aria-label="Map legend">
            <span><i data-key="allocated" />Allocated</span><span><i data-key="available" />Connected</span>
            <span><i data-key="route" />Future route</span><span><i data-key="next" />Next</span>
            <span><i data-key="locked" />Off route</span><span><i data-key="blocked" />Blocked next</span>
            <span><i data-key="unavailable" />Unavailable</span>
            {isPreview && <span><i data-key="preview" />Preview</span>}
            {connectorIds && <span><i data-key="connector" />Connector</span>}
          </div>
          {!view && !mapStatus && <p className="atlas-tree-map-status lens" role="status">Loading passive map…</p>}
          {mapStatus && <p className="atlas-tree-map-status lens" role="status">{mapStatus}</p>}
        </div>
      </div>

      <aside className="atlas-tree-inspector lens" aria-label="Passive details">
        <div className="atlas-tree-inspector-head atlas-tree-kicker"><Crosshair size={14} aria-hidden /> PASSIVE DETAILS</div>
        <div className="atlas-tree-inspector-body">
          {selected && selectedState && <>
            <NodePlate node={selected} state={selectedState} guided={atlas.route.has(selected.passive.id)} />
            <div className="atlas-tree-node-kind atlas-tree-kicker">{kindNames[selected.passive.kind] ?? 'Passive'}</div>
            <h2>{selected.passive.name}</h2>
            <div className="atlas-tree-node-tags">
              <span data-state={selectedState}>{stateNames[selectedState]}</span>
              {atlas.route.has(selected.passive.id) ?
                <span data-state="route">Route point {atlas.route.get(selected.passive.id)! + 1}</span> :
                selectedState !== 'origin' && <span>Off route</span>}
              {isPreview ? <span>Preview</span> :
                selected.passive.id === nextId && <span data-state="route">{blocked ? 'Blocked next' : 'Next'}</span>}
            </div>
            {selected.passive.stats.length > 0 && <ul className="atlas-tree-stats">
              {selected.passive.stats.map((stat, i) => <li key={i}>{stat}</li>)}
            </ul>}
            {selectedId === FORCE_OF_WILL && <p className="atlas-tree-node-note">{MANA_NOTE}</p>}
            <p className="atlas-tree-node-note">{
              selectedState === 'origin' ? 'This starting marker is always active and costs no points.' :
              selectedState === 'locked' ? 'Connect this passive to your allocated path before marking it.' :
              selectedState === 'unavailable' ? 'This marker cannot be allocated in this tree.' :
              selectedState === 'available' && !remaining ? track?.blocked || 'No confirmed points are available.' :
              selectedState === 'allocated' && !refundAllowed ? 'Refunding this passive would disconnect part of your allocated path or an earlier allocation step.' : ''
            }</p>
            {attribute && selectedState === 'allocated' && <p className="atlas-tree-node-note">
              {savedChoice ? `Recorded attribute: ${savedChoice}.` : 'Recorded attribute: unresolved. Select the attribute taken in game.'}</p>}
            {!isPreview && attribute && (selectedState === 'available' || selectedState === 'allocated') && <>
              <AttributePicker label="Attribute choice" value={choice} disabled={busy}
                control={attributeControl}
                onChange={value => setChoiceDraft({ id: selected.passive.id, revision: progress.revision, value })} />
              {selectedState === 'allocated' && <button type="button" className="atlas-tree-action atlas-tree-node-action prism"
                disabled={busy || !choice || choice === savedChoice}
                onClick={() => update({ choices: { ...progress.choices, [selected.passive.id]: choice } })}>Record attribute</button>}
            </>}
            {!isPreview && (selectedState === 'available' || selectedState === 'allocated') &&
              <button type="button" className={`atlas-tree-action atlas-tree-node-action ${selectedState === 'allocated' || selectedId === nextId ? 'quartz' : 'prism'}`}
                disabled={busy || (selectedState === 'allocated' ? !refundAllowed : !remaining || (attribute && !choice))}
                onClick={() => selectedState === 'allocated' ? refund() : mark(selected, attribute ? choice : undefined)}>
                {selectedState === 'allocated' ? <Undo2 size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
                {selectedState === 'allocated' ? 'Refund passive' : 'Allocate passive'}
              </button>}
            {!isPreview && selectedState === 'locked' && !activeConnection &&
              <button type="button" className="atlas-tree-action atlas-tree-node-action quartz" disabled={busy}
                onClick={() => void previewConnector(selected)}>Preview connection</button>}
            {activeConnection?.error && <div className="atlas-tree-connector" role="alert">
              <p>{activeConnection.error}</p>
              <button type="button" className="atlas-tree-action quartz" disabled={busy}
                onClick={() => void previewConnector(selected)}>Retry preview</button>
            </div>}
            {activeConnection && !activeConnection.error && !connectorIds && <p role="status">Finding a connection…</p>}
            {connectorIds && <ConnectorPreview key={`${selectedId}:${progress.revision}`}
              nodes={connectorIds.map(id => atlas.byId.get(id)!)} remaining={remaining}
              busy={busy} confirm={confirmConnector} cancel={clearConnection} />}
            {!isPreview && selected.passive.links.length > 0 && <details className="atlas-tree-details">
              <summary>Connected passives</summary>
              <ul>{selected.passive.links.map(id => {
                const neighbor = atlas.byId.get(id);
                return neighbor && <li key={id}><button type="button" className="atlas-tree-locate"
                  onClick={() => select(neighbor)}>{neighbor.passive.name}</button></li>;
              })}</ul>
            </details>}
          </>}
          <details className="atlas-tree-details">
            <summary>{kind === 'regular' ? 'Reconcile earned points' : 'Reconcile points & trial rewards'}</summary>
            <PointControls {...workspace} />
          </details>
        </div>
        <div className="atlas-tree-inspector-foot">
          {selected && <button type="button" className="atlas-tree-action quartz" disabled={!view}
            onClick={() => focus(selected)}><Crosshair size={14} aria-hidden /> Center on passive</button>}
          <span>Drag or use arrow keys to pan <b>·</b> Scroll or use +/− to zoom</span>
        </div>
      </aside>
    </div>
  </section>;
}
