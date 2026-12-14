// =============================================================
// entities/enemy.js — 怪物實體（瑪利歐外觀 × 空洞騎士行為節奏）
//
// 速度單位：px/frame @60fps。套用時一律乘 f = dt * 60，
// 因此任何幀率下物理結果一致（BounceMushroom 的 vy:-16 等規格值即為幀單位）。
//
// 地圖代號（與 entityManager.spawnFromMap 對應）：
//   3 = PatrolCrawler（巡邏栗子蟲）
//   8 = WingedFlyer（巡弋飛行怪）
//   9 = ShieldGuard（重甲衝鋒怪）
//   （固體地形代號 = 1；其他代號視為非固體）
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

const GRAVITY = 0.5;      // px/frame²
const MAX_FALL = 14;      // 終端速度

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
    this.kbVx = dir * (method === 'stomp' ? 2 : 4.5);
    if (method !== 'stomp') this.kbVy = -2.5;
    frameEvents.soundEvents.push(this.hp <= 0 ? 'enemy-defeat' : 'enemy-hit');
    if (this.hp <= 0) {
      this.dead = true;
      this.squashT = 0.35;
      this.vx = 0;
    }
    return true;
  }

  // 計時器衰減（閃白/無敵/擊退）
  tickTimers(dt) {
    const f = dt * 60;
    if (this.hitFlash > 0) this.hitFlash -= dt;
    if (this.invuln > 0) this.invuln -= dt;
    // 擊退衰減
    this.x += this.kbVx * f;
    this.y += this.kbVy * f;
    this.kbVx *= Math.pow(0.85, f);
    this.kbVy *= Math.pow(0.85, f);
    if (Math.abs(this.kbVx) < 0.05) this.kbVx = 0;
    if (Math.abs(this.kbVy) < 0.05) this.kbVy = 0;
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

  // 垂直移動 + 落地/頂棚判定（含重力）
  moveY(dy, mapGrid, ts, applyGravity = true) {
    if (applyGravity) {
      this.vy += GRAVITY * (dy === null ? 0 : 1);
    }
    this.grounded = false;
    if (dy === null) return;
    const oldY = this.y;
    this.y += dy;
    if (this.solidOverlap(mapGrid, ts)) {
      this.y = oldY;
      if (dy > 0) {
        // 落地：貼齊地格頂面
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

  // 死亡壓扁動畫計時，播完標記移除
  tickDeath(dt) {
    if (!this.dead) return;
    this.squashT -= dt;
    if (this.squashT <= 0) this.remove = true;
  }

  // 閃白覆蓋層（各子類 draw 完自己後呼叫）
  drawFlash(ctx) {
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
    this.speed = 1.2;
    this.vx = -this.speed;
    this.walkT = 0; // 腳步動畫相位
  }

  update(dt, world) {
    if (this.dead) { this.tickDeath(dt); return; }
    const { mapGrid, tileSize: ts } = world;
    const f = dt * 60;
    this.tickTimers(dt);
    this.walkT += f * 0.2;

    // 巡邏方向（擊退期間不主動移動）
    if (this.kbVx === 0 && this.invuln <= 0.25) {
      this.vx = this.facing * this.speed;
    } else {
      this.vx = 0;
    }

    this.moveX((this.vx + this.kbVx) * f, mapGrid, ts);
    if (this.hitWall) this.facing *= -1;
    else if (this.grounded && !this.groundAhead(mapGrid, ts)) {
      this.facing *= -1; // 懸崖轉向
    }

    this.vy += GRAVITY * f;
    if (this.vy > MAX_FALL) this.vy = MAX_FALL;
    this.moveY(this.vy * f, mapGrid, ts, false);
    this.tickDeath(dt);
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    if (this.dead) {
      // 壓扁
      const sq = 1 - Math.max(0, this.squashT) / 0.35;
      ctx.globalAlpha = 1 - sq * 0.7;
      ctx.translate(x + w / 2, y + h);
      ctx.scale(1 + sq * 0.6, Math.max(0.15, 1 - sq));
      ctx.translate(-(x + w / 2), -(y + h));
    }
    // 瑪利歐風栗子蟲：棕色圓頂身體 + 兩隻大腳 + 怒眼
    const step = Math.sin(this.walkT) * 2;
    // 腳
    ctx.fillStyle = '#7a3b12';
    ctx.beginPath();
    ctx.ellipse(x + w * 0.28, y + h - 2 + step, 7, 4, 0, 0, Math.PI * 2);
    ctx.ellipse(x + w * 0.72, y + h - 2 - step, 7, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    // 身體
    ctx.fillStyle = '#b5651d';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h * 0.55, w / 2, h * 0.52, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8a4a12';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h * 0.72, w * 0.42, h * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    // 眼（朝 facing 方向）
    const ex = x + w / 2 + this.facing * 4;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(ex - 4, y + h * 0.42, 3.4, 4.4, 0, 0, Math.PI * 2);
    ctx.ellipse(ex + 4, y + h * 0.42, 3.4, 4.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a1a1a';
    ctx.beginPath();
    ctx.arc(ex - 4 + this.facing, y + h * 0.46, 1.7, 0, Math.PI * 2);
    ctx.arc(ex + 4 + this.facing, y + h * 0.46, 1.7, 0, Math.PI * 2);
    ctx.fill();
    // 怒眉
    ctx.strokeStyle = '#3d2008';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ex - 8, y + h * 0.28);
    ctx.lineTo(ex - 1, y + h * 0.36);
    ctx.moveTo(ex + 8, y + h * 0.28);
    ctx.lineTo(ex + 1, y + h * 0.36);
    ctx.stroke();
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
    if (this.dead) { this.tickDeath(dt); return; }
    const { player } = world;
    const f = dt * 60;
    this.tickTimers(dt);
    this.t += dt * 3;

    if (player && !player.dead) {
      const dx = player.centerX - this.centerX;
      const dy = player.centerY - this.centerY;
      const dist = Math.hypot(dx, dy);
      if (this.state === 'IDLE' && dist < this.CHASE_RANGE) this.state = 'CHASE';
      if (this.state === 'CHASE' && dist > this.LEAVE_RANGE) this.state = 'IDLE';
    }

    if (this.state === 'IDLE') {
      // 上下漂浮 + 緩慢水平巡弋
      this.y = this.homeY + Math.sin(this.t) * 12 - this.h / 2;
      this.x += Math.cos(this.t * 0.6) * 0.4 * f;
      this.facing = Math.cos(this.t * 0.6) > 0 ? 1 : -1;
    } else {
      // CHASE：朝玩家俯衝加速
      const dx = player.centerX - this.centerX;
      const dy = player.centerY - this.centerY;
      const dist = Math.max(1, Math.hypot(dx, dy));
      this.vx += (dx / dist) * 0.35 * f;
      this.vy += (dy / dist) * 0.35 * f;
      const sp = Math.hypot(this.vx, this.vy);
      const maxSp = 4.2;
      if (sp > maxSp) { this.vx = this.vx / sp * maxSp; this.vy = this.vy / sp * maxSp; }
      this.x += this.vx * f;
      this.y += this.vy * f;
      this.facing = this.vx >= 0 ? 1 : -1;
      if (Math.abs(this.vx) > 0.3) this.vx *= Math.pow(0.98, f);
      if (Math.abs(this.vy) > 0.3) this.vy *= Math.pow(0.98, f);
    }
    this.tickDeath(dt);
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    if (this.dead) {
      const sq = 1 - Math.max(0, this.squashT) / 0.35;
      ctx.globalAlpha = 1 - sq * 0.7;
      ctx.translate(x + w / 2, y + h / 2);
      ctx.scale(1 + sq * 0.5, Math.max(0.15, 1 - sq));
      ctx.translate(-(x + w / 2), -(y + h / 2));
    }
    const flap = Math.sin(this.t * 6) * 0.7;
    // 翅膀（身後兩片，扇動）
    ctx.fillStyle = 'rgba(190,205,225,0.85)';
    for (const s of [-1, 1]) {
      ctx.save();
      ctx.translate(x + w / 2 + s * (w / 2 - 2), y + h * 0.35);
      ctx.rotate(s * (0.5 + flap));
      ctx.beginPath();
      ctx.ellipse(s * 8, 0, 10, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // 身體（灰藍、空洞騎士蒼蠅感）
    ctx.fillStyle = '#5a6b85';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#41506a';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h * 0.68, w * 0.38, h * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    // 大眼
    const ex = x + w / 2 + this.facing * 3;
    ctx.fillStyle = '#f5f0e6';
    ctx.beginPath();
    ctx.ellipse(ex, y + h * 0.4, 6, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#141414';
    ctx.beginPath();
    ctx.arc(ex + this.facing * 1.5, y + h * 0.44, 2.6, 0, Math.PI * 2);
    ctx.fill();
    // 小口器
    ctx.fillStyle = '#2c3550';
    ctx.beginPath();
    ctx.moveTo(ex - 3, y + h * 0.72);
    ctx.lineTo(ex + 3, y + h * 0.72);
    ctx.lineTo(ex, y + h * 0.88);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    this.drawFlash(ctx);
  }
}

// =============================================================
// ShieldGuard — 重甲衝鋒怪（代號 9）
// 狀態機：PATROL → TELEGRAPH(0.6s 閃白蓄力) → CHARGE(0.5s 高速衝刺)
//         → COOLDOWN(1.0s 硬直) → PATROL
// =============================================================
const SG_TELEGRAPH = 0.6;
const SG_CHARGE = 0.5;
const SG_COOLDOWN = 1.0;

export class ShieldGuard extends Enemy {
  constructor(x, y, tileSize) {
    super(x + (tileSize - 38) / 2, y + tileSize - 42, 38, 42);
    this.hp = 3; this.maxHp = 3;
    this.speed = 0.9;
    this.chargeSpeed = 7;
    this.state = 'PATROL';
    this.stateT = 0;
    this.lockedDir = -1; // 蓄力結束鎖定的衝刺方向
    this.vx = -this.speed;
    this.walkT = 0;
  }

  setState(s) {
    this.state = s;
    this.stateT = s === 'TELEGRAPH' ? SG_TELEGRAPH
                : s === 'CHARGE' ? SG_CHARGE
                : s === 'COOLDOWN' ? SG_COOLDOWN : 0;
  }

  update(dt, world) {
    if (this.dead) { this.tickDeath(dt); return; }
    const { mapGrid, tileSize: ts, player } = world;
    const f = dt * 60;
    this.tickTimers(dt);
    this.stateT -= dt;
    this.walkT += f * 0.15;

    switch (this.state) {
      case 'PATROL': {
        this.vx = this.facing * this.speed;
        this.moveX((this.vx + this.kbVx) * f, mapGrid, ts);
        if (this.hitWall) this.facing *= -1;
        else if (this.grounded && !this.groundAhead(mapGrid, ts)) this.facing *= -1;
        // 偵測玩家：水平 240px 內、高度差 60px 內 → 進入 TELEGRAPH
        if (player && !player.dead && this.kbVx === 0) {
          const dx = Math.abs(player.centerX - this.centerX);
          const dy = Math.abs(player.centerY - this.centerY);
          if (dx < 240 && dy < 60) {
            this.lockedDir = player.centerX > this.centerX ? 1 : -1;
            this.facing = this.lockedDir;
            this.setState('TELEGRAPH');
          }
        }
        break;
      }
      case 'TELEGRAPH': {
        // 原地蓄力閃白光（hitFlash 持續刷新）
        this.vx = 0;
        this.hitFlash = Math.max(this.hitFlash, 0.05);
        this.moveX(this.kbVx * f, mapGrid, ts);
        if (this.stateT <= 0) {
          this.setState('CHARGE');
          world.frameEvents.soundEvents.push('guard-charge');
        }
        break;
      }
      case 'CHARGE': {
        this.vx = this.lockedDir * this.chargeSpeed;
        this.facing = this.lockedDir;
        this.moveX((this.vx + this.kbVx) * f, mapGrid, ts);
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
        this.vx = 0;
        this.moveX(this.kbVx * f, mapGrid, ts);
        if (this.stateT <= 0) this.setState('PATROL');
        break;
      }
    }

    this.vy += GRAVITY * f;
    if (this.vy > MAX_FALL) this.vy = MAX_FALL;
    this.moveY(this.vy * f, mapGrid, ts, false);
    this.tickDeath(dt);
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    if (this.dead) {
      const sq = 1 - Math.max(0, this.squashT) / 0.35;
      ctx.globalAlpha = 1 - sq * 0.7;
      ctx.translate(x + w / 2, y + h);
      ctx.scale(1 + sq * 0.5, Math.max(0.15, 1 - sq));
      ctx.translate(-(x + w / 2), -(y + h));
    }
    // 重甲騎士：深灰身 + 頭盔 + 面前盾牌 + 紅色羽飾
    const step = this.state === 'PATROL' ? Math.sin(this.walkT * 2) * 1.5 : 0;
    // 腳
    ctx.fillStyle = '#3a3f4a';
    ctx.fillRect(x + 6, y + h - 6 + step, 9, 6);
    ctx.fillRect(x + w - 15, y + h - 6 - step, 9, 6);
    // 身體
    ctx.fillStyle = '#6b7280';
    ctx.beginPath();
    ctx.roundRect(x + 4, y + 10, w - 8, h - 16, 6);
    ctx.fill();
    ctx.fillStyle = '#565d6b';
    ctx.beginPath();
    ctx.roundRect(x + 4, y + h * 0.55, w - 8, h * 0.3, 4);
    ctx.fill();
    // 頭盔
    ctx.fillStyle = '#7d8494';
    ctx.beginPath();
    ctx.roundRect(x + 8, y, w - 16, 14, 5);
    ctx.fill();
    ctx.fillStyle = '#14161c'; // 面罩縫
    ctx.fillRect(x + 10, y + 6, w - 20, 3.5);
    // 紅羽飾
    ctx.fillStyle = '#c0392b';
    ctx.beginPath();
    ctx.moveTo(x + w / 2 - 3, y - 6);
    ctx.quadraticCurveTo(x + w / 2, y - 12, x + w / 2 + 5, y - 5);
    ctx.lineTo(x + w / 2 + 2, y + 1);
    ctx.closePath();
    ctx.fill();
    // 盾牌（面向方向）
    const sx = this.facing > 0 ? x + w - 6 : x - 2;
    ctx.fillStyle = this.state === 'TELEGRAPH' ? '#e8e8f0' : '#9aa3b5';
    ctx.beginPath();
    ctx.roundRect(sx, y + 8, 8, h - 18, 3);
    ctx.fill();
    ctx.strokeStyle = '#4a5160';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx + 1.5, y + 10, 5, h - 22);
    // 狀態提示：蓄力時頭頂驚嘆號
    if (this.state === 'TELEGRAPH') {
      ctx.fillStyle = '#ffd76a';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('!', x + w / 2, y - 8);
    }
    ctx.restore();
    this.drawFlash(ctx);
  }
}

// 供 entityManager 使用：地圖代號 → 類別對照
export const ENEMY_MAP_CODES = {
  3: PatrolCrawler,
  8: WingedFlyer,
  9: ShieldGuard,
};

export { overlap };
