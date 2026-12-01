// 位置以墙面宽高的比例保存。旋转或改变窗口尺寸时，按当前可见区域重新限位。
function installMonitorPlacement(root,readPlacement,commitPlacement) {
  const wall = root.querySelector('.wall');
  const housing = root.querySelector('.case');
  const drawerSlot = root.querySelector('.drawer-slot');
  const moveGrip = root.querySelector('#moveGrip');
  const resizeGrip = root.querySelector('#resizeGrip');
  // 游戏在画布上拖拽和缩放整台显示器，浏览器内的逻辑像素保持固定。
  if (document.documentElement.hasAttribute('data-pawn-game')) {
    for (const handle of [moveGrip, resizeGrip]) {
      handle.disabled = true;
    }
    return () => {};
  }
  const defaultPlacement = {x:0.5,y:0.5,scale:1};
  const clamp = (value,min,max)=>Math.min(max,Math.max(min,value));
  let gesture = null;

  function paint(request) {
    const width = wall.clientWidth;
    const height = wall.clientHeight;
    if (!width || !height) return request;
    const rail = drawerSlot.offsetWidth;
    const maxScale = Math.min(width/(housing.offsetWidth+rail),height/housing.offsetHeight);
    const scale = clamp(request.scale,Math.min(0.55,maxScale),maxScale);
    const halfWidth = housing.offsetWidth*scale/2;
    const halfHeight = housing.offsetHeight*scale/2;
    const centerX = clamp(width*request.x,halfWidth+rail*scale,width-halfWidth);
    const centerY = clamp(height*request.y,halfHeight,height-halfHeight);
    housing.style.left = centerX+'px';
    housing.style.top = centerY+'px';
    housing.style.setProperty('--scale',String(scale));
    return {x:centerX/width,y:centerY/height,scale};
  }

  function refresh() {
    if (gesture) {
      const {handle,id} = gesture;
      gesture = null;
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    }
    paint(readPlacement() ?? defaultPlacement);
  }

  function layoutAfterDrag(start,handle,dx,dy) {
    const width = wall.clientWidth;
    const height = wall.clientHeight;
    if (handle === moveGrip) {
      return paint({x:start.x+dx/width,y:start.y+dy/height,scale:start.scale});
    }
    const baseWidth = housing.offsetWidth;
    const baseHeight = housing.offsetHeight;
    const left = width*start.x-baseWidth*start.scale/2;
    const top = height*start.y-baseHeight*start.scale/2;
    // 把指针位移投影到机壳对角线上，固定左上角，横屏和竖屏走同一条路径。
    const delta = (dx*baseWidth+dy*baseHeight)/(baseWidth**2+baseHeight**2);
    const maxScale = Math.min((width-left)/baseWidth,(height-top)/baseHeight);
    const scale = clamp(start.scale+delta,Math.min(0.55,maxScale),maxScale);
    return paint({x:(left+baseWidth*scale/2)/width,y:(top+baseHeight*scale/2)/height,scale});
  }

  for (const handle of [moveGrip,resizeGrip]) {
    handle.addEventListener('pointerdown',event=>{
      if (gesture || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const start = paint(readPlacement() ?? defaultPlacement);
      gesture = {handle,id:event.pointerId,x:event.clientX,y:event.clientY,start};
      handle.setPointerCapture(event.pointerId);
    });
    function update(event,commit) {
      if (gesture?.id !== event.pointerId || gesture.handle !== handle) return;
      event.stopPropagation();
      const dx = event.clientX-gesture.x;
      const dy = event.clientY-gesture.y;
      const position = layoutAfterDrag(gesture.start,handle,dx,dy);
      if (commit) {
        gesture = null;
        if (dx || dy) commitPlacement(position);
        handle.releasePointerCapture(event.pointerId);
      }
    }
    handle.addEventListener('pointermove',event=>update(event,false));
    handle.addEventListener('pointerup',event=>update(event,true));
    for (const name of ['pointercancel','lostpointercapture']) {
      handle.addEventListener(name,event=>{
        if (gesture?.id === event.pointerId && gesture.handle === handle) refresh();
      });
    }
    for (const name of ['click','dblclick','mousedown','mouseup']) {
      handle.addEventListener(name,event=>event.stopPropagation());
    }
    handle.addEventListener('keydown',event=>{
      if (gesture || !['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 16 : 4;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      commitPlacement(layoutAfterDrag(paint(readPlacement() ?? defaultPlacement),handle,dx,dy));
    });
  }
  root.querySelector('#resetPlacement').onclick = ()=>{
    commitPlacement(null);
    refresh();
  };
  window.addEventListener('resize',refresh);
  window.addEventListener('blur',()=>{ if (gesture) refresh(); });
  return refresh;
}
