import assert from 'node:assert/strict';

// 与 MonitorWallPlacement.DefaultLayout 使用同一块墙。以左上角为原点，单位是 4K 截图像素。
const wall = {x: 2588, y: 0, width: 456, height: 266};
const reference = {width: 3840, height: 2160};

function validSize(rect) {
  return Number.isFinite(rect.width) && rect.width > 0 &&
    Number.isFinite(rect.height) && rect.height > 0;
}

/**
 * frame 是包含物理按键的完整机壳尺寸，screen 是玻璃相对机壳左上角的矩形。
 * 返回的 frame 和 screen 都从当前视口左上角量起。逻辑玻璃尺寸仍可用于浏览器排版。
 */
export function fitMonitorOnWall({frame, screen, viewport = reference}) {
  if (!validSize(frame) || !validSize(screen) || !validSize(viewport)) {
    throw new RangeError('机壳、玻璃和视口尺寸必须是正数');
  }
  if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y) ||
      screen.x < 0 || screen.y < 0 || screen.x + screen.width > frame.width + 0.01 ||
      screen.y + screen.height > frame.height + 0.01) {
    throw new RangeError('玻璃必须完全位于机壳内');
  }
  const viewportScale = Math.min(viewport.width / reference.width, viewport.height / reference.height);
  const scale = viewportScale * Math.min(1, wall.width / frame.width, wall.height / frame.height);
  const pivot = {
    x: (viewport.width - reference.width * viewportScale) / 2 + (wall.x + wall.width / 2) * viewportScale,
    y: (viewport.height - reference.height * viewportScale) / 2 + (wall.y + wall.height / 2) * viewportScale,
  };
  const placedFrame = {
    x: pivot.x - frame.width * scale / 2,
    y: pivot.y - frame.height * scale / 2,
    width: frame.width * scale,
    height: frame.height * scale,
  };
  const placedScreen = {
    x: placedFrame.x + screen.x * scale,
    y: placedFrame.y + screen.y * scale,
    width: screen.width * scale,
    height: screen.height * scale,
  };
  return {pivot, frame: placedFrame, screen: placedScreen, scale};
}

if (import.meta.main) {
  const landscape = {
    frame: {width: 456, height: 266},
    screen: {x: 26, y: 18, width: 400, height: 225},
  };
  const portrait = {
    frame: {width: 266, height: 456},
    screen: {x: 18, y: 26, width: 225, height: 400},
  };
  const horizontal = fitMonitorOnWall(landscape);
  const vertical = fitMonitorOnWall(portrait);
  assert.deepEqual(horizontal.frame, wall);
  assert.deepEqual(horizontal.screen, {x: 2614, y: 18, width: 400, height: 225});
  assert.deepEqual(vertical.pivot, horizontal.pivot);
  assert.equal(vertical.frame.height, wall.height);
  assert.equal(vertical.screen.width / vertical.screen.height, 9 / 16);
  const ultrawide = fitMonitorOnWall({...portrait, viewport: {width: 5120, height: 2160}});
  assert.equal(ultrawide.frame.x, vertical.frame.x + 640);
  assert.equal(ultrawide.screen.y, vertical.screen.y);
  console.log(JSON.stringify({landscape: horizontal, portrait: vertical}, null, 2));
}
