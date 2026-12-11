import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, Check, ChevronLeft, ChevronRight, CircleDot, Compass, Crosshair,
  LocateFixed, Maximize2, Minus, Plus, Route, Search, Undo2, X } from 'lucide-react';
import type { Workspace } from '../contract';
import { createAtlas, canRefund, nextRoutePoint, nodeState, searchNodes } from './model';
import type { Atlas, MapNode, NodeState } from './model';
import type { MapView } from './map';
import './tree.css';

const stateNames: Record<NodeState, string> = {
  origin: 'Class origin', allocated: 'Allocated', available: 'Connected',
  locked: 'Not connected', unavailable: 'Not allocatable',
};
const kindNames: Record<string, string> = {
  start: 'Class origin', small: 'Small passive', attribute: 'Attribute passive',
  notable: 'Notable passive', keystone: 'Keystone', jewel: 'Jewel socket', mastery: 'Mastery marker',
};

type Target = { kind: 'follow' | 'free' | 'route' | 'tree' } | { kind: 'point'; id: number };
const FREE: Target = { kind: 'free' };
const FOLLOW: Target = { kind: 'follow' };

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
    {query && <button type="button" className="atlas-tree-clear" aria-label="Clear passive search" onClick={() => {
      setQuery(''); setActive(0); input.current?.focus();
    }}><X size={14} aria-hidden /></button>}
    {expanded && <div className="atlas-tree-results">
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

export default function Tree({ catalog, progress, update, busy }: Workspace) {
  const atlas = useMemo(() => createAtlas(catalog), [catalog]);
  const allocated = useMemo(() => new Set(progress.allocated), [progress.allocated]);
  const [picked, setPicked] = useState<number>();
  const [preview, setPreview] = useState<number>();
  const [target, setTarget] = useState<Target>(FOLLOW);
  const [mounted, setMounted] = useState<{ atlas: Atlas; view: MapView }>();
  const [mapStatus, setMapStatus] = useState('');
  const [zoom, setZoom] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const follow = target.kind === 'follow';
  const view = mounted?.atlas === atlas ? mounted.view : undefined;
  const nextIndex = nextRoutePoint(catalog.route, allocated);
  const nextId = catalog.route[nextIndex];
  const routeLength = catalog.route.length;
  const done = catalog.route.reduce((count, id) => count + Number(allocated.has(id)), 0);
  const current = preview ?? (nextIndex === -1 ? routeLength - 1 : nextIndex);
  const guideNode = atlas.byId.get(catalog.route[current]);
  const automatic = nextId ?? catalog.route[routeLength - 1] ?? catalog.start;
  const selected = atlas.byId.get(picked ?? automatic);
  const selectedState = selected && nodeState(atlas, selected, allocated);
  const refundAllowed = useMemo(() => selectedState === 'allocated' && selected !== undefined &&
    canRefund(atlas, selected.passive.id, allocated), [atlas, allocated, selected, selectedState]);
  const guideState = guideNode && nodeState(atlas, guideNode, allocated);
  const focusedNext = follow ? automatic : undefined;

  useEffect(() => {
    const element = host.current!;
    const controller = new AbortController();
    const { signal } = controller;
    void import('./map').then(({ createMap }) => {
      if (signal.aborted) return;
      setMapStatus('');
      return createMap(element, atlas, {
        pick(id) { setPicked(id); setPreview(undefined); setTarget(FREE); },
        explore() { setTarget(FREE); },
        status: setMapStatus,
        zoom: setZoom,
      }, signal);
    }).then(map => {
      if (map && !signal.aborted) setMounted({ atlas, view: map });
    }).catch(error => {
      if (!signal.aborted) setMapStatus(`The passive map could not start (${error instanceof Error ? error.message : String(error)}). Search and route controls are still available.`);
    });
    return () => controller.abort();
  }, [atlas]);

  const selectedId = selected?.passive.id;
  useEffect(() => {
    view?.setLayers({ allocated, selected: selectedId, next: nextId, preview });
  }, [view, allocated, selectedId, nextId, preview]);
  useEffect(() => {
    if (!view) return;
    if (target.kind === 'tree') view.fit(atlas.bounds);
    if (target.kind === 'route') view.fit(atlas.routeBounds);
    const id = target.kind === 'point' ? target.id : focusedNext;
    const node = id === undefined ? undefined : atlas.byId.get(id);
    if (node) view.focus(node);
  }, [atlas, view, target, focusedNext]);

  function select(node: MapNode) {
    setPicked(node.passive.id);
    setPreview(undefined);
    setTarget({ kind: 'point', id: node.passive.id });
  }
  function previewPoint(index: number) {
    const id = catalog.route[index];
    if (id === undefined) return;
    setPreview(index);
    setPicked(id);
    setTarget({ kind: 'point', id });
  }
  function followNext() {
    setPicked(undefined);
    setPreview(undefined);
    setTarget(FOLLOW);
  }
  function allocate(node: MapNode) {
    if (busy || nodeState(atlas, node, allocated) !== 'available') return;
    update({ allocated: [...progress.allocated, node.passive.id] });
  }

  return <section className="atlas-tree" aria-label="Passive tree planner">
    <header className="atlas-tree-header">
      <div className="atlas-tree-title">
        <span className="atlas-tree-seal"><Compass size={23} strokeWidth={1.4} aria-hidden /></span>
        <div><span className="atlas-tree-kicker">BUILD ATLAS <span> / </span> {catalog.version}</span><h1>Passive Tree</h1></div>
      </div>
      <PassiveSearch atlas={atlas} onPick={select} />
      <div className="atlas-tree-total"><span className="atlas-tree-kicker">GUIDED ROUTE</span>
        <strong>{done}<span> / {routeLength}</span></strong></div>
    </header>

    <div className="atlas-tree-workarea">
      <div className="atlas-tree-mapcolumn">
        <div className="atlas-tree-board">
          <div className="atlas-tree-canvas" ref={host} />
          <div className="atlas-tree-maplabel" aria-hidden><span /> PASSIVE ATLAS</div>
          <div className="atlas-tree-map-tools" aria-label="Map controls">
            <button type="button" title="Fit guided route" aria-label="Fit guided route" disabled={!view || !routeLength}
              onClick={() => setTarget({ kind: 'route' })}><Route size={16} aria-hidden /></button>
            <button type="button" title="Fit entire tree" aria-label="Fit entire tree" disabled={!view}
              onClick={() => setTarget({ kind: 'tree' })}><Maximize2 size={15} aria-hidden /></button>
            <span />
            <button type="button" title="Zoom in" aria-label="Zoom in" disabled={!view} onClick={() => view?.zoom(1.25)}><Plus size={17} aria-hidden /></button>
            <button type="button" title="Zoom out" aria-label="Zoom out" disabled={!view} onClick={() => view?.zoom(.8)}><Minus size={17} aria-hidden /></button>
            <output aria-label="Map zoom">{zoom ? `${zoom}%` : '—'}</output>
          </div>
          <div className="atlas-tree-map-footer" aria-label="Map legend">
            <span><i data-key="allocated" />Allocated</span><span><i data-key="available" />Connected</span>
            <span><i data-key="route" />Route</span><span><i data-key="next" />Next</span>
            <span><i data-key="locked" />Locked</span>
            <span><i data-key="unavailable" />Unavailable</span>
            {preview !== undefined && <span><i data-key="preview" />Preview</span>}
          </div>
          {!view && !mapStatus && <p className="atlas-tree-map-status" role="status">Loading passive map…</p>}
          {mapStatus && <p className="atlas-tree-map-status" role="status">{mapStatus}</p>}
        </div>

        <section className="atlas-tree-guide" aria-label="Guided route">
          <div className="atlas-tree-guide-heading">
            <span className="atlas-tree-guide-icon"><Route size={18} aria-hidden /></span>
            <div><h2>Guided route</h2><p>{preview !== undefined ? 'Route preview' : nextIndex === -1 ? 'Route complete' : 'Next recommended point'}</p></div>
            <button type="button" className="atlas-tree-follow" aria-pressed={follow} disabled={nextIndex === -1}
              onClick={() => follow ? setTarget(FREE) : followNext()}><LocateFixed size={15} aria-hidden /> Follow next</button>
          </div>
          {guideNode && <>
            <div className="atlas-tree-guide-point">
              <button type="button" className="atlas-tree-guide-name" onClick={() => {
                setPicked(guideNode.passive.id);
                setTarget({ kind: 'point', id: guideNode.passive.id });
              }} title="Locate this route point">
                <span className="atlas-tree-kicker">POINT {String(current + 1).padStart(2, '0')} / {routeLength}</span>
                <strong>{guideNode.passive.name}</strong>
                <ArrowDownRight size={14} aria-hidden />
              </button>
              <button type="button" className="atlas-tree-action" disabled={busy || guideState !== 'available'}
                onClick={() => allocate(guideNode)}>
                {guideState === 'allocated' ? <Check size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
                {guideState === 'allocated' ? 'Marked' : 'Mark point'}
              </button>
            </div>
            <div className="atlas-tree-scrubber">
              <button type="button" aria-label="Preview previous route point" title="Previous route point" disabled={current <= 0}
                onClick={() => previewPoint(current - 1)}><ChevronLeft size={17} aria-hidden /></button>
              <input type="range" className="atlas-tree-range" min={1} max={routeLength} value={current + 1}
                aria-label="Preview route point" aria-valuetext={`Point ${current + 1} of ${routeLength}: ${guideNode.passive.name}`}
                onChange={event => previewPoint(event.currentTarget.valueAsNumber - 1)} />
              <button type="button" aria-label="Preview next route point" title="Next route point" disabled={current >= routeLength - 1}
                onClick={() => previewPoint(current + 1)}><ChevronRight size={17} aria-hidden /></button>
            </div>
          </>}
          {(preview !== undefined || (!follow && nextIndex !== -1)) && <button type="button" className="atlas-tree-return" onClick={followNext}>
            <Crosshair size={13} aria-hidden /> {nextIndex === -1 ? 'Exit preview' : 'Return to next point'}</button>}
        </section>
      </div>

      <aside className="atlas-tree-inspector" aria-label="Passive details">
        <div className="atlas-tree-inspector-head atlas-tree-kicker"><CircleDot size={14} aria-hidden /> PASSIVE DETAILS</div>
        {selected && selectedState && <div className="atlas-tree-inspector-body">
          <div className="atlas-tree-node-art" data-kind={selected.passive.kind} aria-hidden><i /><i /><span /></div>
          <div className="atlas-tree-node-kind atlas-tree-kicker">{kindNames[selected.passive.kind] ?? 'Passive'}</div>
          <h2>{selected.passive.name}</h2>
          <div className="atlas-tree-node-tags">
            <span data-state={selectedState}>{stateNames[selectedState]}</span>
            {atlas.route.has(selected.passive.id) && <span data-state="route">Route point {atlas.route.get(selected.passive.id)! + 1}</span>}
          </div>
          {selected.passive.stats.length > 0 && <ul className="atlas-tree-stats">
            {selected.passive.stats.map((stat, i) => <li key={i}>{stat}</li>)}
          </ul>}
          <p className="atlas-tree-node-note">{
            selectedState === 'origin' ? 'The Sorceress starts here. This origin is always active and does not spend a point.' :
            selectedState === 'locked' ? 'Connect this passive to your allocated path before marking it.' :
            selectedState === 'unavailable' ? 'This marker cannot be allocated in this tree.' :
            selectedState === 'allocated' && !refundAllowed ? 'Refunding this passive would disconnect part of your allocated path.' : ''
          }</p>
          {(selectedState === 'available' || selectedState === 'allocated') && <button type="button" className="atlas-tree-action atlas-tree-node-action"
            data-refund={selectedState === 'allocated'} disabled={busy || (selectedState === 'allocated' && !refundAllowed)}
            onClick={() => {
              if (selectedState === 'available') allocate(selected);
              else if (refundAllowed && !busy) update({ allocated: progress.allocated.filter(id => id !== selected.passive.id) });
            }}>{selectedState === 'allocated' ? <Undo2 size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
            {selectedState === 'allocated' ? 'Refund passive' : 'Allocate passive'}</button>}
        </div>}
        <div className="atlas-tree-inspector-foot">
          {selected && <button type="button" className="atlas-tree-locate" disabled={!view}
            onClick={() => setTarget({ kind: 'point', id: selected.passive.id })}><Crosshair size={14} aria-hidden /> Center on passive</button>}
          <span>Drag to pan <b>·</b> Scroll to zoom</span>
        </div>
      </aside>
    </div>
  </section>;
}
