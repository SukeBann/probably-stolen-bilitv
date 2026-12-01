// 离屏浏览器宿主持有设置。三个 B 站页面只收到音量和外观选项，不需要读站点的账号数据。
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
const world = 'Pawn monitor';
const binding = 'pawnDisplayPreferences';
function checked(value) {
  if (!value || typeof value.autoRotate !== 'boolean' || typeof value.moire !== 'boolean' ||
      typeof value.muted !== 'boolean' || !['landscape','portrait'].includes(value.orientation) ||
      !Number.isFinite(value.volume) || value.volume<0 || value.volume>1) return null;
  const {autoRotate,orientation,moire,volume,muted}=value;
  const playbackRate=value.playbackRate ?? 1;
  const danmaku=value.danmaku ?? true;
  const design=value.design ?? 'ledger';
  const homeLayout=value.homeLayout ?? 'schedule';
  if (!['schedule','showcase','contact'].includes(homeLayout)) return null;
  const buttonSound=value.buttonSound ?? true;
  if (![0.5,0.75,1,1.25,1.5,2].includes(playbackRate) || typeof danmaku!=='boolean') return null;
  if (!['ledger','register','inventory'].includes(design) || typeof buttonSound!=='boolean') return null;
  const placement=value.placement ?? null;
  if (placement !== null && (!Number.isFinite(placement.scale) || placement.scale <= 0 ||
      ![placement.x,placement.y].every(axis=>Number.isFinite(axis) && axis>=0 && axis<=1))) return null;
  return {autoRotate,orientation,moire,volume,muted,playbackRate,danmaku,design,homeLayout,buttonSound,
    placement:placement ? {scale:placement.scale,x:placement.x,y:placement.y} : null};
}

export async function installMonitor(page, settingsPath, mountCode) {
  let saved = {};
  try { saved=checked(JSON.parse(readFileSync(settingsPath,'utf8'))) ?? {}; }
  catch(error) { if(error.code !== 'ENOENT') throw error; }
  page.on('Runtime.bindingCalled',event=>{
    if(event.name!==binding) return;
    if(event.payload==='read') {
      // 页面可能已切换，旧页面迟到的读取响应直接丢弃。
      page.call('Runtime.evaluate',{contextId:event.executionContextId,
        expression:'window.acceptPawnPreferences('+JSON.stringify(saved)+')'}).catch(()=>{});
    } else {
      const preferences=checked(JSON.parse(event.payload));
      if(!preferences) return;
      writeFileSync(settingsPath+'.tmp',JSON.stringify(preferences),'utf8');
      renameSync(settingsPath+'.tmp',settingsPath);
      saved=preferences;
    }
  });
  await page.call('Runtime.enable');
  await page.call('Runtime.addBinding',{name:binding,executionContextName:world});
  const source=`(()=>{
    if(window.top!==window || !(
      (location.origin==='https://www.bilibili.com' && location.pathname==='/') ||
      (location.origin==='https://passport.bilibili.com' && location.pathname==='/login') ||
      (location.origin==='https://player.bilibili.com' && location.pathname==='/player.html'))) return;
    let saved={}, resolveLoaded;
    const loaded=new Promise(resolve=>{resolveLoaded=resolve});
    window.acceptPawnPreferences=value=>{
      saved=value;
      resolveLoaded();
      window.dispatchEvent(new Event('pawn-preferences-restored'));
    };
    window.pawnMonitorPrefs={read:()=>({...saved}),write:value=>{
      saved=value;
      ${binding}(JSON.stringify(value));
    }};
    window.addEventListener('pageshow',event=>{if(event.persisted) ${binding}('read')});
    document.addEventListener('DOMContentLoaded',async()=>{await loaded;${mountCode}},{once:true});
    ${binding}('read');
  })()`;
  await page.call('Page.addScriptToEvaluateOnNewDocument',{worldName:world,source});
}
