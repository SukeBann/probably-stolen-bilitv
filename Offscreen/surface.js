// 为塑料键帽合成两次接触脉冲。电源拨片行程更长，有独立的落锁声。
// 同一函数可在 AudioContext 或 OfflineAudioContext 生成相同的短音样本。
function buildMonitorClickBuffer(context,kind,design='ledger') {
  const rocker = kind === 'power-on' || kind === 'power-off';
  const length = rocker ? 0.095 : 0.055;
  const buffer = context.createBuffer(1,Math.ceil(context.sampleRate*length),context.sampleRate);
  const samples = buffer.getChannelData(0);
  const pitch = {ledger:1050,register:1450,inventory:840}[design] ?? 1050;
  const frequency = rocker ? pitch * (kind === 'power-on' ? 0.72 : 0.58) : pitch;
  const settleTime = rocker ? 0.032 : 0.009;
  let seed = 7907;
  let lowNoise = 0;
  for (let index=0;index<samples.length;index++) {
    const time = index/context.sampleRate;
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    lowNoise += 0.32 * ((seed/2147483648-1)-lowNoise);
    const envelope = Math.min(1,time/0.0007) * Math.exp(-time/(rocker ? 0.009 : 0.005));
    let sound = envelope*(0.115*Math.sin(2*Math.PI*frequency*time)+0.18*lowNoise);
    if (time >= settleTime) {
      const elapsed = time-settleTime;
      const settle = Math.min(1,elapsed/0.0006)*Math.exp(-elapsed/(rocker ? 0.010 : 0.004));
      sound += settle*(0.080*Math.sin(2*Math.PI*frequency*0.65*elapsed)+0.12*lowNoise);
    }
    samples[index] = sound;
  }
  return buffer;
}

// 在宿主已经导航到的官方顶层页面安装。网页原有节点保留，登录表单、验证码和会话全部由站点管理。
function mountMonitor(template) {
  const homeUrl = 'https://www.bilibili.com/';
  const navigate = url=>window.pawnMonitorPrefs?.navigate ? window.pawnMonitorPrefs.navigate(url) : location.assign(url);
  const openLogin = returnUrl=>navigate('https://passport.bilibili.com/login?gourl='+encodeURIComponent(returnUrl));
  const page = location.hostname === 'player.bilibili.com' ? 'video' :
    location.hostname === 'passport.bilibili.com' ? 'login' : 'home';
  if (!document.body || document.body.shadowRoot) return;
  const root = document.body.attachShadow({mode:'open'});
  root.innerHTML = template;
  const find = selector => root.querySelector(selector);
  const housing = find('.case');
  const power = find('#power');
  const standby = find('#standby');
  const design = find('#design');
  const buttonSound = find('#buttonSound');
  const home = find('.home');
  const homeLayout = find('#homeLayout');
  const guest = find('.guest');
  if (page === 'video') guest.style.overflow = 'hidden';
  const play = find('#play');
  const rewind = find('#rewind');
  const skip = find('#skip');
  const progress = find('input[type=range]');
  const transport = find('.transport');
  const back = find('#back');
  const settings = find('#settings');
  const panel = find('#settingsPanel');
  const autoRotate = find('#autoRotate');
  const rotate = find('#rotate');
  const moire = find('#moire');
  const playbackRate = find('#playbackRate');
  const danmaku = find('#danmaku');
  const allowedRates = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const mute = find('#mute');
  const volumeDown = find('#volumeDown');
  const volumeUp = find('#volumeUp');
  let current = null;
  let nativeDanmaku = null;
  let preferences = readPreferences();
  let powered = true;
  let resumeVideo = null;
  let soundContext = null;
  const soundBuffers = new Map();
  const bvid = new URLSearchParams(location.search).get('bvid') ?? '';
  const syncSocial = installSocialDrawer(root,page === 'video' && /^BV[0-9A-Za-z]{10}$/.test(bvid) ? bvid : null,()=>openLogin(location.href));
  const refreshPlacement = installMonitorPlacement(root,()=>preferences.placement,placement=>{
    preferences.placement = placement;
    savePreferences();
  });

  function readPreferences() {
    const saved = window.pawnMonitorPrefs?.read() ?? {};
    return {
      autoRotate: saved.autoRotate !== false,
      orientation: saved.orientation === 'portrait' ? 'portrait' : 'landscape',
      moire: saved.moire === true,
      playbackRate: allowedRates.includes(saved.playbackRate) ? saved.playbackRate : 1,
      danmaku: saved.danmaku !== false,
      volume: Number.isFinite(saved.volume) ? Math.max(0,Math.min(1,saved.volume)) : 0.8,
      muted: saved.muted === true,
      design: ['ledger','register','inventory'].includes(saved.design) ? saved.design : 'ledger',
      homeLayout: saved.homeLayout ?? 'schedule',
      buttonSound: saved.buttonSound !== false,
      placement: saved.placement ?? null,
    };
  }
  function savePreferences() {
    window.pawnMonitorPrefs?.write({...preferences});
  }
  async function soundPress(kind) {
    try {
      if (!soundContext) soundContext = new AudioContext({latencyHint:'interactive'});
      const context = soundContext;
      if (context.state === 'suspended') await context.resume();
      if (context.state !== 'running' || !preferences.buttonSound) return;
      const key = preferences.design + ':' + kind;
      if (!soundBuffers.has(key)) soundBuffers.set(key,buildMonitorClickBuffer(context,kind,preferences.design));
      const source = context.createBufferSource();
      source.buffer = soundBuffers.get(key);
      source.connect(context.destination);
      source.onended = () => source.disconnect();
      source.start();
    } catch { /* 声卡不可用也不影响按键本身。 */ }
  }
  window.addEventListener('pagehide',()=>{
    soundContext?.close().catch(()=>{});
    soundContext = null;
    soundBuffers.clear();
  });
  root.addEventListener('click',event=>{
    if (!event.isTrusted || !preferences.buttonSound) return;
    const key = event.target.closest?.('.bank button, .home button, .game-options button, #socialDrawer button, #socialPanel button, #closeSettings, #resetPlacement, #power');
    if (!key || key.disabled || (!powered && key !== power)) return;
    void soundPress(key === power ? (powered ? 'power-off' : 'power-on') : 'key');
  },true);
  // 原生复选框（含标签点击）和下拉框只在提交选项时发声，键盘操作同样只触发一次。
  panel.addEventListener('change',event=>{
    if (event.isTrusted && powered && preferences.buttonSound) void soundPress('key');
  });
  design.onchange = () => {
    preferences.design = design.value;
    housing.dataset.design = preferences.design;
    savePreferences();
  };
  buttonSound.onchange = () => {
    preferences.buttonSound = buttonSound.checked;
    savePreferences();
  };
  // 待机期间继续持有网页与播放位置，新的媒体播放请求也要暂停。
  for (const type of ['pointerdown','pointerup','mousedown','mouseup','click','dblclick','wheel','keydown','keyup']) {
    root.addEventListener(type,event=>{
      if (!powered || event.target.closest?.('#power')) event.stopPropagation();
    });
  }
  document.addEventListener('play',event=>{
    if (!powered && event.target instanceof HTMLMediaElement) event.target.pause();
  },true);
  function syncPower() {
    syncSocial(powered && panel.hidden);
    housing.dataset.power = powered ? 'on' : 'off';
    standby.hidden = powered;
    find('.upright').inert = !powered;
    power.title = powered ? '关闭显示器' : '开启显示器';
    power.setAttribute('aria-label',power.title);
    power.setAttribute('aria-pressed',String(powered));
    settings.disabled = mute.disabled = !powered;
    back.disabled = !powered || page === 'home';
    syncOptions();
    syncVolume();
    if (page === 'video') sync();
  }
  power.onclick = () => {
    powered = !powered;
    if (!powered) {
      resumeVideo = current && !current.paused && !current.ended ? current : null;
      document.querySelectorAll('video,audio').forEach(media=>media.pause());
      panel.hidden = true;
      settings.setAttribute('aria-expanded','false');
      power.focus({preventScroll:true});
    }
    syncPower();
    if (powered && current && current === resumeVideo) {
      resumeVideo = null;
      current.play().catch(sync);
    }
  };
  function syncOrientation() {
    let direction = 'landscape';
    if (page === 'video') {
      if (!preferences.autoRotate) direction = preferences.orientation;
      else if (current?.videoWidth > 0 && current.videoHeight > current.videoWidth) direction = 'portrait';
    }
    if (housing.dataset.orientation !== direction) {
      housing.dataset.orientation = direction;
      refreshPlacement();
    }
    document.documentElement.dataset.pawnOrientation = direction;
    rotate.disabled = !powered || page !== 'video';
    rotate.title = direction === 'portrait' ? '手动切换至横屏' : '手动切换至竖屏';
    rotate.setAttribute('aria-label',rotate.title);
  }
  function syncOptions() {
    home.dataset.layout = preferences.homeLayout;
    homeLayout.value = preferences.homeLayout;
    housing.dataset.design = preferences.design;
    design.value = preferences.design;
    buttonSound.checked = preferences.buttonSound;
    autoRotate.checked = preferences.autoRotate;
    moire.checked = preferences.moire;
    playbackRate.value = String(preferences.playbackRate);
    danmaku.checked = preferences.danmaku;
    find('.moire').hidden = !(preferences.moire && page === 'video' && document.documentElement.hasAttribute('data-pawn-playing'));
    syncOrientation();
  }
  function syncVolume() {
    const level = current?.volume ?? preferences.volume;
    const silenced = current?.muted ?? preferences.muted;
    const percent = Math.round(level*100);
    find('#volume').value = (silenced ? 0 : percent) + '%';
    mute.setAttribute('aria-pressed', String(silenced));
    mute.title = silenced ? '恢复声音' : '静音';
    mute.setAttribute('aria-label',mute.title);
    volumeUp.disabled = !powered || (!silenced && percent >= 100);
    volumeDown.disabled = !powered || percent <= 0;
  }
  function applyVolume() {
    if (current) {
      current.volume = preferences.volume;
      current.muted = preferences.muted;
    }
    syncVolume();
  }
  function applyPlaybackRate() {
    if (!current) return;
    if (current.defaultPlaybackRate !== preferences.playbackRate) current.defaultPlaybackRate = preferences.playbackRate;
    if (current.playbackRate !== preferences.playbackRate) current.playbackRate = preferences.playbackRate;
  }
  function applyDanmaku() {
    if (page !== 'video') return;
    // 原版开关负责停止弹幕，画面立即隐藏已有的滚动文字。
    document.documentElement.dataset.pawnDanmaku = preferences.danmaku ? 'on' : 'off';
    nativeDanmaku = document.querySelector('.bpx-player-dm-switch input.bui-danmaku-switch-input');
    if (nativeDanmaku && !nativeDanmaku.disabled && nativeDanmaku.checked !== preferences.danmaku) {
      nativeDanmaku.click();
    }
  }
  function changeVolume(step) {
    const volume = current?.volume ?? preferences.volume;
    preferences.volume = Math.max(0,Math.min(100,Math.round(volume*100)+step)) / 100;
    preferences.muted = false;
    applyVolume();
    savePreferences();
  }
  volumeDown.onclick = () => changeVolume(-10);
  volumeUp.onclick = () => changeVolume(10);
  mute.onclick = () => {
    preferences.muted = !(current?.muted ?? preferences.muted);
    applyVolume();
    savePreferences();
  };
  autoRotate.onchange = () => {
    if (!autoRotate.checked && page === 'video') preferences.orientation = housing.dataset.orientation;
    preferences.autoRotate = autoRotate.checked;
    syncOptions();
    savePreferences();
  };
  rotate.onclick = () => {
    preferences.orientation = housing.dataset.orientation === 'portrait' ? 'landscape' : 'portrait';
    preferences.autoRotate = false;
    syncOptions();
    savePreferences();
  };
  moire.onchange = () => {
    preferences.moire = moire.checked;
    syncOptions();
    savePreferences();
  };
  playbackRate.onchange = () => {
    const rate = Number(playbackRate.value);
    if (!allowedRates.includes(rate)) return;
    preferences.playbackRate = rate;
    applyPlaybackRate();
    savePreferences();
  };
  danmaku.onchange = () => {
    preferences.danmaku = danmaku.checked;
    applyDanmaku();
    savePreferences();
  };
  function showSettings(open) {
    syncSocial(powered && !open);
    panel.hidden = !open;
    settings.setAttribute('aria-expanded',String(open));
    (open ? autoRotate : settings).focus({preventScroll:true});
  }
  settings.onclick = () => showSettings(panel.hidden);
  find('#closeSettings').onclick = () => showSettings(false);
  panel.addEventListener('keydown',event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (event.isTrusted && powered && preferences.buttonSound) void soundPress('key');
      showSettings(false);
    }
  });
  function restorePreferences() {
    if (!window.pawnMonitorPrefs) return;
    preferences = readPreferences();
    refreshPlacement();
    syncOptions();
    applyVolume();
    applyPlaybackRate();
    applyDanmaku();
  }
  window.addEventListener('pageshow',event => {
    if (event.persisted) {
      restorePreferences();
      syncSocial(powered && panel.hidden);
    }
  });
  window.addEventListener('pawn-preferences-restored',restorePreferences);
  syncPower();
  play.disabled = rewind.disabled = skip.disabled = true;
  back.onclick = () => {
    if (!window.pawnMonitorPrefs?.freshBack && document.referrer.startsWith(homeUrl) && history.length > 1) history.back();
    else navigate(homeUrl);
  };
  document.documentElement.dataset.pawnView = page;
  const layout = document.createElement('style');
  layout.textContent = `
    html[data-pawn-view]{--pawn-paper:#ccbd8f}
    html[data-pawn-view],html[data-pawn-view] body {min-width:0!important; margin:0!important;overflow:hidden!important}
    html[data-pawn-view=video] #shinonome {width:100%!important;height:100%!important;min-width:0!important;min-height:0!important}
    html[data-pawn-view=video] #shinonome video {object-fit:contain!important}
    html[data-pawn-view=video] .bpx-player-enter-button {display:none!important}
    html[data-pawn-view=video][data-pawn-danmaku=off] .bpx-player-row-dm-wrap {visibility:hidden!important}
    html[data-pawn-playing] .bpx-player-control-wrap,
    html[data-pawn-playing] .bpx-player-control-mask,
    html[data-pawn-playing] .bpx-player-play-pause-button,
    html[data-pawn-playing] .bpx-player-state-wrap,
    html[data-pawn-playing] .bpx-player-state-play,
    html[data-pawn-playing] .bpx-player-state-pause {display:none!important}
    html[data-pawn-view=login] :is(#app,#app-main,.login_wp,.login__main){
      box-sizing:border-box!important;min-width:0!important;width:100%!important;height:auto!important;min-height:0!important;
      margin:0!important;padding:0!important;background:var(--pawn-paper)!important;color:#49372c}
    html[data-pawn-view=login] :is(#biliMainHeader,#biliMainFooter,.top-header,.bread-cut_wp,.main__middle-line,.login-scan__tv-img,.login-scan__txt_bg){display:none!important}
    html[data-pawn-view=login] .login__main{display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:0!important}
    html[data-pawn-view=login] .login-scan{
      box-sizing:border-box!important;display:grid!important;grid-template-columns:166px minmax(0,1fr);align-items:center;gap:14px;
      width:100%!important;max-width:100%!important;margin:0!important;padding:10px 13px!important;border:0!important}
    html[data-pawn-view=login] .login-scan__qrcode{
      box-sizing:border-box!important;width:166px!important;height:166px!important;padding:12px!important;margin:0!important;
      background:white!important;border:1px solid #857253!important;border-radius:2px!important}
    html[data-pawn-view=login] .login-scan__txt{
      display:flex!important;flex-direction:column;align-items:flex-start;justify-content:center;gap:5px;
      width:auto!important;height:auto!important;margin:0!important;padding:0!important;text-align:left!important}
    html[data-pawn-view=login] .login-scan__txt p{
      height:auto!important;margin:0!important;padding:0!important;color:#49372c!important;font:13px/1.45 "Microsoft YaHei",sans-serif!important;text-align:left!important}
    html[data-pawn-view=login] .login-scan__txt p:nth-of-type(2){
      order:-1;font-size:20px!important;font-weight:700!important;color:#643e2c!important}
    html[data-pawn-view=login] .login-scan__txt .clickable{color:#713b29!important;text-decoration:underline}
    html[data-pawn-view=login] .main__right{
      box-sizing:border-box!important;width:100%!important;min-width:0!important;max-width:100%!important;
      margin:0!important;padding:10px 12px 0!important;border-top:1px solid #9a835e}
    html[data-pawn-view=login] :is(.login-pwd,.login-sms,.tab__form,.btn_wp,.form__item,.form__separator-line){
      box-sizing:border-box!important;width:100%!important;max-width:100%!important;min-width:0!important}
    html[data-pawn-view=login] .form__item input{min-width:0!important}
    html[data-pawn-view=login] .btn_wp > div{flex:1 1 0;min-width:0}
    html[data-pawn-view=login] .tabs_wp{margin:0 auto!important}
    html[data-pawn-view=login] .tabs_wp > div{color:#594c39!important}
    html[data-pawn-view=login] .tabs_wp .tab_active{color:#713b29!important}
  `;
  document.head.append(layout);
  // 浏览器恢复上一页时保留之前的推荐卡和滚动位置。
  if (page === 'home') {
    home.hidden = false;
    guest.hidden = true;
    const grid = find('.cards');
    const known = new Set();
    find('.login').onclick = () => openLogin(homeUrl);
    homeLayout.onchange = event=>{
      if (!powered) return;
      preferences.homeLayout = homeLayout.value;
      home.dataset.layout = preferences.homeLayout;
      home.scrollTop = 0;
      savePreferences();
      if (event.isTrusted && preferences.buttonSound) void soundPress('key');
    };
    function collect() {
      const account = document.querySelector('.header-avatar-wrap a[href*="space.bilibili.com/"], a.header-entry-mini[href*="space.bilibili.com/"]');
      if (account && /space\.bilibili\.com\/\d+/.test(account.href)) {
        find('.login').textContent = '已登录';
        find('.login').disabled = true;
      }
      // 首页轮播的占位节点也叫 bili-video-card。只读取推荐区中真正的 feed 卡。
      for (const card of document.querySelectorAll('.recommended-container_floor-aside .bili-feed-card .bili-video-card')) {
        const link = card.querySelector('a[href*="/video/BV"]');
        const title = card.querySelector('.bili-video-card__info--tit')?.textContent.trim();
        const id = link?.href.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1];
        if (!title || !id || known.has(id)) continue;
        const original = card.querySelector('img');
        const source = original?.currentSrc || original?.getAttribute('data-src') || original?.src;
        if (!source || !/^https?:\/\/|^\/\//.test(source)) continue;
        known.add(id);
        const button = document.createElement('button');
        button.className = 'card';
        button.dataset.bvid = id;
        button.title = title;
        const cover = document.createElement('span');
        cover.className = 'cover';
        const thumb = document.createElement('img');
        thumb.src = source;
        thumb.alt = '';
        cover.append(thumb);
        const duration = card.querySelector('.bili-video-card__stats__duration')?.textContent.trim();
        if (duration) {
          const time = document.createElement('span');
          time.className = 'duration';
          time.textContent = duration;
          cover.append(time);
        }
        const copy = document.createElement('span');
        copy.className = 'card-copy';
        const label = document.createElement('span');
        label.className = 'card-title';
        label.textContent = title;
        copy.append(label);
        const author = card.querySelector('.bili-video-card__info--author')?.textContent.trim();
        if (author) {
          const byline = document.createElement('span');
          byline.className = 'byline';
          byline.textContent = author;
          copy.append(byline);
        }
        button.append(cover,copy);
        button.onclick = () => navigate('https://player.bilibili.com/player.html?autoplay=1&bvid='+id);
        grid.append(button);
      }
    }
    collect();
    // 原首页仍可触发缩略图懒加载；布局只保留屏幕内的推荐卡。
    let attempts = 0;
    const timer = setInterval(()=>{
      collect();
      if (++attempts >= 40 || known.size >= 12) {
        clearInterval(timer);
        if (!known.size) {
          grid.textContent = '首页推荐暂未加载。';
          const retry = document.createElement('button');
          retry.textContent = '重新加载';
          retry.onclick = () => location.reload();
          grid.append(retry);
        }
      }
    },350);
    return;
  }
  if (page === 'login') {
    // 扫码区已经在首行。之后的滚动与焦点交给玩家和站点原有的表单。
    guest.style.backgroundColor = 'var(--pawn-paper)';
    guest.style.overflowX = 'hidden';
    guest.style.scrollbarColor = '#8b7557 var(--pawn-paper)';
    return;
  }

  let scrubbing = false;
  let nextSeek = null;
  function seekTo(seconds) {
    if (!current || !Number.isFinite(current.duration)) return;
    nextSeek = Math.max(0,Math.min(seconds,current.duration));
    finishSeek();
  }
  function finishSeek() {
    if (nextSeek === null || !current || current.seeking) return;
    const target = nextSeek;
    nextSeek = null;
    current.currentTime = target;
  }
  const clock = value => Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0');
  function sync() {
    const ready = current && Number.isFinite(current.duration) && current.duration > 0;
    play.disabled = !powered || !current;
    rewind.disabled = skip.disabled = progress.disabled = !powered || !ready;
    const playing = Boolean(current && !current.paused && !current.ended);
    const playLabel = playing ? '暂停' : '播放';
    play.dataset.playing = String(playing);
    play.setAttribute('aria-label',playLabel);
    play.title = playLabel;
    play.querySelector('[data-label]').textContent = playLabel;
    if (!ready || scrubbing) return;
    const fraction = current.currentTime/current.duration;
    progress.value = String(Math.round(fraction*1000));
    progress.style.setProperty('--fill',(fraction*100)+'%');
    find('#elapsed').textContent = clock(current.currentTime);
    find('#total').textContent = clock(current.duration);
    progress.setAttribute('aria-valuetext',clock(current.currentTime)+' / '+clock(current.duration));
  }
  function started() {
    document.documentElement.dataset.pawnPlaying = 'true';
    current.controls = false;
    transport.hidden = false;
    applyPlaybackRate();
    applyDanmaku();
    syncOptions();
    sync();
  }
  function emptied() {
    delete document.documentElement.dataset.pawnPlaying;
    transport.hidden = true;
    nextSeek = null;
    syncOptions();
    sync();
  }
  function bind() {
    if (!nativeDanmaku?.isConnected) applyDanmaku();
    const video = document.querySelector('video');
    if (video === current) return;
    if (current) {
      current.removeEventListener('playing', started);
      current.removeEventListener('loadedmetadata',syncOrientation);
      current.removeEventListener('loadedmetadata',applyPlaybackRate);
      current.removeEventListener('ratechange',applyPlaybackRate);
      current.removeEventListener('resize',syncOrientation);
      current.removeEventListener('emptied',emptied);
      current.removeEventListener('volumechange',syncVolume);
      current.removeEventListener('seeked', finishSeek);
      for (const name of events) current.removeEventListener(name,sync);
    }
    current = video;
    nextSeek = null;
    scrubbing = false;
    delete document.documentElement.dataset.pawnPlaying;
    transport.hidden = true;
    if (current) {
      current.addEventListener('playing',started);
      current.addEventListener('loadedmetadata',syncOrientation);
      current.addEventListener('loadedmetadata',applyPlaybackRate);
      current.addEventListener('ratechange',applyPlaybackRate);
      current.addEventListener('resize',syncOrientation);
      current.addEventListener('emptied',emptied);
      current.addEventListener('volumechange',syncVolume);
      current.addEventListener('seeked',finishSeek);
      applyVolume();
      applyPlaybackRate();
      for (const name of events) current.addEventListener(name,sync);
      if (!current.paused && current.readyState >= 2) started();
    }
    syncOptions();
    sync();
  }
  const events = ['timeupdate','durationchange','loadedmetadata','pause','ended','seeked'];
  play.onclick = async () => {
    if (!current) return;
    if (current.paused) {
      try { await current.play(); } catch { sync(); }
    } else current.pause();
  };
  function stepTime(seconds) {
    if (current) seekTo((nextSeek ?? current.currentTime) + seconds);
  }
  rewind.onclick = () => stepTime(-10);
  skip.onclick = () => stepTime(10);
  progress.oninput = () => {
    if (!current || !Number.isFinite(current.duration)) return;
    scrubbing = true;
    progress.style.setProperty('--fill',(progress.value/10)+'%');
    find('#elapsed').textContent = clock(current.duration*progress.value/1000);
  };
  progress.onchange = () => {
    if (current) seekTo(current.duration*progress.value/1000);
    scrubbing = false;
    sync();
  };
  // 在屏幕内按下后捕获指针，拖出玻璃边缘也用松开的位置完成这一次定位。
  let dragPointer = null;
  function previewAt(clientX) {
    const bounds = progress.getBoundingClientRect();
    progress.value = String(Math.round(1000*Math.max(0,Math.min(1,(clientX-bounds.left)/bounds.width))));
    progress.oninput();
  }
  progress.onpointerdown = event => {
    if (progress.disabled || event.button !== 0) return;
    event.preventDefault();
    dragPointer = event.pointerId;
    progress.setPointerCapture(dragPointer);
    progress.focus({preventScroll:true});
    previewAt(event.clientX);
  };
  progress.onpointermove = event => {
    if (event.pointerId === dragPointer) previewAt(event.clientX);
  };
  progress.onpointerup = event => {
    if (event.pointerId !== dragPointer) return;
    previewAt(event.clientX);
    dragPointer = null;
    progress.releasePointerCapture(event.pointerId);
    progress.onchange();
  };
  progress.onlostpointercapture = () => {dragPointer=null; scrubbing=false; sync();};
  progress.onpointercancel = progress.onblur = () => {scrubbing=false; sync();};
  new MutationObserver(bind).observe(document.body,{subtree:true,childList:true});
  bind();
}
