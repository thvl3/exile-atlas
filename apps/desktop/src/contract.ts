export interface Passive { id:number; name:string; stats:string[]; x:number; y:number; kind:string; links:number[]; allocatable:boolean }
export interface Stage { title:string; level:number; objectives:string[]; skills:string[]; notes:string }
export interface Gem { name:string; support:boolean; description:string; compatible:string[] }
export interface Catalog { version:string; build:string; start:number; nodes:Passive[]; route:number[]; stages:Stage[]; gems:Gem[] }
export interface Skill { name:string; supports:string[] }
export interface Progress { revision:number; name:string; level:number; allocated:number[]; stage:number; checked:string[]; skills:Skill[] }
// checked keys are 'stageIndex:objectiveIndex'. allocated excludes start. First save uses revision 0.
export interface Workspace { catalog:Catalog; progress:Progress; update:(patch:Partial<Progress>)=>void; busy:boolean }
