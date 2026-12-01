import {writeFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBrowser} from './chromium.mjs';
import {installMonitor} from './preferences.mjs';
import {fitMonitorOnWall} from './wall-fit.mjs';
import {monitorMountCode} from './mount-code.mjs';

const here = new URL('./',import.meta.url);
const output = new URL('results/',here);
await mkdir(output,{recursive:true});
const browser = await startBrowser();
const settingsDirectory = await mkdtemp(join(tmpdir(),'pawn-screen-settings-'));
const result = {};
try {
  const page = await browser.page(496,500);
  const read = expression => page.evaluate(expression);
  const ui = 'document.body?.shadowRoot';
  const sel = selector => ui+'?.querySelector('+JSON.stringify(selector)+')';
  const media = "document.querySelector('video')";
  async function until(expression, label, timeout=17000) {
    const end=Date.now()+timeout;
    while(Date.now()<end){
      try{ const value=await read(expression); if(value) return value; } catch(error){
        if(!/context|navigation|document.body|Session closed/i.test(String(error))) throw error;
      }
      await sleep(160);
    }
    throw Error(label+' 超时');
  }
  async function rect(expression) {
    return read('(()=>{let r=('+expression+').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');
  }
  async function pointer(type,x,y,extra={}) {
    await page.call('Input.dispatchMouseEvent',{type,x,y,...extra});
  }
  async function click(selector) {
    const r=await rect(sel(selector));
    const x=r.x+r.width/2, y=r.y+r.height/2;
    await pointer('mouseMoved',x,y);
    await pointer('mousePressed',x,y,{button:'left',buttons:1,clickCount:1});
    await pointer('mouseReleased',x,y,{button:'left',clickCount:1});
  }
  async function settleRotation(){
    await read(`Promise.all(['.rotor','.upright'].flatMap(s=>${ui}.querySelector(s)?.getAnimations() || []).map(animation=>animation.finished.catch(()=>{})))`);
  }
  async function setRate(value){
    await read(`(()=>{const select=${sel('#playbackRate')}; select.value=${JSON.stringify(value)}; select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  }
  async function screenshot(name){
    const r=await rect(sel('.case'));
    const clip={x:r.x-8,y:r.y-8,width:r.width+16,height:r.height+16,scale:1};
    const shot=await page.call('Page.captureScreenshot',{format:'png',clip});
    await writeFile(new URL(name,output),Buffer.from(shot.data,'base64'));
  }
  await installMonitor(page,join(settingsDirectory,'preferences.json'),await monitorMountCode());
  await page.call('Page.navigate',{url:'https://www.bilibili.com/'});
  await until(sel('.card img')+'?.naturalWidth > 0','真实首页封面');
  result.home = await read(`({origin:location.origin,cards:${ui}.querySelectorAll('.card').length,columns:getComputedStyle(${sel('.cards')}).gridTemplateColumns,screen:[${sel('.screen')}.offsetWidth,${sel('.screen')}.offsetHeight]})`);
  await screenshot('home.png');
  await click('#settings');
  assert.equal(await read(sel('#autoRotate')+'.checked'),true);
  assert.equal(await read(sel('#moire')+'.checked'),false);
  assert.equal(await read(sel('#playbackRate')+'.value'),'1');
  assert.equal(await read(sel('#danmaku')+'.checked'),true);
  await setRate('1.5');
  await click('#danmaku');
  await click('#moire');
  await click('#closeSettings');
  await click('.login');
  await until("location.hostname==='passport.bilibili.com' && !!document.querySelector('.login-scan__qrcode') && "+sel('#back'),'官方扫码页');
  const qr=await rect("document.querySelector('.login-scan__qrcode')");
  const aperture=await rect(sel('.screen'));
  result.login={origin:await read('location.origin'),fullyVisible:qr.width>=80 && qr.x>=aperture.x-1 && qr.y>=aperture.y-1 && qr.x+qr.width<=aperture.x+aperture.width+1 && qr.y+qr.height<=aperture.y+aperture.height+1,qrSize:[qr.width,qr.height]};
  await click('#back');
  await until(sel('.card')+" && location.hostname==='www.bilibili.com'",'登录页返回首页');
  result.login.back=true;
  const selected=await read(sel('.card')+'.dataset.bvid');
  await click('.card');
  await until("location.hostname==='player.bilibili.com' && "+sel('#play')+' && '+media,'首页卡片打开播放器');
  result.player={selected,opened:await read("new URL(location.href).searchParams.get('bvid')")};
  if(result.player.selected!==result.player.opened) throw Error('选片目标不匹配');
  await until(media+'.readyState >= 1 && Number.isFinite('+media+'.duration) && '+media+'.duration>12','媒体元数据');
  if(await read(media+'.paused')) await click('#play');
  await until(media+'.currentTime > 0.3 && !'+media+'.paused && document.documentElement.hasAttribute("data-pawn-playing")','真实视频开始播放');
  result.player.duration=await read(media+'.duration');
  await settleRotation();
  result.player.controlsHidden=await read("!document.querySelector('video').controls && getComputedStyle(document.querySelector('.bpx-player-control-wrap')).display==='none'");
  result.player.progressVisible=await read('!'+sel('.transport')+'.hidden');
  result.player.videoRect=await rect(media);
  const originalScreen=await rect(sel('.screen'));
  result.player.fitsScreen=['width','height','x','y'].every(k=>Math.abs(result.player.videoRect[k]-originalScreen[k])<2);
  assert.equal(await read(sel('#moire')+'.checked'),true,'跨来源设置恢复');
  assert.equal(await read(sel('.moire')+'.hidden'),false);
  assert.equal(await read('getComputedStyle('+sel('.moire')+').pointerEvents'),'none');
  const nativeDanmaku="document.querySelector('.bpx-player-dm-switch input.bui-danmaku-switch-input')";
  const captionsLayer="document.querySelector('.bpx-player-row-dm-wrap')";
  const captionsVisible='getComputedStyle('+captionsLayer+').visibility';
  await until(media+'.playbackRate===1.5 && '+media+'.defaultPlaybackRate===1.5 && '+nativeDanmaku+'?.checked===false && '+captionsLayer+' && '+captionsVisible+'==="hidden"','首页的倍速和弹幕设置应用到播放器');
  await click('#settings');
  await click('#danmaku');
  await until(nativeDanmaku+'?.checked===true && '+captionsVisible+'!=="hidden"','打开站点弹幕及绘制层');
  await setRate('0.75');
  await until(media+'.playbackRate===0.75','切到慢速播放');
  await click('#danmaku');
  await until(nativeDanmaku+'?.checked===false && '+captionsVisible+'==="hidden"','关闭站点弹幕及绘制层');
  await setRate('1.5');
  await click('#closeSettings');
  result.mediaOptions={offOnOffVerified:true,ratesApplied:[1.5,0.75,1.5]};
  await click('#volumeDown');
  await until('Math.abs('+media+'.volume-0.7)<0.001','降低实际音量');
  await click('#volumeUp');
  await until('Math.abs('+media+'.volume-0.8)<0.001','提高实际音量');
  await click('#mute');
  await until(media+'.muted','静音');
  await click('#mute');
  await until('!'+media+'.muted','还原声音');
  result.audio={percentAfterDecrease:70,percentAfterIncrease:80,muteRestored:true};
  await click('#play');
  await until(media+'.paused','机壳暂停');
  const pausedAt=await read(media+'.currentTime');
  await sleep(310);
  result.player.pauseStable=Math.abs(await read(media+'.currentTime')-pausedAt)<0.1;
  await click('#skip');
  await until('Math.abs('+media+'.currentTime-'+(pausedAt+10)+')<0.7','快进十秒');
  result.player.forwardSeconds=+(await read(media+'.currentTime')-pausedAt).toFixed(2);
  await click('#rewind');
  await until('!'+media+'.seeking && Math.abs('+media+'.currentTime-'+pausedAt+')<0.3','快退十秒');
  result.player.rewindSeconds=+(pausedAt+10-await read(media+'.currentTime')).toFixed(2);
  await click('#rewind');
  await until('!'+media+'.seeking && '+media+'.currentTime < 0.1','快退止于片头');
  const bar=await rect(sel('input[type=range]'));
  const x1=bar.x+bar.width*0.2,x2=bar.x+bar.width*0.58,y=bar.y+bar.height/2;
  await pointer('mouseMoved',x1,y);
  await pointer('mousePressed',x1,y,{button:'left',buttons:1,clickCount:1});
  await pointer('mouseMoved',x2,y,{button:'left',buttons:1});
  await pointer('mouseReleased',x2,y,{button:'left',clickCount:1});
  result.player.drag = await read(`({range:${sel('input[type=range]')}.value,seconds:${media}.currentTime,hit:${ui}.elementFromPoint(${x2},${y})?.tagName,sliderWidth:${bar.width}})`);
  await until('!'+media+'.seeking && Math.abs('+media+'.currentTime/'+media+'.duration-0.58)<0.025','拖动自绘进度条',28000);
  result.player.seekFraction=+(await read(media+'.currentTime/'+media+'.duration')).toFixed(3);
  await click('#play');
  await until('!'+media+'.paused && !'+media+'.seeking && '+media+'.readyState >= 2','定位后恢复播放',24000);
  const resumed=await read(media+'.currentTime');
  await until(media+'.currentTime > '+(resumed+0.25),'恢复后播放时间前进');
  result.player.resumed=true;
  result.player.centerControlsHidden = await read("Array.from(document.querySelectorAll('.bpx-player-state-wrap,.bpx-player-play-pause-button')).every(el=>getComputedStyle(el).display==='none')");
  // 站点暂停切换时可能有短促的动画；保留稳定播放时的画面作为验收截图。
  await until(media+'.currentTime > '+(resumed+2.1),'稳定播放帧');
  await screenshot('playback.png');
  await click('#rotate');
  const transition=await read(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const rotor=${sel('.rotor')}, upright=${sel('.upright')};
    const matrix=new DOMMatrixReadOnly(getComputedStyle(rotor).transform);
    const inner=new DOMMatrixReadOnly(getComputedStyle(upright).transform);
    resolve({rotorAngle:Math.atan2(matrix.b,matrix.a)*180/Math.PI,residualAngle:Math.atan2(matrix.multiply(inner).b,matrix.multiply(inner).a)*180/Math.PI});
  })))`);
  assert.ok(Math.abs(transition.rotorAngle)>0.01 && Math.abs(transition.rotorAngle)<89.99,'转轴经过中间角度');
  assert.ok(Math.abs(transition.residualAngle)<1,'视频方向在动画中正立');
  result.rotationAnimation=transition;
  await settleRotation();
  assert.equal(await read(sel('#autoRotate')+'.checked'),false,'手动旋转锁定');
  await click('#settings');
  await click('#autoRotate');
  await settleRotation();
  await screenshot('settings.png');
  await click('#closeSettings');
  await click('#back');
  await until(sel('.card')+" && location.hostname==='www.bilibili.com'",'从视频返回推荐');
  result.player.back=true;
  async function checkOrientation(bvid,expected){
    await page.call('Page.navigate',{url:'https://player.bilibili.com/player.html?autoplay=1&bvid='+bvid});
    await until(sel('#play')+' && '+media+'?.videoWidth>0','视频尺寸');
    const dims=await read(`[${media}.videoWidth,${media}.videoHeight]`);
    assert.equal(dims[1]>dims[0]?'portrait':'landscape',expected,'样片方向');
    if(await read(media+'.paused')) await click('#play');
    await until(media+'.currentTime>0.4 && '+sel('.case')+'.dataset.orientation==='+JSON.stringify(expected),'按真实视频自动转向');
    await until("document.querySelector('.bpx-player-enter-button') && getComputedStyle(document.querySelector('.bpx-player-enter-button')).display==='none'",'移除可见的高清推广入口');
    await settleRotation();
    const frame=await rect(sel('.case'));
    const screen=await rect(sel('.screen'));
    const video=await rect(media);
    const scale=frame.width/await read(sel('.case')+'.offsetWidth');
    const [glassWidth,glassHeight]=expected==='portrait'?[225,400]:[400,225];
    assert.ok(Math.abs(screen.width-glassWidth*scale)<0.1 && Math.abs(screen.height-glassHeight*scale)<0.1,'玻璃随机壳及外置导轨等比适配');
    assert.ok(['width','height','x','y'].every(k=>Math.abs(video[k]-screen[k])<2),'视频填入对应屏幕');
    const fitting=fitMonitorOnWall({frame,screen:{...screen,x:screen.x-frame.x,y:screen.y-frame.y}});
    assert.ok(fitting.frame.height<=266 && fitting.frame.width<=456);
    // 首页设置跨域后仍生效；屏纹可随时关闭，关闭后进度条继续捕获拖动。
    assert.equal(await read(sel('#moire')+'.checked'),true);
    await screenshot(expected+'.png');
    return {bvid,source:dims,screen:[screen.width,screen.height],wallScreen:[Math.round(fitting.screen.width),Math.round(fitting.screen.height)],promotionHidden:true};
  }
  result.landscape=await checkOrientation('BV1B7411m7LV','landscape');
  result.portrait=await checkOrientation('BV19W1uz2ECy','portrait');
  await click('#settings');
  await click('#moire');
  assert.equal(await read(sel('.moire')+'.hidden'),true);
  await click('#closeSettings');
  await click('#rotate');
  await until(sel('.case')+'.dataset.orientation==="landscape"','手动横屏');
  const previousDocument=await read('performance.timeOrigin');
  await page.call('Page.reload');
  await until('performance.timeOrigin!== '+previousDocument+' && '+sel('.case')+'?.dataset.orientation==="landscape" && '+sel('#autoRotate')+' && !'+sel('#autoRotate')+'.checked && '+media+'?.videoWidth>0','新文档读取已保存的手动横屏');
  assert.equal(await read(sel('.case')+'.dataset.orientation'),'landscape');
  assert.equal(await read(sel('#moire')+'.checked'),false);
  await until(media+'.playbackRate===1.5 && '+nativeDanmaku+'?.checked===false','重载后恢复媒体偏好');
  result.settings={moireOnAndOff:true,crossOrigin:true,manualOrientationSurvivesReload:true};
  if(!result.login.fullyVisible || !result.player.fitsScreen || !result.player.controlsHidden || !result.player.centerControlsHidden || !result.player.progressVisible || !result.player.pauseStable) throw Error('尺寸或播放断言失败');
} catch(error){
  result.error=String(error);
  process.exitCode=1;
} finally {
  await writeFile(new URL('verification.json',output),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
  await browser.close();
  await rm(settingsDirectory,{recursive:true,force:true});
}
