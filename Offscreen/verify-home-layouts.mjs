import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBrowser} from './chromium.mjs';
import {monitorMountCode} from './mount-code.mjs';
import {installMonitor} from './preferences.mjs';

const layouts = [{id:'schedule', name:'节目单'}, {id:'showcase', name:'放映橱窗'}, {id:'contact', name:'胶片册'}];
const width = 3840;
const height = 2160;
const output = new URL('./results/', import.meta.url);
const profile = await mkdtemp(join(tmpdir(), 'pawn-home-layouts-'));
const settingsPath = join(profile, 'preferences.json');
const root = 'document.body?.shadowRoot';
const select = selector => root + '?.querySelector(' + JSON.stringify(selector) + ')';
let browser;
try {
  await mkdir(output, {recursive:true});
  await writeFile(settingsPath, JSON.stringify({
    autoRotate:true, moire:false, muted:true, orientation:'landscape', volume:0.8,
    placement:{x:0.5, y:0.5, scale:2.5}, buttonSound:false, design:'ledger', homeLayout:'contact'
  }));
  browser = await startBrowser();
  const page = await browser.page(width, height);
  await installMonitor(page, settingsPath, await monitorMountCode());

  async function waitFor(expression, description) {
    const deadline = Date.now() + 26000;
    while (Date.now() < deadline) {
      try {
        const value = await page.evaluate(expression);
        if (value) return value;
      } catch (error) {
        if (!/context|navigation|Session closed/i.test(String(error))) throw error;
      }
      await sleep(150);
    }
    throw Error(description + '超时');
  }
  async function key(name, code) {
    await page.call('Input.dispatchKeyEvent', {type:'rawKeyDown', key:name, code:name, windowsVirtualKeyCode:code});
    await page.call('Input.dispatchKeyEvent', {type:'keyUp', key:name, code:name, windowsVirtualKeyCode:code});
  }
  async function changeLayout(id) {
    const control = select('#homeLayout');
    const values = await page.evaluate('Array.from(' + control + '.options, option=>option.value)');
    assert.ok(values.includes(id));
    await page.evaluate(control + '.focus({preventScroll:true})');
    await key('Home', 36);
    for (let index = 0; index < values.indexOf(id); index++) {
      await key('ArrowDown', 40);
    }
    await waitFor(select('.home') + '?.dataset.layout === ' + JSON.stringify(id), '切换推荐版式');
    await page.evaluate(control + '.blur()');
  }
  async function cardTarget(part) {
    return page.evaluate(`(()=>{
      const root = document.body.shadowRoot;
      const card = root.querySelector('.card');
      const part = card.querySelector(${JSON.stringify(part)}).getBoundingClientRect();
      const screen = root.querySelector('.screen').getBoundingClientRect();
      const mast = root.querySelector('.mast').getBoundingClientRect();
      const left = Math.max(part.left, screen.left);
      const right = Math.min(part.right, screen.right);
      const top = Math.max(part.top, screen.top, mast.bottom);
      const bottom = Math.min(part.bottom, screen.bottom);
      if (right <= left || bottom <= top) return null;
      const x = (left+right)/2, y = (top+bottom)/2;
      if (root.elementFromPoint(x,y)?.closest('.card') !== card) return null;
      return {x,y,bvid:card.dataset.bvid};
    })()`);
  }
  async function clickAt(x, y) {
    await page.call('Input.dispatchMouseEvent', {type:'mouseMoved', x, y});
    await page.call('Input.dispatchMouseEvent', {type:'mousePressed', x, y, button:'left', buttons:1, clickCount:1});
    await page.call('Input.dispatchMouseEvent', {type:'mouseReleased', x, y, button:'left', clickCount:1});
  }
  function cardList() {
    return page.evaluate(`Array.from(${root}.querySelectorAll('.card'), card=>({
      bvid:card.dataset.bvid, title:card.querySelector('.card-title').textContent, cover:card.querySelector('img').currentSrc
    }))`);
  }
  await page.call('Page.navigate', {url:'https://www.bilibili.com/'});
  await waitFor(`${root}?.querySelectorAll('.card img').length >= 4 && Array.from(${root}.querySelectorAll('.card img')).slice(0,4).every(img=>img.naturalWidth > 0)`, '真实推荐封面');
  assert.deepEqual(await page.evaluate('[innerWidth,innerHeight]'), [width,height]);
  const batch = await cardList();
  const fromSite = await page.evaluate(`Array.from(document.querySelectorAll('.recommended-container_floor-aside .bili-feed-card .bili-video-card'), card => {
    const link = card.querySelector('a[href*="/video/BV"]');
    return {bvid:link?.href.match(/\\/video\\/(BV[0-9A-Za-z]+)/)?.[1], title:card.querySelector('.bili-video-card__info--tit')?.textContent.trim()};
  })`);
  const sourceOrder = new Map(fromSite.filter(card => card.bvid).map(card => [card.bvid, card.title]));
  const retained = new Set(batch.map(card => card.bvid));
  assert.equal(retained.size, batch.length);
  assert.deepEqual(batch.map(({bvid,title})=>[bvid,title]), [...sourceOrder].filter(([bvid])=>retained.has(bvid)));
  for (const card of batch) assert.ok(/^https?:\/\//.test(card.cover), '推荐卡应使用实际封面');
  await page.evaluate(`${select('#homeLayout')}.addEventListener('change', event=>{
    if (event.isTrusted) event.target.dataset.trustedLayout = event.target.value;
  })`);

  // 裁掉墙面背景，保留原尺寸机壳、抽屉拉手和机壳阴影。
  await page.call('Emulation.setDefaultBackgroundColorOverride', {color:{r:0,g:0,b:0,a:0}});
  await page.evaluate(`for (const target of [document.documentElement,document.body,${select('.wall')}]) {
    target.style.setProperty('background','transparent','important');
  }`);
  const captures = [];
  for (const layout of layouts) {
    await changeLayout(layout.id);
    assert.equal(await page.evaluate(select('#homeLayout') + '.dataset.trustedLayout'), layout.id);
    assert.deepEqual((await cardList()).slice(0,batch.length), batch, '切换样式改变了同一批推荐');
    for (const part of ['.cover img', '.card-title']) assert.ok(await cardTarget(part), layout.name + '的标题或封面不能点击');
    await page.call('Input.dispatchMouseEvent', {type:'mouseMoved', x:1, y:1});
    await page.evaluate('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
    const clip = await page.evaluate(`(()=>{
      const shell = ${select('.case')}.getBoundingClientRect();
      const handle = ${select('#socialHandle')}.getBoundingClientRect();
      const left = Math.floor(Math.min(shell.left, handle.width ? handle.left : shell.left))-22;
      return {x:left,y:Math.floor(shell.top)-22,width:Math.ceil(shell.right)-left+22,height:Math.ceil(shell.height)+49,scale:1};
    })()`);
    assert.ok(clip.width <= 1280 && clip.width > 1100, '4K 原尺寸机壳应能放入三列');
    if (captures.length) assert.deepEqual(clip,captures[0].clip,'三组机壳应有完全相同的位置与尺度');
    const shot = await page.call('Page.captureScreenshot', {format:'png', clip});
    captures.push({...layout, clip, data:shot.data});
  }

  // 三个版式各从真实屏幕点选一次，分别覆盖标题和封面，返回后核实宿主还原的样式。
  for (const [index,layout] of layouts.entries()) {
    await changeLayout(layout.id);
    const target = await cardTarget(index % 2 === 0 ? '.card-title' : '.cover img');
    assert.ok(target);
    await clickAt(target.x, target.y);
    await waitFor(`location.hostname === 'player.bilibili.com' && ${select('#back')} && document.querySelector('video')`, '打开播放器');
    assert.equal(await page.evaluate("new URL(location.href).searchParams.get('bvid')"), target.bvid);
    const back = await page.evaluate(`(()=>{const r=${select('#back')}.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await clickAt(back.x, back.y);
    await waitFor(`location.hostname === 'www.bilibili.com' && ${select('.card-title')} && ${select('.home')}?.dataset.layout === ${JSON.stringify(layout.id)}`, '从视频返回并恢复版式');
  }

  const board = await browser.page(width, height);
  const {frameTree} = await board.call('Page.getFrameTree');
  const panels = captures.map(capture => '<figure><img alt="" src="data:image/png;base64,' + capture.data + '"><figcaption>' + capture.name + '</figcaption></figure>').join('');
  const markup = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    body{margin:0;background:#282f32}
    main{display:grid;grid-template-columns:repeat(3,1fr);padding:34px 0 55px;background:linear-gradient(#30393b,#242c2f)}
    figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:12px}
    img{display:block;max-width:100%;height:auto}
    figcaption{color:#e7d9ba;font:600 46px/1.3 "Microsoft YaHei",sans-serif;letter-spacing:3px}
  </style><main>${panels}</main></html>`;
  await board.call('Page.setDocumentContent', {frameId:frameTree.frame.id, html:markup});
  await board.evaluate('Promise.all([...document.images].map(image=>image.decode())).then(()=>document.fonts.ready)');
  const boardHeight = await board.evaluate("Math.ceil(document.querySelector('main').getBoundingClientRect().height)");
  const picture = await board.call('Page.captureScreenshot', {format:'png', clip:{x:0,y:0,width,height:boardHeight,scale:1}});
  await writeFile(new URL('home-layouts.png', output), Buffer.from(picture.data,'base64'));
  console.log('真实首页同批推荐 ' + batch.length + ' 项，三种版式的选择与返回通过。对照图 ' + width + '×' + boardHeight + '。');
} finally {
  await browser?.close();
  await rm(profile, {recursive:true,force:true});
}
