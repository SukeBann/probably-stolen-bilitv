import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBrowser} from './chromium.mjs';
import {installMonitor} from './preferences.mjs';
import {monitorMountCode} from './mount-code.mjs';

const player = 'https://player.bilibili.com/player.html?autoplay=0&bvid=BV1B7411m7LV';
const root = 'document.body?.shadowRoot';
const select = selector => root + '?.querySelector(' + JSON.stringify(selector) + ')';
const action = name => '[data-social="' + name + '"]';
const opened = select('#socialDrawer') + '?.dataset.open === "true"';
const message = select('#socialMessage') + '?.textContent';
const fixtureToken = '0123456789abcdef0123456789abcdef';

async function until(page, condition, label, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await page.evaluate(condition)) return;
    await sleep(60);
  }
  throw Error(label);
}

async function settle(page) {
  await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  await page.evaluate(`Promise.all([${root}.querySelector('.rotor'), ${root}.querySelector('.upright'), ${root}.querySelector('#socialDrawer')].flatMap(el=>el.getAnimations({subtree:true})).filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{})))`);
}

async function target(page, selector) {
  const hit = await page.evaluate(`(()=>{
    const el=${select(selector)};
    const rect=el.getBoundingClientRect();
    const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
    return {x,y,hit:!!rect.width && el.contains(${root}.elementFromPoint(x,y))};
  })()`);
  assert.ok(hit.hit, selector + ' 在实际鼠标位置不可点击');
  return {x:hit.x, y:hit.y};
}

async function click(page, selector) {
  const point = await target(page, selector);
  await page.call('Input.dispatchMouseEvent', {type:'mouseMoved', ...point});
  await page.call('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', buttons:1, clickCount:1});
  await page.call('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', buttons:0, clickCount:1});
}

async function hoverDrawer(page) {
  await page.call('Input.dispatchMouseEvent', {type:'mouseMoved', ...await target(page, '#socialHandle')});
  await until(page, opened, '移入手柄后没有展开');
  await settle(page);
}

async function leaveDrawer(page) {
  await page.call('Input.dispatchMouseEvent', {type:'mouseMoved', x:10, y:10});
  await until(page, '!(' + opened + ')', '移出抽屉后没有收起');
  await settle(page);
}

async function checkDrawerSide(page) {
  const frame = await page.evaluate(select('.case') + '.getBoundingClientRect().toJSON()');
  await target(page, '#socialHandle');
  const handle = await page.evaluate(select('#socialHandle') + '.getBoundingClientRect().toJSON()');
  assert.ok(handle.left >= -0.1 && Math.abs(handle.right-frame.left)<0.1, '收起时拉手应贴在左侧机壳外缘');
  for (const name of ['coin', 'like', 'favorite']) {
    const actionable = await page.evaluate(`(()=>{
      const el=${select(action(name))};
      const r=el.getBoundingClientRect();
      return r.width>0 && el.contains(${root}.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })()`);
    assert.equal(actionable, false, '收起时不应命中 '+name);
  }
  await hoverDrawer(page);
  for (const name of ['coin', 'like', 'favorite']) {
    await target(page, action(name));
    const key = await page.evaluate(select(action(name)) + '.getBoundingClientRect().toJSON()');
    assert.ok(key.left >= -0.1 && key.right <= frame.left+0.1, '整个按键均应在机壳外侧且位于视口内');
  }
  await leaveDrawer(page);
}

async function capture(page) {
  const media = 'document.querySelector("video")';
  await until(page, media+'?.readyState>=2', '真实播放器尚无解码画面', 35000);
  if (await page.evaluate(media+'.paused')) await click(page, '#play');
  await until(page, '!'+media+'.paused && '+media+'.currentTime>0.5', '样片未开始播放');
  await page.evaluate(media+'.currentTime=Math.min(83,'+media+'.duration/2)');
  await until(page, '!'+media+'.seeking && '+media+'.readyState>=2 && '+media+'.currentTime>1', '未解码定位后的视频帧', 25000);
  await click(page, '#play');
  await until(page, media+'.paused', '对照图未停在同一帧');
  await hoverDrawer(page);
  for (const name of ['coin', 'like', 'favorite']) await target(page, action(name));
  const clip = await page.evaluate(`(()=>{
    const rects=['.case','#socialHandle','[data-social=coin]','[data-social=like]','[data-social=favorite]'].map(s=>${root}.querySelector(s).getBoundingClientRect());
    const x=Math.floor(Math.min(...rects.map(r=>r.left)))-8, y=Math.floor(Math.min(...rects.map(r=>r.top)))-8;
    return {x,y,width:Math.ceil(Math.max(...rects.map(r=>r.right)))+8-x,height:Math.ceil(Math.max(...rects.map(r=>r.bottom)))+8-y,scale:1};
  })()`);
  const output = new URL('results/', import.meta.url);
  await mkdir(output,{recursive:true});
  async function save(name) {
    const proof = await page.call('Page.captureScreenshot', {clip,format:'png'});
    await writeFile(new URL(name,output),Buffer.from(proof.data,'base64'));
  }
  await save('social-drawer.png');
  await leaveDrawer(page);
  await save('social-drawer-closed.png');
  console.log('已保存真实匿名播放器同一帧下的展开、收起截图。');
}

async function mockStation(page) {
  const bvid = new URL(player).searchParams.get('bvid');
  const state = {signedIn:false, mid:123, like:false, coin:0, favorite:false, rejectCoin:false};
  const writes = [];
  const reads = [];
  const fixtureErrors = [];
  function api(request, url) {
    const ok = data => ({code:0, data});
    if (request.method === 'GET') reads.push(url.pathname);
    if (url.pathname === '/x/web-interface/nav') return state.signedIn ? ok({isLogin:true,mid:state.mid}) : {code:-101,message:'账号未登录'};
    if (!state.signedIn) return {code:-101,message:'账号未登录'};
    if (url.pathname === '/x/web-interface/archive/relation') {
      assert.equal(url.searchParams.get('bvid'), bvid);
      return ok({like:state.like,coin:state.coin,favorite:state.favorite});
    }
    if (url.pathname === '/x/web-interface/view') return ok({aid:456});
    if (url.pathname === '/x/v3/fav/folder/created/list-all') {
      assert.equal(url.searchParams.get('rid'), '456');
      return ok({list:[{id:789,title:'稍后重看',fav_state:state.favorite ? 1 : 0},{id:900,title:'已经收藏',fav_state:1}]});
    }
    assert.equal(request.method, 'POST', '未模拟的站点读取 '+url.pathname);
    const form = new URLSearchParams(request.postData);
    assert.equal(form.get('csrf'), fixtureToken);
    writes.push(url.pathname);
    switch (url.pathname) {
      case '/x/web-interface/archive/like':
        assert.equal(form.get('bvid'), bvid);
        assert.equal(form.get('like'), '1');
        state.like = true;
        return ok({});
      case '/x/web-interface/archive/like/triple':
        assert.equal(form.get('bvid'),bvid);
        state.like = state.favorite = true;
        state.coin = 2;
        return ok({like:true,coin:true,fav:true,multiply:2});
      case '/x/web-interface/coin/add':
        assert.equal(form.get('bvid'), bvid);
        assert.equal(form.get('multiply'), '1');
        assert.equal(form.get('select_like'), '0');
        if (state.rejectCoin) return {code:-104,message:'测试余额不足'};
        state.coin += 1;
        return ok({});
      case '/x/v3/fav/resource/deal':
        assert.equal(form.get('rid'), '456');
        assert.equal(form.get('type'), '2');
        assert.equal(form.get('add_media_ids'), '789');
        assert.ok(!form.has('del_media_ids'));
        state.favorite = true;
        return ok({});
      default:
        throw Error('未模拟的站点写入 '+url.pathname);
    }
  }
  page.on('Fetch.requestPaused', async ({requestId, resourceType, request})=>{
    try {
      const url = new URL(request.url);
      const isApi = url.hostname === 'api.bilibili.com';
      const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body><div id="shinonome"><video></video></div></body></html>';
      const payload = isApi ? JSON.stringify(request.method === 'OPTIONS' ? {} : api(request,url)) : resourceType === 'Document' ? html : '';
      await page.call('Fetch.fulfillRequest', {requestId,responseCode:200,responseHeaders:[
        {name:'Content-Type',value:isApi ? 'application/json;charset=utf-8' : 'text/html;charset=utf-8'},
        {name:'Access-Control-Allow-Origin',value:'https://player.bilibili.com'},
        {name:'Access-Control-Allow-Credentials',value:'true'},
        {name:'Access-Control-Allow-Methods',value:'GET,POST,OPTIONS'}
      ],body:Buffer.from(payload).toString('base64')});
    } catch (error) {
      fixtureErrors.push(error);
      await page.call('Fetch.failRequest',{requestId,errorReason:'Failed'});
    }
  });
  await page.call('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  return {state,reads,writes,fixtureErrors};
}

async function verifyGeometry(page) {
  await leaveDrawer(page);
  await checkDrawerSide(page);
  await click(page,'#rotate');
  await until(page,select('.case')+'.dataset.orientation==="portrait"', '旋转未生效');
  await settle(page);
  await checkDrawerSide(page);
  await click(page,'#settings');
  await until(page,select('#socialDrawer')+'.getBoundingClientRect().width===0', '设置展开时未隐藏抽屉');
  await click(page,'#closeSettings');
  await hoverDrawer(page);
  await click(page,'#power');
  await until(page,select('.case')+'.dataset.power==="off" && '+select('#socialDrawer')+'.getBoundingClientRect().width===0', '待机时仍能操作抽屉');
  await click(page,'#power');
  await click(page,'#rotate');
  await settle(page);
  // 窄窗口会把机壳和导轨一起缩放，展开后最外侧的拉手仍可命中。
  await page.call('Emulation.setDeviceMetricsOverride',{width:420,height:400,deviceScaleFactor:1,mobile:false});
  await settle(page);
  await checkDrawerSide(page);
  await hoverDrawer(page);
  const tab = await page.evaluate(select('#socialHandle') + '.getBoundingClientRect().toJSON()');
  assert.ok(Math.abs(tab.left)<0.1,'缩放贴边时拉手留在视口内');
  await leaveDrawer(page);
  await page.call('Emulation.setDeviceMetricsOverride',{width:760,height:610,deviceScaleFactor:1,mobile:false});
  await settle(page);
}

async function openAction(page,name) {
  await hoverDrawer(page);
  await click(page,action(name));
  await until(page,'!'+select('#socialPanel')+'.hidden','未显示社交操作面板');
}

async function dismiss(page) {
  await click(page,'#socialCancel');
  await until(page,select('#socialPanel')+'.hidden','未关闭社交操作面板');
  await leaveDrawer(page);
}

async function verifyActions(page, fixture) {
  const {state,writes,fixtureErrors} = fixture;
  await openAction(page,'like');
  await until(page,'/登录/.test('+message+')','匿名操作未提示登录');
  assert.equal(writes.length,0);
  await dismiss(page);
  state.signedIn = true;
  await page.evaluate('document.cookie=' + JSON.stringify('bili_jct='+fixtureToken+'; Path=/; Secure'));
  await openAction(page,'like');
  await until(page,select(action('like'))+'.dataset.complete==="true"','点赞未完成');
  assert.equal(state.like,true,'模拟服务端未记录点赞');
  await dismiss(page);
  await openAction(page,'coin');
  await until(page,'!'+select('#socialConfirm')+'.hidden && !'+select('#socialConfirm')+'.disabled','投币未要求确认');
  await dismiss(page);
  assert.equal(writes.length,1,'取消投币时产生了提交');
  await openAction(page,'coin');
  await until(page,'!'+select('#socialConfirm')+'.hidden && !'+select('#socialConfirm')+'.disabled','未出现投币确认按钮');
  state.rejectCoin=true;
  await click(page,'#socialConfirm');
  await until(page,'/余额不足/.test('+message+')','服务器失败未显示');
  assert.equal(state.coin,0);
  await dismiss(page);
  state.rejectCoin=false;
  await openAction(page,'coin');
  await until(page,'!'+select('#socialConfirm')+'.hidden && !'+select('#socialConfirm')+'.disabled','未再次显示投币确认按钮');
  await click(page,'#socialConfirm');
  await until(page,select(action('coin'))+'.dataset.complete==="true"','投币完成状态未显示');
  assert.equal(state.coin,1);
  await dismiss(page);
  await openAction(page,'coin');
  await until(page,'/已/.test('+message+') && '+select('#socialConfirm')+'.hidden','已投币时仍允许提交');
  assert.equal(writes.length,3,'重复投币发送了额外请求');
  await dismiss(page);
  await openAction(page,'favorite');
  const radio = '#socialChoices input[type=radio]:not(:disabled)';
  await until(page,select(radio),'未显示可用收藏夹');
  await click(page,radio);
  await click(page,'#socialConfirm');
  await until(page,message+'==="已收藏到「稍后重看」。"','未确认加入本次选择的收藏夹');
  assert.equal(await page.evaluate(select(action('favorite'))+'.dataset.complete'),'true');
  assert.ok(state.favorite);
  await dismiss(page);
  assert.deepEqual(writes,['/x/web-interface/archive/like','/x/web-interface/coin/add','/x/web-interface/coin/add','/x/v3/fav/resource/deal']);
  assert.deepEqual(fixtureErrors,[]);
  console.log('抽屉横竖屏、悬停与收拢、设置与待机均已验证。模拟后端通过登录提示、点赞、投币取消/错误/确认、选择收藏夹与提交。');
}

async function verifyHold(page,{state,writes,fixtureErrors}) {
  const like = action('like');
  assert.deepEqual(await page.evaluate('Array.from('+select('#socialActions')+'.children,b=>b.dataset.social)'),['like','coin','favorite']);
  Object.assign(state,{mid:124,like:false,coin:0,favorite:false});
  const before = writes.length;
  async function pressLike() {
    await hoverDrawer(page);
    const point = await target(page,like);
    await page.call('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    await page.call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',buttons:1,clickCount:1});
    return point;
  }
  const release = point=>page.call('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',buttons:0,clickCount:1});
  const canceled = await pressLike();
  const outside = {x:canceled.x+100,y:canceled.y};
  await page.call('Input.dispatchMouseEvent',{type:'mouseMoved',...outside,buttons:1});
  await sleep(900);
  await release(outside);
  assert.equal(writes.length,before);
  for (const attempt of [1,2]) {
    const held = await pressLike();
    await sleep(900);
    assert.equal(await page.evaluate(select(like)+'.textContent.trim()'),'点赞');
    assert.doesNotMatch(await page.evaluate(select(like)+'.title'),/三连/);
    assert.equal(writes.length,before+attempt-1,'松开之前不应提交');
    await release(held);
    await until(page,'/三连/.test('+message+') && !'+select('#socialPanel')+'.hidden','未显示三连结果');
    assert.deepEqual(writes.slice(before),['/x/web-interface/archive/like/triple'],'只发送一次三连');
    for (const name of ['like','coin','favorite']) {
      assert.equal(await page.evaluate(select(action(name))+'.dataset.complete'),'true');
    }
    await dismiss(page);
  }
  assert.deepEqual(fixtureErrors,[]);
  console.log('真实鼠标事件已验证第一键短按、长按松开、移出取消和重复长按；模拟账号只提交了一次原生三连。');
}

const browser = await startBrowser();
try {
  const page = await browser.page(760,610);
  await installMonitor(page,join(browser.profile,'preferences.json'),await monitorMountCode());
  const liveCapture = process.argv.includes('--capture');
  const liveGuest = process.argv.includes('--guest');
  const fixture = liveCapture || liveGuest ? null : await mockStation(page);
  await page.call('Page.navigate',{url:player});
  await until(page,select('#socialHandle')+'?.getBoundingClientRect().width>0','未找到可见抽屉拉手',20000);
  if (liveCapture) await capture(page);
  else if (liveGuest) {
    const accountRequests = [];
    page.on('Network.requestWillBeSent', ({request})=>{
      const url = new URL(request.url);
      if (url.hostname==='api.bilibili.com') accountRequests.push({path:url.pathname,method:request.method});
    });
    await page.call('Network.enable');
    await openAction(page,'coin');
    await until(page,'/登录/.test('+message+') && !'+select('#socialConfirm')+'.hidden && '+select('#socialConfirm')+'.textContent==="去登录"','匿名真实站点未出现登录入口',18000);
    assert.ok(accountRequests.some(entry=>entry.path==='/x/web-interface/nav' && entry.method==='GET'));
    assert.ok(!accountRequests.some(entry=>entry.path==='/x/web-interface/coin/add'));
    console.log(await page.evaluate(message));
    console.log('官方匿名会话实测显示「去登录」，未发起投币提交。');
  }
  else {
    await verifyGeometry(page);
    assert.equal(fixture.reads.length,0,'仅悬停不应读取账号');
    await verifyActions(page,fixture);
    await verifyHold(page,fixture);
  }
} finally {
  await browser.close();
}
