import { CanvasSource, Rectangle, Sprite, Texture } from 'pixi.js';
import type { MapNode } from './model';
import { passiveRim, passiveSigil } from './sigils';

const tones = {
  terrain: { light: '#9cb6c9', rim: '#587184', well: '#1b2f43', haze: '#8bb9d8' },
  unavailable: { light: '#9f8dab', rim: '#65536f', well: '#231b32', haze: '#a28ac7' },
  route: { light: '#f4d6a3', rim: '#c39c63', well: '#4a331f', haze: '#e9ad60' },
  allocated: { light: '#e0faff', rim: '#8bdaf5', well: '#20465e', haze: '#7bd7ff' },
  origin: { light: '#f8e4b4', rim: '#a3def1', well: '#315176', haze: '#a9dcff' },
  next: { light: '#fff5cf', rim: '#ffe0a0', well: '#674923', haze: '#ffca77' },
};
type Tone = keyof typeof tones;
const tile = 144;
const columns = 10;
const cell = 96;
const texels = tile / cell;

function circle(ctx: CanvasRenderingContext2D, radius: number, color: string, width: number) {
  ctx.beginPath();
  ctx.arc(24, 24, radius, 0, Math.PI * 2);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function engrave(ctx: CanvasRenderingContext2D, kind: string, id: number, tone: Tone) {
  const { light, rim, well, haze } = tones[tone];
  const major = kind !== 'small' && kind !== 'attribute';
  const warm = tone === 'route' || tone === 'next' || tone === 'origin';
  if (major || tone !== 'terrain') {
    const atmosphere = ctx.createRadialGradient(24, 24, 15, 24, 24, 46);
    atmosphere.addColorStop(0, `${haze}${tone === 'next' || tone === 'origin' ? '8c' : '3c'}`);
    atmosphere.addColorStop(.42, `${haze}24`);
    atmosphere.addColorStop(1, `${haze}00`);
    ctx.fillStyle = atmosphere;
    ctx.fillRect(-24, -24, cell, cell);
  }

  const outline = new Path2D(passiveRim(kind));
  const enamel = ctx.createLinearGradient(12, 5, 35, 42);
  enamel.addColorStop(0, well);
  enamel.addColorStop(.56, '#0c1622');
  enamel.addColorStop(1, well);
  ctx.fillStyle = enamel;
  ctx.fill(outline);
  ctx.strokeStyle = rim;
  ctx.lineWidth = major ? 1.9 : 2.65;
  ctx.stroke(outline);

  if (major) {
    const metal = warm ? '#ccac75' : rim;
    circle(ctx, 16.25, `${light}65`, .8);
    circle(ctx, 24, `${metal}a8`, .85);
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6, x = Math.cos(angle), y = Math.sin(angle);
      ctx.moveTo(24 + x * 24, 24 + y * 24);
      ctx.lineTo(24 + x * (i % 3 === 0 ? 29 : 26), 24 + y * (i % 3 === 0 ? 29 : 26));
    }
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = metal;
    ctx.stroke();
    if (kind === 'keystone' || kind === 'start' || tone === 'next') {
      circle(ctx, 29.7, `${metal}65`, .65);
      ctx.fillStyle = light;
      for (const [x, y] of [[24, -6], [54, 24], [24, 54], [-6, 24]]) {
        ctx.beginPath();
        ctx.moveTo(x, y - 2);
        ctx.lineTo(x + 2, y);
        ctx.lineTo(x, y + 2);
        ctx.lineTo(x - 2, y);
        ctx.fill();
      }
    }
  }

  const mark = new Path2D(passiveSigil(kind, id));
  ctx.lineCap = ctx.lineJoin = 'round';
  if (kind === 'small') {
    ctx.fillStyle = light;
    ctx.fill(mark);
  } else {
    ctx.strokeStyle = light;
    ctx.lineWidth = major ? 1.7 : 2.4;
    ctx.stroke(mark);
  }
}

export function createMedallions(nodes: readonly MapNode[]) {
  // Rasterize each original engraving once instead of tessellating thousands of transparent rings.
  const motifs = new Map<string, MapNode>();
  const key = ({ passive: { kind, id } }: MapNode) => `${kind}:${passiveSigil(kind, id)}`;
  for (const node of nodes) motifs.set(key(node), node);
  const palette = Object.keys(tones) as Tone[];
  const art = document.createElement('canvas');
  art.width = tile * columns;
  art.height = tile * Math.max(1, Math.ceil(motifs.size * palette.length / columns));
  const ctx = art.getContext('2d')!;
  const source = new CanvasSource({ resource: art, autoGenerateMipmaps: true, label: 'Passive medallions' });
  const textures = new Map<string, Record<Tone, Texture>>();
  let index = 0;
  for (const [motif, { passive: { kind, id } }] of motifs) {
    const entries = {} as Record<Tone, Texture>;
    for (const tone of palette) {
      const x = index % columns * tile, y = Math.floor(index / columns) * tile;
      index++;
      ctx.save();
      ctx.setTransform(texels, 0, 0, texels, x + 24 * texels, y + 24 * texels);
      engrave(ctx, kind, id, tone);
      ctx.restore();
      entries[tone] = new Texture({ source, frame: new Rectangle(x, y, tile, tile) });
    }
    textures.set(motif, entries);
  }
  return {
    sprite(node: MapNode, tone: Tone, existing?: Sprite) {
      const texture = textures.get(key(node))![tone];
      const sprite = existing ?? new Sprite(texture);
      if (existing) sprite.texture = texture;
      const scale = tone === 'origin' ? 1.06 : tone === 'next' ? 1.09 : 1;
      sprite.anchor.set(.5);
      sprite.position.set(node.x, node.y);
      sprite.scale.set(scale * node.radius / (19 * texels));
      return sprite;
    },
    destroy() {
      for (const entries of textures.values()) for (const texture of Object.values(entries)) texture.destroy();
      source.destroy();
    },
  };
}
