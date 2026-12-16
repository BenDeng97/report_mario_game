// ============================================================
// main.js — 整合層（ES module）
//  把 A（player）＋B（entityManager）＋C（loader）＋D（hud/menus/audio）
//  接成一個完整可玩的遊戲。
//
//  全域依賴（由 index.html 的 classic scripts 先行載入）：
//    shared.js → TILE / CANVAS_W / CANVAS_H / camera
//    core/events.js → Events    core/state.js → State
//    loader.js → LevelLoader    player.js → Player
//    hud.js / menus.js / audio.js → HUD / Menus / AudioManager
//
//  frameEvents 套用順序與 entities/sandbox.html 完全一致：
//    damage → bounceVy → healed → coinsGained → soundEvents → hitStop → knockback(最後)
// ============================================================
import { EntityManager } from './entities/entityManager.js';

// ---- 畫布 ----
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = CANVAS_W;
canvas.height = CANVAS_H;

// ---- 遊戲狀態 ----
// scene: 'title' | 'playing' | 'paused' | 'clear' | 'gameover'
let scene = 'title';
let loader = null;      // LevelLoader
let level = null;       // 目前 LevelMap
let manager = null;     // EntityManager
let player = null;      // Player 實例
let grid = null;        // spawnFromMap 用的關卡副本（level_03 會改 boss 格）
let hitStop = 0;        // 打擊凍結計數（>0 時跳過更新）
let deadT = 0;          // 死亡倒數（秒）
let gunCd = 0;          // 開槍冷卻（秒）
let prevAttackBox = false; // 上一幀是否有攻擊方塊（揮砍音效觸邊緣用）
let cloudDrift = 0;     // 雲朵漂移累計秒數
let debug = false;      // F3 除錯資訊
let audioReady = false; // 使用者互動後才能發聲

// ---- 輸入（以引用傳入 Player，每幀改寫欄位）----
const input = {
  left: false, right: false, up: false, down: false,
  jumpHeld: false, jumpPressed: false, attackPressed: false,
  shootPressed: false,
};

function clearInput() {
  input.left = input.right = input.up = input.down = false;
  input.jumpHeld = input.jumpPressed = input.attackPressed = false;
  input.shootPressed = false;
}

// ---- B 的音效事件名 → D 的 SFX 名對映（未知名稱 playSFX 會自動跳過）----
const SFX_MAP = {
  'enemy-defeat': 'stomp', 'enemy-hit': 'bump', 'explosion': 'fireball',
  'boss-defeat': 'bossdown',
  'guard-block': 'bump', 'guard-stagger': 'bump',
  'guard-charge': 'bump', 'guard-crash': 'bump',
  'wonder-seed': 'powerup', 'orb': 'coin', 'block-open': 'bump',
  'mushroom-bounce': 'powerup',
  // memberB 怪物音效（第二批）
  'spit': 'spit', 'ambush-drop': 'ambushDrop', 'ambush-land': 'ambushLand',
  'soul-summon': 'soulSummon', 'spring-boing': 'springBoing',
};

// ---- 鍵盤（遊戲輸入用 e.code；Menus 用自己的 e.key 處理）----
window.addEventListener('keydown', (e) => {
  if (!audioReady) { audioReady = true; AudioManager.resume(); }
  if (e.code === 'F3') { debug = !debug; e.preventDefault(); return; }
  if (e.code === 'Escape') {
    if (scene === 'playing') { scene = 'paused'; Events.emit('PAUSE', { paused: true }); }
    else if (scene === 'paused') { scene = 'playing'; Events.emit('PAUSE', { paused: false }); }
    else if (!Menus.isVisible()) {
      // Menus 自帶的 Escape 只會 hide()；若場景仍需要選單就把他叫回來
      if (scene === 'title') showStartMenu();
      else if (scene === 'gameover') Menus.show('gameover', { score: State.score, onRetry: () => retryRun(), onMenu: () => goTitle() });
      else if (scene === 'clear') Menus.show('levelclear', { world: State.world, stage: State.stage, score: State.score, onNext: () => nextLevel(), onMenu: () => goTitle() });
    }
    return;
  }
  if (Menus.isVisible()) { clearInput(); return; } // 選單開啟時抑制遊戲輸入
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': input.left = true; break;
    case 'ArrowRight': case 'KeyD': input.right = true; break;
    case 'ArrowDown': case 'KeyS': input.down = true; break;
    case 'Space': case 'KeyZ': case 'ArrowUp': case 'KeyW':
      if (!input.jumpHeld) input.jumpPressed = true; // 只在「按下瞬間」記一次
      input.jumpHeld = true;
      if (e.code === 'ArrowUp' || e.code === 'KeyW') input.up = true; // ↑ 同時是上揮方向
      e.preventDefault();
      break;
    case 'KeyJ': case 'KeyX': input.attackPressed = true; break;
    case 'KeyK': input.shootPressed = true; break; // 開槍（需撿到槍）
    case 'KeyH': if (manager) manager.debugHitboxes = !manager.debugHitboxes; break;
    case 'KeyL': if (manager) manager.triggerWonder(15); break; // 除錯：奇蹟時間
  }
});

window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': input.left = false; break;
    case 'ArrowRight': case 'KeyD': input.right = false; break;
    case 'ArrowDown': case 'KeyS': input.down = false; break;
    case 'Space': case 'KeyZ': case 'ArrowUp': case 'KeyW':
      input.jumpHeld = false;
      if (e.code === 'ArrowUp' || e.code === 'KeyW') input.up = false;
      break;
  }
});
window.addEventListener('blur', clearInput);
window.addEventListener('pointerdown', () => {
  if (!audioReady) { audioReady = true; AudioManager.resume(); }
});

// ============================================================
// 關卡建構
// ============================================================
function setupLevel() {
  level = loader.level;

  // 地格副本：level_03 的 boss 格（預設代號 3）→ 改成 13（ShieldGuard）
  grid = level.rows.map((r) => r.slice());
  const boss = level.meta && level.meta.boss;
  if (boss && grid[boss.tileY] && grid[boss.tileY][boss.tileX] != null) {
    grid[boss.tileY][boss.tileX] = 13;
  }

  manager = new EntityManager();
  manager.spawnFromMap(grid, TILE);

  // 頭頂血條用世界座標 → 包一層攝影機 translate；精英條維持螢幕座標
  const origOverhead = Object.getPrototypeOf(manager)._drawOverheadUI;
  manager._drawOverheadUI = function (c, e) {
    c.save();
    c.translate(-camera.x, 0);
    origOverhead.call(this, c, e);
    c.restore();
  };

  // isSolid 補丁：原地格判定（代號 1）＋實體固體矩形（像素相交測試）
  if (!level.__solidPatched) {
    const orig = level.isSolid.bind(level);
    level.isSolid = (tx, ty) => {
      if (orig(tx, ty)) return true;
      const px = tx * TILE, py = ty * TILE;
      for (const b of manager.getSolidBounds()) {
        if (px < b.x + b.w && px + TILE > b.x && py < b.y + b.h && py + TILE > b.y) return true;
      }
      return false;
    };
    level.__solidPatched = true;
  }

  const sp = level.spawn;
  player = new Player(sp.x, sp.y, level, input);
  State.health = player.hp;
  State.time = 400;
  if (typeof HUD !== 'undefined') HUD.setTime(400);
  State.world = 1;
  State.stage = loader.index + 1;
  camera.x = 0;
  hitStop = 0;
  deadT = 0;
  gunCd = 0;
}

function playLevelBGM() {
  const theme = level.meta && level.meta.theme;
  AudioManager.playBGM(theme === 'castle' ? 'underground' : 'overworld');
}

// ============================================================
// 流程控制
// ============================================================
async function loadLevel(index) {
  await loader.load(index);
  setupLevel();
}

function startRun() {
  State.score = 0; State.coins = 0; State.lives = 3; State.health = 3;
  loadLevel(0);
  scene = 'playing';
  HUD.show(); HUD.refresh();
  AudioManager.resume();
  playLevelBGM();
}

async function nextLevel() {
  if (!loader.hasNext) { goTitle(); return; }
  await loadLevel(loader.index + 1);
  scene = 'playing';
  HUD.refresh();
  playLevelBGM();
}

function restartLevel() {
  loadLevel(loader.index);
  scene = 'playing';
  HUD.refresh();
  playLevelBGM();
}

function retryRun() {
  State.lives = 3; State.health = 3;
  loadLevel(loader.index);
  scene = 'playing';
  HUD.show(); HUD.refresh();
  playLevelBGM();
}

function goTitle() {
  scene = 'title';
  AudioManager.stopBGM();
  HUD.hide();
  showStartMenu();
}

// 標題選單：callbacks 必須經 show() 第二參數傳入（menus.js 以 handlers[name] 取用）
function showStartMenu() {
  Menus.show('start', {
    onStart: () => startRun(),
    onLevels: () => Menus.show('levels', {
      levels: [1, 2, 3], unlocked: [1, 2, 3],
      onPick: (lv) => pickLevel(lv),
      onBack: () => showStartMenu(),
    }),
    onSettings: () => Menus.show('settings', { onBack: () => showStartMenu() }),
  });
}

function pickLevel(lv) {
  const idx = Math.max(0, Math.min(lv - 1, loader.manifest.length - 1));
  loadLevel(idx).then(() => {
    scene = 'playing';
    HUD.show(); HUD.refresh();
    playLevelBGM();
  });
}

// ---- 選單回呼 ----
function pauseMenuHandlers() {
  return {
    onResume: () => { scene = 'playing'; Events.emit('PAUSE', { paused: false }); },
    onRestart: () => restartLevel(),
    onSettings: () => Menus.show('settings', { onBack: () => Menus.show('pause', pauseMenuHandlers()) }),
    onQuit: () => goTitle(),
  };
}

// ============================================================
// 啟動
// ============================================================
async function boot() {
  HUD.init(document.getElementById('hud-layer'), { maxHealth: 3, lives: 3, health: 3, time: 400 });
  Menus.init();
  Menus.setEventHandlers({
    ...pauseMenuHandlers(),
    onRetry: () => retryRun(),
    onMenu: () => goTitle(),
    onNext: () => nextLevel(),
  });

  loader = await LevelLoader.create({});
  setupLevel();

  scene = 'title';
  HUD.hide();
  showStartMenu();
  requestAnimationFrame(frame);
}

boot().catch((err) => console.error('[main] 啟動失敗：', err));

// 開發除錯鉤子：讓主控台／自動化測試可讀取 module 內部狀態
window.__game = {
  get scene() { return scene; },
  get player() { return player; },
  get manager() { return manager; },
  get level() { return level; },
  get loader() { return loader; },
  get debug() { return debug; },
  get input() { return input; },
  load: (i) => loadLevel(i),
  start: () => startRun(),
};
// ============================================================
// 過關／死亡／重生
// ============================================================
function levelComplete() {
  if (scene !== 'playing') return;
  scene = 'clear';
  State.score += 1000; // 過關獎勵
  // Menus 自動訂閱 LEVEL_COMPLETE → 自動開 levelclear 選單
  // （onNext／onMenu 已由 setEventHandlers 註冊）
  Events.emit('LEVEL_COMPLETE', { world: State.world, stage: State.stage });
}

function respawn() {
  const sp = level.spawn;
  player.x = sp.x * TILE + (TILE - player.width) / 2;
  player.y = sp.y * TILE + (TILE - player.height);
  player.vx = 0;
  player.vy = 0;
  player.hp = player.maxHp;
  player.dead = false;
  player.invuln = 1; // 重生無敵幀
  player.hasGun = false; // 死亡失去手槍
  player.ammo = 0;       // 子彈歸零
  gunCd = 0;
  deadT = 0;
  State.health = player.hp;
  State.time = 400;
  HUD.setTime(400); // 計時重設
}

// ============================================================
// 主迴圈
// ============================================================
let lastTs = 0;
let lastDt = 0;

function frame(ts) {
  lastDt = Math.min((ts - lastTs) / 1000 || 0, 0.05); // dt 上限 0.05s
  lastTs = ts;
  update(lastDt);
  render();
  requestAnimationFrame(frame);
}

function update(dt) {
  // HUD 計時：只在遊戲中且選單關閉時倒數；歸零 → 玩家死亡
  if (scene === 'playing' && !Menus.isVisible()) {
    HUD.tick(dt, () => { if (player && !player.dead) player.hp = 0; });
    State.time = HUD.getState().time; // HUD 為計時真源（防 refresh() 用舊值重設計數）
  }
  if (scene !== 'playing' || Menus.isVisible()) { clearInput(); return; }

  if (hitStop > 0) { hitStop--; return; } // 打擊凍結幀（pressed 輸入保留＝輸入緩衝）

  player.update(dt);
  const fe = manager.update(dt, grid, player);

  // ---- 套用 frameEvents（順序與 sandbox.html tick 完全一致）----
  if (fe.damage > 0) { player.hp -= fe.damage; player.invuln = 1.2; }
  if (fe.bounceVy != null) { player.vy = fe.bounceVy; player.grounded = false; }
  if (fe.healed > 0) player.hp = Math.min(player.maxHp, player.hp + fe.healed);
  if (fe.pickupGun) { player.hasGun = true; player.ammo += 6; } // 撿到槍：子彈 +6（可疊加）
  if (fe.coinsGained) {
    State.coins += fe.coinsGained;
    State.score += fe.coinsGained * 100;   // 金幣 +100／枚
  }
  // 打倒怪物 +100／隻（enemy-defeat）、Boss +1000（boss-defeat）
  let defeats = 0, bossDefeats = 0;
  for (const s of fe.soundEvents) {
    if (s === 'enemy-defeat') defeats++;
    else if (s === 'boss-defeat') bossDefeats++;
  }
  if (defeats > 0) State.score += defeats * 100;
  if (bossDefeats > 0) State.score += bossDefeats * 1000;
  for (const s of fe.soundEvents) AudioManager.playSFX(SFX_MAP[s] || s);
  if (fe.hitStopFrames) hitStop = Math.max(hitStop, fe.hitStopFrames);
  if (fe.knockback) { player.vx = fe.knockback.vx; player.vy = fe.knockback.vy; } // 最後套，可覆蓋 vy

  // HUD 血量／子彈同步（HUD 讀 window.State）
  State.health = Math.max(0, Math.min(player.maxHp, player.hp));
  State.ammo = player.ammo;

  // ---- 空手揮砍音效：攻擊方塊從無→有的那一幀播放 ----
  const hasAtk = !!player.attackBox;
  if (hasAtk && !prevAttackBox) AudioManager.playSFX('slash');
  prevAttackBox = hasAtk;

  // ---- 開槍（K 鍵；需持有手槍；0.25s 冷卻）----
  gunCd = Math.max(0, gunCd - dt);
  if (input.shootPressed && player.hasGun && !player.dead && gunCd <= 0) {
    gunCd = 0.25;
    player.ammo -= 1; // 每發 -1
    const dir = player.facing;
    const bx = player.x + player.width / 2 + dir * (player.width / 2 + 6);
    const by = player.y + 16;
    manager.spawnBullet(bx, by, dir);
    AudioManager.playSFX('fireball');
    if (player.ammo <= 0) { player.ammo = 0; player.hasGun = false; } // 打光 → 槍消失
  }

  // 掉落深淵 → 視為 hp 歸零，走同一死亡流程
  if (player.y > CANVAS_H + 100 && !player.dead) player.hp = 0;

  // 死亡／扣命／重生
  if (player.hp <= 0 && !player.dead) {
    player.hp = 0;
    player.dead = true;
    deadT = 1.5;
  }
  if (player.dead) {
    deadT -= dt;
    if (deadT <= 0) {
      State.lives -= 1;
      if (State.lives <= 0) {
        State.lives = 0;
        scene = 'gameover';
        HUD.refresh();
        Events.emit('GAME_OVER'); // Menus 自動開 gameover 選單
        return;
      }
      respawn();
    }
  }

  // 旗幟碰撞 → 過關（flagTiles 優先；水平重疊＋垂直容差）
  if (!player.dead && scene === 'playing') {
    const flags = loader.flagTiles.length ? loader.flagTiles : loader.flagTile ? [loader.flagTile] : [];
    for (const f of flags) {
      const fx = f.x * TILE, fy = f.y * TILE;
      if (player.x + player.width > fx && player.x < fx + TILE &&
          player.y + player.height > fy - 8 && player.y < fy + TILE * 2) {
        levelComplete();
        break;
      }
    }
  }

  // 攝影機跟隨（夾在關卡邊界內）
  const pc = player.x + player.width / 2;
  camera.x = Math.max(0, Math.min(pc - CANVAS_W / 2, Math.max(0, level.pixelW - CANVAS_W)));

  // 么次輸入於幀尾清除（jumpPressed／attackPressed 只在按下瞬間有效）
  input.jumpPressed = false;
  input.attackPressed = false;
  input.shootPressed = false;
  HUD.refresh();
}

// ============================================================
// 繪製（順序：背景→level→manager(包攝影機)→player→drawUI(螢幕層)→除錯）
// ============================================================
// ---- 雲朵（城堡關不加）----
const CLOUD_SEEDS = [
  { x: 60, y: 58, s: 1.0 }, { x: 250, y: 38, s: 0.7 }, { x: 430, y: 72, s: 1.15 },
  { x: 620, y: 46, s: 0.85 }, { x: 780, y: 84, s: 0.6 }, { x: 960, y: 52, s: 1.05 },
];

function drawClouds(dt) {
  cloudDrift += dt;
  const span = 1150;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const c of CLOUD_SEEDS) {
    // 視差：攝影機慢 Follow ＋ 恆定緩慢左移，超出範圍循環
    const cx = ((c.x - camera.x * 0.25 - cloudDrift * 6) % span + span) % span - 120;
    const cy = c.y, s = c.s;
    ctx.beginPath();
    ctx.arc(cx, cy, 13 * s, 0, Math.PI * 2);
    ctx.arc(cx + 15 * s, cy - 8 * s, 16 * s, 0, Math.PI * 2);
    ctx.arc(cx + 32 * s, cy - 1 * s, 13 * s, 0, Math.PI * 2);
    ctx.arc(cx + 17 * s, cy + 4 * s, 12 * s, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBackground(dt) {
  const theme = level && level.meta && level.meta.theme;
  const g = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
  if (theme === 'castle') {
    g.addColorStop(0, '#1a1020');
    g.addColorStop(1, '#0d0a12');
  } else {
    g.addColorStop(0, '#5c94fc');
    g.addColorStop(1, '#b8d8f8');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  if (theme !== 'castle') drawClouds(dt); // 第三關（城堡）不加雲
}

function render() {
  drawBackground(lastDt);

  if (level) level.draw(ctx); // LevelMap 內部已自扣 camera.x

  if (manager) {
    ctx.save();
    ctx.translate(-camera.x, 0);
    manager.draw(ctx); // B 用世界座標 → 包攝影機 translate
    ctx.restore();
  }

  if (player && !player.dead) player.draw(ctx); // 內部已自扣 camera.x

  // drawUI：精英條是螢幕座標；頭頂血條已由 instance patch 包 translate
  if (manager && scene !== 'title') manager.drawUI(ctx, CANVAS_W, CANVAS_H);

  if (debug) drawDebug();
}

function drawDebug() {
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(8, CANVAS_H - 96, 360, 88);
  ctx.fillStyle = '#9fe870';
  ctx.font = '12px monospace';
  const lines = [
    'scene=' + scene + '  dt=' + (lastDt * 1000).toFixed(1) + 'ms  cam=' + camera.x.toFixed(0),
    'level=' + (level && level.meta ? level.meta.id : '-') + '  idx=' + (loader ? loader.index : -1),
    'player=(' + player.x.toFixed(0) + ',' + player.y.toFixed(0) + ')  hp=' + player.hp + '/' + player.maxHp +
      '  lives=' + State.lives + '  grounded=' + player.grounded,
    'vy=' + player.vy.toFixed(0) + '  hitStop=' + hitStop + '  deadT=' + deadT.toFixed(2),
    'entities=' + manager.enemies.length + '  coins=' + State.coins + '  score=' + State.score,
  ];
  lines.forEach((s, i) => ctx.fillText(s, 16, CANVAS_H - 80 + i * 16));
  ctx.restore();
}