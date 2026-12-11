import { useEffect, useRef } from 'react';

const interactive = 'button, summary, .atlas-build-option, .planner-objective, .companion-checklist label, [role="option"]';
function control(target: EventTarget | null) {
  const element = target instanceof Element ? target.closest<HTMLElement>(interactive) : null;
  return element?.matches(':disabled, [aria-disabled="true"], label:has(input:disabled)') ? null : element;
}

// One small transparent surface per window. Never animate an idle workspace.
function discharge(canvas: HTMLCanvasElement, x: number, y: number, width: number, height: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const ratio = Math.min(devicePixelRatio, 2);
  const w = 360, h = 154;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  canvas.style.transform = `translate3d(${x-w/2}px, ${y-h/2}px, 0)`;
  const distance = Math.min(158, Math.max(28, width * .65));
  const spread = Math.min(28, height * .5);
  const paths = new Path2D();
  for (const side of [-1, 1]) {
    const length = distance * (.7 + Math.random() * .3);
    paths.moveTo(0, 0);
    for (let i = 1; i <= 16; i++) {
      const u = i / 16;
      const dx = side * (u * length + (Math.random() - .5) * length * .1);
      const dy = (Math.random() - .5) * spread * .74 + Math.sin(u * 6) * spread * side * .42;
      paths.lineTo(dx, dy);
      if (i === 5 || i === 10) {
        paths.lineTo(dx + side * 5, dy - spread * .65);
        paths.lineTo(dx + side * 12, dy - spread * .55);
        paths.lineTo(dx + side * 21, dy - spread);
        paths.moveTo(dx, dy);
      }
    }
  }
  const shards = Array.from({length: 12}, (_,i) => {
    const angle = (i + Math.random()) * Math.PI / 6;
    const radius = 18 + Math.random() * 48;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius, 1 + Math.random() * 2];
  });
  const flare = ctx.createRadialGradient(0,0,0,0,0,42);
  flare.addColorStop(0, '#edffff');
  flare.addColorStop(.17, '#90eaff95');
  flare.addColorStop(.53, '#568aff48');
  flare.addColorStop(1, '#586eff00');
  const start = performance.now();
  let frame = 0;
  const clear = () => {
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(ratio, 0, 0, ratio, canvas.width / 2, canvas.height / 2);
  };
  function paint(now: number) {
    if (!ctx) return;
    const t = (now - start) / 410;
    clear();
    if (t >= 1) return;
    const reach = 1 - (1-t) ** 4;
    ctx.save();
    ctx.globalAlpha = .74 * (1-t) ** 2;
    ctx.fillStyle = flare;
    ctx.fillRect(-42,-42,84,84);
    if (t < .62) {
      ctx.save();
      ctx.scale(.26 + .74 * reach, .7 + reach * .3);
      ctx.globalAlpha = (1-t/.62) * (t > .19 && t < .28 ? .24 : .8);
      ctx.shadowColor = '#66bbff';
      ctx.shadowBlur = 6 * ratio;
      ctx.strokeStyle = '#387aff';
      ctx.lineWidth = 3;
      ctx.stroke(paths);
      ctx.strokeStyle = '#e7ffff';
      ctx.lineWidth = 1.1;
      ctx.stroke(paths);
      ctx.restore();
    }
    ctx.fillStyle = '#c9faff';
    for (const [dx,dy,r] of shards) {
      const sx = dx*reach, sy = dy*reach;
      ctx.beginPath();
      ctx.moveTo(sx,sy-r*1.6); ctx.lineTo(sx+r*.6,sy);
      ctx.lineTo(sx,sy+r*1.6); ctx.lineTo(sx-r*.6,sy);
      ctx.fill();
    }
    ctx.restore();
    frame = requestAnimationFrame(paint);
  }
  paint(start);
  return () => { cancelAnimationFrame(frame); clear(); };
}

export function CrystalLight({ reduced }: {reduced: boolean}) {
  const surface = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (reduced || !surface.current) return;
    const canvas = surface.current;
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    let hovered: HTMLElement | null = null;
    let frame = 0, px = 0, py = 0;
    let stop: (()=>void) | undefined;
    const leave = () => {
      if (!hovered) return;
      hovered.style.removeProperty('--facet-x');
      hovered.style.removeProperty('--facet-y');
      hovered = null;
    };
    function illuminate() {
      frame = 0;
      if (!hovered) return;
      const rect = hovered.getBoundingClientRect();
      hovered.style.setProperty('--facet-x', `${Math.round(px-rect.left)}px`);
      hovered.style.setProperty('--facet-y', `${Math.round(py-rect.top)}px`);
    }
    function move(event: PointerEvent) {
      if (preference.matches || event.pointerType === 'touch') return;
      const next = control(event.target);
      if (next !== hovered) { leave(); hovered = next; }
      if (!hovered) return;
      px = event.clientX; py = event.clientY;
      if (!frame) frame = requestAnimationFrame(illuminate);
    }
    function activate(event: PointerEvent | KeyboardEvent) {
      if (preference.matches || (event instanceof KeyboardEvent
        ? event.repeat || event.altKey || event.ctrlKey || event.metaKey || !['Enter',' '].includes(event.key)
        : event.button !== 0 || !event.isPrimary)) return;
      const target = control(event.target);
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const x = event instanceof KeyboardEvent ? rect.left + rect.width / 2 : event.clientX;
      const y = event instanceof KeyboardEvent ? rect.top + rect.height / 2 : event.clientY;
      stop?.();
      stop = discharge(canvas, x, y, rect.width, rect.height);
    }
    const reset = () => { leave(); stop?.(); cancelAnimationFrame(frame); frame = 0; };
    const listeners = new AbortController();
    const options = {signal:listeners.signal, passive:true, capture:true};
    document.addEventListener('pointermove', move, options);
    document.addEventListener('pointerdown', activate, options);
    document.addEventListener('keydown', activate, options);
    document.documentElement.addEventListener('pointerleave', leave, options);
    preference.addEventListener('change', reset, options);
    window.addEventListener('blur',reset,options);
    return () => { listeners.abort(); reset(); };
  }, [reduced]);
  return <canvas className="crystal-discharge" width="360" height="154" aria-hidden="true" ref={surface} />;
}
