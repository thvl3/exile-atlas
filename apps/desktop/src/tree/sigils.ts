// Original 48-unit engravings, shared by the map stamps and the inspector plate.
const star = 'M24 14l2.5 7.5L34 24l-7.5 2.5L24 34l-2.5-7.5L14 24l7.5-2.5Z';
const trinity = 'M24 13l10 17H14ZM24 22v11m-7-8 7 4 7-4';
const prism = 'M24 12l10 11-10 13-10-13Zm-10 11h20m-10-11-4 11 4 13 4-13Z';
const eclipse = 'M28.5 13a12 12 0 1 0 6.5 17A11 11 0 0 1 28.5 13ZM31 16v9m-4.5-4.5h9';
const compass = 'M24 5l3.8 15.2L43 24l-15.2 3.8L24 43l-3.8-15.2L5 24l15.2-3.8Zm0 0v19h19M24 43V24H5m7-12 5.5 5.5M36 12l-5.5 5.5M36 36l-5.5-5.5M12 36l5.5-5.5';
const notables = [
  'M24 35V13m0 14-8-5-2-7 7 3 3 7m0 2 8-5 2-7-7 3-3 7m-6 10h12',
  'M13 27c8 0 7-10 11-13 4 3 3 13 11 13l-5 5H18Zm11-7v12m-9 3h18',
  'M24 13c3 5 7 8 11 11-4 3-8 6-11 11-3-5-7-8-11-11 4-3 8-6 11-11Zm0 7 4 4-4 4-4-4Z',
  'M24 12l-9 15h7l-1 9 12-16h-8Z',
];
const keystones = [
  'M12 24c7-11 17-11 24 0-7 11-17 11-24 0Zm12-6 4 6-4 6-4-6Zm0-8v4m0 20v4',
  'M15 32V21l9-9 9 9v11Zm5 0v-9l4-4 4 4v9m-16 4h24',
  'M24 12l12 20H12Zm0 7v13m-8-7h16m-8 8v4',
];

export function passiveSigil(kind: string, id: number) {
  switch (kind) {
    case 'start': return compass;
    case 'attribute': return trinity;
    case 'notable': return notables[id % notables.length];
    case 'keystone': return keystones[id % keystones.length];
    case 'jewel': return prism;
    case 'mastery': return eclipse;
    default: return star;
  }
}

export function passiveRim(kind: string) {
  switch (kind) {
    case 'attribute': return 'M13 7h22l6 6v22l-6 6H13l-6-6V13Z';
    case 'keystone': return 'M24 3l20 17v8L24 45 4 28v-8Z';
    case 'jewel': return 'M24 4l18 20-18 20L6 24Z';
    case 'mastery': return 'M24 4l17 10v20L24 44 7 34V14Z';
    default: return 'M24 5a19 19 0 1 1 0 38 19 19 0 1 1 0-38Z';
  }
}
