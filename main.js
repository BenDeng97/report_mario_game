// ============================================================
// main.js — 銜接層（A 負責）
//  職責只有三件事：
//    1. 實例化四個模組（levels → player → entities → ui）
//    2. 每幀照順序呼叫 update(dt)，再照順序呼叫 draw(ctx)
//    3. 重疊偵測：player.getBounds() 與各 entity.getBounds() 相交時
//       呼叫 entity.onCollide(player)（雙方不看對方程式碼）
//  另外：鍵盤輸入、攝影機跟隨、掉出地圖重生、除錯 HUD。
//  B／C／D 不用改這裡，只要遵守標準介面即可。
// ============================================================

// ---- 初始化 ----
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = CANVAS_W;
canvas.height = CANVAS_H;

// ---- 鍵盤輸入（唯一讀 KeyboardState 的地方，注入給 player）----
const input = { left: false, right: false, jumpHeld: false, jumpPressed: false };

window.addEventListener('keydown', (e) => {
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': input.left = true; break;
    case 'ArrowRight': case 'KeyD': input.right = true; break;
    case 'Space': case 'ArrowUp': case 'KeyW':
      if (!input.jumpHeld) input.jumpPressed = true; // 只在「按下瞬間」記一次
      input.jumpHeld = true;
      e.preventDefault();
      break;
  }
});

window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': input.left = false; break;
    case 'ArrowRight': case 'KeyD': input.right = false; break;
    case 'Space': case 'ArrowUp': case 'KeyW': input.jumpHeld = false; break;
  }
});

// ---- 實例化四模組（建立順序即依賴順序）----
const level = new Level(TEST_LEVEL);
const player = new Player(SPAWN_TILE.x, SPAWN_TILE.y, level, input);
const entities = new Entities(level);
const ui = new UI(player);

const MODULES = [level, player, entities, ui]; // 依序 update → 依序 draw

// ---- 掉落重生 ----
function respawnPlayer() {
  player.x = SPAWN_TILE.x * TILE + (TILE - player.width) / 2;
  player.y = SPAWN_TILE.y * TILE + (TILE - player.height);
  player.vx = 0;
  player.vy = 0;
  player.hurt(0); // 觸發無敵閃爍，避免一重生就連續扣血
  player.invincible = 1.0; // 重生後短無敵
}

// ---- 重疊偵測（AABB）→ 觸發 onCollide(player) ----
function overlaps(a, b) {
  return a.x < b.x + b.width &&
         a.x + a.width > b.x &&
         a.y < b.y + b.height &&
         a.y + a.height > b.y;
}

function checkCollisions() {
  const pb = player.getBounds();
  for (const ent of entities.list) {
    const eb = ent.getBounds();
    if (typeof ent.onCollide === 'function' && overlaps(pb, eb)) {
      ent.onCollide(player);
    }
  }
}

// ---- 主迴圈 ----
let lastTime = performance.now();
let showDebug = true;

function loop(now) {
  let dt = (now - lastTime) / 1000;
  lastTime = now;
  dt = Math.min(dt, 1 / 30); // clamp：避免分頁切回來時大 step 穿地

  // 1. 依序更新
  for (const mod of MODULES) mod.update(dt);

  // 2. 碰撞偵測（在更新之後、繪製之前）
  checkCollisions();

  // 3. 掉出地圖底部 → 重生
  if (player.y > level.pixelH + RESPAWN_MARGIN) respawnPlayer();

  // 4. 攝影機：水平跟隨玩家（夾在主線地圖範圍內）
  camera.x = player.x + player.width / 2 - CANVAS_W / 2;
  camera.x = Math.max(0, Math.min(camera.x, level.pixelW - CANVAS_W));

  // 5. 依序繪製
  ctx.fillStyle = '#5c94fc'; // 天空底
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  for (const mod of MODULES) mod.draw(ctx);

  // 6. 除錯 HUD（F3 開關；用 F3 避免跟遊戲鍵衝突）
  if (showDebug) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(CANVAS_W - 210, CANVAS_H - 74, 200, 64);
    ctx.fillStyle = '#0f0';
    ctx.font = '12px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`state: ${player.state}`, CANVAS_W - 200, CANVAS_H - 66);
    ctx.fillText(`pos: ${player.x.toFixed(0)}, ${player.y.toFixed(0)}`, CANVAS_W - 200, CANVAS_H - 50);
    ctx.fillText(`vel: ${player.vx.toFixed(0)}, ${player.vy.toFixed(0)}`, CANVAS_W - 200, CANVAS_H - 34);
    ctx.fillText(`entities: ${entities.list.length}`, CANVAS_W - 200, CANVAS_H - 18);
  }

  input.jumpPressed = false; // 清除「按下瞬間」暫存，每幀一次
  requestAnimationFrame(loop);
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'F3') { showDebug = !showDebug; e.preventDefault(); }
});

requestAnimationFrame(loop);