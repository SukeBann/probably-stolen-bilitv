// 指针按住期间只显示进度。松开时由同一个原生 click 选择点赞或三连。
function installLikeGesture(button) {
  const duration = 850;
  button.style.setProperty('--hold-time',duration+'ms');
  let press = null;
  let nextClick = null;
  function cancel() {
    press = null;
    nextClick = null;
    delete button.dataset.holding;
  }
  function inside(event) {
    const bounds = button.getBoundingClientRect();
    return event.clientX >= bounds.left && event.clientX <= bounds.right &&
      event.clientY >= bounds.top && event.clientY <= bounds.bottom;
  }
  button.addEventListener('pointerdown',event=>{
    if (!event.isTrusted || !event.isPrimary || event.button !== 0) return;
    cancel();
    button.setPointerCapture(event.pointerId);
    button.dataset.holding = 'true';
    press = {id:event.pointerId,start:performance.now()};
  });
  button.addEventListener('pointermove',event=>{
    if (press?.id === event.pointerId && !inside(event)) cancel();
  });
  button.addEventListener('pointerup',event=>{
    if (press?.id !== event.pointerId) return;
    const long = performance.now()-press.start >= duration;
    cancel();
    if (inside(event)) nextClick = long ? 'triple' : 'like';
  });
  button.addEventListener('lostpointercapture',()=>{ if (press) cancel(); });
  button.addEventListener('pointercancel',cancel);
  button.addEventListener('contextmenu',event=>event.preventDefault());
  window.addEventListener('blur',cancel);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) cancel(); });
  return {cancel,takeClick(event){
    const action = event.detail === 0 ? 'like' : nextClick;
    nextClick = null;
    return action;
  }};
}

// 抽屉只在当前视频有效。展开不访问账号，玩家点击后才读取或提交互动。
function installSocialDrawer(root,bvid,login) {
  const drawer = root.querySelector('#socialDrawer');
  const handle = root.querySelector('#socialHandle');
  const actions = root.querySelector('#socialActions');
  const like = actions.querySelector('[data-social=like]');
  const gesture = installLikeGesture(like);
  const panel = root.querySelector('#socialPanel');
  const message = root.querySelector('#socialMessage');
  const choices = root.querySelector('#socialChoices');
  const confirm = root.querySelector('#socialConfirm');
  const cancel = root.querySelector('#socialCancel');
  const api = bvid ? createMonitorSocialApi(bvid) : null;
  const slot = root.querySelector('.drawer-slot');
  slot.hidden = !api;
  const rotor = root.querySelector('.rotor');
  // 旋转过程机身会扫过左侧导轨，等转轴就位再露出拉手。
  for (const name of ['transitionrun','transitionend','transitioncancel']) {
    rotor.addEventListener(name,event=>{
      if (event.target !== rotor || event.propertyName !== 'transform') return;
      const moving = name === 'transitionrun';
      slot.style.visibility = moving ? 'hidden' : '';
      if (moving) expand(false);
    });
  }
  let generation = 0;
  let writing = false;
  let pendingAction = null;
  let invokingButton = null;
  let currentAction = null;

  function expand(open) {
    if (!open) gesture.cancel();
    drawer.dataset.open = String(open);
    handle.setAttribute('aria-expanded',String(open));
    actions.inert = !open;
  }
  function dismiss(restoreFocus = false) {
    generation++;
    if (currentAction) api.discard(currentAction);
    currentAction = null;
    pendingAction = null;
    panel.hidden = true;
    choices.replaceChildren();
    if (restoreFocus && !drawer.hidden) {
      expand(true);
      (invokingButton ?? handle).focus({preventScroll:true});
      if (!drawer.matches(':hover') && !root.activeElement?.matches(':focus-visible')) expand(false);
    }
  }
  function sync(available) {
    drawer.hidden = !(available && api);
    if (drawer.hidden) {
      expand(false);
      dismiss();
    }
  }
  function show(status) {
    panel.hidden = false;
    message.textContent = status;
    confirm.hidden = true;
    cancel.textContent = '关闭';
    choices.replaceChildren();
    cancel.focus({preventScroll:true});
    expand(false);
  }
  function showFailure(error) {
    show(error.message);
    if (error.code === 'LOGIN_REQUIRED') {
      for (const button of actions.querySelectorAll('[data-complete]')) {
        delete button.dataset.complete;
        button.title = '';
      }
      pendingAction = 'login';
      confirm.textContent = '去登录';
      confirm.hidden = false;
    }
  }
  function markCompleted(action,active = true) {
    const button = actions.querySelector('[data-social="'+action+'"]');
    if (!active) {
      delete button.dataset.complete;
      button.title = '';
      return;
    }
    button.dataset.complete = 'true';
    button.title = {coin:'已投币',like:'已点赞',favorite:'已收藏'}[action];
  }
  function markTriple(completed) {
    for (const action of ['like','coin','favorite']) {
      if (typeof completed?.[action] === 'boolean') markCompleted(action,completed[action]);
    }
  }
  async function submit(action,selection,ticket) {
    writing = true;
    pendingAction = null;
    show('正在提交…');
    try {
      const result = await api.submit(action,selection);
      if (ticket === generation) {
        if (action === 'triple') {
          markTriple(result.completed);
          show(result.message);
        } else {
          markCompleted(action);
          show(result);
        }
      }
    } catch (error) {
      if (ticket === generation) showFailure(error);
    } finally {
      writing = false;
    }
  }
  async function begin(button,action) {
    if (drawer.hidden || !panel.hidden) return;
    invokingButton = button;
    if (writing) {
      show('上一项操作正在提交，请稍候。');
      return;
    }
    currentAction = action;
    const ticket = ++generation;
    show('正在读取互动状态…');
    try {
      const state = await api.prepare(action);
      if (ticket !== generation) return;
      if (action === 'triple') markTriple(state.completed);
      else markCompleted(action,state.active);
      if (state.done) {
        show(state.message);
        return;
      }
      if (action === 'like' || action === 'triple') {
        await submit(action,null,ticket);
        return;
      }
      show(state.message);
      for (const folder of state.choices ?? []) {
        const label = document.createElement('label');
        const option = document.createElement('input');
        option.type = 'radio';
        option.name = 'pawn-favorite-folder';
        option.value = String(folder.id);
        option.checked = choices.childElementCount === 0;
        label.append(option,document.createTextNode(folder.title));
        choices.append(label);
      }
      pendingAction = action;
      confirm.textContent = action === 'coin' ? '投 1 枚' : '加入收藏夹';
      confirm.hidden = false;
      cancel.textContent = '取消';
    } catch (error) {
      if (ticket === generation) showFailure(error);
    }
  }
  drawer.addEventListener('pointerenter',event=>{
    if (event.pointerType !== 'touch' && panel.hidden) expand(true);
  });
  drawer.addEventListener('pointerleave',()=>{
    if (!drawer.contains(root.activeElement) || !root.activeElement.matches(':focus-visible')) expand(false);
  });
  drawer.addEventListener('focusout',event=>{
    if (!drawer.contains(event.relatedTarget) && !drawer.matches(':hover')) expand(false);
  });
  handle.onclick = ()=>{
    if (!panel.hidden) return;
    expand(true);
    actions.querySelector('button').focus({preventScroll:true});
  };
  actions.addEventListener('click',event=>{
    const button = event.target.closest('[data-social]');
    if (!event.isTrusted || !button) return;
    const action = button === like ? gesture.takeClick(event) : button.dataset.social;
    if (action) void begin(button,action);
  });
  like.addEventListener('keydown',event=>{
    if (!event.isTrusted || event.key !== 'Enter' || !event.shiftKey) return;
    event.preventDefault();
    if (!event.repeat) void begin(like,'triple');
  });
  confirm.onclick = event=>{
    if (!event.isTrusted || !pendingAction || writing || panel.hidden) return;
    if (pendingAction === 'login') {
      login();
      return;
    }
    const folder = choices.querySelector('input:checked')?.value;
    if (pendingAction === 'favorite' && !folder) return;
    void submit(pendingAction,folder,generation);
  };
  cancel.onclick = ()=>dismiss(true);
  for (const element of [drawer,panel]) {
    for (const type of ['pointerdown','pointerup','mousedown','mouseup','click','dblclick','wheel','keyup']) {
      element.addEventListener(type,event=>event.stopPropagation());
    }
    element.addEventListener('keydown',event=>{
      event.stopPropagation();
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!panel.hidden) dismiss();
      handle.focus({preventScroll:true});
      expand(false);
    });
  }
  window.addEventListener('pagehide',()=>sync(false));
  expand(false);
  return sync;
}
