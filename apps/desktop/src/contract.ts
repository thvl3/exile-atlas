export interface Passive { id:number; name:string; stats:string[]; x:number; y:number; kind:string; links:number[]; allocatable:boolean }
export interface Stage {
  title:string; level:number; objectives:string[]; skills:string[]; notes:string;
  objectiveIds?:string[]; checkpoint?:number; shopping?:string[]; loadout?:Skill[];
  fallback?:string; packs?:string; boss?:string; gear?:string[]; requirements?:string[];
  upgrades?:string[]; granted?:string[];
}
export interface Gem {
  name:string; support:boolean; description:string; compatible:string[];
  tier?:number; level?:number; intelligence?:number; spirit?:number; strength?:number; dexterity?:number;
}
export interface Graph {start:number; nodes:Passive[]; route:number[]}
export interface Catalog extends Graph {
  version:string; build:string; stages:Stage[]; gems:Gem[];
  legacyRoute?:number[]; legacyStages?:Stage[]; ascendancy?:Graph;
}
export interface Skill { name:string; supports:string[] }
export interface Inventory {
  skillGems:Record<string,number>; supportGems:Record<string,number>;
  levels:Record<string,number>; sockets:Record<string,number>;
  intelligence:number|null; dexterity:number|null; strength:number|null; spirit:number|null;
}
export interface Track {
  spent:number; budget:number; remaining:number; completed:number; total:number;
  next:number[]; blocked:string; connector:number[];
}
export interface Migration {stage:number; retained:number[]; extra:number[]; missing:number[]; connectors:number[]; refunds:number[]}
export interface GemEdit {skills:Skill[]; inventory:Inventory; steps:string[]}
export interface GemAdvice {
  action:string; target:string; reason:string; prerequisite:string; edit:GemEdit|null;
  swap:GemEdit|null; swapReason:string; changes:string[];
}
export interface Guidance {
  action:string; targetId:number|null; reason:string; prerequisite:string;
  destination:'tree'|'ascendancy'|'skills'|'guide'|'points';
  regular:Track; ascendancy:Track; migration:Migration; gem:GemAdvice;
}
export interface Progress {
  revision:number; name:string; level:number; allocated:number[]; stage:number; checked:string[]; skills:Skill[];
  guideVersion?:number; ascendancy?:number[]; choices?:Record<string,string>;
  questPoints?:number|null; manualPoints?:number|null; trials?:number|null;
  inventory?:Inventory; guidance?:Guidance;
  target?:string|null; equipment?:Record<string,string>;
}
export interface Workspace { catalog:Catalog; progress:Progress; update:(patch:Partial<Progress>)=>void; busy:boolean }

export interface BuildEntry {
  id:string; name:string|null; node:number|null; from:number; to:number;
  weaponSet:number|null; note:string|null;
}
export interface BuildSkill { gem:BuildEntry; supports:BuildEntry[] }
export interface BuildSlot { id:string; slot:string|null; unique:string|null; note:string|null; from:number; to:number }
export interface Build {
  name:string; author:string|null; description:string|null; ascendancy:string|null;
  passives:BuildEntry[]; skills:BuildSkill[]; slots:BuildSlot[]; warnings:string[];
}
export interface Item {
  name:string; base:string; rarity:string; itemClass:string;
  properties:string[]; requirements:string[]; modifiers:string[]; flags:string[]; slots:string[];
}
export interface Difference {
  priority:number; kind:string; subject:string; current:string; target:string; reason:string; node:number|null;
}
export interface Comparison {
  name:string; source:'guide'|'native'; build:Build|null; items:Record<string,Item>;
  differences:Difference[]; warnings:string[];
}
export interface Delta { label:string; before:string; after:string }
export interface Pending { id:string; preview:{ revision:number; changes:Delta[] } }
export interface Review { revision:number; comparison:Comparison; pending:Pending|null }

export interface PobItem {
  slot:string; name:string; base:string; rarity:string; properties:string[]; modifiers:string[];
}
export interface PobGem { name:string; level:number|null; quality:number|null; enabled:boolean; support:boolean }
export interface PobGroup { slot:string|null; enabled:boolean; granted:boolean; gems:PobGem[] }
export interface PobSnapshot {
  className:string; ascendancy:string|null; level:number; autoLevel:boolean; treeVersion:string|null;
  nodes:number[]; weaponNodes:number[]; choices:Record<string,string>;
  items:PobItem[]; groups:PobGroup[]; stats:Record<string,number>; warnings:string[];
}
export interface PobAdvice { action:string; reason:string; prerequisite:string; node:number|null }
export interface PobAnalysis {
  target:string; conflicts:string[]; differences:Difference[]; advice:PobAdvice;
  regular:number[]; ascendancy:number[]; unknown:number[];
}
export interface PobReport {
  savedAt:number; syncedAt:number; generation:number; error:string|null;
  snapshot:PobSnapshot; analysis:PobAnalysis;
}
export interface PobState { key:string|null; report:PobReport|null; error:string|null }
export interface PobFile { key:string; savedAt:number; bytes:number }
