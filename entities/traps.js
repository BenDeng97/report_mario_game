// ============================================================
// entities/traps.js — 陷阱模組（Member B）
// 提供 Thorns（荊棘陷阱）與 CrumblingPlatform（碎裂平台）。
//
// 統一介面：
//   update(dt, mapGrid, player)
//   draw(ctx)
//   getBounds()  -> { x, y, width, height }
//   onCollide(player) -> { hurtPlayer, bouncePlayer, geoGained, heal }
//
// 附加介面：
//   CrumblingPlatform.isSolid()  世界層做 solid 判定時呼叫；
//                                CRUMBLED 狀態回傳 false。
//   CrumblingPlatform.state      'INTACT' | 'SHAKING' | 'CRUMBLED'
// ============================================================

const TILE = 32;

function overlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
         a.y < b.y + b.height && a.y + a.height > b.y;
}

// ------------------------------------------------------------
// Thorns：荊棘陷阱。接觸即傷害玩家（hurtPlayer: true）。
// ------------------------------------------------------------
export class Thorns {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = options.width ?? 96;
    this.height = options.height ?? 18;
    this.t = 0;
  }

  update(dt, mapGrid, player) {
    this.t += dt;
  }

  draw(ctx) {
    const { x, y, width, height } = this;
    ctx.save();

    // 底座
    ctx.fillStyle = '#232a33';
    ctx.fillRect(x, y + height - 5, width, 5);

    // 荊棘尖刺（深紫黑，帶微光尖端）
    const spikeW = 12;
    const count = Math.floor(width / spikeW);
    for (let i = 0; i < count; i++) {
      const sx = x + i * spikeW;
      const h = height - 4 + Math.sin(this.t * 2 + i) * 1; // 微微顫動
      ctx.fillStyle = '#3a2f45';
      ctx.beginPath();
      ctx.moveTo(sx, y + height);
      ctx.lineTo(sx + spikeW / 2, y + height - h);
      ctx.lineTo(sx + spikeW, y + height);
      ctx.closePath();
      ctx.fill();

      // 尖端寒光
      ctx.fillStyle = 'rgba(180,160,220,0.8)';
      ctx.beginPath();
      ctx.moveTo(sx + spikeW / 2 - 1.5, y + height - h + 4);
      ctx.lineTo(sx + spikeW / 2, y + height - h);
      ctx.lineTo(sx + spikeW / 2 + 1.5, y + height - h + 4);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  onCollide(player) {
    if (overlap(this.getBounds(), player.getBounds())) {
      return { hurtPlayer: true, bouncePlayer: false, geoGained: 0, heal: 0 };
    }
    return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
  }
}

// ------------------------------------------------------------
// CrumblingPlatform：碎裂平台。
// 玩家踩上去 -> SHAKING 晃動 0.8 秒 -> CRUMBLED 碎裂（3 秒）
// -> 3 秒後重生為 INTACT。
// CRUMBLED 期間不具 solid（世界層請用 isSolid() 判定）。
// ------------------------------------------------------------
export class CrumblingPlatform {
  constructor(x, y, options = {}) {
    this.x = x;
    this.y = y;
    this.width = options.width ?? 96;
    this.height = options.height ?? 16;

    this.state = 'INTACT';
    this.SHAKING_TIME = 0.8;   // 晃動秒數
    this.CRUMBLED_TIME = 3.0;  // 碎裂後重生倒計時
    this.stateTimer = 0;
    this.debris = [];          // 碎裂碎塊粒子（內部視覺效果）
  }

  isSolid() {
    return this.state !== 'CRUMBLED';
  }

  /** 玩家是否站在本平台頂面上 */
  _playerStanding(player) {
    if (!player) return false;
    const pb = player.getBounds();
    const horizontal = pb.x < this.x + this.width && pb.x + pb.width > this.x;
    if (!horizontal) return false;
    const feet = pb.y + pb.height;
    const onTop = feet >= this.y - 4 && feet <= this.y + 12;
    const falling = (player.velocity?.y ?? 0) >= 0;
    return onTop && falling;
  }

  update(dt, mapGrid, player) {
    this.stateTimer += dt;

    switch (this.state) {
      case 'INTACT':
        if (this._playerStanding(player)) {
          this.state = 'SHAKING';
          this.stateTimer = 0;
        }
        break;

      case 'SHAKING':
        // 晃動 0.8 秒後碎裂
        if (this.stateTimer >= this.SHAKING_TIME) {
          this.state = 'CRUMBLED';
          this.stateTimer = 0;
          this._spawnDebris();
        }
        break;

      case 'CRUMBLED':
        // 更新碎塊粒子
        for (const d of this.debris) {
          d.vy += 700 * dt;
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          d.rot += d.vr * dt;
        }
        this.debris = this.debris.filter(d => d.y < 2000);
        // 3 秒後重生
        if (this.stateTimer >= this.CRUMBLED_TIME) {
          this.state = 'INTACT';
          this.stateTimer = 0;
          this.debris = [];
        }
        break;
    }
  }

  _spawnDebris() {
    const pieces = Math.ceil(this.width / 16);
    for (let i = 0; i < pieces; i++) {
      this.debris.push({
        x: this.x + i * 16 + 8,
        y: this.y + 8,
        vx: (Math.random() - 0.5) * 60,
        vy: -(Math.random() * 60),
        rot: 0,
        vr: (Math.random() - 0.5) * 8,
        size: 6 + Math.random() * 8,
      });
    }
  }

  /** 晃動偏移量（繪製用） */
  _shakeOffset() {
    if (this.state !== 'SHAKING') return { dx: 0, dy: 0 };
    const intensity = Math.min(1, this.stateTimer / this.SHAKING_TIME) * 3;
    return {
      dx: (Math.random() - 0.5) * intensity * 2,
      dy: (Math.random() - 0.5) * intensity,
    };
  }

  draw(ctx) {
    ctx.save();

    if (this.state === 'CRUMBLED') {
      // 碎裂中：只畫殘留的虛線輪廓（提示重生位置）
      ctx.strokeStyle = 'rgba(120,130,150,0.25)';
      ctx.setLineDash([6, 6]);
      ctx.strokeRect(this.x, this.y, this.width, this.height);
      ctx.setLineDash([]);

      // 碎塊粒子
      ctx.fillStyle = '#4a5262';
      for (const d of this.debris) {
        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.rotate(d.rot);
        ctx.fillRect(-d.size / 2, -d.size / 2, d.size, d.size);
        ctx.restore();
      }
    } else {
      const { dx, dy } = this._shakeOffset();
      const px = this.x + dx;
      const py = this.y + dy;

      // 平台主體（古老石板上）
      ctx.fillStyle = this.state === 'SHAKING' ? '#5a5348' : '#4a5262';
      ctx.fillRect(px, py, this.width, this.height);

      // 頂面高光
      ctx.fillStyle = 'rgba(200,210,230,0.25)';
      ctx.fillRect(px, py, this.width, 3);

      // 裂紋（SHAKING 時加深）
      ctx.strokeStyle = this.state === 'SHAKING'
        ? 'rgba(20,20,25,0.9)' : 'rgba(20,20,25,0.5)';
      ctx.lineWidth = this.state === 'SHAKING' ? 2 : 1;
      const cracks = 3;
      for (let i = 1; i <= cracks; i++) {
        const cx = px + (this.width / (cracks + 1)) * i;
        ctx.beginPath();
        ctx.moveTo(cx, py + 2);
        ctx.lineTo(cx + 4, py + this.height / 2);
        ctx.lineTo(cx - 3, py + this.height - 2);
        ctx.stroke();
      }

      // SHAKING 警示：底部微光震動
      if (this.state === 'SHAKING') {
        ctx.fillStyle = `rgba(255,180,80,${0.2 + Math.sin(this.stateTimer * 30) * 0.15})`;
        ctx.fillRect(px, py + this.height - 3, this.width, 3);
      }
    }

    ctx.restore();
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  /**
   * 平台為 solid 物件：碰撞由世界層依 isSolid() 處理，
   * 這裡回傳空事件（不造成傷害）。
   */
  onCollide(player) {
    return { hurtPlayer: false, bouncePlayer: false, geoGained: 0, heal: 0 };
  }
}
