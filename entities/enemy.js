// ============================================================
// entities/enemy.js — 空洞騎士風格怪物（Member B）
// 提供 Crawlid / Vengefly / HuskGuard 三種怪物。
//
// 統一介面：
//   update(dt, mapGrid, player)  dt 為秒；mapGrid 為 [row][col]，
//                                值為真（如 1）代表該格是 solid；
//                                player 需含 { x, y, width, height }
//   draw(ctx)                    繪製自身
//   getBounds()                  回傳 { x, y, width, height }
//   onCollide(player)            回傳事件物件 { hurtPlayer, bouncePlayer, geoGained, heal }
//
// 附加介面（供世界層使用，不違反統一介面）：
//   takeDamage(n) / isDead / state / dropGeo
// ============================================================

const GRAVITY = 900;

function tileSolid(mapGrid, col, row) {
  if (!mapGrid) return false;
  const r = mapGrid[row];
  if (!r) return false;
  return !!r[col];
}

function overlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
         a.y < b.y + b.height && a.y + a.height > b.y;
}

function centerOf(e) {
  return { x: e.x + e.width / 2, y: e.y + e.height / 2 };
}

function distance(a, b) {
  const ca = centerOf(a), cb = centerOf(b);
  return Math.hypot(ca.x - cb.x, ca.y - cb.y);
}

// ------------------------------------------------------------
// (a) Crawlid：地面巡邏蟲。遇牆壁或懸崖邊緣自動轉向。
// ------------------------------------------------------------
export class Crawlid {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = 34;
    this.height = 20;
    this.speed = options.speed ?? 42;
    this.dir = options.dir ?? 1;          // 1 右 / -1 左
    this.hp = 1;
    this.maxHp = 1;
    this.isDead = false;
    this.dropGeo = options.dropGeo ?? 2;  // 死亡掉落的 Geo 數量
    this.hurtFlash = 0;                   // 受擊白閃計時
    this.walkPhase = 0;
  }

  get state() { return 'PATROL'; }

  update(dt, mapGrid, player) {
    if (this.isDead) return;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt);
    this.walkPhase += dt * 10;

    // 水平移動
    this.x += this.dir * this.speed * dt;

    // 偵測前方牆壁（身體中段高度）
    const frontCol = this.dir > 0
      ? Math.floor((this.x + this.width + 2) / 32)
      : Math.floor((this.x - 2) / 32);
    const bodyRow = Math.floor((this.y + this.height / 2) / 32);
    if (tileSolid(mapGrid, frontCol, bodyRow)) {
      this.dir *= -1;
      this.x += this.dir * this.speed * dt; // 退回一步
      return;
    }

    // 偵測前方懸崖（腳下一格無地面）
    const aheadCol = this.dir > 0
      ? Math.floor((this.x + this.width + 2) / 32)
      : Math.floor((this.x - 2) / 32);
    const feetRow = Math.floor((this.y + this.height + 4) / 32);
    if (!tileSolid(mapGrid, aheadCol, feetRow)) {
      this.dir *= -1;
      this.x += this.dir * this.speed * dt;
      return;
    }

    // 輕量重力：若腳下 suddenly 無地面（例如平台被移除）則下落貼地
    const belowRow = Math.floor((this.y + this.height + 2) / 32);
    const belowCol = Math.floor((this.x + this.width / 2) / 32);
    if (!tileSolid(mapGrid, belowCol, belowRow)) {
      this.vy = (this.vy ?? 0) + GRAVITY * dt;
      this.y += this.vy * dt;
      const landRow = Math.floor((this.y + this.height) / 32);
      if (tileSolid(mapGrid, belowCol, landRow)) {
        this.y = landRow * 32 - this.height;
        this.vy = 0;
      }
    } else {
      this.vy = 0;
    }
  }

  draw(ctx) {
    if (this.isDead) return;
    const { x, y, width, height } = this;
    ctx.save();

    // 身體：深青灰色甲蟲
    const bodyColor = this.hurtFlash > 0 ? '#ffffff' : '#3d5a5b';
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 殼紋
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + width / 2, y + 2);
    ctx.lineTo(x + width / 2, y + height - 2);
    ctx.stroke();

    // 六隻小腳（ walked 動畫 ）
    ctx.strokeStyle = '#22393a';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const lx = x + 6 + i * 10;
      const lift = Math.sin(this.walkPhase + i) * 2;
      ctx.beginPath();
      ctx.moveTo(lx, y + height - 3);
      ctx.lineTo(lx - 3, y + height + 4 + lift);
      ctx.stroke();
    }

    // 眼睛（朝向移動方向）
    ctx.fillStyle = '#ffd76a';
    const eyeX = this.dir > 0 ? x + width - 8 : x + 5;
    ctx.beginPath();
    ctx.arc(eyeX, y + 7, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  onCollide(player) {
    if (!overlap(this.getBounds(), player.getBounds())) {
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    return { hurtPlayer: true, bouncePlayer: false, geoGained: 0, heal: 0 };
  }

  takeDamage(n = 1) {
    if (this.isDead) return false;
    this.hp -= n;
    this.hurtFlash = 0.12;
    if (this.hp <= 0) {
      this.isDead = true;
      return true; // 回傳 true 表示死亡，世界層可据此掉落 Geo
    }
    return false;
  }
}

// ------------------------------------------------------------
// (b) Vengefly：懸浮飛行怪。IDLE 上下微幅漂浮；
//     玩家進入 180px 範圍切換為 CHASE 追蹤。
// ------------------------------------------------------------
export class Vengefly {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = 30;
    this.height = 24;
    this.anchorX = x;
    this.anchorY = y;
    this.hp = 1;
    this.maxHp = 1;
    this.isDead = false;
    this.dropGeo = options.dropGeo ?? 3;
    this.hurtFlash = 0;

    this.state = 'IDLE';
    this.detectRange = 180;   // 進入追蹤的距離（px）
    this.loseRange = 240;     // 脫離追蹤的距離（hysteresis，避免抖動）
    this.chaseSpeed = 130;
    this.vx = 0;
    this.vy = 0;
    this.t = Math.random() * Math.PI * 2;
  }

  get stateName() { return this.state; }

  update(dt, mapGrid, player) {
    if (this.isDead) return;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt);
    this.t += dt;

    const dist = player ? distance(this, player) : Infinity;

    // 狀態切換（含 hysteresis）
    if (this.state === 'IDLE' && dist <= this.detectRange) {
      this.state = 'CHASE';
    } else if (this.state === 'CHASE' && (!player || dist > this.loseRange)) {
      this.state = 'IDLE';
      this.vx = 0;
      this.vy = 0;
    }

    if (this.state === 'IDLE') {
      // 上下微幅漂浮，緩慢繞錨點
      this.x = this.anchorX + Math.sin(this.t * 0.8) * 10;
      this.y = this.anchorY + Math.sin(this.t * 2.2) * 8;
    } else {
      // CHASE：朝玩家中心加速
      const pc = centerOf(player);
      const cc = centerOf(this);
      const dx = pc.x - cc.x;
      const dy = pc.y - cc.y;
      const len = Math.hypot(dx, dy) || 1;
      const ax = (dx / len) * this.chaseSpeed * 4;
      const ay = (dy / len) * this.chaseSpeed * 4;
      this.vx += ax * dt;
      this.vy += ay * dt;
      // 限速
      const sp = Math.hypot(this.vx, this.vy);
      if (sp > this.chaseSpeed) {
        this.vx = (this.vx / sp) * this.chaseSpeed;
        this.vy = (this.vy / sp) * this.chaseSpeed;
      }
      // 追蹤時也做簡單地形阻擋（不穿牆）
      const nx = this.x + this.vx * dt;
      const ny = this.y + this.vy * dt;
      const col = Math.floor((nx + this.width / 2) / 32);
      const row = Math.floor((ny + this.height / 2) / 32);
      if (!tileSolid(mapGrid, col, row)) {
        this.x = nx;
        this.y = ny;
      } else {
        this.vx *= 0.5;
        this.vy *= 0.5;
      }
      // 飛行不落地：若貼地則微微上浮
      const feetRow = Math.floor((this.y + this.height + 2) / 32);
      const midCol = Math.floor((this.x + this.width / 2) / 32);
      if (tileSolid(mapGrid, midCol, feetRow)) {
        this.y -= 20 * dt;
      }
    }
  }

  draw(ctx) {
    if (this.isDead) return;
    const { x, y, width, height } = this;
    const cx = x + width / 2;
    const cy = y + height / 2;
    ctx.save();

    // 翅膀（扇動動畫）
    const flap = Math.sin(this.t * (this.state === 'CHASE' ? 26 : 14)) * 0.6;
    ctx.fillStyle = 'rgba(180,200,210,0.55)';
    ctx.beginPath();
    ctx.ellipse(cx - 8, cy - 6, 10, 5, -0.6 + flap, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + 8, cy - 6, 10, 5, 0.6 - flap, 0, Math.PI * 2);
    ctx.fill();

    // 身體：暗紅色飛蟲
    ctx.fillStyle = this.hurtFlash > 0 ? '#ffffff' : '#7a3b3b';
    ctx.beginPath();
    ctx.ellipse(cx, cy, width / 2 - 4, height / 2 - 2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 大眼
    ctx.fillStyle = '#ffe9a3';
    ctx.beginPath();
    ctx.arc(cx - 4, cy - 2, 3, 0, Math.PI * 2);
    ctx.arc(cx + 4, cy - 2, 3, 0, Math.PI * 2);
    ctx.fill();

    // 追蹤狀態紅光
    if (this.state === 'CHASE') {
      ctx.strokeStyle = 'rgba(255,80,80,0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, width / 2 + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  onCollide(player) {
    if (!overlap(this.getBounds(), player.getBounds())) {
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    return { hurtPlayer: true, bouncePlayer: false, geoGained: 0, heal: 0 };
  }

  takeDamage(n = 1) {
    if (this.isDead) return false;
    this.hp -= n;
    this.hurtFlash = 0.12;
    if (this.hp <= 0) {
      this.isDead = true;
      return true;
    }
    return false;
  }
}

// ------------------------------------------------------------
// (c) HuskGuard：菁英衝鋒怪。
//     狀態機：PATROL -> TELEGRAPH(0.6s 閃白光) -> CHARGE(0.5s)
//             -> COOLDOWN(1.0s) -> PATROL
// ------------------------------------------------------------
export class HuskGuard {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = 30;
    this.height = 40;
    this.speed = 34;          // 巡邏速度
    this.chargeSpeed = 340;   // 衝刺速度
    this.dir = options.dir ?? 1;
    this.hp = 3;
    this.maxHp = 3;
    this.isDead = false;
    this.dropGeo = options.dropGeo ?? 6;
    this.hurtFlash = 0;

    this.state = 'PATROL';
    this.stateTimer = 0;
    this.TELEGRAPH_TIME = 0.6;
    this.CHARGE_TIME = 0.5;
    this.COOLDOWN_TIME = 1.0;
    this.detectRangeX = 240;  // 水平偵測範圍
    this.detectRangeY = 70;   // 垂直容差
  }

  get stateName() { return this.state; }

  update(dt, mapGrid, player) {
    if (this.isDead) return;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt);
    this.stateTimer += dt;

    switch (this.state) {
      case 'PATROL': {
        this.x += this.dir * this.speed * dt;

        // 遇牆或懸崖轉向
        const frontCol = this.dir > 0
          ? Math.floor((this.x + this.width + 2) / 32)
          : Math.floor((this.x - 2) / 32);
        const bodyRow = Math.floor((this.y + this.height / 2) / 32);
        const feetRow = Math.floor((this.y + this.height + 4) / 32);
        const hitWall = tileSolid(mapGrid, frontCol, bodyRow);
        const noGround = !tileSolid(mapGrid, frontCol, feetRow);
        if (hitWall || noGround) {
          this.dir *= -1;
          this.x += this.dir * this.speed * dt;
        }

        // 發現玩家 -> TELEGRAPH
        if (player) {
          const pc = centerOf(player);
          const cc = centerOf(this);
          if (Math.abs(pc.x - cc.x) < this.detectRangeX &&
              Math.abs(pc.y - cc.y) < this.detectRangeY) {
            this.dir = pc.x > cc.x ? 1 : -1;
            this.state = 'TELEGRAPH';
            this.stateTimer = 0;
          }
        }
        break;
      }

      case 'TELEGRAPH': {
        // 原地閃白光預警 0.6 秒
        if (this.stateTimer >= this.TELEGRAPH_TIME) {
          this.state = 'CHARGE';
          this.stateTimer = 0;
        }
        break;
      }

      case 'CHARGE': {
        // 高速衝刺 0.5 秒；撞牆提前停止但計時 continues
        const nx = this.x + this.dir * this.chargeSpeed * dt;
        const frontCol = this.dir > 0
          ? Math.floor((nx + this.width + 2) / 32)
          : Math.floor((nx - 2) / 32);
        const bodyRow = Math.floor((this.y + this.height / 2) / 32);
        if (!tileSolid(mapGrid, frontCol, bodyRow)) {
          this.x = nx;
        } else {
          this.x += this.dir * this.chargeSpeed * dt * 0.1; // 頂住牆
        }
        if (this.stateTimer >= this.CHARGE_TIME) {
          this.state = 'COOLDOWN';
          this.stateTimer = 0;
        }
        break;
      }

      case 'COOLDOWN': {
        // 硬直 1.0 秒
        if (this.stateTimer >= this.COOLDOWN_TIME) {
          this.state = 'PATROL';
          this.stateTimer = 0;
        }
        break;
      }
    }
  }

  draw(ctx) {
    if (this.isDead) return;
    const { x, y, width, height } = this;
    ctx.save();

    // TELEGRAPH：閃白光
    const flashing = this.state === 'TELEGRAPH' &&
      Math.floor(this.stateTimer * 12) % 2 === 0;
    const baseColor = flashing ? '#ffffff'
      : this.hurtFlash > 0 ? '#ffd9d9' : '#5b4a6b';

    // 身體：高大空殼
    ctx.fillStyle = baseColor;
    ctx.beginPath();
    ctx.moveTo(x + 4, y + height);
    ctx.lineTo(x + 2, y + 10);
    ctx.quadraticCurveTo(x + width / 2, y - 6, x + width - 2, y + 10);
    ctx.lineTo(x + width - 4, y + height);
    ctx.closePath();
    ctx.fill();

    // 頭部裂縫（發光）
    ctx.fillStyle = flashing ? '#8fd3ff' : '#c9b7ff';
    ctx.beginPath();
    ctx.arc(x + width / 2 - 6, y + 12, 2.5, 0, Math.PI * 2);
    ctx.arc(x + width / 2 + 6, y + 12, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // 衝刺殘影
    if (this.state === 'CHARGE') {
      ctx.strokeStyle = 'rgba(200,180,255,0.5)';
      ctx.lineWidth = 2;
      for (let i = 1; i <= 3; i++) {
        ctx.strokeRect(x - this.dir * i * 10, y + 4, width, height - 8);
      }
    }

    // COOLDOWN：硬直暈眩標示
    if (this.state === 'COOLDOWN') {
      ctx.fillStyle = 'rgba(255,255,150,0.8)';
      for (let i = 0; i < 3; i++) {
        const a = this.stateTimer * 6 + (i * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.arc(x + width / 2 + Math.cos(a) * 12, y - 6 + Math.sin(a) * 4, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  onCollide(player) {
    if (!overlap(this.getBounds(), player.getBounds())) {
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    return { hurtPlayer: true, bouncePlayer: false, geoGained: 0, heal: 0 };
  }

  takeDamage(n = 1) {
    if (this.isDead) return false;
    this.hp -= n;
    this.hurtFlash = 0.12;
    if (this.hp <= 0) {
      this.isDead = true;
      return true;
    }
    return false;
  }
}
