import { useId } from 'react';
import './gem-art.css';

type Point = readonly [x: number, y: number];

type Cut = {
  outline: string;
  table: string;
  crown: string;
  shade: string;
  glint: string;
};

type Palette = readonly [light: string, body: string, depth: string, rune: string];
type Design = { cut: Cut; palette: Palette; rune: string };
type SupportDesign = { alloy: 'intellect' | 'strength' | 'dexterity'; rune: string };

function cut(points: readonly Point[], tableScale = 0.68): Cut {
  const polygon = (vertices: readonly Point[]) => `M${vertices.join('L')}Z`;
  const inset = (coordinate: number) => Math.round(3200 + (coordinate - 32) * tableScale * 100) / 100;
  const table = points.map(([x, y]): Point => [inset(x), inset(y)]);
  let crown = '';
  let shade = '';
  let glint = '';

  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    const a = points[i];
    const b = points[next];
    // Vertices wind clockwise; the light comes from the upper left.
    const light = b[0] - a[0] - (b[1] - a[1]) * 0.8;
    const facet = polygon([a, b, table[next], table[i]]);
    if (light > 0) crown += facet;
    else shade += facet;
    if (light > 6) glint += `M${a}L${b}`;
  }

  return { outline: polygon(points), table: polygon(table), crown, shade, glint };
}

const active: Record<string, Design> = {
  Spark: {
    cut: cut([[24, 5], [42, 8], [54, 25], [49, 44], [32, 59], [19, 52], [9, 35], [12, 18]]),
    palette: ['#a5faf3', '#187d98', '#0b233f', '#e6fffa'],
    rune: 'M21 36l9-6 1-7 5 7 8-4-4 8-7 2-4 7-1-7z M19 28l3-2 M40 41l3-2',
  },
  'Frost Bomb': {
    cut: cut([[20, 7], [44, 7], [56, 20], [57, 41], [43, 55], [21, 55], [7, 41], [8, 20]], 0.7),
    palette: ['#d2f6ff', '#4679c7', '#182850', '#f0fcff'],
    rune: 'M32 19v25 M21 25l22 13 M21 38l22-13 M28.5 22.5l3.5 3.5 3.5-3.5 M24 26.8v4.5l-4 2.2 M40 26.8v4.5l4 2.2 M27 42l5-5 5 5',
  },
  'Flame Wall': {
    cut: cut([[32, 5], [47, 13], [51, 25], [54, 48], [45, 56], [19, 56], [10, 48], [13, 25], [17, 13]]),
    palette: ['#ffcb85', '#b04535', '#411b30', '#fff1c6'],
    rune: 'M19 42h26 M22 38c-3-6 4-6 3-12 4 3 5 6 3 10 M32 38c-5-7 5-10 3-16 7 5 1 10 3 14 M43 38c-1-3 2-4 2-8',
  },
  'Mana Remnants': {
    cut: cut([[32, 6], [46, 12], [53, 28], [50, 40], [32, 59], [18, 46], [11, 31], [16, 17]]),
    palette: ['#9aceff', '#3755ba', '#1b1d4e', '#e1ebff'],
    rune: 'M32 19l5 8-5 6-5-6z M24 32l3 5-3 5-4-5z M39 33l4 5-4 5-3-5z M31 42l1 2 1-2',
  },
  Arc: {
    cut: cut([[29, 4], [43, 12], [51, 25], [55, 36], [40, 51], [31, 60], [20, 48], [9, 31], [16, 20]], 0.71),
    palette: ['#c2f3ff', '#2874bc', '#10244f', '#f2fdff'],
    rune: 'M37 19l-13 14h9l-6 13 15-17h-9z M20 28l2-3 M41 38l-2 3',
  },
  'Orb of Storms': {
    cut: cut([[25, 6], [39, 6], [49, 11], [56, 22], [58, 33], [53, 45], [44, 54], [32, 58], [20, 54], [11, 45], [6, 33], [8, 22], [15, 11]], 0.71),
    palette: ['#a8d9ff', '#3b529e', '#241a47', '#e8f2ff'],
    rune: 'M34 21a11 11 0 1 1-11 5 M20 36c-4 0-4-3 0-6 5-4 14-6 21-6 7 0 8 4 3 7 M34 27l-5 6h5l-4 5',
  },
  'Elemental Weakness': {
    cut: cut([[16, 9], [32, 7], [48, 9], [56, 21], [51, 36], [41, 50], [32, 59], [23, 50], [13, 36], [8, 21]]),
    palette: ['#e4bdf8', '#8550a5', '#321c50', '#fae8ff'],
    rune: 'M22 24h20L32 43z M31 20l3 7-5 5 4 4-2 4 M18 30l4 2 M46 30l-4 2',
  },
  'Mana Tempest': {
    cut: cut([[30, 7], [44, 10], [57, 19], [56, 32], [48, 46], [34, 57], [20, 54], [7, 43], [8, 30], [16, 16]], 0.7),
    palette: ['#93bbff', '#3a62a0', '#202447', '#ddedff'],
    rune: 'M21 34c-1-10 8-15 18-12 M41 22c7 5 5 14-2 19 M38 42c-9 4-17-1-17-7 M26 35c-2-6 6-11 11-6 4 4-2 9-5 7l-2-2',
  },
  'Siphon Elements': {
    cut: cut([[23, 7], [41, 7], [51, 15], [53, 33], [45, 47], [32, 57], [19, 47], [11, 33], [13, 15]]),
    palette: ['#aee2ca', '#337f80', '#153440', '#e6f8de'],
    rune: 'M20 24c1 7 5 10 12 13 7-3 11-6 12-13 M32 20v24 M26 23l6 7 6-7 M26 40l6 4 6-4',
  },
  Snap: {
    cut: cut([[28, 6], [42, 10], [53, 25], [58, 38], [44, 49], [32, 56], [17, 51], [10, 36], [8, 23]], 0.69),
    palette: ['#ffc0d9', '#9f4c7e', '#3d1e4a', '#ffe9f3'],
    rune: 'M32 20l2 8 9-4-5 8 8 4-10 1-2 7-4-8-9 3 5-8-5-5 8 2z M42 20l2-2 M19 42l-2 2',
  },
  Archmage: {
    cut: cut([[20, 9], [32, 4], [44, 9], [53, 19], [54, 36], [46, 49], [32, 59], [18, 49], [10, 36], [11, 19]], 0.71),
    palette: ['#ffe0a4', '#9b6947', '#362540', '#fff5d4'],
    rune: 'M21 23l6 5 5-8 5 8 6-5-3 14H24z M33 30l-4 5h5l-4 9 M25 41h2 M37 41h2',
  },
  'Uncut Skill Gem': {
    cut: cut([[23, 7], [38, 8], [49, 14], [55, 31], [46, 43], [41, 55], [22, 57], [14, 46], [8, 35], [16, 26], [15, 17]], 0.73),
    palette: ['#b9def3', '#426986', '#172d49', '#e5f5f9'],
    rune: 'M22 37l5-13 9-4 7 8-4 15-12 1z M27 24l6 9 10-5 M33 33l-6 11 M22 37l11-4 6 10',
  },
  'Uncut Support Gem': {
    cut: cut([[19, 12], [33, 8], [43, 14], [54, 23], [56, 38], [43, 48], [34, 56], [21, 52], [15, 42], [8, 32], [12, 21]], 0.73),
    palette: ['#b3dfb1', '#556e65', '#233745', '#ebf8d9'],
    rune: 'M19 34l6-10 8 2 4-5 7 7 1 12-8 4-7-5-5 4z M25 24l5 15 7 5 M33 26l5 7 6-5 M38 33l-1 11',
  },
};

const supportAlloys = {
  intellect: {
    cut: cut([[21, 8], [43, 8], [55, 21], [55, 43], [43, 56], [21, 56], [9, 43], [9, 21]], 0.71),
    palette: ['#9fc8ec', '#455e92', '#192842', '#e8f4ff'],
  },
  strength: {
    cut: cut([[17, 11], [47, 11], [54, 18], [54, 46], [47, 53], [17, 53], [10, 46], [10, 18]], 0.72),
    palette: ['#efb5a0', '#975859', '#382438', '#ffe9d7'],
  },
  dexterity: {
    cut: cut([[25, 8], [39, 8], [53, 22], [57, 32], [53, 42], [39, 56], [25, 56], [11, 42], [7, 32], [11, 22]], 0.71),
    palette: ['#a6d9bc', '#427d74', '#1c3640', '#eff9db'],
  },
} satisfies Record<SupportDesign['alloy'], Omit<Design, 'rune'>>;

const supports: Record<string, SupportDesign> = {
  Pierce: { alloy: 'dexterity', rune: 'M20 42l23-21-4 13-2-8-8-2 14-3 M30 41a9 9 0 1 1-8-10' },
  'Rapid Casting': { alloy: 'intellect', rune: 'M20 23l8 9-8 9 M28 23l8 9-8 9 M36 23l8 9-8 9' },
  Zenith: { alloy: 'intellect', rune: 'M20 41h24 M23 36a9 9 0 0 1 18 0 M32 19v4 M22 23l2 3 M42 23l-2 3' },
  'Magnified Area': { alloy: 'intellect', rune: 'M23 30a9 9 0 1 0 11-7 M20 28v-8h8 M36 20h8v8 M44 36v8h-8 M28 44h-8v-8' },
  'Prolonged Duration': { alloy: 'strength', rune: 'M23 21h18 M23 43h18 M25 21v4l7 7-7 7v4 M39 21v4l-7 7 7 7v4 M29 40l3-3 3 3' },
  Overabundance: { alloy: 'dexterity', rune: 'M32 30a6 6 0 1 0 0-12 6 6 0 1 0 0 12z M25 43a6 6 0 1 0 0-12 6 6 0 1 0 0 12z M39 43a6 6 0 1 0 0-12 6 6 0 1 0 0 12z' },
  Unleash: { alloy: 'intellect', rune: 'M42 36a11 11 0 1 1-8-15 M23 39l8-8 5 4 7-13 M36 22h7v7' },
  Efficiency: { alloy: 'strength', rune: 'M33 42c-10 0-14-8-10-16 3 3 5 2 8 2 7 0 9 6 5 10l-3 4z M27 33l6 5 M33 24l4-4 5 5 M37 20v6' },
  'Considered Casting': { alloy: 'intellect', rune: 'M22 33c6-12 14-12 20 0-6 9-14 9-20 0z M32 27v9 M30 32h4 M27 42h10 M32 19v3' },
  'Potent Exposure': { alloy: 'intellect', rune: 'M32 19l9 13-9 13-9-13z M32 26v8 M32 38v.5 M20 22l2 3 M44 22l-2 3' },
  'Elemental Penetration': { alloy: 'intellect', rune: 'M22 42l20-20 M34 23l8-1-1 8 M22 23h7v5 M23 34h6v7 M35 36h7v6' },
  'Harmonic Remnants': { alloy: 'intellect', rune: 'M32 22l6 10-6 10-6-10z M22 25q-5 7 0 14 M42 25q5 7 0 14 M32 30v4' },
  'Abundant Remnants': { alloy: 'intellect', rune: 'M32 20l6 8-6 8-6-8z M22 35l4 5-4 5-4-5z M42 35l4 5-4 5-4-5z' },
  'Cursed Ground': { alloy: 'intellect', rune: 'M18 36h9l5-5 5 5h9 M22 42h20 M25 24l7 7 7-7 M32 21v3' },
  'Heightened Curse': { alloy: 'intellect', rune: 'M21 32l11-11 11 11 M25 34l7-7 7 7 M32 33l4 6-4 6-4-6z' },
  'Cooldown Recovery': { alloy: 'dexterity', rune: 'M41 28a10 10 0 1 0 1 7 M42 21v8h-8 M32 26v7l-4 3' },
  'Lightning Mastery': { alloy: 'intellect', rune: 'M20 24l6 5 6-8 6 8 6-5-3 13H23z M34 29l-5 6h5l-4 8' },
};

const unknownRune = { alloy: 'intellect', rune: 'M32 21l9 11-9 11-9-11z M32 28v8 M28 32h8' } as const;

export function GemArt({ name, size = 40 }: { name: string; size?: number }) {
  const id = useId();
  const metal = `${id}-metal`;
  const stone = `${id}-stone`;
  const tier = name.endsWith(' II') ? 2 : name.endsWith(' I') ? 1 : 0;
  const family = tier ? name.slice(0, -(tier + 1)) : name;
  const skill = Object.hasOwn(active, name) ? active[name] : undefined;
  const support = Object.hasOwn(supports, family) ? supports[family] : unknownRune;
  const { cut: shape, palette } = skill ?? supportAlloys[support.alloy];
  const [light, body, depth, ink] = palette;

  return (
    <svg className="gem-art" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={metal} x1="0.21" x2="0.83" y1="0" y2="1">
          <stop stopColor="#fff0c8" />
          <stop offset=".25" stopColor="#a98858" />
          <stop offset=".47" stopColor="#4d3a37" />
          <stop offset=".68" stopColor="#917658" />
          <stop offset=".84" stopColor="#d5bf94" />
          <stop offset="1" stopColor="#594637" />
        </linearGradient>
        <radialGradient id={stone} cx=".36" cy=".24" r=".87" fx=".28" fy=".13">
          <stop stopColor={light} />
          <stop offset={tier === 2 ? '.56' : '.46'} stopColor={body} />
          <stop offset="1" stopColor={depth} />
        </radialGradient>
      </defs>
      <path className="gem-art__shadow" d={shape.outline} transform="translate(0 1)" />
      <path className="gem-art__bezel" d={shape.outline} stroke={`url(#${metal})`} />
      <path className="gem-art__stone" d={shape.outline} fill={`url(#${stone})`} />
      <path className="gem-art__crown" d={shape.crown} fill={light} />
      <path className="gem-art__shade" d={shape.shade} fill={depth} />
      <path className="gem-art__table" d={shape.table} fill={depth} />
      <path className="gem-art__inlay" d={shape.table} stroke={light} />
      <path className="gem-art__glint" d={shape.glint} stroke={light} />
      <path className="gem-art__rune" d={(skill ?? support).rune} stroke={ink} />
      {tier > 0 && <path className="gem-art__marks" d={tier === 2 ? 'M28 50v3m8-3v3' : 'M32 50v3'} />}
    </svg>
  );
}
