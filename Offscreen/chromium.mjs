import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, realpath, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

// Windows 进程退出时会释放命名管道。避免重复启动 Chrome 时它往已有预览里插入空白页。
async function reserveWindowsProfile(profile) {
  const key = createHash('sha256').update((await realpath(profile)).toLowerCase()).digest('hex');
  const guard = createServer(connection => connection.destroy());
  try {
    await new Promise((accept, reject) => {
      guard.once('error', reject);
      guard.listen('\\\\.\\pipe\\DeepSpaceBilibili-' + key, accept);
    });
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw Error('此模组预览已经打开。');
    throw error;
  }
  return guard;
}

async function readActivePort(profile) {
  try {
    return await readFile(join(profile,'DevToolsActivePort'),'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

// 测试只清理本函数创建的临时目录。交互预览传入自己的固定资料目录。
export async function startBrowser({visible=false, profileDirectory}={}) {
  const temporary = profileDirectory === undefined;
  const profile = temporary ? await mkdtemp(join(tmpdir(), 'pawn-monitor-')) : resolve(profileDirectory);
  if (!temporary) await mkdir(profile, {recursive:true});
  const previousPort = temporary ? '' : await readActivePort(profile);
  const guard = !temporary && process.platform === 'win32' ? await reserveWindowsProfile(profile) : null;
  const child = spawn(process.env.MONITOR_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    ...(visible ? ['--window-size=760,690'] : ['--headless=new', '--mute-audio']),
    '--disable-background-networking', '--disable-background-mode', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'
  ], {windowsHide:!visible, stdio:'ignore'});
  let launchError;
  child.on('error', error => { launchError = error; });
  const closed = new Promise(resolve => child.once('close', resolve));
  let socket;
  let ownsSession = false;
  let closing;
  function close() {
    return closing ??= shutdown();
  }
  async function shutdown() {
    try {
      if (socket?.readyState === 1 && ownsSession) socket.send(JSON.stringify({id:999999, method:'Browser.close'}));
      else if (child.exitCode === null) child.kill();
      await Promise.race([closed, sleep(8000, undefined, {ref:false})]);
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        child.kill();
        await closed;
      }
      socket?.close();
      if (temporary) await rm(profile, {recursive:true, force:true, maxRetries:4, retryDelay:200});
    } finally {
      if (guard) await new Promise(done => guard.close(done));
    }
  }
  try {
    let endpoint;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (launchError) throw launchError;
      if (child.exitCode !== null || child.signalCode !== null) {
        if (!temporary && child.exitCode === 0) throw Error('模组浏览器资料正在使用，请先关闭原预览窗口。');
        throw Error('Chrome exit '+child.exitCode);
      }
      const contents = await readActivePort(profile);
      const match = contents.trim().match(/^(\d{1,5})\r?\n(\/devtools\/browser\/[a-f0-9-]{36})$/i);
      if (match && contents !== previousPort && Number(match[1]) > 0 && Number(match[1]) < 65536) {
        endpoint = 'ws://127.0.0.1:'+match[1]+match[2];
        break;
      }
      await sleep(100);
    }
    if (!endpoint) throw Error('Chrome debugging port unavailable');
    socket = new WebSocket(endpoint);
    await new Promise((resolve,reject)=>{socket.onopen=resolve; socket.onerror=reject;});
    const pending = new Map();
    const subscriptions = new Map();
    let sequence = 0;
    socket.onmessage = event => {
      const packet = JSON.parse(event.data);
      if (packet.method) {
        subscriptions.get(packet.sessionId + ':' + packet.method)?.(packet.params);
        return;
      }
      const reply = pending.get(packet.id);
      if (!reply) return;
      pending.delete(packet.id);
      clearTimeout(reply.timer);
      if (packet.error) reply.reject(Error(packet.error.message));
      else reply.resolve(packet.result);
    };
    function send(method, params={}, sessionId) {
      const id = ++sequence;
      return new Promise((resolve,reject)=>{
        const timer = setTimeout(()=>{pending.delete(id); reject(Error(method+' timed out'));},18000);
        pending.set(id,{resolve,reject,timer});
        socket.send(JSON.stringify({id,method,params,sessionId}));
      });
    }
    // 旧端口记录不能让新预览接管另一个浏览器，只有自己启动的实例才允许操作。
    const processes = await send('SystemInfo.getProcessInfo');
    ownsSession = processes.processInfo.some(info => info.type === 'browser' && info.id === child.pid);
    if (!ownsSession) throw Error('当前调试连接不属于这个模组预览进程。');

    async function page(width,height) {
      const initial = visible && (await send('Target.getTargets')).targetInfos.find(info=>info.type==='page' && info.url==='about:blank');
      const {targetId} = initial || await send('Target.createTarget',{url:'about:blank'});
      const {sessionId} = await send('Target.attachToTarget',{targetId,flatten:true});
      const call = (method,params={})=>send(method,params,sessionId);
      await call('Page.enable');
      if (visible) {
        await call('Page.bringToFront');
      } else {
        await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      }
      async function evaluate(expression) {
        const answer=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
        if(answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
        return answer.result.value;
      }
      function on(method,listener) {
        subscriptions.set(sessionId+':'+method,listener);
      }
      return {call,evaluate,on};
    }
    return {page, close, closed, profile};
  } catch(error) { await close(); throw error; }
}
