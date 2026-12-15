// =============================================================
// entities/items.js — 道具實體
//
//   QuestionTotem（地圖代號 2）：瑪利歐問問方塊造型的圖騰柱。
//     從下方頂撞（玩家上升中、頭部頂到方塊底面）或近戰揮砍皆可觸發，
//     觸發後噴出金幣（PhysicsCoin），25% 機率改噴槍拾取物（GunPickup）、
//     否則噴能量球（EnergyOrb），方塊轉為用過狀態。
//   PhysicsCoin：受重力彈跳、靠近玩家會被磁力吸引的gold coins。
//   EnergyOrb：能量球，飄浮後追向玩家，拾取回 1 點 HP（上限 maxHp）。
//   GunPickup：槍拾取物（問號磚稀有掉落），輕追蹤後被拾取，
//     輸出 frameEvents.pickupGun，遊戲端據以設定 player.hasGun。
//   WonderSeed（地圖代號 12）：奇蹟種子。玩家碰觸後由 manager 啟動
//     15 秒奇蹟時間（地面怪同步跳 + 畫面頂端金幣雨）。
//
// 速度單位：px/frame @60fps（套用時乘 f = dt * 60）。
// =============================================================

const SOLID_TILE = 1;

const GUN_DROP_CHANCE = 0.25; // 問號磚噴出槍的機率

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

// =============================================================
// QuestionTotem — 問問圖騰（代號 2）
// =============================================================
export class QuestionTotem {
  constructor(x, y, tileSize) {
    this.type = 'item';
    this.x = x; this.y = y;
    this.w = tileSize; this.h = tileSize;
    this.used = false;
    this.bumpT = 0;        // 頂撞/觸發時的彈跳動畫
    this.glowT = 0;        // 待觸發提示微光
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }

  // 是否為固體（供 entityManager collision 使用；問問方塊可站立/頂撞）
  isSolid() { return true; }

  update(dt, world) {
    if (this.bumpT > 0) this.bumpT -= dt;
    if (!this.used) this.glowT += dt;
  }

  // 觸發：由 entityManager 在偵測到「頂撞」或「揮砍」時呼叫。
  // 回傳是否成功觸發。
  trigger(world) {
    if (this.used) return false;
    this.used = true;
    this.bumpT = 0.18;
    const fe = world.frameEvents;
    fe.soundEvents.push('block-open');
    // 噴出 2 金幣 +（25% 機率槍拾取物，否則 1 顆能量球）（由 manager 提供的生成回呼）
    if (world.spawnCoin) {
      world.spawnCoin(this.x + this.w * 0.3, this.y - 6, -1.5 - Math.random(), -7);
      world.spawnCoin(this.x + this.w * 0.7, this.y - 6, 1.5 + Math.random(), -7.5);
    }
    if (Math.random() < GUN_DROP_CHANCE && world.spawnGun) {
      world.spawnGun(this.x + this.w / 2 - 9, this.y - 14);
    } else if (world.spawnOrb) {
      world.spawnOrb(this.x + this.w / 2 - 7, this.y - 10);
    }
    return true;
  }

  draw(ctx) {
    const bump = this.bumpT > 0 ? Math.sin((1 - this.bumpT / 0.18) * Math.PI) * 5 : 0;
    const y = this.y - bump;
    ctx.save();
    if (this.used) {
      // 用過：灰褐石塊 + 四角铆釘
      ctx.fillStyle = '#8a6d3b';
      ctx.beginPath();
      ctx.roundRect(this.x + 1, y + 1, this.w - 2, this.h - 2, 4);
      ctx.fill();
      ctx.strokeStyle = '#5c4726';
      ctx.lineWidth = 2;
      ctx.strokeRect(this.x + 3, y + 3, this.w - 6, this.h - 6);
      ctx.fillStyle = '#5c4726';
      for (const [dx, dy] of [[6, 6], [this.w - 6, 6], [6, this.h - 6], [this.w - 6, this.h - 6]]) {
        ctx.beginPath();
        ctx.arc(this.x + dx, y + dy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // 待觸發：金黃問問方塊 + 微光呼吸
      const glow = 0.5 + 0.5 * Math.sin(this.glowT * 3);
      ctx.fillStyle = '#f5a623';
      ctx.beginPath();
      ctx.roundRect(this.x + 1, y + 1, this.w - 2, this.h - 2, 4);
      ctx.fill();
      ctx.fillStyle = `rgba(255,240,180,${0.15 + glow * 0.2})`;
      ctx.beginPath();
      ctx.roundRect(this.x + 3, y + 3, this.w - 6, this.h - 6, 3);
      ctx.fill();
      ctx.strokeStyle = '#a86f10';
      ctx.lineWidth = 2;
      ctx.strokeRect(this.x + 3, y + 3, this.w - 6, this.h - 6);
      // 問號
      ctx.fillStyle = '#7a4a08';
      ctx.font = `bold ${Math.floor(this.h * 0.6)}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', this.x + this.w / 2, y + this.h / 2 + 1);
      // 四角铆釘
      ctx.fillStyle = '#a86f10';
      for (const [dx, dy] of [[6, 6], [this.w - 6, 6], [6, this.h - 6], [this.w - 6, this.h - 6]]) {
        ctx.beginPath();
        ctx.arc(this.x + dx, y + dy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

// =============================================================
// PhysicsCoin — 物理金幣：重力彈跳 + 磁力吸引
// =============================================================
const COIN_GRAVITY = 0.35;
const COIN_MAGNET_RANGE = 130;

export class PhysicsCoin {
  constructor(x, y, vx, vy) {
    this.type = 'coin';
    this.x = x; this.y = y;
    this.w = 14; this.h = 14;
    this.vx = vx; this.vy = vy;
    this.grounded = false;
    this.spin = Math.random() * Math.PI * 2;
    this.life = 15;          // 15 秒後消失（最後 2 秒閃爍提示）
    this.collected = false;
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }
  get centerX() { return this.x + this.w / 2; }
  get centerY() { return this.y + this.h / 2; }

  update(dt, world) {
    if (this.collected) { this.remove = true; return; }
    const { mapGrid, tileSize: ts, player } = world;
    const f = dt * 60;
    this.life -= dt;
    if (this.life <= 0) { this.remove = true; return; }
    this.spin += dt * 8;

    // 磁力吸引：玩家靠近時導向玩家並忽略重力
    let magnet = false;
    if (player && !player.dead) {
      const dx = player.centerX - this.centerX;
      const dy = player.centerY - this.centerY;
      const dist = Math.hypot(dx, dy);
      if (dist < COIN_MAGNET_RANGE && dist > 1) {
        magnet = true;
        const pull = 0.7 * f;
        this.vx += (dx / dist) * pull;
        this.vy += (dy / dist) * pull;
        const sp = Math.hypot(this.vx, this.vy);
        if (sp > 9) { this.vx = this.vx / sp * 9; this.vy = this.vy / sp * 9; }
      }
    }

    if (!magnet) {
      // 重力 + 地面彈跳
      this.vy += COIN_GRAVITY * f;
      if (this.vy > 10) this.vy = 10;
      // 垂直
      const oldY = this.y;
      this.y += this.vy * f;
      this.grounded = false;
      if (this.coinSolid(mapGrid, ts, oldY)) {
        if (this.vy > 0) {
          const r = Math.floor((this.y + this.h - 0.01) / ts);
          this.y = r * ts - this.h;
          this.vy = -this.vy * 0.55;      // 彈跳衰減
          if (Math.abs(this.vy) < 1) this.vy = 0;
          this.vx *= 0.85;                 // 地面摩擦
          this.grounded = true;
        } else {
          const r = Math.floor(this.y / ts);
          this.y = (r + 1) * ts;
          this.vy = 0;
        }
      }
      // 水平
      const oldX = this.x;
      this.x += this.vx * f;
      if (this.coinSolid(mapGrid, ts, null)) {
        this.x = oldX;
        this.vx = -this.vx * 0.6;
      }
    } else {
      // 磁力飛行時直接穿越（導向玩家路徑簡化）
      this.x += this.vx * f;
      this.y += this.vy * f;
    }

    // 拾取判定
    if (player && !player.dead && overlap(this.bounds, player)) {
      this.collected = true;
      this.remove = true;
      world.frameEvents.coinsGained += 1;
      world.frameEvents.soundEvents.push('coin');
    }
  }

  coinSolid(mapGrid, ts, oldY) {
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

  draw(ctx) {
    // 最後 2 秒閃爍
    if (this.life < 2 && Math.floor(this.life * 8) % 2 === 0) return;
    const cx = this.x + this.w / 2;
    const cy = this.y + this.h / 2;
    const sx = Math.abs(Math.cos(this.spin)); // 旋轉壓扁效果
    const r = this.w / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(Math.max(0.15, sx), 1);
    // Geo 礦石：不規則多邊形 + 金色漸層
    const grad = ctx.createLinearGradient(0, -r, 0, r);
    grad.addColorStop(0, '#ffe9a0');
    grad.addColorStop(0.5, '#ffd23e');
    grad.addColorStop(1, '#b8860b');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-r * 0.9, -r * 0.3);
    ctx.lineTo(-r * 0.35, -r * 0.95);
    ctx.lineTo(r * 0.5, -r * 0.8);
    ctx.lineTo(r * 0.95, -r * 0.1);
    ctx.lineTo(r * 0.6, r * 0.8);
    ctx.lineTo(-r * 0.3, r * 0.95);
    ctx.lineTo(-r * 0.95, r * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#8a6510';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // 金色 sheen 高光（隨 spin 相位移動）
    const sheenX = Math.sin(this.spin * 1.3) * r * 0.45;
    ctx.fillStyle = 'rgba(255,250,220,0.85)';
    ctx.beginPath();
    ctx.ellipse(sheenX, -r * 0.3, r * 0.28, r * 0.16, -0.5, 0, Math.PI * 2);
    ctx.fill();
    // 礦石斑點
    ctx.fillStyle = 'rgba(138,101,16,0.6)';
    ctx.beginPath();
    ctx.arc(r * 0.25, r * 0.3, 1.4, 0, Math.PI * 2);
    ctx.arc(-r * 0.4, r * 0.1, 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// =============================================================
// EnergyOrb — 能量球：噴出後飄浮，追向玩家；拾取回 1 HP
// =============================================================
export class EnergyOrb {
  constructor(x, y) {
    this.type = 'orb';
    this.x = x; this.y = y;
    this.w = 14; this.h = 14;
    this.vx = (Math.random() - 0.5) * 2;
    this.vy = -4;
    this.t = 0;
    this.homing = false;
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }
  get centerX() { return this.x + this.w / 2; }
  get centerY() { return this.y + this.h / 2; }

  update(dt, world) {
    const { player } = world;
    const f = dt * 60;
    this.t += dt;

    if (!this.homing && this.t > 0.4) this.homing = true;

    if (this.homing && player && !player.dead) {
      const dx = player.centerX - this.centerX;
      const dy = player.centerY - this.centerY;
      const dist = Math.max(1, Math.hypot(dx, dy));
      this.vx += (dx / dist) * 0.8 * f;
      this.vy += (dy / dist) * 0.8 * f;
      const sp = Math.hypot(this.vx, this.vy);
      if (sp > 8) { this.vx = this.vx / sp * 8; this.vy = this.vy / sp * 8; }
    } else {
      this.vy += 0.15 * f; // 輕微重力飄浮
    }
    this.x += this.vx * f;
    this.y += this.vy * f;

    if (player && !player.dead && overlap(this.bounds, player)) {
      // 拾取：邊界——只讀玩家 HP，回血由遊戲端於 maxHp 上限內套用
      if (player.hp < player.maxHp) world.frameEvents.healed += 1;
      world.frameEvents.soundEvents.push('orb');
      this.remove = true;
    }
    // 超過 8 秒未拾取則消失
    if (this.t > 8) this.remove = true;
  }

  draw(ctx) {
    const cx = this.x + this.w / 2;
    const cy = this.y + this.h / 2;
    const pulse = 0.7 + 0.3 * Math.sin(this.t * 8);
    ctx.save();
    // 光暈
    const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, 12);
    grad.addColorStop(0, `rgba(140,220,255,${0.9 * pulse})`);
    grad.addColorStop(1, 'rgba(140,220,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 12, 0, Math.PI * 2);
    ctx.fill();
    // 核心：soul 火焰形（帶光暈脈動）
    ctx.save();
    ctx.shadowColor = 'rgba(140,220,255,0.95)';
    ctx.shadowBlur = 8 * pulse;
    ctx.fillStyle = '#bfeaff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5.5);
    ctx.quadraticCurveTo(cx + 4, cy - 1, cx + 2.6, cy + 3);
    ctx.quadraticCurveTo(cx, cy + 5.5, cx - 2.6, cy + 3);
    ctx.quadraticCurveTo(cx - 4, cy - 1, cx, cy - 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }
}

// =============================================================
// GunPickup — 槍拾取物（問號磚稀有掉落）
// =============================================================

export class GunPickup {
  constructor(x, y) {
    this.type = 'pickup';
    this.x = x; this.y = y;
    this.w = 18; this.h = 12;
    this.vx = (Math.random() - 0.5) * 1.2;
    this.vy = -3.5;
    this.t = 0;
    this.homing = false;
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }
  get centerX() { return this.x + this.w / 2; }
  get centerY() { return this.y + this.h / 2; }

  update(dt, world) {
    const { player } = world;
    const f = dt * 60;
    this.t += dt;

    // 0.5 秒後輕度追蹤玩家（比能量球弱，保留「撿道具」感）
    if (!this.homing && this.t > 0.5) this.homing = true;
    if (this.homing && player && !player.dead) {
      const dx = player.centerX - this.centerX;
      const dy = player.centerY - this.centerY;
      const dist = Math.max(1, Math.hypot(dx, dy));
      this.vx += (dx / dist) * 0.6 * f;
      this.vy += (dy / dist) * 0.6 * f;
      const sp = Math.hypot(this.vx, this.vy);
      if (sp > 6) { this.vx = this.vx / sp * 6; this.vy = this.vy / sp * 6; }
    } else {
      this.vy += 0.12 * f; // 輕微重力飄浮
    }
    this.x += this.vx * f;
    this.y += this.vy * f;

    if (player && !player.dead && overlap(this.bounds, player)) {
      // 拾取：邊界——只輸出事件，hasGun 由遊戲端套用
      world.frameEvents.pickupGun = true;
      world.frameEvents.soundEvents.push('powerup');
      this.remove = true;
    }
  }

  draw(ctx) {
    const cx = this.centerX;
    const cy = this.centerY + Math.sin(this.t * 3) * 2; // 浮空擺動
    ctx.save();
    // 金色光暈（脈動）
    const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, 14);
    grad.addColorStop(0, `rgba(255,210,90,${0.55 + 0.25 * Math.sin(this.t * 6)})`);
    grad.addColorStop(1, 'rgba(255,210,90,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fill();
    // 像素手槍（朝右）
    ctx.translate(cx - 9, cy - 5);
    ctx.fillStyle = '#3b3b46';
    ctx.fillRect(0, 1, 16, 5);   // 槍身/滑套
    ctx.fillStyle = '#5a5a68';
    ctx.fillRect(0, 1, 16, 2);   // 上_highlight
    ctx.fillStyle = '#6b4a2b';
    ctx.fillRect(2, 6, 5, 7);    // 握把
    ctx.fillStyle = '#2b2b33';
    ctx.fillRect(14, 0, 3, 3);   // 準星
    ctx.restore();
  }
}

// =============================================================
// WonderSeed — 奇蹟種子（代號 12）
// 玩家碰觸即消耗，透過 world.setWonder 通知 manager：
//   wonderTimer = 15.0 秒，其間
//   (a) 所有地面巡邏怪每 1.2s 同步跳起（vy = -6）
//   (b) manager 每 0.8s 於畫面頂端隨機 X 生成受重力的 PhysicsCoin（金幣雨）
// =============================================================
export class WonderSeed {
  constructor(x, y, tileSize) {
    this.type = 'item';
    this.x = x; this.y = y;
    this.w = tileSize; this.h = tileSize;
    this.t = 0;             // 光暈相位
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }

  update(dt, world) {
    this.t += dt;
    const { player } = world;
    if (player && !player.dead && overlap(this.bounds, player)) {
      if (world.setWonder) world.setWonder(15.0);
      world.frameEvents.soundEvents.push('wonder-seed');
      this.remove = true;
    }
  }

  draw(ctx) {
    const cx = this.x + this.w / 2;
    const cy = this.y + this.h / 2;
    const pulse = 0.6 + 0.4 * Math.sin(this.t * 4);
    ctx.save();
    // 外圈金綠光暈
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 15);
    grad.addColorStop(0, `rgba(190,255,140,${0.85 * pulse})`);
    grad.addColorStop(1, 'rgba(190,255,140,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 15, 0, Math.PI * 2);
    ctx.fill();
    // 種子上半身（水滴形）
    ctx.fillStyle = '#7ed957';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 1, 6, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3f8f2f';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // 高光
    ctx.fillStyle = '#d6ffb0';
    ctx.beginPath();
    ctx.ellipse(cx - 2, cy - 2.5, 1.8, 3, -0.4, 0, Math.PI * 2);
    ctx.fill();
    // 頂部小芽
    ctx.strokeStyle = '#3f8f2f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 7);
    ctx.quadraticCurveTo(cx + 3, cy - 11, cx + 6, cy - 10);
    ctx.stroke();
    ctx.restore();
  }
}

export { overlap };
