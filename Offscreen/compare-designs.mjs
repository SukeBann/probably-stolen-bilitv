import {readFile,writeFile} from 'node:fs/promises';
import {startBrowser} from './chromium.mjs';
import {fitMonitorOnWall} from './wall-fit.mjs';

// 同一帧的真实机壳截屏在上方按原尺寸展示，下方按游戏墙面的实际比例排版。
const sourcePath=process.argv[2];
if (!sourcePath) throw Error('请提供原作的 3840×2160 墙面截图路径');
const results=new URL('./results/',import.meta.url);
const designs=[['ledger','账目屏'],['register','收银机'],['inventory','库存终端']];
const margin=8;
const crop={x:2508,y:0,width:920,height:710};
const columnWidth=472;
const scale=columnWidth/crop.width;
const gap=12;
const headingHeight=48;
const previewHeight=320;
const roomHeight=Math.round(crop.height*scale);
const totalWidth=columnWidth*designs.length+gap*(designs.length-1);
const totalHeight=headingHeight+previewHeight+roomHeight;

function pngData(bytes) {
  return 'data:image/png;base64,'+bytes.toString('base64');
}
const background=await readFile(sourcePath);
if (background.readUInt32BE(16)!==3840 || background.readUInt32BE(20)!==2160) throw Error('墙面原图尺寸应为 3840×2160');
const panels=await Promise.all(designs.map(async ([id,name])=>{
  const bytes=await readFile(new URL('design-'+id+'.png',results));
  const width=bytes.readUInt32BE(16);
  const height=bytes.readUInt32BE(20);
  if (width!==472 || height!==320 || bytes[25]!==6) throw Error(name+' 需要 472×320 RGBA 机壳实拍');
  const frame={width:width-2*margin,height:height-2*margin};
  const placed=fitMonitorOnWall({
    frame,
    screen:{x:0,y:0,...frame},
  });
  const src=pngData(bytes);
  const x=(placed.frame.x-margin*placed.scale-crop.x)*scale;
  const y=(placed.frame.y-margin*placed.scale-crop.y)*scale;
  return `<section><h2>${name}</h2><div class="detail"><img src="${src}"></div><div class="room"><img style="left:${x}px;top:${y}px;width:${width*placed.scale*scale}px" src="${src}"></div></section>`;
}));
const markup=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;display:grid;grid-template-columns:repeat(3,${columnWidth}px);gap:${gap}px;background:#151d22}
section{min-width:0;background:#273034}h2{margin:0;display:grid;place-items:center;height:${headingHeight}px;color:#ece3ca;font:600 24px/1 "Microsoft YaHei",sans-serif;letter-spacing:.1em}
.detail{width:${columnWidth}px;height:${previewHeight}px}.detail img{display:block;width:100%;height:auto}
.room{height:${roomHeight}px;position:relative;overflow:hidden;background-image:url("${pngData(background)}");background-size:${3840*scale}px ${2160*scale}px;background-position:${-crop.x*scale}px ${-crop.y*scale}px}
.room img{display:block;position:absolute;height:auto}</style><body>${panels.join('')}</body></html>`;
const browser=await startBrowser();
try {
  const page=await browser.page(totalWidth,totalHeight);
  const {frameTree}=await page.call('Page.getFrameTree');
  await page.call('Page.setDocumentContent',{frameId:frameTree.frame.id,html:markup});
  const alphas=await page.evaluate(`(async()=>{
    await Promise.all(Array.from(document.images,image=>image.decode()));
    const wall=new Image();
    wall.src=getComputedStyle(document.querySelector('.room')).backgroundImage.slice(5,-2);
    await wall.decode();
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const context=document.createElement('canvas').getContext('2d');
    return Array.from(document.querySelectorAll('.detail img'), image=>{
      context.canvas.width=image.naturalWidth;
      context.canvas.height=image.naturalHeight;
      context.drawImage(image,0,0);
      return [[0,0],[image.naturalWidth-1,0],[0,image.naturalHeight-1],[image.naturalWidth-1,image.naturalHeight-1]]
        .map(([x,y])=>context.getImageData(x,y,1,1).data[3]);
    });
  })()`);
  if (alphas.flat().some(alpha=>alpha!==0)) throw Error('机壳实拍外围不透明，已停止合成');
  const image=await page.call('Page.captureScreenshot',{format:'png'});
  await writeFile(new URL('design-comparison.png',results),Buffer.from(image.data,'base64'));
  console.log(`已输出 ${totalWidth}×${totalHeight} 对照图。`);
} finally {
  await browser.close();
}
