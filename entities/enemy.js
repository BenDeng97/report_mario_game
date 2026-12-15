// =============================================================
// entities/enemy.js — 怪物實體（瑪利歐外觀 × 空洞騎士行為節奏）
//
// 速度單位：px/s（每秒像素）。位移一律以 dt 秒積分（x += vx * dt），
// 因此任何幀率下物理結果一致。
//
// 地圖代號（與 entityManager.spawnFromMap 對應）：
//   3 = PatrolCrawler（巡邏栗子蟲）
//   8 = WingedFlyer（巡弋飛行怪）
//   13 = ShieldGuard（重甲衝鋒怪；整合分支改掛 13，9 保留給關卡方旗幟）
//   （固體地形代號 = 1；其他代號視為非固體）
//
// 詞綴系統（affix 屬性，由關卡端/沙盒設定）：
//   'NONE'      — 無詞綴
//   'EXPLOSIVE' — 死亡時進入 0.35s PRIMING（慣性滑行減速、體型 1.0→1.25
//                 放大、紅白高頻閃爍）→ 0.25s EXPLODING（紅色爆炸圓半徑
//                 15→85px、alpha 0.8→0），對 85px 內「其他怪物」造成 2 點
//                 傷害並擊退（不波及玩家）；動畫播完才移除本體。
//   'SPLITTER'  — 死亡時在原位置生成 2 隻巡邏栗子蟲
//                 （0.6x 尺寸、1.3x 速度、無詞綴）
//
// 每隻怪物共用：
//   - hp / maxHp
//   - 受擊無敵（invuln）與閃白（hitFlash）
//   - 擊退反作用力（kbVx / kbVy，隨時間衰減）
//   - 兩種受擊方式（由 entityManager 判定後呼叫 hurt()）：
//       1. 瑪利歐式踩踏：player.vy > 0 且從上方落下 → method='stomp'
//       2. 空洞騎士式揮砍：player.attackBox 重疊 → method='slash'；
//          若 attackBox.dir === 'DOWN' → method='downslash'（高彈跳 Pogo）
// =============================================================

const SOLID_TILE = 1; // mapGrid 中代表固體地形的代號

// ---- 小型共用工具（各模組自帶、不互相依賴） ----
function tileSolid(mapGrid, col, row) {
  if (!mapGrid) return false;
  if (row < 0 || row >= mapGrid.length) return false;
  const rowArr = mapGrid[row];
  if (!rowArr || col < 0 || col >= rowArr.length) return false;
  return rowArr[col] === SOLID_TILE;
}

function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x &&
         a.y < b.y + b.h && a.y + a.h > b.y;
}

const GRAVITY = 1800;     // px/s²
const MAX_FALL = 840;     // 終端速度 px/s

// ---- EXPLOSIVE 詞綴規格 ----
const EXPLOSIVE_PRIMING_T = 0.35;  // PRIMING 秒數（慣性滑行 + 放大 + 閃爍）
const EXPLOSIVE_EXPLODING_T = 0.25; // EXPLODING 秒數（爆炸圓動畫）
const EXPLOSIVE_RADIUS = 85;       // 爆炸半徑 px
const EXPLOSIVE_DMG = 2;           // 爆炸傷害

// ---- Phase 3：平滑加減速工具 ----
// 指數趨近目標值：移動怪物加減速一律走此插值，避免速度瞬間反轉。
// rate 越大收斂越快；差距小於 2px/s 時直接吸附目標，避免永遠差一點。
function approach(cur, target, rate, dt) {
  const next = cur + (target - cur) * (1 - Math.exp(-rate * dt));
  return Math.abs(next - target) < 2 ? target : next;
}

// 四角星（暈眩星星用）
function drawStar(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : r * 0.42;
    const a = -Math.PI / 2 + i * Math.PI / 4;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// =============================================================
// Enemy 基底：重力、地格碰撞、受擊處理、死亡壓扁
// =============================================================
export class Enemy {
  constructor(x, y, w, h) {
    this.type = 'enemy';
    this.x = x; this.y = y; this.w = w; this.h = h;
    this.vx = 0; this.vy = 0;
    this.hp = 1; this.maxHp = 1;
    this.facing = -1;          // -1 左、1 右
    this.grounded = false;
    this.hitWall = false;      // 本幀是否撞牆（供巡邏轉向）
    this.dead = false;
    this.squashT = 0;          // 死亡壓扁動畫計時
    this.hitFlash = 0;         // 閃白計時
    this.invuln = 0;           // 受擊無敵計時
    this.kbVx = 0; this.kbVy = 0; // 擊退殘速
    this.remove = false;
    // 詞綴系統：'NONE' | 'EXPLOSIVE' | 'SPLITTER'
    this.affix = 'NONE';
    this.explState = null;  // EXPLOSIVE：'PRIMING' | 'EXPLODING' | null
    this.explT = 0;         // EXPLOSIVE：目前階段剩餘秒數
    this._splitDone = false;   // SPLITTER：是否已生成子怪
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }
  get centerX() { return this.x + this.w / 2; }
  get centerY() { return this.y + this.h / 2; }

  // 統一受擊入口。回傳是否真的命中（無敵中/已死則否）。
  // method: 'stomp' | 'slash' | 'downslash'
  hurt(dmg, fromX, method, frameEvents) {
    if (this.dead || this.invuln > 0) return false;
    this.hp -= dmg;
    this.hitFlash = 0.15;
    this.invuln = 0.4;
    const dir = this.centerX < fromX ? -1 : 1; // 從攻擊者方向往外飛
    this.kbVx = dir * (method === 'stomp' ? 120 : 270); // px/s
    if (method !== 'stomp') this.kbVy = -150;
    // Boss（ShieldGuard）死亡輸出 boss-defeat → 遊戲端計 1000 分
    frameEvents.soundEvents.push(this.hp <= 0 ? (this.isBoss ? 'boss-defeat' : 'enemy-defeat') : 'enemy-hit');
    if (this.hp <= 0) {
      this.dead = true;
      this.squashT = 0.35;
      this.vx = 0;
      // EXPLOSIVE：死亡進入 PRIMING（慣性滑行 + 放大閃爍），之後才爆炸
      if (this.affix === 'EXPLOSIVE') {
        this.explState = 'PRIMING';
        this.explT = EXPLOSIVE_PRIMING_T;
      }
    }
    return true;
  }

  // 計時器衰減（閃白/無敵）＋擊退殘速套用
  tickTimers(dt, world) {
    if (this.hitFlash > 0) this.hitFlash -= dt;
    if (this.invuln > 0) this.invuln -= dt;
    this.applyKnockback(dt, world);
  }

  // 擊退殘速：指數衰減；水平方向帶碰撞感知（撞牆即停、沿牆滑行）。
  // 單位 px/s，以 dt 積分，任何幀率結果一致。
  applyKnockback(dt, world) {
    if (this.kbVx === 0 && this.kbVy === 0) return;
    const { mapGrid, tileSize: ts } = world;
    if (this.kbVx !== 0) {
      this.moveX(this.kbVx * dt, mapGrid, ts);
      this.kbVx *= Math.pow(0.85, dt * 60);
      if (Math.abs(this.kbVx) < 3) this.kbVx = 0;
    }
    if (this.kbVy !== 0) {
      this.y += this.kbVy * dt;
      this.kbVy *= Math.pow(0.85, dt * 60);
      if (Math.abs(this.kbVy) < 3) this.kbVy = 0;
    }
  }

  // 地格重疊檢查（目前包圍盒是否嵌入固體磚）
  solidOverlap(mapGrid, ts) {
    const c0 = Math.floor(this.x / ts);
    const c1 = Math.floor((this.x + this.w - 0.01) / ts);
    const r0 = Math.floor(this.y / ts);
    const r1 = Math.floor((this.y + this.h - 0.01) / ts);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (tileSolid(mapGrid, c, r)) return true;
      }
    }
    return false;
  }

  // 水平移動 + 撞牆判定（撞牆回傳 true 並停止）
  moveX(dx, mapGrid, ts) {
    this.hitWall = false;
    if (dx === 0) return false;
    const oldX = this.x;
    this.x += dx;
    if (this.solidOverlap(mapGrid, ts)) {
      this.x = oldX;
      this.hitWall = true;
      return true;
    }
    return false;
  }

  // 垂直移動 + 落地/頂棚判定（重力由呼叫端以 px/s² 套用）
  moveY(dy, mapGrid, ts) {
    this.grounded = false;
    if (dy === null) return;
    this.y += dy;
    if (this.solidOverlap(mapGrid, ts)) {
      if (dy > 0) {
        // 落地：以「移動後」位置計算落地列再貼齊地格頂面
        // （修正舊版以移動前位置計算、導致貼齊後偏高一個地格的 bug）
        const r = Math.floor((this.y + this.h - 0.01) / ts);
        this.y = r * ts - this.h;
        this.grounded = true;
        this.vy = 0;
      } else {
        // 頂到頭：貼齊地格底面
        const r = Math.floor(this.y / ts);
        this.y = (r + 1) * ts;
        this.vy = 0;
      }
    }
  }

  // 前方是否有地面（懸崖偵測用）
  groundAhead(mapGrid, ts) {
    const frontX = this.facing > 0
      ? this.x + this.w + 2
      : this.x - 2;
    const belowY = this.y + this.h + 4;
    return tileSolid(mapGrid, Math.floor(frontX / ts), Math.floor(belowY / ts));
  }

  // 死亡動畫計時。EXPLOSIVE 走 PRIMING → EXPLODING 兩階段，
  // 動畫播完才標記移除；其餘死亡播一般壓扁動畫。
  tickDeath(dt, world) {
    if (!this.dead) return;
    this.tickAffix(world);
    if (this.affix === 'EXPLOSIVE' && this.explState) {
      // EXPLOSIVE：維持慣性滑行減速（碰撞感知）
      this.applyKnockback(dt, world);
      this.explT -= dt;
      if (this.explT <= 0) {
        if (this.explState === 'PRIMING') {
          this.explState = 'EXPLODING';
          this.explT = EXPLOSIVE_EXPLODING_T;
          world.frameEvents.explosions.push({
            x: this.centerX, y: this.centerY,
            radius: EXPLOSIVE_RADIUS, dmg: EXPLOSIVE_DMG, source: this,
          });
          world.frameEvents.soundEvents.push('explosion');
        } else {
          // EXPLODING 動畫播完 → 移除本體
          this.explState = null;
          this.remove = true;
        }
      }
      return;
    }
    this.squashT -= dt;
    if (this.squashT <= 0) this.remove = true;
  }

  // SPLITTER：死亡瞬間推送分裂事件一次（manager 生成 2 隻子怪）
  tickAffix(world) {
    const fe = world && world.frameEvents;
    if (!fe) return;
    if (this.affix === 'SPLITTER' && !this._splitDone) {
      this._splitDone = true;
      // 推送「底部」座標：manager 據此讓子怪底部貼齊母怪底部（避免陷地）
      fe.splits.push({ x: this.centerX, y: this.y + this.h });
    }
  }

  // EXPLOSIVE 死亡變形（各子類 draw 開頭呼叫）：
  //   PRIMING：以中心為錨點放大 1.0 → 1.25（依 explT 進度）
  //   EXPLODING：回傳 false，本體隱藏（爆炸圓由 manager 繪製）
  //   非 EXPLOSIVE / 未死亡：回傳 true，不變形
  deathTransform(ctx) {
    if (this.affix !== 'EXPLOSIVE' || !this.explState) return true;
    if (this.explState === 'EXPLODING') return false;
    const p = 1 - this.explT / EXPLOSIVE_PRIMING_T; // 0 → 1
    const s = 1 + 0.25 * p;
    ctx.translate(this.centerX, this.centerY);
    ctx.scale(s, s);
    ctx.translate(-this.centerX, -this.centerY);
    return true;
  }

  // 閃白覆蓋層（各子類 draw 完自己後呼叫）；PRIMING 中改為紅白高頻閃爍
  drawFlash(ctx) {
    if (this.explState === 'PRIMING') {
      // EXPLOSIVE PRIMING：0.35s 內紅白高頻閃爍提示
      const on = Math.floor(this.explT * 20) % 2 === 0;
      ctx.save();
      ctx.globalAlpha = on ? 0.85 : 0.35;
      ctx.fillStyle = on ? '#ff3b30' : '#ffffff';
      ctx.beginPath();
      ctx.roundRect(this.x - 2, this.y - 2, this.w + 4, this.h + 4, 6);
      ctx.fill();
      ctx.restore();
      return;
    }
    if (this.hitFlash <= 0) return;
    const a = Math.min(1, this.hitFlash / 0.15) * 0.85;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(this.x - 2, this.y - 2, this.w + 4, this.h + 4, 6);
    ctx.fill();
    ctx.restore();
  }
}

// =============================================================
// PatrolCrawler — 巡邏栗子蟲（代號 3）
// 地面巡邏，遇牆或懸崖自動轉向。hp 2。
// =============================================================
export class PatrolCrawler extends Enemy {
  constructor(x, y, tileSize) {
    super(x + (tileSize - 28) / 2, y + tileSize - 24, 28, 24);
    this.hp = 2; this.maxHp = 2;
    this.speed = 90;      // px/s
    this.vx = -this.speed;
    this.walkT = 0; // 腳步動畫相位
    this.turnCooldown = 0; // 轉向冷卻（避免崖邊/牆角抖動）
  }

  update(dt, world) {
    if (this.dead) { this.tickDeath(dt, world); return; }
    const { mapGrid, tileSize: ts } = world;
    this.tickTimers(dt, world);
    this.walkT += dt * 12;

    // 巡邏方向（擊退期間不主動移動）；平滑加減速、轉向不瞬間反轉
    if (this.kbVx === 0 && this.invuln <= 0.25) {
      this.vx = approach(this.vx, this.facing * this.speed, 10, dt);
    } else {
      this.vx = approach(this.vx, 0, 12, dt);
    }

    this.moveX(this.vx * dt, mapGrid, ts);
    if (this.turnCooldown > 0) this.turnCooldown -= dt;
    else if (this.hitWall) { this.facing *= -1; this.turnCooldown = 0.2; }
    else if (this.grounded && !this.groundAhead(mapGrid, ts)) {
      this.facing *= -1; // 懸崖轉向
      this.turnCooldown = 0.2;
    }

    this.vy += GRAVITY * dt;
    if (this.vy > MAX_FALL) this.vy = MAX_FALL;
    this.moveY(this.vy * dt, mapGrid, ts);
    this.tickDeath(dt, world);
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    if (this.dead) {
      if (!this.deathTransform(ctx)) { ctx.restore(); return; }
      // 壓扁（EXPLOSIVE PRIMING 由 deathTransform 放大取代）
      if (this.explState !== 'PRIMING') {
        const sq = 1 - Math.max(0, this.squashT) / 0.35;
        ctx.globalAlpha = 1 - sq * 0.7;
        ctx.translate(x + w / 2, y + h);
        ctx.scale(1 + sq * 0.6, Math.max(0.15, 1 - sq));
        ctx.translate(-(x + w / 2), -(y + h));
      }
    }
    // HK 風巡邏蟲：深棕灰幾丁質尖刺殼 + 發光白眼 + 深色腹部 + 多隻關節腳
    const f = this.facing;
    const cx = x + w / 2;
    // 受擊壓扁：hitFlash 期間輕微擠壓
    if (!this.dead && this.hitFlash > 0) {
      const k = Math.min(1, this.hitFlash / 0.15);
      ctx.translate(x + w / 2, y + h);
      ctx.scale(1 + 0.1 * k, 1 - 0.14 * k);
      ctx.translate(-(x + w / 2), -(y + h));
    }
    // 轉頭微步：轉向冷卻期間頭部輕微調整偏移
    const headAdj = this.turnCooldown > 0
      ? f * 2.2 * Math.sin((0.2 - this.turnCooldown) * 32) : 0;

    // ---- 關節腳（三對、交替擺動）----
    ctx.strokeStyle = '#241d15';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const lx = x + 6 + i * ((w - 12) / 2);
      const ph = this.walkT + i * (Math.PI * 2 / 3);
      const swing = Math.sin(ph) * 3;
      const lift = Math.max(0, Math.cos(ph)) * 1.8;
      const hipY = y + h - 9;
      ctx.beginPath();
      ctx.moveTo(lx, hipY);
      ctx.lineTo(lx + swing * 0.4, hipY + 4);   // 膝蓋
      ctx.lineTo(lx + swing, y + h - 1 - lift); // 腳尖
      ctx.stroke();
    }

    // ---- 深色腹部 ----
    ctx.fillStyle = '#221a12';
    ctx.beginPath();
    ctx.ellipse(cx, y + h * 0.74, w * 0.42, h * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();

    // ---- 幾丁質殼（深棕/灰圓頂 + 頂緣尖刺）----
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, '#4d3e2c');
    grad.addColorStop(1, '#30271c');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, y + h * 0.5, w * 0.5, h * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    // 殼尖刺
    ctx.fillStyle = '#241d15';
    for (let i = -2; i <= 2; i++) {
      const off = i * (w * 0.19);
      const sy = y + h * 0.5 -
        Math.sqrt(Math.max(0, 1 - (off / (w * 0.5)) ** 2)) * h * 0.44;
      ctx.beginPath();
      ctx.moveTo(cx + off - 2.4, sy + 2);
      ctx.lineTo(cx + off, sy - 4.5);
      ctx.lineTo(cx + off + 2.4, sy + 2);
      ctx.closePath();
      ctx.fill();
    }
    // 殼緣高光
    ctx.strokeStyle = 'rgba(130,108,80,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(cx, y + h * 0.5, w * 0.5, h * 0.44, 0, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();

    // ---- 頭部（含轉頭微步）----
    const hx = cx + f * (w * 0.3) + headAdj;
    const hy = y + h * 0.52;
    ctx.fillStyle = '#3a2f22';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 6.5, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // ---- 發光白眼 ----
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,235,0.95)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#fffef2';
    ctx.beginPath();
    ctx.ellipse(hx + f * 1.2, hy - 1, 2.1, 2.7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(hx + f * 4.8, hy - 0.4, 1.5, 2.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
    this.drawFlash(ctx);
  }
}

// =============================================================
// WingedFlyer — 巡弋飛行怪（代號 8）
// IDLE：定點上下漂浮；玩家進入 180px → CHASE 俯衝追蹤。hp 1。
// =============================================================
export class WingedFlyer extends Enemy {
  constructor(x, y, tileSize) {
    super(x + (tileSize - 26) / 2, y + 4, 26, 22);
    this.hp = 1; this.maxHp = 1;
    this.homeX = this.centerX;
    this.homeY = this.centerY;
    this.state = 'IDLE';
    this.t = Math.random() * Math.PI * 2; // 漂浮相位
    this.CHASE_RANGE = 180;   // 規格：180px 內俯衝
    this.LEAVE_RANGE = 260;   // 脫離範圍（緩衝避免抖動）
  }

  update(dt, world) {
    if (this.dead) { this.tickDeath(dt, world); return; }
    const { player } = world;
    this.tickTimers(dt, world);
    this.t += dt * 3;

    if (player && !player.dead) {
      const dx = player.centerX - this.centerX;
      const dy = player.centerY - this.centerY;
      const dist = Math.hypot(dx, dy);
      // Phase 3：水平距離 + 垂直高度差 85px 內才鎖定俯衝
      if (this.state === 'IDLE' && dist < this.CHASE_RANGE && Math.abs(dy) < 85) this.state = 'CHASE';
      if (this.state === 'CHASE' && dist > this.LEAVE_RANGE) this.state = 'IDLE';
    }

    if (this.state === 'IDLE') {
      // 上下漂浮 + 緩慢水平巡弋（24 px/s）
      this.y = this.homeY + Math.sin(this.t) * 12 - this.h / 2;
      this.x += Math.cos(this.t * 0.6) * 24 * dt;
      this.facing = Math.cos(this.t * 0.6) > 0 ? 1 : -1;
    } else {
      // CHASE：朝玩家俯衝加速（加速度 700 px/s²、上限 140 px/s）
      const dx = player.centerX - this.centerX;
      const dy = player.centerY - this.centerY;
      const dist = Math.max(1, Math.hypot(dx, dy));
      this.vx += (dx / dist) * 700 * dt;
      this.vy += (dy / dist) * 700 * dt;
      const sp = Math.hypot(this.vx, this.vy);
      const maxSp = 140;
      if (sp > maxSp) { this.vx = this.vx / sp * maxSp; this.vy = this.vy / sp * maxSp; }
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.facing = this.vx >= 0 ? 1 : -1;
    }
    this.tickDeath(dt, world);
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    if (this.dead) {
      if (!this.deathTransform(ctx)) { ctx.restore(); return; }
      if (this.explState !== 'PRIMING') {
        const sq = 1 - Math.max(0, this.squashT) / 0.35;
        ctx.globalAlpha = 1 - sq * 0.7;
        ctx.translate(x + w / 2, y + h / 2);
        ctx.scale(1 + sq * 0.5, Math.max(0.15, 1 - sq));
        ctx.translate(-(x + w / 2), -(y + h / 2));
      }
    }
    // HK 風節肢飛行怪：深色甲殼 + 橙紅複眼 + 半透明脈絡翅膀
    const cx = x + w / 2, cy = y + h / 2;
    const chasing = this.state === 'CHASE' && !this.dead;

    // ---- 淡空氣殘影（CHASE 俯衝時）----
    if (chasing) {
      const sp = Math.hypot(this.vx, this.vy) || 1;
      for (let i = 1; i <= 3; i++) {
        ctx.fillStyle = `rgba(160,130,100,${0.14 / i})`;
        ctx.beginPath();
        ctx.arc(cx - this.vx / sp * i * 8, cy - this.vy / sp * i * 8,
          Math.max(1, 5.5 - i * 1.2), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ---- CHASE 前傾：機身朝速度方向傾斜 ----
    if (chasing) {
      const tilt = Math.max(-0.45, Math.min(0.45, this.vx / 300));
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      ctx.translate(-cx, -cy);
    }

    // ---- 半透明脈絡翅膀（高頻扇動）----
    const flap = Math.sin(this.t * 12) * 0.85;
    for (const s of [-1, 1]) {
      ctx.save();
      ctx.translate(cx + s * (w / 2 - 3), y + h * 0.32);
      ctx.rotate(s * (0.35 + flap));
      ctx.fillStyle = 'rgba(205,195,175,0.30)';
      ctx.beginPath();
      ctx.ellipse(s * 9, -1.5, 11, 5.5, s * 0.35, 0, Math.PI * 2);
      ctx.fill();
      // 翅脈
      ctx.strokeStyle = 'rgba(225,215,195,0.55)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(s * 1, 0);
      ctx.lineTo(s * 17, -4);
      ctx.moveTo(s * 4, -0.5);
      ctx.lineTo(s * 14, -6);
      ctx.moveTo(s * 4, 0.5);
      ctx.lineTo(s * 15, 2);
      ctx.stroke();
      ctx.restore();
    }

    // ---- 深色節肢身體 ----
    ctx.fillStyle = '#2d2823';
    ctx.beginPath();
    ctx.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    // 腹部節段
    ctx.fillStyle = '#1f1b17';
    ctx.beginPath();
    ctx.ellipse(cx - this.facing * 3, y + h * 0.66, w * 0.34, h * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
    // 甲殼高光
    ctx.strokeStyle = 'rgba(95,85,72,0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(cx, cy, w / 2, h / 2, 0, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();

    // ---- 發光橙紅複眼 ----
    const ex = cx + this.facing * (w * 0.26);
    const ey = y + h * 0.38;
    ctx.save();
    ctx.shadowColor = 'rgba(255,90,30,0.95)';
    ctx.shadowBlur = 7;
    ctx.fillStyle = '#ff5a1e';
    ctx.beginPath();
    ctx.ellipse(ex, ey, 3.2, 3.7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // 複眼點綴
    ctx.fillStyle = 'rgba(255,195,125,0.85)';
    ctx.beginPath();
    ctx.arc(ex - 1, ey - 1.2, 0.9, 0, Math.PI * 2);
    ctx.arc(ex + 1.1, ey + 0.9, 0.7, 0, Math.PI * 2);
    ctx.fill();
    // 第二顆小眼
    ctx.save();
    ctx.shadowColor = 'rgba(255,90,30,0.7)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#e04a16';
    ctx.beginPath();
    ctx.ellipse(ex + this.facing * 4.6, ey + 0.6, 1.7, 2.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // ---- 口器 ----
    ctx.fillStyle = '#171310';
    ctx.beginPath();
    ctx.moveTo(ex - 2.5, y + h * 0.64);
    ctx.lineTo(ex + 2.5, y + h * 0.64);
    ctx.lineTo(ex, y + h * 0.8);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
    this.drawFlash(ctx);
  }
}

// =============================================================
// ShieldGuard — 重甲衝鋒怪（代號 13）
// 狀態機：PATROL → TELEGRAPH(0.6s 閃白蓄力) → CHARGE(0.5s 高速衝刺)
//         → COOLDOWN(1.0s 硬直) → PATROL
// Phase 3：正面水平揮砍 → BLOCKED(0.5s 舉盾格擋、0 傷害、玩家擊退)；
//          來自背後的攻擊 / 下劈 / 踩踏 → STAGGERED(1.2s 暈眩星星、可受傷害)
// =============================================================
const SG_TELEGRAPH = 0.6;
const SG_CHARGE = 0.5;
const SG_COOLDOWN = 1.0;
const SG_BLOCKED = 0.5;      // 格擋姿態持續秒數
const SG_STAGGERED = 1.2;    // 暈眩硬直秒數

export class ShieldGuard extends Enemy {
  constructor(x, y, tileSize) {
    super(x + (tileSize - 38) / 2, y + tileSize - 42, 38, 42);
    this.isBoss = true;     // 頭目標記 → 死亡事件改用 boss-defeat
    this.hp = 3; this.maxHp = 3;
    this.speed = 90;        // px/s
    this.chargeSpeed = 360; // px/s
    this.state = 'PATROL';
    this.stateT = 0;
    this.lockedDir = -1; // 蓄力結束鎖定的衝刺方向
    this.vx = -this.speed;
    this.walkT = 0;
    this.turnCooldown = 0; // 巡邏轉向冷卻（避免崖邊/牆角抖動）
    this.blockSparks = []; // 格擋黃色火花（Phase 3）
    this.detectRange = 240; // 水平偵測半徑（px；除錯圈顯示用）
  }

  setState(s) {
    this.state = s;
    this.stateT = s === 'TELEGRAPH' ? SG_TELEGRAPH
                : s === 'CHARGE' ? SG_CHARGE
                : s === 'COOLDOWN' ? SG_COOLDOWN
                : s === 'BLOCKED' ? SG_BLOCKED
                : s === 'STAGGERED' ? SG_STAGGERED : 0;
  }

  // Phase 3：格擋/暈眩判定入口。
  // attackDir（選填）：攻擊來源方向 'LEFT'|'RIGHT'|'UP'|'DOWN'（爆炸等無方向來源不傳）。
  //   - 正面水平揮砍（PATROL/TELEGRAPH 中）→ BLOCKED：0 傷害、盾面火花、玩家擊退
  //   - 來自背後 / 下劈 / 踩踏 → 正常傷害 + STAGGERED 暈眩硬直
  //   - 其餘（上劈、爆炸）→ 一般受擊
  hurt(dmg, fromX, method, frameEvents, attackDir) {
    if (this.dead || this.invuln > 0) return false;

    const frontal = (fromX - this.centerX) * this.facing > 0;
    const horizontal = attackDir === 'LEFT' || attackDir === 'RIGHT';
    if (method === 'slash' && horizontal && frontal &&
        (this.state === 'PATROL' || this.state === 'TELEGRAPH')) {
      // ---- 盾反格擋 ----
      this.setState('BLOCKED');
      this.invuln = 0.35;
      this.hitFlash = 0;
      // 盾面位置噴發黃色火花
      const shieldX = this.facing > 0 ? this.x + this.w : this.x;
      const shieldY = this.y + this.h * 0.45;
      const baseAng = this.facing > 0 ? 0 : Math.PI;
      for (let i = 0; i < 9; i++) {
        const ang = baseAng + (Math.random() - 0.5) * Math.PI * 0.9;
        const sp = 70 + Math.random() * 150;
        this.blockSparks.push({
          x: shieldX, y: shieldY + (Math.random() - 0.5) * 12,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 50,
          life: 0.22 + Math.random() * 0.2,
        });
      }
      // 玩家被盾面彈開（frameEvents 輸出、遊戲端套用）
      const dir = fromX > this.centerX ? 1 : -1;
      frameEvents.knockback = { vx: dir * 360, vy: -360 };
      frameEvents.hitStopFrames = Math.max(frameEvents.hitStopFrames, 4);
      frameEvents.soundEvents.push('guard-block');
      return true;
    }

    // ---- 一般受擊；背後/下劈/踩踏額外進入 STAGGERED ----
    const staggered = (method === 'slash' && horizontal && !frontal) ||
                      method === 'downslash' || method === 'stomp';
    const hit = super.hurt(dmg, fromX, method, frameEvents);
    if (hit && staggered && !this.dead) {
      this.setState('STAGGERED');
      frameEvents.soundEvents.push('guard-stagger');
    }
    return hit;
  }

  update(dt, world) {
    if (this.dead) { this.tickDeath(dt, world); return; }
    const { mapGrid, tileSize: ts, player } = world;
    this.tickTimers(dt, world);
    this.stateT -= dt;
    this.walkT += dt * 9;

    // 格擋火花計時（px/s 積分、輕重力）
    for (const s of this.blockSparks) {
      s.life -= dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 520 * dt;
    }
    this.blockSparks = this.blockSparks.filter(s => s.life > 0);

    switch (this.state) {
      case 'PATROL': {
        // 平滑加減速：速度指數趨近巡邏速度，轉向不瞬間反轉
        this.vx = approach(this.vx, this.facing * this.speed, 10, dt);
        this.moveX(this.vx * dt, mapGrid, ts);
        if (this.turnCooldown > 0) this.turnCooldown -= dt;
        else if (this.hitWall) { this.facing *= -1; this.turnCooldown = 0.2; }
        else if (this.grounded && !this.groundAhead(mapGrid, ts)) {
          this.facing *= -1;
          this.turnCooldown = 0.2;
        }
        // 偵測玩家：水平 240px 內、高度差 85px 內（Phase 3 統一垂直偵測上限）
        if (player && !player.dead && this.kbVx === 0) {
          const dx = Math.abs(player.centerX - this.centerX);
          const dy = Math.abs(player.centerY - this.centerY);
          if (dx < this.detectRange && dy < 85) {
            this.lockedDir = player.centerX > this.centerX ? 1 : -1;
            this.facing = this.lockedDir;
            this.setState('TELEGRAPH');
          }
        }
        break;
      }
      case 'BLOCKED': {
        // 舉盾格擋：滑行減速至停止
        this.vx = approach(this.vx, 0, 14, dt);
        this.moveX(this.vx * dt, mapGrid, ts);
        if (this.stateT <= 0) this.setState('PATROL');
        break;
      }
      case 'STAGGERED': {
        // 暈眩硬直：頭頂暈眩星星（見 draw）、緩慢減速
        this.vx = approach(this.vx, 0, 10, dt);
        this.moveX(this.vx * dt, mapGrid, ts);
        if (this.stateT <= 0) this.setState('PATROL');
        break;
      }
      case 'TELEGRAPH': {
        // 原地蓄力閃白光（hitFlash 持續刷新）；擊退滑行由 applyKnockback 處理
        this.vx = 0;
        this.hitFlash = Math.max(this.hitFlash, 0.05);
        if (this.stateT <= 0) {
          this.setState('CHARGE');
          world.frameEvents.soundEvents.push('guard-charge');
        }
        break;
      }
      case 'CHARGE': {
        // 平滑加速至衝刺速度
        this.vx = approach(this.vx, this.lockedDir * this.chargeSpeed, 12, dt);
        this.facing = this.lockedDir;
        this.moveX(this.vx * dt, mapGrid, ts);
        if (this.hitWall) {
          // 撞牆：提前進入更久的硬直
          this.setState('COOLDOWN');
          this.stateT = SG_COOLDOWN * 1.3;
          world.frameEvents.soundEvents.push('guard-crash');
        } else if (this.stateT <= 0) {
          this.setState('COOLDOWN');
        }
        break;
      }
      case 'COOLDOWN': {
        // 平滑減速至停止
        this.vx = approach(this.vx, 0, 10, dt);
        this.moveX(this.vx * dt, mapGrid, ts);
        if (this.stateT <= 0) this.setState('PATROL');
        break;
      }
    }

    this.vy += GRAVITY * dt;
    if (this.vy > MAX_FALL) this.vy = MAX_FALL;
    this.moveY(this.vy * dt, mapGrid, ts);
    this.tickDeath(dt, world);
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    if (this.dead) {
      if (!this.deathTransform(ctx)) { ctx.restore(); return; }
      if (this.explState !== 'PRIMING') {
        const sq = 1 - Math.max(0, this.squashT) / 0.35;
        ctx.globalAlpha = 1 - sq * 0.7;
        ctx.translate(x + w / 2, y + h);
        ctx.scale(1 + sq * 0.5, Math.max(0.15, 1 - sq));
        ctx.translate(-(x + w / 2), -(y + h));
      }
    }
    // HK 風重甲衛：角盔 + 尖刺背甲 + 長矛 + 鐵盾；四狀態姿態
    const f = this.facing;
    const cx = x + w / 2;
    const dazed = this.state === 'COOLDOWN' || this.state === 'STAGGERED';
    const charging = this.state === 'CHARGE';
    const droop = dazed ? 3 : 0; // 硬直：低頭姿態

    // ---- 殘影拖尾（CHARGE 期間）----
    if (charging) {
      for (let i = 1; i <= 3; i++) {
        ctx.save();
        ctx.globalAlpha = 0.16 / i;
        ctx.fillStyle = '#9aa3b5';
        ctx.beginPath();
        ctx.roundRect(x - f * i * 10, y + 6, w - 4, h - 8, 6);
        ctx.fill();
        ctx.restore();
      }
    }

    // ---- 腳 ----
    const step = this.state === 'PATROL' ? Math.sin(this.walkT * 2) * 1.5 : 0;
    ctx.fillStyle = '#2c303a';
    ctx.fillRect(x + 7, y + h - 6 + step, 9, 6);
    ctx.fillRect(x + w - 16, y + h - 6 - step, 9, 6);

    // ---- 尖刺背甲（面向反側）----
    const backX = f > 0 ? x + 3 : x + w - 3;
    ctx.fillStyle = '#3a3f4a';
    ctx.beginPath();
    ctx.ellipse(backX, y + h * 0.52 + droop, 7, h * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#565d6b';
    for (let i = 0; i < 3; i++) {
      const sy = y + h * 0.32 + i * h * 0.17 + droop;
      ctx.beginPath();
      ctx.moveTo(backX, sy - 3);
      ctx.lineTo(backX - f * 8, sy);
      ctx.lineTo(backX, sy + 3);
      ctx.closePath();
      ctx.fill();
    }

    // ---- 長矛 ----
    // CHARGE：前刺；COOLDOWN：插地；PATROL/TELEGRAPH：橫持
    if (charging) {
      const tipX = cx + f * (w / 2 + 20);
      const sy2 = y + h * 0.48;
      ctx.strokeStyle = '#7a5a30';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - f * 8, sy2);
      ctx.lineTo(tipX, sy2);
      ctx.stroke();
      ctx.fillStyle = '#c8ccd4';
      ctx.beginPath();
      ctx.moveTo(tipX, sy2 - 4);
      ctx.lineTo(tipX + f * 9, sy2);
      ctx.lineTo(tipX, sy2 + 4);
      ctx.closePath();
      ctx.fill();
    } else if (dazed) {
      // 插地：矛身垂直、矛尖朝上
      const px = cx + f * (w / 2 + 3);
      ctx.strokeStyle = '#7a5a30';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px, y + h * 0.25);
      ctx.lineTo(px, y + h + 3);
      ctx.stroke();
      ctx.fillStyle = '#c8ccd4';
      ctx.beginPath();
      ctx.moveTo(px - 3.5, y + h * 0.27);
      ctx.lineTo(px + 3.5, y + h * 0.27);
      ctx.lineTo(px, y + h * 0.27 - 8);
      ctx.closePath();
      ctx.fill();
      // 疲勞蒸汽粒子（上升消散）
      for (let i = 0; i < 4; i++) {
        const ph = ((this.walkT * 0.32 + i * 0.27) % 1 + 1) % 1;
        const sx2 = cx + Math.sin((ph * 4 + i) * 2.2) * 4 + (i - 1.5) * 6;
        const sy3 = y - 2 - ph * 18;
        ctx.fillStyle = `rgba(205,210,220,${0.38 * (1 - ph)})`;
        ctx.beginPath();
        ctx.arc(sx2, sy3, 1.8 + ph * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // 橫持於身前（PATROL 慢速持盾步 / TELEGRAPH 蓄力）
      const sy2 = y + h * 0.5 + droop;
      const gripX = cx + f * (w / 2 - 2);
      ctx.strokeStyle = '#7a5a30';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(gripX - f * 10, sy2 + 2);
      ctx.lineTo(gripX + f * 16, sy2 - 2);
      ctx.stroke();
      ctx.fillStyle = '#c8ccd4';
      ctx.beginPath();
      ctx.moveTo(gripX + f * 16, sy2 - 6);
      ctx.lineTo(gripX + f * 24, sy2 - 2);
      ctx.lineTo(gripX + f * 15, sy2 + 2);
      ctx.closePath();
      ctx.fill();
    }

    // ---- 身體（重甲）----
    ctx.fillStyle = '#565d6b';
    ctx.beginPath();
    ctx.roundRect(x + 5, y + 13 + droop, w - 10, h - 19, 6);
    ctx.fill();
    // 裝甲板線
    ctx.strokeStyle = '#454b58';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 7, y + h * 0.58 + droop);
    ctx.lineTo(x + w - 7, y + h * 0.58 + droop);
    ctx.moveTo(x + 7, y + h * 0.75 + droop);
    ctx.lineTo(x + w - 7, y + h * 0.75 + droop);
    ctx.stroke();

    // ---- 角盔 ----
    const hy = y + droop;
    ctx.fillStyle = '#6b7280';
    ctx.beginPath();
    ctx.roundRect(x + 8, hy, w - 16, 15, 5);
    ctx.fill();
    // 盔角（兩隻、向上外彎）
    ctx.fillStyle = '#8a93a5';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * (w / 2 - 9), hy + 5);
      ctx.quadraticCurveTo(cx + s * (w / 2 - 1), hy - 4, cx + s * (w / 2 - 4), hy - 10);
      ctx.quadraticCurveTo(cx + s * (w / 2 - 9), hy - 4, cx + s * (w / 2 - 12), hy + 2);
      ctx.closePath();
      ctx.fill();
    }
    // 盔縫（眼縫）：TELEGRAPH 琥珀色高頻閃爍
    const slitY = hy + 6.5;
    if (this.state === 'TELEGRAPH') {
      const on = Math.floor(this.stateT * 16) % 2 === 0;
      ctx.save();
      ctx.shadowColor = 'rgba(255,180,60,0.95)';
      ctx.shadowBlur = on ? 9 : 4;
      ctx.fillStyle = on ? '#ffb43c' : '#8a5a16';
      ctx.fillRect(x + 11, slitY, w - 22, 3.5);
      ctx.restore();
    } else {
      ctx.fillStyle = '#14161c';
      ctx.fillRect(x + 11, slitY, w - 22, 3.5);
      if (!dazed) {
        // 縫內微弱眼光
        ctx.fillStyle = 'rgba(255,210,120,0.55)';
        ctx.fillRect(cx + f * 4 - 2, slitY + 0.8, 4, 2);
      }
    }

    // ---- 鐵盾（CHARGE 時前推；BLOCKED 時更前推舉盾）----
    const adv = charging ? 7 : this.state === 'BLOCKED' ? 5 : 0;
    const sx = f > 0 ? x + w - 5 + adv : x - 4 - adv;
    ctx.fillStyle = '#7d8494';
    ctx.beginPath();
    ctx.roundRect(sx, y + 11 + droop, 9, h - 21, 3);
    ctx.fill();
    ctx.strokeStyle = '#4a5160';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx + 1.5, y + 13 + droop, 6, h - 25);
    // 盾釘
    ctx.fillStyle = '#3a3f4a';
    ctx.beginPath();
    ctx.arc(sx + 4.5, y + 15 + droop, 1.2, 0, Math.PI * 2);
    ctx.arc(sx + 4.5, y + h - 13, 1.2, 0, Math.PI * 2);
    ctx.fill();

    // ---- STAGGERED：頭頂三顆環繞暈眩星星 ----
    if (this.state === 'STAGGERED' && !this.dead) {
      for (let i = 0; i < 3; i++) {
        const a = this.walkT * 2.4 + i * (Math.PI * 2 / 3);
        drawStar(ctx, cx + Math.cos(a) * 15, y - 9 + Math.sin(a) * 4.5,
          4.4, '#ffd75e');
      }
    }

    // ---- BLOCKED：盾面黃色火花 ----
    for (const s of this.blockSparks) {
      ctx.globalAlpha = Math.max(0, Math.min(1, s.life / 0.22));
      ctx.fillStyle = '#ffd75e';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 1.4 + s.life * 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.restore();
    this.drawFlash(ctx);
  }

  // TELEGRAPH 的白閃覆蓋層改由琥珀色盔縫高頻閃爍呈現（見 draw）
  drawFlash(ctx) {
    if (this.state === 'TELEGRAPH') return;
    super.drawFlash(ctx);
  }
}

// 供 entityManager 使用：地圖代號 → 類別對照
export const ENEMY_MAP_CODES = {
  3: PatrolCrawler,
  8: WingedFlyer,
  13: ShieldGuard,
};

export { overlap };
