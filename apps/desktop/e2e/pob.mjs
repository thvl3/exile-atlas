// Run immediately after review.mjs, in the same isolated database, never on a player profile.
import { chromium, expect } from '@playwright/test';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const native=process.argv.includes('--native');
const resume=process.argv.includes('--resume');
const dir=join(root,'target','pob-qa');
const out=join(root,'target','phase21',native?'windows':'browser');
mkdirSync(dir,{recursive:true});
mkdirSync(out,{recursive:true});
const name='Storm QA.xml';
const file=join(dir,name);
const xml=level=>`<PathOfBuilding2>
  <Build level="${level}" className="Sorceress" ascendClassName="None" characterLevelAutoMode="false"><PlayerStat stat="Life" value="${level*25}"/></Build>
  <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="54447,4739"/></Tree>
  <Items activeItemSet="1"><Item id="1">Rarity: NORMAL
Voltaic Staff
Item Level: 6
Implicits: 1
Grants Skill: Level 1 Lightning Bolt</Item>
    <ItemSet id="1"><Slot itemId="1" name="Weapon 1"/></ItemSet>
  </Items>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Spark" level="3" quality="0" enabled="true"/></Skill></SkillSet></Skills>
</PathOfBuilding2>`;
const browser=native?await chromium.connectOverCDP('http://127.0.0.1:19542'):await chromium.launch();
const context=native?browser.contexts()[0]:await browser.newContext({viewport:{width:1440,height:940}});
context.setDefaultTimeout(10000);
const page=native?context.pages().find(p=>p.url().includes('tauri.localhost')):await context.newPage();
if(!native)await page.goto('http://localhost:1420');
const click=(name,p=page)=>p.getByRole('button',{name,exact:true}).click();
const shot=async (name,p=page)=>{
  await p.evaluate(()=>document.fonts.ready.then(()=>undefined));
  await p.screenshot({path:join(out,name+'.png'),animations:'disabled'});
};
try {
  await expect(page.locator('.atlas-workspace')).toContainText('VesperQA');
  await expect(page.getByLabel('Character level',{exact:true})).toHaveValue('14');
  if(!resume)writeFileSync(file,xml(14));
  await click('PoB bridge');
  const snapshot=page.getByRole('region',{name:'Latest saved snapshot'});
  if(resume){
    await expect(snapshot).toContainText('Level 16');
    await click('Unlink save');
    await expect(page.getByText('Not linked',{exact:true})).toBeVisible();
    await expect(snapshot).toHaveCount(0);
    await expect(page.getByLabel('Character level',{exact:true})).toHaveValue('14');
    console.log('Restart retained auto-synced snapshot; unlink preserved manual level.');
  }else{
    await page.getByLabel('PoB save file').selectOption(name);
    await click('Preview save');
    const preview=page.getByRole('region',{name:'Save preview'});
    await expect(preview).toContainText('Level 14');
    await shot('consent');
    await click('Link save');
    await expect(snapshot).toContainText('Level 14');
    await expect(snapshot).toContainText('Spark Stormweaver');
    await expect(snapshot).toContainText('Voltaic Staff');
    await expect(snapshot).toContainText('Grants Skill: Level 1 Lightning Bolt');
    await snapshot.locator('summary').filter({hasText:'Skills & supports'}).click();
    await expect(snapshot.getByText('Spark',{exact:false}).last()).toBeVisible();
    await snapshot.locator('summary').filter({hasText:'PoB-sourced stats'}).click();
    await expect(snapshot.getByText('350',{exact:true})).toBeVisible();
    await shot('evidence');
    if(!native){
      await page.setViewportSize({width:820,height:650});
      await expect.poll(()=>page.locator('.atlas-content').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      await shot('narrow');
      await page.setViewportSize({width:1440,height:940});
    }
    await page.locator('.pob-header').scrollIntoViewIfNeeded();
    const opened=context.waitForEvent('page');
    await click('Open companion');
    const companion=await opened;
    await expect(companion.getByRole('button',{name:'Open PoB bridge'})).toBeVisible();
    await expect(companion.locator('.companion-level')).toHaveText('Lv. 14');
    await shot('linked');
    await shot('companion',companion);
    writeFileSync(file,'<PathOfBuilding2>');
    await expect(page.getByText('Stale snapshot',{exact:true})).toBeVisible();
    await expect(snapshot).toContainText('Level 14');
    await expect(companion.getByText('Check the PoB save')).toBeVisible();
    writeFileSync(file+'.tmp',xml(16));
    renameSync(file+'.tmp',file);
    await expect(snapshot).toContainText('Level 16');
    await expect(snapshot.getByText('400',{exact:true})).toBeVisible();
    await expect(companion.locator('.companion-level')).toHaveText('Lv. 16');
    await expect(page.getByLabel('Character level',{exact:true})).toHaveValue('14');
    await click('Build review');
    await click('Open PoB bridge',companion);
    await expect(page.getByRole('heading',{name:'PoB bridge'})).toBeVisible();
    await click('Sync now');
    await expect(page.getByRole('button',{name:'Sync now'})).toBeEnabled();
    await click('Close companion',companion);
    console.log('Preview, link, equipment, gems, PoB stats, target, automatic partial-write recovery, rename, companion refresh and navigation passed.');
  }
}catch(e){await shot('failure');throw e;}
finally{await browser.close();}
