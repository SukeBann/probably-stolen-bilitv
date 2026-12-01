import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBrowser} from './chromium.mjs';
import {installMonitor} from './preferences.mjs';
import {monitorMountCode} from './mount-code.mjs';

const homeUrl = 'https://www.bilibili.com/';
const results = new URL('results/', import.meta.url);
const root = 'document.body?.shadowRoot';
const element = selector => root + '?.querySelector(' + JSON.stringify(selector) + ')';

async function waitFor(page, condition, label, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(condition)) return;
    } catch (error) {
      if (!/execution context|context was destroyed/i.test(error.message)) throw error;
    }
    await sleep(75);
  }
  throw Error(label);
}

async function bounds(page, selector) {
  return page.evaluate(element(selector) + '.getBoundingClientRect().toJSON()');
}

function closeTo(actual, expected, label, error = 2) {
  assert.ok(Math.abs(actual - expected) <= error, label + '：' + actual + '，预期 ' + expected);
}

function checkInside(box, wall) {
  assert.ok(box.left >= wall.left - 1 && box.right <= wall.right + 1 &&
    box.top >= wall.top - 1 && box.bottom <= wall.bottom + 1, '机壳越过墙面边缘');
}

function sameBounds(box, expected, label) {
  for (const key of ['x', 'y', 'width', 'height']) closeTo(box[key], expected[key], label + ' ' + key);
}

async function operate(page, selector, offset) {
  await page.evaluate(element(selector) + '.scrollIntoView({block:"nearest",inline:"nearest"})');
  const box = await bounds(page, selector);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = await page.evaluate(`${root}.elementFromPoint(${x},${y})?.closest(${JSON.stringify(selector)}) != null`);
  assert.ok(hit, selector + ' 的可见中心无法被鼠标命中');
  await page.call('Input.dispatchMouseEvent', {type:'mouseMoved', x, y, buttons:0});
  await page.call('Input.dispatchMouseEvent', {type:'mousePressed', x, y, button:'left', buttons:1, clickCount:1});
  const endX = x + (offset?.x ?? 0);
  const endY = y + (offset?.y ?? 0);
  if (offset) {
    await page.call('Input.dispatchMouseEvent', {type:'mouseMoved', x:endX, y:endY, button:'left', buttons:1});
  }
  await page.call('Input.dispatchMouseEvent', {type:'mouseReleased', x:endX, y:endY, button:'left', buttons:0, clickCount:1});
  await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
}

async function checkGrips(page, box) {
  const move = await bounds(page, '#moveGrip');
  const resize = await bounds(page, '#resizeGrip');
  const corner = Math.min(box.width, box.height) * 0.2;
  assert.ok(Math.hypot(move.x + move.width/2 - box.left, move.y + move.height/2 - box.top) <= corner,
    '移动手柄应在视觉左上角');
  assert.ok(Math.hypot(resize.x + resize.width/2 - box.right, resize.y + resize.height/2 - box.bottom) <= corner,
    '缩放手柄应在视觉右下角');
}

// 以真实导航和 DOM 点击核对跨域设置。测试页仅提供屏幕内的原始站点节点。
async function useFixtures(page) {
  const card = bvid => '<div class="bili-video-card is-rcmd"><a href="https://www.bilibili.com/video/'+bvid+'/">' +
    '<img src="https://i0.hdslb.com/placement-test.svg"><span class="bili-video-card__info--tit">样片</span></a></div>';
  const content = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body>' +
    '<section class="bili-feed-card">'+card('BV19W1uz2ECy')+'</section>' +
    '<section class="recommended-container_floor-aside"><div class="bili-feed-card">'+card('BV1B7411m7LV')+'</div></section></body></html>';
  page.on('Fetch.requestPaused', ({requestId, resourceType}) => {
    const isDocument = resourceType === 'Document';
    const data = isDocument ? content : '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"/>';
    page.call('Fetch.fulfillRequest', {requestId, responseCode:200,
      responseHeaders:[{name:'Content-Type', value:isDocument ? 'text/html;charset=utf-8' : 'image/svg+xml'}],
      body:Buffer.from(data).toString('base64')}).catch(error => console.error(error.message));
  });
  await page.call('Fetch.enable', {patterns:[{urlPattern:'*'}]});
}

async function resetPlacement(page) {
  await operate(page, '#settings');
  await operate(page, '#resetPlacement');
  if (await page.evaluate('!' + element('#settingsPanel') + '.hidden')) await operate(page, '#closeSettings');
}

async function verifyPlacement(page) {
  await useFixtures(page);
  await page.call('Page.navigate', {url:homeUrl});
  await waitFor(page, element('.card'), '样片推荐未挂载');
  assert.deepEqual(await page.evaluate(`Array.from(${root}.querySelectorAll('.card'), card=>card.dataset.bvid)`),
    ['BV1B7411m7LV'],'卡片必须来自首页推荐列表');
  const wall = await bounds(page, '.wall');
  const initial = await bounds(page, '.case');
  closeTo(initial.x + initial.width/2, wall.x + wall.width/2, '默认水平中心');
  closeTo(initial.y + initial.height/2, wall.y + wall.height/2, '默认垂直中心');
  await checkGrips(page, initial);
  await operate(page, '#moveGrip', {x:-90, y:-50});
  const moved = await bounds(page, '.case');
  sameBounds(moved, {...initial, x:initial.x-90, y:initial.y-50}, '水平和垂直移动');
  await operate(page, '#resizeGrip', {x:98, y:65});
  const enlarged = await bounds(page, '.case');
  assert.ok(enlarged.width > moved.width + 40, '右下拖动应放大');
  closeTo(enlarged.x, moved.x, '放大时固定左边缘');
  closeTo(enlarged.y, moved.y, '放大时固定上边缘');
  closeTo(enlarged.width/enlarged.height, moved.width/moved.height, '等比缩放', 0.01);

  await operate(page, '.card');
  await waitFor(page, 'document.documentElement.dataset.pawnView === "video"', '点击推荐应进入播放页');
  sameBounds(await bounds(page, '.case'), enlarged, '切换域名时保留布局');
  await operate(page, '#rotate');
  await waitFor(page, element('.case') + '.dataset.orientation === "portrait"', '未进入竖屏');
  // 等待机壳的真实旋转动画，之后再对可点击的物理角进行命中测试。
  await page.evaluate('Promise.all(' + root + '.querySelector(".rotor").getAnimations().map(animation => animation.finished))');
  const portrait = await bounds(page, '.case');
  closeTo(portrait.width, enlarged.height, '竖屏宽度');
  closeTo(portrait.height, enlarged.width, '竖屏高度');
  checkInside(portrait, wall);
  await checkGrips(page, portrait);
  await operate(page, '#resizeGrip', {x:-48, y:-72});
  const smaller = await bounds(page, '.case');
  assert.ok(smaller.width < portrait.width - 20, '竖屏缩小');
  closeTo(smaller.width/smaller.height, portrait.width/portrait.height, '竖屏等比缩放', 0.01);
  await operate(page, '#moveGrip', {x:-wall.width*2, y:-wall.height*2});
  const topLeft = await bounds(page, '.case');
  checkInside(topLeft, wall);
  assert.ok(topLeft.x < smaller.x-30 && topLeft.y < smaller.y-30, '左上限位时应实际移动');
  await operate(page, '#moveGrip', {x:wall.width*2, y:wall.height*2});
  const bottomRight = await bounds(page, '.case');
  checkInside(bottomRight, wall);
  const openRail = await bounds(page, '.drawer-slot');
  closeTo(wall.right, bottomRight.right, '机壳右侧限位');
  closeTo(topLeft.x - wall.x, openRail.width, '左侧为完整抽屉预留空间');
  closeTo(wall.bottom - bottomRight.bottom, topLeft.y - wall.y, '上下限位');
  await resetPlacement(page);
  const resetPortrait = await bounds(page, '.case');
  closeTo(resetPortrait.width, initial.height, '竖屏重置显示尺寸');
  checkInside(resetPortrait, wall);
  await operate(page, '#rotate');
  await waitFor(page, element('.case') + '.dataset.orientation === "landscape"', '未恢复横屏');
  sameBounds(await bounds(page, '.case'), initial, '恢复默认位置和尺寸');
  console.log('离屏实测通过：默认居中、移动、横竖屏等比缩放、四边限位、跨页面、设置重置。');
}

async function captureViews(page, mode) {
  await page.call('Page.navigate', {url:mode==='login' ? 'https://passport.bilibili.com/login' : homeUrl});
  if (mode!=='login') await waitFor(page, element('.card img') + '?.naturalWidth > 0', 'B站真实推荐封面未加载', 35000);
  await page.evaluate('document.fonts.ready');
  await mkdir(results, {recursive:true});
  async function capture(file) {
    const box = await bounds(page, '.case');
    const clip = {x:box.x-8, y:box.y-8, width:box.width+16, height:box.height+16, scale:1};
    const screenshot = await page.call('Page.captureScreenshot', {format:'png', clip});
    await writeFile(new URL(file, results), Buffer.from(screenshot.data, 'base64'));
  }
  if (mode === 'pages' || mode === 'home') {
    const source = await page.evaluate(`(()=>{
      const originals = Array.from(document.querySelectorAll('.recommended-container_floor-aside .bili-video-card.is-rcmd'));
      const cards = Array.from(${root}.querySelectorAll('.card'));
      const matched = cards.filter(card=>originals.some(original=>{
        const video=original.querySelector('a[href*="/video/BV"]');
        const title=original.querySelector('.bili-video-card__info--tit')?.textContent.trim();
        return video?.pathname.split('/')[2]===card.dataset.bvid && title===card.querySelector('.card-title').textContent.trim();
      }));
      return {url:location.href, count:cards.length, matched:matched.length};
    })()`);
    assert.equal(source.url,homeUrl);
    assert.ok(source.count>0 && source.matched===source.count,'推荐卡片未能逐项对应本页视频与标题');
    console.log(`真实首页 ${source.matched}/${source.count} 张视频的 BV 号和标题与官方推荐区逐一匹配。`);
    await capture('home-current.png');
    if (mode === 'home') return;
    await operate(page,'.login');
  }
  if (mode === 'pages' || mode === 'login') {
    const qr = 'document.querySelector(".login-scan__qrcode")';
    await waitFor(page,'location.origin==="https://passport.bilibili.com" && location.pathname==="/login" && '+qr+' && '+element('.guest'),'官方扫码页面未挂载',25000);
    await waitFor(page,`(()=>{
      const qr=${qr};
      const visual=Array.from(qr.querySelectorAll('img,svg,canvas')).find(el=>el.getBoundingClientRect().width>=80);
      if (!visual || qr.querySelector('.qrcode-loading,.qrcode__loading')?.offsetWidth || (visual instanceof HTMLImageElement && (!visual.complete || !visual.naturalWidth))) return false;
      const rect=qr.getBoundingClientRect(), glass=${element('.screen')}.getBoundingClientRect();
      return rect.width>=80 && rect.height>=80 && rect.left>=glass.left-1 && rect.top>=glass.top-1 && rect.right<=glass.right+1 && rect.bottom<=glass.bottom+1;
    })()`,'二维码未能完整显示于机壳玻璃内',18000);
    const layout = await page.evaluate(`(()=>{
      const guest=${element('.guest')}, glass=guest.getBoundingClientRect();
      const frame=${qr}.getBoundingClientRect();
      const image=Array.from(${qr}.querySelectorAll('img,svg,canvas')).find(el=>el.getBoundingClientRect().width>=80).getBoundingClientRect();
      const inside=el=>{const r=el.getBoundingClientRect();return r.width>0 && r.left>=glass.left && r.right<=glass.right && r.top>=glass.top && r.bottom<=glass.bottom;};
      return {background:getComputedStyle(document.querySelector('#app')).backgroundColor,
        paper:getComputedStyle(guest).backgroundColor, white:getComputedStyle(${qr}).backgroundColor,
        margin:Math.min(image.left-frame.left,frame.right-image.right,image.top-frame.top,frame.bottom-image.bottom),
        fits:guest.clientWidth===guest.scrollWidth,
        instructions:Array.from(document.querySelectorAll('.login-scan__txt p')).every(inside),
        tabs:inside(document.querySelector('.tabs_wp'))};
    })()`);
    assert.equal(layout.background,'rgb(204, 189, 143)');
    assert.equal(layout.paper,layout.background);
    assert.equal(layout.white,'rgb(255, 255, 255)');
    assert.ok(layout.margin>=10 && layout.fits && layout.instructions && layout.tabs,'扫码留白、横向溢出或登录说明异常 '+JSON.stringify(layout));
    await capture('login-current.png');
    const qrSize = await page.evaluate(`Array.from(${qr}.querySelectorAll('img,svg,canvas')).find(el=>el.getBoundingClientRect().width>=80).getBoundingClientRect().toJSON()`);
    const guest = await bounds(page,'.guest');
    await page.call('Input.dispatchMouseEvent',{type:'mouseWheel',x:guest.x+guest.width/2,y:guest.bottom-12,deltaX:0,deltaY:165});
    await waitFor(page,element('.guest')+'.scrollTop>50','滚轮未能进入其他登录方式');
    const sms = await page.evaluate(`(()=>{
      const tab=Array.from(document.querySelector('.tabs_wp').children).find(el=>el.textContent.trim()==='短信登录');
      const r=tab.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    await page.call('Input.dispatchMouseEvent',{type:'mousePressed',...sms,button:'left',buttons:1,clickCount:1});
    await page.call('Input.dispatchMouseEvent',{type:'mouseReleased',...sms,button:'left',buttons:0,clickCount:1});
    await waitFor(page,'document.querySelector(".tabs_wp .tab_active")?.textContent==="短信登录"','未能切换短信登录标签');
    console.log(`登录页底色 #ccbd8f，二维码 ${qrSize.width}×${qrSize.height}、白边 ${layout.margin}px、扫码说明与登录标签均可见，滚轮和短信标签切换通过。`);
    return;
  }
  await capture('placement-home.png');
  await operate(page, '#settings');
  await waitFor(page, '!' + element('#settingsPanel') + '.hidden', '设置未打开');
  await capture('placement-settings.png');
  console.log('已截取当前实装首页列表和设置菜单。');
}

const browser = await startBrowser();
try {
  const loginOnly = process.argv.includes('--capture-login');
  const page = loginOnly ? await browser.page(3840,2160) : await browser.page(1000, 760);
  await installMonitor(page, join(browser.profile, 'placement.json'), await monitorMountCode());
  if (loginOnly) await captureViews(page,'login');
  else if (process.argv.includes('--capture-home')) await captureViews(page,'home');
  else if (process.argv.includes('--capture-pages')) await captureViews(page,'pages');
  else if (process.argv.includes('--capture')) await captureViews(page);
  else await verifyPlacement(page);
} finally {
  await browser.close();
}
