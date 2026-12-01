import {readFile} from 'node:fs/promises';

// 试玩和离屏验收用同一套机壳、按键和播放器逻辑。
export async function monitorMountCode() {
  const [html,homeStyles,placement,socialApi,socialDrawer,code]=await Promise.all([
    readFile(new URL('monitor.html',import.meta.url),'utf8'),
    readFile(new URL('home-layouts.css',import.meta.url),'utf8'),
    readFile(new URL('placement.js',import.meta.url),'utf8'),
    readFile(new URL('social-api.js',import.meta.url),'utf8'),
    readFile(new URL('social-drawer.js',import.meta.url),'utf8'),
    readFile(new URL('surface.js',import.meta.url),'utf8')
  ]);
  const template=html.match(/<template id="monitor">([\s\S]*?)<\/template>/)[1];
  const styledTemplate = template+'<style>'+homeStyles+'</style>';
  return [placement,socialApi,socialDrawer,code,'mountMonitor('+JSON.stringify(styledTemplate)+');'].join('\n');
}
