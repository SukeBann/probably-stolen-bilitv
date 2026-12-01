import assert from 'node:assert/strict';
import {access,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBrowser} from './chromium.mjs';

// 全程使用新建测试目录和本机虚构站点；页面仅返回有无这枚测试 Cookie。
const profileDirectory = await mkdtemp(join(tmpdir(), 'pawn-profile-check-'));
const server = createServer((request, response) => {
  if (request.url === '/issue') {
    response.setHeader('Set-Cookie', 'pawn_fixture=fictional; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict');
  }
  response.setHeader('Cache-Control','no-store');
  response.setHeader('Content-Type','text/html; charset=utf-8');
  const present = (request.headers.cookie || '').split('; ').includes('pawn_fixture=fictional');
  response.end('<body data-cookie="'+present+'"></body>');
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;

async function visit(page,path) {
  const url = origin+path;
  await page.call('Page.navigate',{url});
  for (let attempt=0;attempt<60;attempt++) {
    const state = await page.evaluate("location.href==="+JSON.stringify(url)+" && document.body?.dataset.cookie");
    if (state === 'true' || state === 'false') return state === 'true';
    await sleep(50);
  }
  throw Error('本机测试页未就绪');
}

let browser;
try {
  await writeFile(join(profileDirectory,'DevToolsActivePort'),'1\n/devtools/browser/00000000-0000-0000-0000-000000000000');
  browser = await startBrowser({profileDirectory});
  const first = await browser.page(500,400);
  if (process.platform === 'win32') {
    await assert.rejects(startBrowser({profileDirectory}),/已经打开/);
  }
  assert.equal(await visit(first,'/issue'),false);
  assert.equal(await visit(first,'/first'),true);
  await browser.close();

  browser = await startBrowser({profileDirectory});
  assert.equal(await visit(await browser.page(500,400),'/restart'),true);
  await browser.close();

  browser = await startBrowser();
  assert.equal(await visit(await browser.page(500,400),'/isolated'),false);
  const temporary = browser.profile;
  await browser.close();
  await assert.rejects(access(temporary),{code:'ENOENT'});
  await access(profileDirectory);
  console.log('通过：重启保留虚构登录标记，临时测试资料独立并清理，过期端口被忽略。');
} finally {
  try { await browser?.close(); }
  finally {
    await new Promise(resolve => server.close(resolve));
    await rm(profileDirectory,{recursive:true,force:true,maxRetries:4,retryDelay:200});
  }
}
