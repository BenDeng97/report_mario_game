// ============================================================
// main.js — 主程式（A 撰寫，最後整合）
//  1. 輸入處理（鍵盤）
//  2. 遊戲主迴圈（requestAnimationFrame，dt clamp）
//  3. 攝影機水平跟隨（含地圖邊界夾制）
//  4. A/B 碰撞偵測：每幀檢查玩家與 B 的實體 getBounds() 是否重疊，
//     重疊直接觸發 B 的 onCollide(player)（雙方不看對方程式碼）
//  5. 掉出地圖底部 → 重生
// ============================================================

// ---- B 組實體註冊表 ----
// B 的怪物/機關物件只要實作：
//   getBounds() → { x, y, width, height }
//   onCollide(player)  // 被玩家碰撞箱重疊時由主迴圈呼叫
// 然後 push 進這個陣列即可，例如：
//   gameEntities.push(new Goomba(x, y));
const gameEntities = [];

// ---- 初始化 ----
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const level = new Level(TEST_LEVEL);
const player = new Player(SPAWN_TILE.x, SPAWN_TILE.y);

// ---- 輸入 ----
const input = {
  left: false,
  right: false,
  jumpHeld: false,
  jumpPressed: false, // 邊沿事件：本幀剛按下，處理完後清除
};

const KEY_MAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  Space: 'jump', KeyZ: 'jump', ArrowUp: 'jump',
};

window.addEventListener('keydown', (e) => {
  const action = KEY_MAP[e.code];
  if (!action) return;
  e.preventDefault();
  if (action === 'jump') {
    if (!input.jumpHeld) input.jumpPressed = true; // 剛按下才算邊沿
    input.jumpHeld = true;
  } else {
    input[action] = true;
  }
});

window.addEventListener('keyup', (e) => {
  const action = KEY_MAP[e.code];
  if (!action) return;
  if (action === 'jump') input.jumpHeld = false;
  else input[action] = false;
});

// ---- 工具 ----
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/** 標準矩形重疊偵測（A/B 約定的矩形接口） */
function rectsOverlap(a, b) {
  return a.x < b.x + b.width &&
         a.x + a.width > b.x &&
         a.y < b.y + b.height &&
         a.y + a.height > b.y;
}

// ---- 攝影機 ----
let camX = 0;

function updateCamera() {
  const target = player.x + CFG.PLAYER_W / 2 - CFG.CANVAS_W / 2;
  camX = clamp(target, 0, Math.max(0, level.pixelW - CFG.CANVAS_W));
}

// ---- 掉出地圖底部 → 重生 ----
function checkRespawn() {
  if (player.y > level.pixelH + CFG.RESPAWN_MARGIN) {
    player.x = SPAWN_TILE.x * CFG.TILE + (CFG.TILE - CFG.PLAYER_W) / 2;
    player.y = SPAWN_TILE.y * CFG.TILE + (CFG.TILE - CFG.PLAYER_H);
    player.vx = 0;
    player.vy = 0;
    player.jumping = false;
    player.grounded = false;
  }
}

// ---- A/B 碰撞偵測：每幀檢查玩家 vs B 的所有實體 ----
function checkEntityCollisions() {
  const pb = player.getBounds();
  for (const ent of gameEntities) {
    if (rectsOverlap(pb, ent.getBounds())) {
      ent.onCollide(player); // 重疊直接觸發 B 的回呼，A 不看 B 的程式碼
    }
  }
}

// ---- 主迴圈 ----
const MAX_DT = 1 / 30; // dt clamp：避免分頁切走後的大幀造成穿透
let lastTime = performance.now();

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, MAX_DT);
  lastTime = now;

  // 更新
  player.update(dt, input, level);
  input.jumpPressed = false; // 邊沿事件處理完畢，清除
  checkEntityCollisions();
  checkRespawn();
  updateCamera();

  // 渲染
  ctx.clearRect(0, 0, CFG.CANVAS_W, CFG.CANVAS_H);
  level.render(ctx, camX);
  player.render(ctx, camX);

  // HUD：狀態除錯資訊（開發用，上線可移除）
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(6, 6, 210, 22);
  ctx.fillStyle = '#fff';
  ctx.font = '12px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `state:${player.state} vx:${player.vx.toFixed(0)} vy:${player.vy.toFixed(0)}`,
    12, 17
  );

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
