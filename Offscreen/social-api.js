// 账号和互动状态由 B 站持有。打开菜单仅读取状态，一次确认只允许提交一次。
function createMonitorSocialApi(bvid) {
  const prepared = new Map();
  const confirmedCoins = new Set();
  const uncertainCoins = new Set();
  const submittedTriples = new Set();
  let submitting = false;

  function loginRequired() {
    const error = new Error('请先登录哔哩哔哩，再回来操作。');
    error.code = 'LOGIN_REQUIRED';
    return error;
  }

  async function request(path, fields, write = false) {
    const url = new URL(path, 'https://api.bilibili.com');
    const options = {credentials:'include', redirect:'error', cache:'no-store'};
    if (write) {
      const csrf = document.cookie.match(/(?:^|;\s*)bili_jct=([^;]+)/)?.[1];
      if (!csrf) {
        throw loginRequired();
      }
      options.method = 'POST';
      options.body = new URLSearchParams({...fields, csrf});
    } else {
      url.search = new URLSearchParams(fields).toString();
    }

    const controller = new AbortController();
    options.signal = controller.signal;
    const timeout = setTimeout(() => controller.abort(), 12000);
    let result;
    try {
      const response = await fetch(url, options);
      if (!response.ok) {
        throw new Error();
      }
      result = await response.json();
      if (!Number.isInteger(result?.code)) {
        throw new Error();
      }
    } catch {
      const error = new Error(write ? '提交结果尚未确认，请重新打开菜单核对。' : '暂时无法读取哔哩哔哩，请稍后再试。');
      error.uncertain = write;
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    if (result.code === -101 || result.code === -111) {
      throw loginRequired();
    }
    if (result.code !== 0) {
      const reason = typeof result.message === 'string' && /[\u4e00-\u9fff]/.test(result.message)
        ? result.message.slice(0, 100)
        : '请稍后再试';
      throw new Error('哔哩哔哩返回（' + result.code + '）' + reason);
    }
    return result.data;
  }

  function positiveId(id) {
    return (typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
      || (typeof id === 'string' && /^[1-9]\d*$/.test(id));
  }

  async function readState(action) {
    if (!['like', 'coin', 'favorite', 'triple'].includes(action) || !/^BV[0-9A-Za-z]{10}$/.test(bvid)) {
      throw new Error('无法识别当前视频或操作。');
    }
    const account = await request('/x/web-interface/nav', {});
    if (account?.isLogin !== true || !positiveId(account.mid)) {
      throw loginRequired();
    }
    const mid = String(account.mid);
    if (action === 'favorite') {
      const video = await request('/x/web-interface/view', {bvid});
      if (!positiveId(video?.aid)) {
        throw new Error('未能识别稿件，请重新打开视频。');
      }
      const folders = await request('/x/v3/fav/folder/created/list-all', {up_mid:mid, type:2, rid:video.aid});
      if (folders?.count === 0 || Array.isArray(folders?.list) && folders.list.length === 0) {
        throw new Error('还没有可用的收藏夹，请先在哔哩哔哩创建收藏夹。');
      }
      if (!Array.isArray(folders?.list) || folders.list.some(folder =>
        !positiveId(folder?.id) || typeof folder.title !== 'string' || ![0, 1].includes(folder.fav_state))) {
        throw new Error('未能确认收藏夹状态，请稍后重试。');
      }
      return {mid, aid:video.aid, folders:folders.list};
    }
    const relation = await request('/x/web-interface/archive/relation', {bvid});
    if (action === 'like') {
      if (![true, false, 0, 1].includes(relation?.like)) {
        throw new Error('未能确认点赞状态，请稍后重试。');
      }
      return {mid, done:Boolean(relation.like)};
    }
    if (!Number.isInteger(relation?.coin) || relation.coin < 0) {
      throw new Error('未能确认投币状态，请稍后重试。');
    }
    const done = relation.coin > 0 || confirmedCoins.has(mid);
    if (action === 'triple') {
      const flags = [true, false, 0, 1];
      if (!flags.includes(relation.like) || !flags.includes(relation.favorite)) {
        throw new Error('未能确认三连状态，请稍后重试。');
      }
      const completed = {like:Boolean(relation.like), coin:done, favorite:Boolean(relation.favorite)};
      return {mid, completed, done:Object.values(completed).every(Boolean)};
    }
    if (!done && uncertainCoins.has(mid)) {
      throw new Error('上次投币结果尚未确认，请到哔哩哔哩核对硬币记录。');
    }
    return {mid, done};
  }

  function describe(action, state) {
    if (action === 'triple') {
      if (!state.done && uncertainCoins.has(state.mid)) {
        throw new Error('上次投币结果尚未确认，请到哔哩哔哩核对硬币记录。');
      }
      if (!state.done && submittedTriples.has(state.mid)) {
        throw new Error('本视频已提交过三连，剩余项目可使用单项按钮。');
      }
      const message = state.done ? '这个视频已经三连了。' : '一键三连将按哔哩哔哩规则最多使用 2 枚硬币。';
      return {active:state.done, done:state.done, completed:state.completed, message};
    }
    if (action === 'like') {
      return {active:state.done, done:state.done, message:state.done ? '已经点过赞了。' : '给这个视频点赞？'};
    }
    if (action === 'coin') {
      return {active:state.done, done:state.done, message:state.done ? '已经为这个视频投过币了。' : '花费 1 枚硬币支持这个视频？'};
    }
    const existing = state.folders.filter(folder => folder.fav_state === 1);
    const choices = state.folders.filter(folder => folder.fav_state === 0)
      .map(folder => ({id:String(folder.id), title:folder.title}));
    let message = '';
    if (existing.length === 1) {
      message = '已收藏在「' + existing[0].title + '」。';
    } else if (existing.length > 1) {
      message = '已收藏在「' + existing[0].title + '」等 ' + existing.length + ' 个收藏夹。';
    }
    if (choices.length > 0) {
      message += '请选择要加入的收藏夹。';
    }
    return {active:existing.length > 0, done:choices.length === 0, message, choices};
  }

  async function prepare(action) {
    const intent = {};
    prepared.set(action, intent);
    try {
      const state = await readState(action);
      if (prepared.get(action) !== intent) {
        throw new Error('本次选择已关闭。');
      }
      const preview = describe(action, state);
      if (preview.done) {
        prepared.delete(action);
      } else {
        intent.mid = state.mid;
        intent.choices = preview.choices;
      }
      return preview;
    } catch (error) {
      if (prepared.get(action) === intent) {
        prepared.delete(action);
      }
      throw error;
    }
  }

  function discard(action) {
    prepared.delete(action);
  }

  async function submitTriple(state) {
    // 三连的投币数由站点决定，绝不能再调用单项接口来补做或重试。
    const preview = describe('triple', state);
    if (preview.done) {
      return {message:preview.message, completed:preview.completed};
    }
    let receipt;
    try {
      receipt = await request('/x/web-interface/archive/like/triple', {bvid}, true);
    } catch (error) {
      if (!error.uncertain) {
        throw error;
      }
    }
    submittedTriples.add(state.mid);

    const completed = {...state.completed};
    const unresolved = [];
    for (const [action, field] of [['like', 'like'], ['coin', 'coin'], ['favorite', 'fav']]) {
      if (receipt?.[field] === true) {
        completed[action] = true;
      } else if (typeof receipt?.[field] !== 'boolean') {
        unresolved.push(action);
      }
    }
    if (unresolved.length > 0) {
      // 回包丢失时只查询站点状态；无法确定的投币本次会话内不再提交。
      if (unresolved.includes('coin') && !completed.coin) {
        uncertainCoins.add(state.mid);
      }
      try {
        const live = await readState('triple');
        if (live.mid === state.mid) {
          for (const action of unresolved) {
            completed[action] ||= live.completed[action];
          }
        }
      } catch { /* 保留已确认的回执，提示玩家查看站点记录。 */ }
    }
    if (completed.coin) {
      confirmedCoins.add(state.mid);
    }
    const labels = {like:'点赞', coin:'投币', favorite:'收藏'};
    const pending = Object.keys(labels).filter(action => !completed[action]);
    let message;
    if (pending.length === 0) {
      message = '三连已完成。';
    } else {
      message = pending.map(action => labels[action] + (unresolved.includes(action) ? '结果待核对' : '未完成')).join('、') + '。';
      const finished = Object.keys(labels).filter(action => completed[action]).map(action => labels[action]);
      if (finished.length > 0) {
        message = '已完成' + finished.join('、') + '。' + message;
      }
    }
    if (receipt?.fav === true && !state.completed.favorite) {
      try {
        const live = await readState('favorite');
        const selected = live.folders.filter(folder => folder.fav_state === 1);
        if (live.mid === state.mid && selected.length > 0) {
          message += '已收藏在「' + selected[0].title + '」' + (selected.length > 1 ? '等 ' + selected.length + ' 个收藏夹。' : '。');
        }
      } catch { /* 收藏成功后，收藏夹名称可在单项菜单中再次查询。 */ }
    }
    return {message, completed};
  }

  async function submit(action, selection) {
    if (submitting) {
      throw new Error('正在提交，请稍候。');
    }
    const intent = prepared.get(action);
    prepared.delete(action);
    if (!intent?.mid) {
      throw new Error('请重新选择要进行的互动。');
    }
    submitting = true;
    try {
      const state = await readState(action);
      if (state.mid !== intent.mid) {
        throw new Error('登录账号已变更，请重新选择。');
      }
      if (action === 'triple') {
        return await submitTriple(state);
      }
      if (state.done) {
        return describe(action, state).message;
      }
      if (action === 'favorite') {
        const id = String(selection);
        const folder = state.folders.find(item => String(item.id) === id);
        if (!folder || !intent.choices.some(choice => choice.id === id)) {
          throw new Error('请重新选择收藏夹。');
        }
        if (folder.fav_state === 0) {
          await request('/x/v3/fav/resource/deal', {rid:state.aid, type:2, add_media_ids:id}, true);
        }
        return '已收藏到「' + folder.title + '」。';
      }
      if (action === 'like') {
        await request('/x/web-interface/archive/like', {bvid, like:1}, true);
        return '已点赞。';
      }
      try {
        await request('/x/web-interface/coin/add', {bvid, multiply:1, select_like:0}, true);
      } catch (error) {
        if (error.uncertain) {
          uncertainCoins.add(state.mid);
        }
        throw error;
      }
      confirmedCoins.add(state.mid);
      return '已投 1 枚硬币。';
    } finally {
      submitting = false;
    }
  }
  return {prepare, submit, discard};
}
