import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBrowser} from './chromium.mjs';
import {installMonitor} from './preferences.mjs';
import {monitorMountCode} from './mount-code.mjs';

const output=new URL('results/',import.meta.url);
await mkdir(output,{recursive:true});
const settings=await mkdtemp(join(tmpdir(),'pawn-design-check-'));
const browser=await startBrowser();
const evidence={};
try {
  const page=await browser.page(500,520);
  const root='document.body?.shadowRoot';
  const element=selector=>root+'?.querySelector('+JSON.stringify(selector)+')';
  const video="document.querySelector('video')";
  async function waitFor(expression,label){
    for(let i=0;i<130;i++){
      try {if(await page.evaluate(expression)) return;}
      catch(error) {if(!/execution context|context was destroyed/i.test(error.message))throw error;}
      await sleep(150);
    }
    throw Error(label);
  }
  async function click(selector){
    const {x,y}=await page.evaluate(`(()=>{const e=${element(selector)};e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    for(const [type,buttons] of [['mouseMoved',0],['mousePressed',1],['mouseReleased',0]]){
      await page.call('Input.dispatchMouseEvent',{type,x,y,buttons,...(type==='mouseMoved'?{}:{button:'left',clickCount:1})});
    }
  }
  const selectDesign=async design=>{
    await click('#settings');
    await page.evaluate(`(()=>{const s=${element('#design')}; s.value=${JSON.stringify(design)}; s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await waitFor(element('.case')+'.dataset.design==='+JSON.stringify(design),'未切换外观');
    await click('#closeSettings');
  };
  async function capture(name){
    const clip=await page.evaluate(`(()=>{const r=${element('.case')}.getBoundingClientRect();return {x:r.x-8,y:r.y-8,width:r.width+16,height:r.height+16,scale:1}})()`);
    const image=await page.call('Page.captureScreenshot',{clip,format:'png'});
    await writeFile(new URL(name,output),Buffer.from(image.data,'base64'));
  }
  // 只测本次新增的电源、声音和外壳，三款共用同一帧原生视频。
  await installMonitor(page,join(settings,'settings.json'),await monitorMountCode());
  let sources=0;
  page.on('WebAudio.audioNodeCreated',({node})=>{
    if(node.nodeType.includes('BufferSource')) sources++;
  });
  await page.call('WebAudio.enable');
  await page.call('Page.navigate',{url:'https://player.bilibili.com/player.html?bvid=BV1B7411m7LV&autoplay=0'});
  await waitFor(element('#power')+' && '+video+'?.readyState>=2','播放器未就绪');
  await click('#settings');
  await waitFor(element('#buttonSound')+'.checked','默认按键音');
  await waitFor(String('document.readyState==="complete"'),'页面未就绪');
  await sleep(200);
  assert.ok(sources>0,'物理按下设置键应创建声音');
  await click('#buttonSound');
  await sleep(150);
  const quietStart=sources;
  await click('#closeSettings');
  await click('#settings');
  await sleep(180);
  assert.equal(sources,quietStart,'关闭声音后仍触发按键音');
  await click('#buttonSound');
  await click('#closeSettings');
  await sleep(160);
  assert.ok(sources>quietStart,'启用声音后应恢复');
  evidence.sound={enabledByDefault:true,silentWhenDisabled:true,resumesWhenEnabled:true};
  if(await page.evaluate(video+'.paused')) await click('#play');
  await waitFor('!'+video+'.paused && '+video+'.currentTime>0.4','无法播放样片');
  await click('#power');
  await waitFor(element('.case')+'.dataset.power==="off" && '+video+'.paused','无法关机暂停');
  assert.equal(await page.evaluate(element('#standby')+'.getBoundingClientRect().width>0'),true);
  const atOff=await page.evaluate(video+'.currentTime');
  await sleep(400);
  assert.ok(Math.abs(await page.evaluate(video+'.currentTime')-atOff)<0.1);
  assert.ok(await page.evaluate(`[...${root}.querySelectorAll('.bank button')].filter(b=>b.id!=='power').every(b=>b.disabled||!!b.closest('[inert]'))`),'关机后仍可点机壳控制');
  await click('#power');
  await waitFor(element('.case')+'.dataset.power==="on" && !'+video+'.paused && '+video+'.currentTime>'+atOff,'开机未续播');
  await click('#play');
  await waitFor(video+'.paused','暂停');
  await click('#power');
  await click('#power');
  assert.equal(await page.evaluate(video+'.paused'),true,'暂停状态应保留');
  evidence.power={offStopsVideo:true,controlsOff:true,resumedFrom:atOff,pausedStaysPaused:true};
  await page.evaluate(video+'.currentTime=83');
  await waitFor('!'+video+'.seeking && Math.abs('+video+'.currentTime-83)<0.5','定格画面');
  await page.call('Emulation.setDefaultBackgroundColorOverride',{color:{r:0,g:0,b:0,a:0}});
  await page.evaluate(`document.documentElement.style.setProperty('background','transparent','important');
    document.body.style.setProperty('background','transparent','important');
    ${element('.wall')}.style.setProperty('background','transparent','important');`);
  for(const design of ['ledger','register','inventory']){
    await selectDesign(design);
    await page.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:2,y:2});
    await capture('design-'+design+'.png');
  }
  const generation=await page.evaluate('performance.timeOrigin');
  await page.call('Page.reload');
  await waitFor('performance.timeOrigin!=='+generation+' && '+element('.case')+'?.dataset.design==="inventory"','外观未跨页保留');
  evidence.designs=['ledger','register','inventory'];

  // 用与按钮相同的生成函数离线输出试听，验收无需播放到用户的扬声器。
  const audioPage=await browser.page(320,180);
  const code=await readFile(new URL('surface.js',import.meta.url),'utf8');
  const audio=await audioPage.evaluate(`(async()=>{
    ${code}
    const rate=44100;
    const context=new OfflineAudioContext(1,Math.round(1.2*rate),rate);
    const kinds=['key','power-off','power-on'];
    const summaries=[];
    kinds.forEach((kind,index)=>{
      const buffer=buildMonitorClickBuffer(context,kind);
      const samples=buffer.getChannelData(0);
      const peak=samples.reduce((p,s)=>Math.max(p,Math.abs(s)),0);
      summaries.push({kind,duration:buffer.duration,peak});
      const node=context.createBufferSource();node.buffer=buffer;node.connect(context.destination);node.start(0.08+index*0.4);
    });
    const pcm=(await context.startRendering()).getChannelData(0);
    return {rate,summaries,samples:Array.from(pcm,s=>Math.round(Math.max(-1,Math.min(1,s))*32767))};
  })()`);
  assert.ok(audio.summaries.every(s=>s.peak>0 && s.peak<=1));
  const pcm=Buffer.alloc(audio.samples.length*2);
  audio.samples.forEach((v,i)=>pcm.writeInt16LE(v,i*2));
  const header=Buffer.alloc(44);
  header.write('RIFF');header.writeUInt32LE(36+pcm.length,4);header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
  header.writeUInt32LE(audio.rate,24);header.writeUInt32LE(audio.rate*2,28);
  header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(pcm.length,40);
  await writeFile(new URL('button-sounds.wav',output),Buffer.concat([header,pcm]));
  evidence.sound.samples=audio.summaries;
  await writeFile(new URL('design-check.json',output),JSON.stringify(evidence,null,2));
  console.log(JSON.stringify(evidence));
} finally {
  await browser.close();
  await rm(settings,{recursive:true,force:true});
}
