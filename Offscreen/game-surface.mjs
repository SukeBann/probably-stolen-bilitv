import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {monitorMountCode} from './mount-code.mjs';

// Steam 的窗口外菜单不在 HTML_NeedsPaint 的主画面里。选项始终绘制在显示器玻璃内。
function installGameChoices(root) {
  const panel = document.createElement('section');
  panel.className = 'game-options';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  const buttons = new Map();
  let current;
  function close(restoreFocus = true) {
    panel.hidden = true;
    const trigger = buttons.get(current);
    trigger?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger?.focus({preventScroll:true});
    current = null;
  }
  function refresh() {
    for (const [select, button] of buttons) {
      button.textContent = select.selectedOptions[0]?.textContent + ' ▾';
      button.disabled = select.disabled;
    }
  }
  function open(select) {
    if (current) close(false);
    current = select;
    buttons.get(select).setAttribute('aria-expanded', 'true');
    panel.replaceChildren();
    const title = document.createElement('strong');
    title.textContent = buttons.get(select).getAttribute('aria-label');
    panel.setAttribute('aria-label', title.textContent);
    panel.append(title);
    for (const option of select.options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = option.textContent;
      item.dataset.value = option.value;
      item.disabled = option.disabled;
      item.setAttribute('aria-pressed', String(option.selected));
      item.onclick = () => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', {bubbles:true}));
        refresh();
        close();
      };
      panel.append(item);
    }
    const cancel = document.createElement('button');
    cancel.textContent = '取消';
    cancel.onclick = () => close();
    panel.append(cancel);
    panel.hidden = false;
    panel.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  }
  root.querySelector('.upright').append(panel);
  for (const select of root.querySelectorAll('select')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'game-select';
    button.id = 'game-' + select.id;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    button.onclick = () => open(select);
    const label = select.labels[0];
    button.setAttribute('aria-label', select.getAttribute('aria-label') || label?.firstChild?.textContent || '选择');
    if (label) label.htmlFor = button.id;
    select.hidden = true;
    select.after(button);
    buttons.set(select, button);
  }
  root.addEventListener('click', event => {
    if (current && !panel.contains(event.target)) close(false);
    refresh();
  }, true);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      close();
    }
  });
  window.addEventListener('pawn-preferences-restored', refresh);
  refresh();
}

function bootGameSurface(mount, styleText) {
  const paths = {'https://www.bilibili.com':'/', 'https://player.bilibili.com':'/player.html', 'https://passport.bilibili.com':'/login'};
  function allowed(url) {
    return !url.username && !url.password && paths[url.origin] === url.pathname;
  }
  if (window.top !== window || !allowed(new URL(location.href))) return;
  const key = Symbol.for('deep.space.bilibili.game.v1');
  if (document[key]) {
    document[key].announce?.();
    return;
  }
  const bridge = {};
  document[key] = bridge;
  const name = '__Secure-dsb_display_v1';
  const hashPrefix = '#dsb-ui=';
  let saved = {};
  function sanitize(value) {
    const valid = {};
    if (!value || typeof value !== 'object') return valid;
    for (const field of ['autoRotate','moire','danmaku','buttonSound','muted']) {
      if (typeof value[field] === 'boolean') valid[field] = value[field];
    }
    for (const [field, choices] of Object.entries({
      design:['ledger','register','inventory'], homeLayout:['schedule','showcase','contact'],
      orientation:['landscape','portrait'], playbackRate:[0.5,0.75,1,1.25,1.5,2]
    })) {
      if (choices.includes(value[field])) valid[field] = value[field];
    }
    if (Number.isFinite(value.volume) && value.volume >= 0 && value.volume <= 1) valid.volume = value.volume;
    return valid;
  }
  function decode(value) {
    if (!value || value.length > 1800) return null;
    try { return sanitize(JSON.parse(decodeURIComponent(value))); } catch { return null; }
  }
  function write(value) {
    saved = sanitize(value);
    const data = encodeURIComponent(JSON.stringify(saved));
    try { localStorage.setItem(name, data); } catch { /* 受限页面保留内存设置。 */ }
    // 赋值只写模组的具名 cookie，读取只走 CookieStore.get(name)。
    if (window.cookieStore) {
      document.cookie = name+'='+data+'; Domain=bilibili.com; Path=/; Max-Age=31536000; SameSite=Lax; Secure';
    }
  }
  async function restore() {
    let local;
    try { local = decode(localStorage.getItem(name)); } catch { /* 可继续从专用 cookie 读取。 */ }
    let shared;
    try { shared = decode((await window.cookieStore?.get(name))?.value); } catch { /* 使用当前源或页面交接值。 */ }
    saved = shared || local || {};
    if (location.hash.startsWith(hashPrefix)) {
      const carried = decode(location.hash.slice(hashPrefix.length));
      if (carried) write(carried);
      history.replaceState(history.state, '', location.pathname+location.search);
    }
  }
  function carry(url) {
    if (!url.hash) url.hash = hashPrefix + encodeURIComponent(JSON.stringify(saved));
    return url;
  }
  window.pawnMonitorPrefs = {
    read:() => ({...saved}), write, freshBack:!window.cookieStore,
    navigate(raw) {
      const url = new URL(raw);
      if (!allowed(url)) return;
      if (!window.cookieStore) {
        if (url.origin === 'https://passport.bilibili.com' && url.searchParams.has('gourl')) {
          const destination = new URL(url.searchParams.get('gourl'));
          if (allowed(destination)) url.searchParams.set('gourl', carry(destination).href);
        }
        carry(url);
      }
      location.assign(url.href);
    }
  };
  async function start() {
    if (!document.body || document.body.shadowRoot) return;
    await restore();
    document.documentElement.dataset.pawnGame = 'true';
    mount();
    const root = document.body.shadowRoot;
    const housing = root?.querySelector('.case');
    if (!housing) return;
    for (const element of [document.documentElement,document.body]) element.style.setProperty('background','#01fe03','important');
    const styles = document.createElement('style');
    styles.textContent = styleText;
    root.append(styles);
    installGameChoices(root);

    const drawer = root.querySelector('#socialDrawer');
    const boot = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0');
    let resetSequence = 0;
    let previous;
    let replayTimer;
    function publish(force = false) {
      const orientation = housing.dataset.orientation === 'portrait' ? 'portrait' : 'landscape';
      const tray = drawer.hidden ? 0 : drawer.dataset.open === 'true' ? 2 : 1;
      const message = ['DSB1', orientation, tray, resetSequence, boot].join('|');
      if (!force && previous === message) return;
      previous = message;
      clearTimeout(replayTimer);
      if (force && document.title === message) {
        // Steam 只有在标题变化时才回调；从历史页面恢复时也能重新握手。
        document.title = '深空显示器';
        replayTimer = setTimeout(() => { document.title = previous; }, 48);
      } else {
        document.title = message;
      }
    }
    const observer = new MutationObserver(() => publish());
    observer.observe(drawer, {attributes:true, attributeFilter:['hidden','data-open']});
    observer.observe(housing, {attributes:true, attributeFilter:['data-orientation']});
    root.querySelector('#resetPlacement').onclick = () => {
      resetSequence++;
      publish();
    };
    bridge.announce = () => publish(true);
    window.addEventListener('pageshow', async event => {
      if (!event.persisted) return;
      await restore();
      window.dispatchEvent(new Event('pawn-preferences-restored'));
      publish(true);
    });
    publish(true);
  }
  if (document.body) {
    void start();
  } else {
    const waitingForBody = new MutationObserver(() => {
      if (!document.body) return;
      waitingForBody.disconnect();
      void start();
    });
    waitingForBody.observe(document, {childList:true, subtree:true});
  }
}

const gameStyles = `
.wall{background:#01fe03!important}
.rotor{filter:none!important}
#moveGrip,#resizeGrip{pointer-events:none}
.game-select,.game-options button{appearance:none;background:#dbcea7;color:#583a29;border:1px solid #795c43;font:600 12px/1.3 "Microsoft YaHei",sans-serif;padding:2px 6px;cursor:pointer}
.game-options{position:absolute;z-index:15;left:50%;top:50%;transform:translate(-50%,-50%);display:grid;grid-template-columns:1fr 1fr;gap:4px;width:min(184px,95%);max-height:95%;overflow:auto;padding:7px;background:#ccbd8f;border:2px solid #674e3b;color:#422f26;box-shadow:2px 3px #442f25}
.game-options strong{grid-column:1/-1;font-size:13px}
.game-options button{min-height:23px}.game-options button[aria-pressed="true"]{color:#f3deba;background:#694431}
.game-options button:last-child{grid-column:1/-1}`;

export async function gameSurfaceCode() {
  return '(()=>{\n' + installGameChoices.toString() + '\n(' + bootGameSurface.toString() + ')(()=>{\n' +
    await monitorMountCode() + '\n},' + JSON.stringify(gameStyles) + ');\n})();';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('请指定游戏内嵌脚本的输出路径。');
  await writeFile(process.argv[2], await gameSurfaceCode(), 'utf8');
}
