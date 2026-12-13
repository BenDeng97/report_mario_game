// ============================================================
// entities/items.js — 道具模組（Member B）
// 提供 Geo（重力彈跳金幣）、SoulTotem（靈魂圖騰）、
// AbilityRelic（能力徽章），以及 SoulOrb（回血靈魂球，
// 由 SoulTotem 噴出）。
//
// 統一介面：
//   update(dt, mapGrid, player)
//   draw(ctx)
//   getBounds()  -> { x, y, width, height }
//   onCollide(player) -> { hurtPlayer, bouncePlayer, geoGained, heal }
//
// 附加介面：
//   SoulTotem.hit()          被玩家攻擊時呼叫，觸發噴發
//   SoulTotem.drainSpawns()  取出本次噴出的子實體（Geo/SoulOrb）
// ============================================================

const GRAVITY = 900;
const TILE = 32;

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

// ------------------------------------------------------------
// Geo：掉落後受重力彈跳、靠近玩家會被磁力吸引的金幣。
// ------------------------------------------------------------
export class Geo {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = 14;
    this.height = 14;
    this.value = options.value ?? 1;
    // 噴發初速（帶隨機散射）
    this.vx = options.vx ?? (Math.random() - 0.5) * 160;
    this.vy = options.vy ?? -(120 + Math.random() * 160);
    this.resting = false;      // 已落地靜止
    this.collected = false;
    this.magnetRange = options.magnetRange ?? 90;
    this.t = Math.random() * Math.PI * 2;
    this.age = 0;
  }

  update(dt, mapGrid, player) {
    if (this.collected) return;
    this.age += dt;
    this.t += dt;

    // 磁力吸引：玩家靠近時被吸向玩家
    if (player) {
      const pc = centerOf(player);
      const gc = centerOf(this);
      const dist = Math.hypot(pc.x - gc.x, pc.y - gc.y);
      if (dist < this.magnetRange && dist > 1) {
        const pull = 600 * (1 - dist / this.magnetRange);
        this.vx += ((pc.x - gc.x) / dist) * pull * dt;
        this.vy += ((pc.y - gc.y) / dist) * pull * dt;
        this.resting = false;
      }
    }

    if (!this.resting) {
      // 重力 + 位移
      this.vy += GRAVITY * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // 與地形碰撞：落地彈跳、側牆反彈
      const col = Math.floor((this.x + this.width / 2) / TILE);

      // 垂直：腳下有地面 -> 彈跳
      const feetRow = Math.floor((this.y + this.height) / TILE);
      if (this.vy > 0 && tileSolid(mapGrid, col, feetRow)) {
        this.y = feetRow * TILE - this.height;
        this.vy = -this.vy * 0.45;   // 彈跳衰減
        this.vx *= 0.8;              // 摩擦
        if (Math.abs(this.vy) < 40) {
          this.vy = 0;
          this.resting = true;
        }
      }
      // 垂直：頭頂撞地 -> 反彈
      const headRow = Math.floor(this.y / TILE);
      if (this.vy < 0 && tileSolid(mapGrid, col, headRow)) {
        this.y = (headRow + 1) * TILE;
        this.vy = -this.vy * 0.4;
      }
      // 水平：側牆反彈
      const sideRow = Math.floor((this.y + this.height / 2) / TILE);
      const rightCol = Math.floor((this.x + this.width) / TILE);
      const leftCol = Math.floor(this.x / TILE);
      if (this.vx > 0 && tileSolid(mapGrid, rightCol, sideRow)) {
        this.x = rightCol * TILE - this.width;
        this.vx = -this.vx * 0.5;
      } else if (this.vx < 0 && tileSolid(mapGrid, leftCol, sideRow)) {
        this.x = (leftCol + 1) * TILE;
        this.vx = -this.vx * 0.5;
      }
    }
  }

  draw(ctx) {
    if (this.collected) return;
    const cx = this.x + this.width / 2;
    const cy = this.y + this.height / 2;
    ctx.save();

    // 旋轉的金幣光暈
    const squish = Math.abs(Math.sin(this.t * 4)) * 0.5 + 0.5;
    ctx.fillStyle = 'rgba(255,215,106,0.25)';
    ctx.beginPath();
    ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.fill();

    // 幣身
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath();
    ctx.ellipse(cx, cy, (this.width / 2) * squish, this.height / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#b8912f';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 中心菱形刻紋
    ctx.fillStyle = '#b8912f';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 3);
    ctx.lineTo(cx + 2.5, cy);
    ctx.lineTo(cx, cy + 3);
    ctx.lineTo(cx - 2.5, cy);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  onCollide(player) {
    if (this.collected) {
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    if (overlap(this.getBounds(), player.getBounds())) {
      this.collected = true;
      return {
        hurtPlayer: false,
        bouncePlayer: false,
        geoGained: this.value,
        heal: 0,
      };
    }
    return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
  }
}

// ------------------------------------------------------------
// SoulOrb：回血靈魂球（由 SoulTotem 噴出）。
// 緩慢飄向玩家，接觸後治療。
// ------------------------------------------------------------
export class SoulOrb {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = 16;
    this.height = 16;
    this.heal = options.heal ?? 1;
    this.collected = false;
    this.t = Math.random() * Math.PI * 2;
    this.vx = (Math.random() - 0.5) * 60;
    this.vy = -(60 + Math.random() * 80);
    this.attractRange = 140;
    this.age = 0;
    this.lifetime = 12; // 秒後消失
  }

  update(dt, mapGrid, player) {
    if (this.collected) return;
    this.age += dt;
    this.t += dt;
    if (this.age > this.lifetime) {
      this.collected = true;
      return;
    }

    // 先上飄後減速，再被玩家吸引
    this.vy += 60 * dt; // 微重力（靈魂緩降）
    if (player) {
      const pc = centerOf(player);
      const oc = centerOf(this);
      const dist = Math.hypot(pc.x - oc.x, pc.y - oc.y);
      if (dist < this.attractRange && dist > 1) {
        this.vx += ((pc.x - oc.x) / dist) * 300 * dt;
        this.vy += ((pc.y - oc.y) / dist) * 300 * dt;
      }
    }
    // 阻尼
    this.vx *= 1 - 1.2 * dt;
    this.vy *= 1 - 1.2 * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // 地形碰撞：防止穿透地板/牆壁（靈魂球不彈跳，僅阻擋）
    const col = Math.floor((this.x + this.width / 2) / TILE);
    const feetRow = Math.floor((this.y + this.height) / TILE);
    if (this.vy > 0 && tileSolid(mapGrid, col, feetRow)) {
      this.y = feetRow * TILE - this.height;
      this.vy = 0;
    }
    const headRow = Math.floor(this.y / TILE);
    if (this.vy < 0 && tileSolid(mapGrid, col, headRow)) {
      this.y = (headRow + 1) * TILE;
      this.vy = 0;
    }
    const sideRow = Math.floor((this.y + this.height / 2) / TILE);
    const rightCol = Math.floor((this.x + this.width) / TILE);
    const leftCol = Math.floor(this.x / TILE);
    if (this.vx > 0 && tileSolid(mapGrid, rightCol, sideRow)) {
      this.x = rightCol * TILE - this.width;
      this.vx = 0;
    } else if (this.vx < 0 && tileSolid(mapGrid, leftCol, sideRow)) {
      this.x = (leftCol + 1) * TILE;
      this.vx = 0;
    }
  }

  draw(ctx) {
    if (this.collected) return;
    const cx = this.x + this.width / 2;
    const cy = this.y + this.height / 2;
    const pulse = 1 + Math.sin(this.t * 5) * 0.15;
    ctx.save();

    // 外圈光暈
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 14 * pulse);
    grad.addColorStop(0, 'rgba(190,230,255,0.9)');
    grad.addColorStop(1, 'rgba(120,180,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 14 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // 核心
    ctx.fillStyle = '#eaf6ff';
    ctx.beginPath();
    ctx.arc(cx, cy, 5 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  onCollide(player) {
    if (this.collected) {
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    if (overlap(this.getBounds(), player.getBounds())) {
      this.collected = true;
      return {
        hurtPlayer: false,
        bouncePlayer: false,
        geoGained: 0,
        heal: this.heal,
      };
    }
    return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
  }
}

// ------------------------------------------------------------
// SoulTotem：靈魂圖騰。被攻擊（hit()）或頂撞（onCollide 時
// 玩家向上移動/揮劍）後噴出 Geo 與回血靈魂球。
// 噴發後變成空殼（不再 solid）。
// ------------------------------------------------------------
export class SoulTotem {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = 28;
    this.height = 42;
    this.burst = false;        // 是否已噴發
    this.solid = true;
    this.pendingSpawns = [];   // 待世界層收取的子實體
    this.t = Math.random() * Math.PI * 2;
    this.geoCount = options.geoCount ?? 4;
    this.orbCount = options.orbCount ?? 1;
  }

  /** 觸發噴發：生成 Geo 與 SoulOrb 至 pendingSpawns */
  triggerBurst() {
    if (this.burst) return false;
    this.burst = true;
    this.solid = false;
    const cx = this.x + this.width / 2;
    const cy = this.y + 8;
    for (let i = 0; i < this.geoCount; i++) {
      this.pendingSpawns.push(new Geo(cx - 7, cy, {
        vx: (Math.random() - 0.5) * 220,
        vy: -(160 + Math.random() * 180),
      }));
    }
    for (let i = 0; i < this.orbCount; i++) {
      this.pendingSpawns.push(new SoulOrb(cx - 8, cy, {
        vx: (Math.random() - 0.5) * 80,
        vy: -(80 + Math.random() * 60),
      }));
    }
    return true;
  }

  /** 世界層於每幀呼叫，收取噴出的子實體 */
  drainSpawns() {
    const s = this.pendingSpawns;
    this.pendingSpawns = [];
    return s;
  }

  /** 被玩家攻擊時呼叫 */
  hit() {
    return this.triggerBurst();
  }

  update(dt, mapGrid, player) {
    this.t += dt;
  }

  draw(ctx) {
    const { x, y, width, height } = this;
    ctx.save();

    if (!this.burst) {
      // 完整圖騰：發光石柱
      const glow = 0.5 + Math.sin(this.t * 3) * 0.3;
      ctx.fillStyle = `rgba(140,200,255,${0.15 + glow * 0.15})`;
      ctx.beginPath();
      ctx.arc(x + width / 2, y + 10, 18, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#39434f';
      ctx.beginPath();
      ctx.moveTo(x + 4, y + height);
      ctx.lineTo(x + 2, y + 12);
      ctx.quadraticCurveTo(x + width / 2, y - 4, x + width - 2, y + 12);
      ctx.lineTo(x + width - 4, y + height);
      ctx.closePath();
      ctx.fill();

      // 頂部靈魂核心
      ctx.fillStyle = `rgba(170,220,255,${0.7 + glow * 0.3})`;
      ctx.beginPath();
      ctx.arc(x + width / 2, y + 10, 5 + glow * 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 空殼殘骸
      ctx.fillStyle = '#2c333d';
      ctx.beginPath();
      ctx.moveTo(x + 4, y + height);
      ctx.lineTo(x + 6, y + height - 12);
      ctx.lineTo(x + width - 6, y + height - 12);
      ctx.lineTo(x + width - 4, y + height);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  /**
   * 頂撞偵測：玩家由下往上撞（vy < 0 或 headBumpTimer > 0，
   * 後者供「碰撞解析會先將 vy 歸零」的世界層使用）或正在揮劍時觸發噴發。
   * 注意：Geo 與靈魂球是「噴出」的子實體，需透過 drainSpawns()
   * 收取後由世界層加入，其 geoGained/heal 於子實體收集時計算。
   */
  onCollide(player) {
    const pb = player.getBounds();
    if (!overlap(pb, this.getBounds())) {
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    const upward = (player.velocity?.y ?? 0) < -40 || (player.headBumpTimer ?? 0) > 0;
    const headButt = upward &&
      pb.y + pb.height >= this.y + this.height - 6;
    const attacking = !!player.isAttacking;
    if (!this.burst && (headButt || attacking)) {
      this.triggerBurst();
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0, burst: true };
    }
    return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
  }
}

// ------------------------------------------------------------
// AbilityRelic：能力徽章道具。拾取後回傳 abilityGained 事件。
// ------------------------------------------------------------
export class AbilityRelic {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = 22;
    this.height = 22;
    this.ability = options.ability ?? 'dash';
    this.label = options.label ?? '能力徽章';
    this.collected = false;
    this.t = Math.random() * Math.PI * 2;
  }

  update(dt, mapGrid, player) {
    this.t += dt;
  }

  draw(ctx) {
    if (this.collected) return;
    const cx = this.x + this.width / 2;
    const cy = this.y + this.height / 2 + Math.sin(this.t * 2.5) * 4;
    ctx.save();

    // 光暈
    const glow = 0.5 + Math.sin(this.t * 4) * 0.3;
    ctx.fillStyle = `rgba(255,230,140,${0.12 + glow * 0.12})`;
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.fill();

    // 徽章本體（菱形）
    ctx.fillStyle = '#e8c76a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx + 10, cy);
    ctx.lineTo(cx, cy + 10);
    ctx.lineTo(cx - 10, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#8a6d2a';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 中心紋路
    ctx.fillStyle = '#5a4517';
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  onCollide(player) {
    if (this.collected) {
      return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    if (overlap(this.getBounds(), player.getBounds())) {
      this.collected = true;
      return {
        hurtPlayer: false,
        bouncePlayer: false,
        geoGained: 0,
        heal: 0,
        abilityGained: this.ability,
        label: this.label,
      };
    }
    return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
  }
}
