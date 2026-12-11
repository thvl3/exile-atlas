// Only use a fresh browser preview or an installed Windows --isolated test instance.
import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../',import.meta.url));
const native = process.argv.includes('--native');
const resume = process.argv.includes('--resume');
const output = join(root,'target','phase2',native?'windows':'browser');
mkdirSync(output,{recursive:true});
const executable = native ? join(process.env.LOCALAPPDATA,'Exile Atlas','atlas-mcp.exe') : join(root,'target','debug','atlas-mcp');
const db = native ? join(process.env.LOCALAPPDATA,'org.exileatlas.desktop','isolated.sqlite') : join(root,'target','preview.sqlite');
const server = spawn(executable,['--database',db,'--allow-proposals'],{stdio:['pipe','pipe','inherit']});
const lines = createInterface({input:server.stdout})[Symbol.asyncIterator]();
let id=0;
async function rpc(method,params){
  server.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
  const message=await lines.next();
  if(message.done) throw Error('MCP closed unexpectedly');
  const reply=JSON.parse(message.value);
  expect(reply.id).toBe(id);
  expect(reply.error).toBeUndefined();
  return reply.result;
}
async function tool(name,args={},failure=false){
  const result=await rpc('tools/call',{name,arguments:args});
  expect(result.isError,result.content[0].text).toBe(failure);
  return result.structuredContent;
}
const browser=native?await chromium.connectOverCDP('http://127.0.0.1:19542'):await chromium.launch();
const context=native?browser.contexts()[0]:await browser.newContext({viewport:{width:1440,height:940}});
context.setDefaultTimeout(7500);
const page=native?context.pages()[0]:await context.newPage();
if(!native)await page.goto('http://localhost:1420');
const click=name=>page.getByRole('button',{name,exact:true}).click();
const shot=name=>page.screenshot({path:join(output,name+'.png'),animations:'disabled'});
const level=page.getByLabel('Character level',{exact:true});
const target={name:'Spark Stormweaver',ascendancy:'Sorceress1',passives:['spells18'],skills:[{id:'Metadata/Items/Gems/SkillGemSpark',support_skills:['Metadata/Items/Gems/SupportGemUnleash']}],inventory_slots:[{inventory_id:'Weapon1'}]};
const ring='Item Class: Rings\nRarity: Rare\nWrath Eye\nPrismatic Ring\n--------\nRequires: Level 56\n--------\nItem Level: 75\n--------\n+10% to all Elemental Resistances (implicit)\n--------\n+39% to Cold Resistance';
try {
  await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'atlas-qa',version:'1'}});
  server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  expect((await rpc('tools/list',{})).tools).toHaveLength(12);
  if(!resume){
    await page.locator('.atlas-build-option').click();
    await page.getByLabel('Character name').fill('VesperQA');
    await click('Create character');
    await expect(level).toHaveValue('1');
  }
  const initial=await tool('get_character');
  // Never exercise writes if this session is connected to another character.
  expect(initial.data.name).toBe('VesperQA');
  await click('Build review');
  if(!resume){
    await page.getByLabel('Open .build file').setInputFiles({name:'Spark.build',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(target))});
    await click('Set comparison target');
    await expect(page.locator('#review-report')).toContainText(target.name);
    await page.getByLabel('Paste copied item').fill(ring);
    await click('Preview item');
    await page.getByLabel('Equipment slot').selectOption('Ring1');
    await shot('equipment');
    await click('Save equipment');
  }
  await expect(page.locator('.review-saved')).toContainText('Wrath Eye');
  const compared=await tool('compare_to_target');
  expect(compared.data.comparisonSource).toBe('native');
  expect(compared.data.name).toBe(target.name);
  expect((await tool('get_inventory',{slot:'Ring1'})).data.recordedItem.summary.name).toBe('Wrath Eye');
  expect((await tool('get_active_build')).data.name).toBe('Arc Stormweaver');
  if(resume){
    await expect(level).toHaveValue('14');
    await expect(page.locator('#review-inbox')).toContainText('No proposal awaiting review');
    console.log('Restart retained target, gear, approved level and empty inbox');
  }else{
    const before=await tool('get_character');
    const change={baseRevision:before.revision,level:14};
    expect((await tool('preview_build_change',change)).data.status).toBe('previewOnly');
    expect((await tool('apply_build_change',change)).data.status).toBe('awaitingDesktopApproval');
    expect((await tool('get_character')).data.level).toBe(1);
    await click('Refresh review');
    await expect(page.locator('.review-deltas')).toContainText('14');
    await click('Reject proposal');
    await expect(page.locator('#review-inbox')).toContainText('No proposal awaiting review');
    expect((await tool('get_character')).revision).toBe(before.revision);
    await tool('apply_build_change',change);
    await click('Refresh review');
    await expect(page.locator('.review-deltas')).toContainText('14');
    await page.locator('.review-header').scrollIntoViewIfNeeded();
    await shot('approval');
    await click('Approve proposal');
    await expect(level).toHaveValue('14');
    await tool('apply_build_change',change,true);
    await click('Undo');await expect(level).toHaveValue('1');
    await click('Redo');await expect(level).toHaveValue('14');
    expect((await tool('get_character')).data.level).toBe(14);
    await click('About & settings');
    if(native){await page.getByText('Codex · local connection').click();await expect(page.locator('.atlas-command').first()).toContainText('atlas-mcp.exe');}
    await shot('settings');
    console.log('Import, equipment, comparison, read, preview, queue, reject, approve, stale refusal, undo and redo passed');
  }
} catch(err){await shot('failure');throw err;}
finally {server.stdin.end();await browser.close();}
