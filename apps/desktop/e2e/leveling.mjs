// Run against an empty, isolated QA database. Never attach to a player session.
import { chromium, expect } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const data = name => JSON.parse(readFileSync(join(root, 'data', name + '.json')));
const tree = data('tree');
const routes = data('routes');
const native = process.argv.includes('--native');
const resume = process.argv.includes('--resume');
const matrix = process.argv.includes('--matrix');
const out = join(root,'target','qa',native ? 'windows' : 'browser');
mkdirSync(out, {recursive:true});
const browser = native ? await chromium.connectOverCDP('http://127.0.0.1:19542') : await chromium.launch({args:['--enable-unsafe-swiftshader']});
const context = native ? browser.contexts()[0] : await browser.newContext({viewport:{width:1440,height:900}, reducedMotion:'reduce'});
const page = native ? context.pages().find(p=>p.url().includes('tauri.localhost')) : await context.newPage();
if (!page) throw Error('Launch the isolated desktop session first');
context.setDefaultTimeout(6500);
if (!native) await page.goto('http://localhost:1420');
const button = (name, p=page) => p.getByRole('button',{name,exact:true});
const click = (name,p) => button(name,p).click();
const saved = () => expect(page.locator('.atlas-status')).toContainText('Progress saved');
const shot = async (name,p=page) => {
  const save = async suffix => {
    await p.evaluate(()=>document.fonts.ready.then(()=>undefined));
    await p.screenshot({path:join(out,name+suffix+'.png'),animations:'disabled'});
  };
  await save('');
  if (!matrix || native) return;
  const session=await context.newCDPSession(p);
  for (const [width,height] of [[2560,1440],[3840,2160]]) for(const scale of [1,1.25,1.5]) {
    const compact = name==='compact';
    await session.send('Emulation.setDeviceMetricsOverride',{
      width:p===page?Math.round(width/scale):compact?420:460,
      height:p===page?Math.round(height/scale):compact?310:700,
      screenWidth:Math.round(width/scale),screenHeight:Math.round(height/scale),
      deviceScaleFactor:scale,mobile:false,
    });
    await p.waitForTimeout(260);
    const metrics = await p.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]);
    expect(metrics).toEqual([p===page?Math.round(width/scale):compact?420:460,
      p===page?Math.round(height/scale):compact?310:700,scale]);
    const capture=await session.send('Page.captureScreenshot',{format:'png',fromSurface:true});
    writeFileSync(join(out,`${name}-${height}p-${scale*100}.png`), Buffer.from(capture.data,'base64'));
  }
  await session.send('Emulation.clearDeviceMetricsOverride');
  await session.detach();
};
const slider=page.getByRole('slider',{name:'Preview route point'});
const expectPoint=async (number,route,nodes)=>{
  const node=nodes.find(n=>n.id===route[number-1]);
  await expect(slider).toHaveAttribute('aria-valuetext',`Point ${number} of ${route.length}: ${node.name}`);
  return node;
};
const companionProgress = (p,index,spent,total) => expect(p.locator('.companion-progress dd').nth(index)).toHaveText(`${spent} / ${total}`);
async function openCompanion(){
  const opened=context.waitForEvent('page');
  await click('Open companion');
  const p=await opened;
  await p.locator('.companion-current').waitFor();
  return p;
}
async function exercise(){
  if (resume) {
    await click('Character overview');
    await expect(page.locator('.atlas-overview-character')).toContainText('AtlasQA');
    await expect(page.locator('main')).toContainText('89/89');
    await expect(page.locator('main')).toContainText('8/8');
    await expect(page.locator('main')).toContainText('Arc');
    const p=await openCompanion();
    await companionProgress(p,0,89,89);
    await companionProgress(p,1,8,8);
    await p.locator('summary').filter({hasText:'Stage checklist'}).click();
    await expect(p.getByRole('checkbox').first()).toBeChecked();
    console.log('Restart retained profile, routes, Arc and checklist');
    return;
  }
  await page.locator('.atlas-build-option').click();
  await page.getByLabel('Character name').fill('AtlasQA');
  await click('Create character');
  await expect(page.getByLabel('Character level',{exact:true})).toHaveValue('1');
  await click('Character overview');
  await expect(page.locator('.atlas-next-action h1')).toContainText('Spark');
  await click('Passive tree');
  await expect(button('Fit entire tree')).toBeEnabled({timeout:15000});
  await expectPoint(1,routes.regular89,tree.nodes);
  await expect(button('Mark point')).toBeDisabled();
  await click('Preview next route point');
  await expectPoint(2,routes.regular89,tree.nodes);
  await expect(button('Mark point')).toBeDisabled();
  await slider.focus(); await slider.press('Escape');
  await expectPoint(1,routes.regular89,tree.nodes);
  await click('Points & trials');
  await page.getByLabel('Manual total points',{exact:true}).fill('89');
  await click('Save manual total points'); await saved();
  await click('Passive tree');
  await expect(button('Fit entire tree')).toBeEnabled();
  const canvas = page.locator('.atlas-tree canvas').first();
  await canvas.press('ArrowRight');
  await expect(canvas).toBeFocused();
  await click('Focus next');
  await shot('tree');
  const companion=await openCompanion();
  await companionProgress(companion,0,0,89);
  await shot('compact',companion);
  await click('Companion settings',companion);
  await companion.getByLabel('Window opacity').selectOption('85');
  await click('Reset opacity',companion);
  await expect(companion.getByLabel('Window opacity')).toHaveValue('100');
  await click('Reset window placement',companion);
  await expect(companion.getByText('Window placement reset.')).toBeVisible();
  await companion.getByLabel('Switch companion size').selectOption('3');
  await companion.getByLabel('Open current action').selectOption('3');
  await expect(companion.getByRole('alert')).toBeVisible();
  await companion.getByLabel('Open current action').press('Escape');
  await expect(button('Companion settings',companion)).toBeFocused();
  await companion.keyboard.press('Alt+3');
  await click('Compact mode',companion);
  await click('Expanded mode',companion);
  await companion.locator('.companion-preview').waitFor();
  await shot('expanded',companion);
  if(native) {
    const box=await page.locator('.atlas-tree canvas').first().boundingBox();
    const startX=box.x+box.width/2, startY=box.y+box.height/2;
    await page.mouse.move(startX,startY);
    await page.mouse.down();
    const timing=page.evaluate(()=>new Promise(resolve=>{
      const times=[];
      function frame(t){
        times.push(t);
        if(times.length<61) requestAnimationFrame(frame);
        else resolve(times.slice(1).map((t,i)=>t-times[i]).sort((a,b)=>a-b));
      }
      requestAnimationFrame(frame);
    }));
    for (let i=0;i<6;i++) {
      await page.mouse.move(startX+120,startY+60,{steps:20});
      await page.mouse.move(startX,startY,{steps:20});
    }
    await page.mouse.up();
    const frames=await timing;
    console.log('WebView2 rAF pan intervals ms, median/p95',frames[29],frames[56]);
  }
  const elapsed=[];
  const renderLatency=[];
  async function allocate(route,nodes,index){
    for(let i=1;i<=route.length;i++){
      const node=await expectPoint(i,route,nodes);
      if(node.kind==='attribute') await page.locator('.atlas-tree-inspector .atlas-tree-attribute select').first().selectOption('Intelligence');
      const counter = page.locator('.atlas-tree-strip');
      const committed = `${i} / ${route.length} spent`;
      // Observe click dispatch through the first DOM commit with the saved counter.
      const observed = counter.evaluate((element, expected) => new Promise(resolve => {
        document.addEventListener('click', () => {
          const start = performance.now();
          const changes = new MutationObserver(() => {
            if (element.textContent.includes(expected)) {
              changes.disconnect();
              resolve(performance.now()-start);
            }
          });
          changes.observe(element, {subtree:true,characterData:true,childList:true});
        }, {once:true,capture:true});
      }), committed, {timeout:6000});
      const start=performance.now();
      await click('Mark point');
      await expect(counter).toContainText(committed);
      elapsed.push(performance.now()-start);
      renderLatency.push(await observed);
      if([20,26,27,89].includes(i)||index===1){
        await companionProgress(companion,index,i,route.length);
        if(i<route.length){
          const next=await expectPoint(i+1,route,nodes);
          await expect(companion.locator('.companion-preview ol li').first()).toHaveText(next.name);
        }else await expect(page.locator('.atlas-tree-guide')).toContainText('End of current guide');
        console.log(`Confirmed ${i}/${route.length} in both windows`);
      }
    }
  }
  await allocate(routes.regular89,tree.nodes,0);
  await click('Points & trials');
  await page.getByLabel('Confirmed trial rewards',{exact:true}).selectOption('4');
  await click('Save confirmed trial rewards'); await saved();
  await click('Passive tree'); await click('Ascendancy');
  await allocate(routes.stormweaver8,tree.ascendancy.nodes,1);
  elapsed.sort((a,b)=>a-b);
  renderLatency.sort((a,b)=>a-b);
  console.log('Click dispatch to confirmed save DOM, ms, median/p95',renderLatency[48],renderLatency[92]);
  console.log('Playwright click to rendered save incl driver overhead, ms, median/p95',elapsed[48],elapsed[92]);
  await page.getByLabel('Character level',{exact:true}).fill('14');
  await click('Save character level'); await saved();
  await click('Skills');
  const totals=page.getByRole('form',{name:'Character totals'});
  await totals.getByLabel('Intelligence').fill('60');
  await click('Save totals'); await saved();
  await page.locator('.planner-skill-button').filter({hasText:'Spark'}).click();
  await click('Track owned gem'); await saved();
  await page.getByLabel('Support slots').fill('2');
  await page.getByLabel('Gem level',{exact:true}).fill('4');
  await click('Save gem details'); await saved();
  await click('Add Unleash'); await saved();
  const stock=page.getByRole('form',{name:'Uncut Skill Gems'});
  await stock.locator('select').selectOption('5');
  await stock.getByLabel('Count').fill('2');
  await click('Save count',stock); await saved();
  await click('Preview Spark to Arc');
  await expect(page.locator('.planner-gem-review')).toContainText('Unleash');
  await shot('swap');
  await click('Confirm Arc transition'); await saved();
  await expect(button('Add Unleash')).toBeVisible();
  await click('Undo'); await expect(button('Remove Unleash')).toBeVisible();
  await click('Redo'); await expect(button('Add Unleash')).toBeVisible();
  await companion.locator('summary').filter({hasText:'Stage checklist'}).click();
  await companion.locator('label').filter({has:companion.getByRole('checkbox')}).first().click();
  await expect(companion.getByRole('checkbox').first()).toBeChecked();
  await click('Character overview');
  await expect(page.locator('main')).toContainText('1/');
  await expect(page.locator('main')).toContainText('Arc');
  console.log('Arc swap, undo/redo and companion checklist verified');
}
try { await exercise(); }
catch(error){console.error((await page.locator('body').innerText()).slice(0,1600));await page.screenshot({path:join(out,'failure.png')});throw error;}
finally { await browser.close(); }
