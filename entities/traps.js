// =============================================================
// entities/traps.js — 互動地形實體（6 種）
//
//   SpikeHazard      （代號 4）荊棘陷阱：碰觸回傳 hurtPlayer:true, respawnSafe:true
//   CrumblingBridge  （代號 5）碎裂橋：踩上去晃動 0.6s → 碎裂 → 3s 後重生
//   BounceMushroom   （代號 6）彈跳蘑菇：踩踏或下劈觸發超高彈跳 vy:-16
//   CrackedWall      （代號 7）裂縫秘道牆：揮砍 3 次碎裂開啟
//   RunawayPlatform  （代號 10）逃脫平台：玩家靠近即向右滑走（僅 IDLE 為固體）
//   DelaySpike       （代號 11）延遲尖刺：HIDDEN→WARNING(0.4s 閃紅)→ACTIVE(1.5s)→HIDDEN 循環
//
// 速度單位：px/frame @60fps。
// =============================================================

function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x &&
         a.y < b.y + b.h && a.y + a.h > b.y;
}

// =============================================================
// SpikeHazard — 荊棘陷阱（代號 4）
// 本身不移動；entityManager 偵測重疊後於 frameEvents 標記
// hurtPlayer / respawnSafe，並套用擊退與無敵。
// =============================================================
export class SpikeHazard {
  constructor(x, y, tileSize) {
    this.type = 'trap';
    this.x = x; this.y = y;
    this.w = tileSize; this.h = tileSize;
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }

  // 碰撞盒（頂部尖端略縮，避免踩邊誤判）
  hitBounds() {
    return { x: this.x + 3, y: this.y + 8, w: this.w - 6, h: this.h - 8 };
  }

  update(dt, world) { /* 靜態 */ }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    // 底座
    ctx.fillStyle = '#4a4f5a';
    ctx.fillRect(x, y + h - 6, w, 6);
    // 荊棘（4 根金屬三角）
    const n = 4;
    const sw = w / n;
    for (let i = 0; i < n; i++) {
      const bx = x + i * sw;
      const grad = ctx.createLinearGradient(bx, y, bx + sw, y + h);
      grad.addColorStop(0, '#c8ccd4');
      grad.addColorStop(1, '#767d8a');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bx + 1, y + h - 6);
      ctx.lineTo(bx + sw / 2, y + 4);
      ctx.lineTo(bx + sw - 1, y + h - 6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#3a3f4a';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }
}

// =============================================================
// CrumblingBridge — 碎裂橋（代號 5）
// 狀態：solid →（玩家踩踏）shake 0.6s → broken（3s）→ respawn 0.4s → solid
// =============================================================
const CB_SHAKE = 0.6;
const CB_BROKEN = 3.0;
const CB_RESPAWN = 0.4;

export class CrumblingBridge {
  constructor(x, y, tileSize) {
    this.type = 'trap';
    this.x = x; this.y = y;
    this.w = tileSize; this.h = tileSize;
    this.state = 'solid';
    this.t = 0;
    this.shakeSeed = Math.random() * 100;
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }

  // 目前是否可站立（solid 與 shake 期間皆可站）
  isSolid() { return this.state === 'solid' || this.state === 'shake'; }

  update(dt, world) {
    const { player } = world;
    this.t -= dt;

    switch (this.state) {
      case 'solid': {
        // 偵測玩家踩踏：玩家腳部位於橋面上方且向下/靜止
        if (player && !player.dead) {
          const feet = { x: player.x + 2, y: player.y + player.h - 4, w: player.w - 4, h: 8 };
          const top = { x: this.x, y: this.y - 2, w: this.w, h: 8 };
          if (overlap(feet, top) && player.vy >= -0.1) {
            this.state = 'shake';
            this.t = CB_SHAKE;
            world.frameEvents.soundEvents.push('bridge-crack');
          }
        }
        break;
      }
      case 'shake': {
        if (this.t <= 0) {
          this.state = 'broken';
          this.t = CB_BROKEN;
          world.frameEvents.soundEvents.push('bridge-break');
          // 碎裂 debris 粒子
          if (world.spawnDebris) {
            for (let i = 0; i < 8; i++) {
              world.spawnDebris(
                this.x + Math.random() * this.w,
                this.y + Math.random() * this.h,
                (Math.random() - 0.5) * 4,
                -Math.random() * 3,
                '#8a7355'
              );
            }
          }
        }
        break;
      }
      case 'broken': {
        if (this.t <= 0) {
          this.state = 'respawn';
          this.t = CB_RESPAWN;
          world.frameEvents.soundEvents.push('bridge-reform');
        }
        break;
      }
      case 'respawn': {
        if (this.t <= 0) {
          this.state = 'solid';
          this.t = 0;
        }
        break;
      }
    }
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    if (this.state === 'broken') {
      // 碎裂中：只畫殘留邊框提示
      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = '#c9a86a';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
      ctx.restore();
      return;
    }
    let ox = 0, oy = 0, alpha = 1;
    if (this.state === 'shake') {
      const k = Math.max(0, this.t / CB_SHAKE);
      ox = Math.sin(performance.now() * 0.05 + this.shakeSeed) * 2.5 * k;
      oy = Math.cos(performance.now() * 0.07 + this.shakeSeed) * 1.5 * k;
    } else if (this.state === 'respawn') {
      alpha = 1 - this.t / CB_RESPAWN;
    }
    ctx.globalAlpha = alpha;
    ctx.translate(ox, oy);
    // 石橋板
    ctx.fillStyle = '#9c8362';
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 1, w - 2, h - 2, 3);
    ctx.fill();
    ctx.fillStyle = '#b59a74';
    ctx.fillRect(x + 3, y + 3, w - 6, 6);
    // 裂紋（shake 時加深）
    ctx.strokeStyle = this.state === 'shake' ? '#4a3b26' : '#6e5a3e';
    ctx.lineWidth = this.state === 'shake' ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.25, y + 4);
    ctx.lineTo(x + w * 0.4, y + h * 0.5);
    ctx.lineTo(x + w * 0.3, y + h - 4);
    ctx.moveTo(x + w * 0.7, y + 6);
    ctx.lineTo(x + w * 0.6, y + h * 0.55);
    ctx.lineTo(x + w * 0.75, y + h - 5);
    ctx.stroke();
    ctx.restore();
  }
}

// =============================================================
// BounceMushroom — 彈跳蘑菇（代號 6）
// 從上方踩踏（player.vy>0）或向下揮砍（attackBox.dir==='DOWN'）觸發。
// 效果：frameEvents.bounceVy = -960 px/s（超高彈跳，由遊戲端套用 player.vy）。
// =============================================================
export class BounceMushroom {
  constructor(x, y, tileSize) {
    this.type = 'trap';
    this.w = tileSize;
    this.h = Math.floor(tileSize * 0.75);
    this.x = x;
    this.y = y + tileSize - this.h; // 貼齊地格底部
    this.squashT = 0;   // 壓扁動畫
    this.cooldown = 0;  // 防止同幀重複觸發
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }

  update(dt, world) {
    if (this.squashT > 0) this.squashT -= dt;
    if (this.cooldown > 0) this.cooldown -= dt;
  }

  // 觸發超高彈跳。回傳是否成功。
  // 邊界：不寫入 player，僅輸出 bounceVy 事件（px/s），由遊戲端套用。
  bounce(frameEvents) {
    if (this.cooldown > 0) return false;
    this.cooldown = 0.25;
    this.squashT = 0.22;
    frameEvents.bounceVy = -960; // 規格：超高彈跳（px/s）
    frameEvents.soundEvents.push('mushroom-bounce');
    return true;
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    let sy = 1, sx = 1;
    if (this.squashT > 0) {
      const k = this.squashT / 0.22;
      sy = 1 - k * 0.45;
      sx = 1 + k * 0.35;
    }
    ctx.save();
    ctx.translate(x + w / 2, y + h);
    ctx.scale(sx, sy);
    ctx.translate(-(x + w / 2), -(y + h));
    // 菇柄
    ctx.fillStyle = '#e8d9b0';
    ctx.beginPath();
    ctx.roundRect(x + w * 0.35, y + h * 0.45, w * 0.3, h * 0.55, 4);
    ctx.fill();
    // 菇傘（紅底白斑）
    ctx.fillStyle = '#d64541';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h * 0.42, w * 0.5, h * 0.42, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#f5f0e6';
    ctx.beginPath();
    ctx.arc(x + w * 0.3, y + h * 0.28, 3.5, 0, Math.PI * 2);
    ctx.arc(x + w * 0.62, y + h * 0.2, 4, 0, Math.PI * 2);
    ctx.arc(x + w * 0.78, y + h * 0.36, 2.8, 0, Math.PI * 2);
    ctx.fill();
    // 小眼睛
    ctx.fillStyle = '#2c2417';
    ctx.beginPath();
    ctx.arc(x + w * 0.42, y + h * 0.62, 1.6, 0, Math.PI * 2);
    ctx.arc(x + w * 0.58, y + h * 0.62, 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// =============================================================
// CrackedWall — 裂縫秘道牆（代號 7）
// 需近戰揮砍 3 次才會碎裂開啟。碎裂前為固體（列入 getSolidBounds）。
// =============================================================
export class CrackedWall {
  constructor(x, y, tileSize) {
    this.type = 'trap';
    this.x = x; this.y = y;
    this.w = tileSize; this.h = tileSize;
    this.hp = 3;
    this.destroyed = false;
    this.flashT = 0;
    this.slashCd = 0;   // 揮砍命中冷卻（避免同一個揮砍逐幀扣血）
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }

  // 未破壞前為固體
  isSolid() { return !this.destroyed; }

  // 揮砍命中（由 entityManager 於 attackBox 重疊時呼叫）。回傳是否有變化。
  slash(frameEvents) {
    if (this.destroyed || this.slashCd > 0) return false;
    this.slashCd = 0.3; // 同一次揮砍不重複扣血
    this.hp -= 1;
    this.flashT = 0.15;
    if (this.hp <= 0) {
      this.destroyed = true;
      frameEvents.soundEvents.push('wall-break');
      // 碎裂 debris 粒子於 update() 內透過 world.spawnDebris 生成
    } else {
      frameEvents.soundEvents.push('wall-crack');
    }
    return true;
  }

  update(dt, world) {
    if (this.flashT > 0) this.flashT -= dt;
    if (this.slashCd > 0) this.slashCd -= dt;
    if (this.destroyed && !this._debrisDone) {
      this._debrisDone = true;
      if (world.spawnDebris) {
        for (let i = 0; i < 12; i++) {
          world.spawnDebris(
            this.x + Math.random() * this.w,
            this.y + Math.random() * this.h,
            (Math.random() - 0.5) * 5,
            -Math.random() * 4,
            '#7d8494'
          );
        }
      }
    }
  }

  draw(ctx) {
    if (this.destroyed) return; // 開啟後不再繪製（留下通道）
    const { x, y, w, h } = this;
    ctx.save();
    // 石牆本體
    ctx.fillStyle = '#6e7480';
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 1, w - 2, h - 2, 3);
    ctx.fill();
    ctx.fillStyle = '#5a606c';
    ctx.fillRect(x + 3, y + h * 0.5, w - 6, h * 0.5 - 4);
    // 裂縫：依損傷程度增加
    ctx.strokeStyle = '#2e323c';
    ctx.lineWidth = 1.5 + (3 - this.hp) * 0.8;
    const cracks = 3 - this.hp; // 1~2 道
    ctx.beginPath();
    if (cracks >= 1) {
      ctx.moveTo(x + w * 0.3, y + 3);
      ctx.lineTo(x + w * 0.45, y + h * 0.4);
      ctx.lineTo(x + w * 0.32, y + h * 0.75);
    }
    if (cracks >= 2) {
      ctx.moveTo(x + w * 0.75, y + 5);
      ctx.lineTo(x + w * 0.6, y + h * 0.45);
      ctx.lineTo(x + w * 0.72, y + h - 4);
    }
    ctx.stroke();
    // 受擊閃白
    if (this.flashT > 0) {
      ctx.globalAlpha = Math.min(1, this.flashT / 0.15) * 0.8;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, w - 2, h - 2, 3);
      ctx.fill();
    }
    ctx.restore();
  }
}

// =============================================================
// RunawayPlatform — 逃脫平台（代號 10）
// 狀態機：IDLE → SLIDING_OUT → WAITING → RETURNING → IDLE
//   - 僅 IDLE 狀態為固體（列入 getSolidBounds），滑走瞬間玩家會落空。
//   - 觸發：玩家中心與平台中心水平距離 < 95px 且垂直距離 < 80px。
//   - SLIDING_OUT：0.25s 內向右平滑滑 100px（非固體）。
//   - WAITING：停留 2.5s。
//   - RETURNING：0.5s 內平滑滑回原點 → IDLE。
//   - 平台下方繪製兩隻搖擺小腿。
// =============================================================
const RP_SLIDE_DIST = 100;   // 滑出距離（px）
const RP_SLIDE_OUT_T = 0.25; // 滑出秒數
const RP_WAIT_T = 2.5;       // 停留秒數
const RP_RETURN_T = 0.5;     // 返回秒數
const RP_TRIGGER_DX = 95;    // 觸發水平距離
const RP_TRIGGER_DY = 80;    // 觸發垂直距離

// smoothstep 緩動（0→1 平滑加減速）
const rpEase = (p) => p * p * (3 - 2 * p);

export class RunawayPlatform {
  constructor(x, y, tileSize) {
    this.type = 'trap';
    this.w = tileSize * 2;          // 兩格寬
    this.h = Math.floor(tileSize * 0.5); // 16px 厚
    this.originX = x;
    this.x = x;
    this.y = y + tileSize - this.h; // 貼齊地格底部（玩家可站其頂面）
    this.state = 'IDLE';
    this.slideX = 0;                // 相對原點位移（0 ~ 100）
    this.t = 0;                     // 狀態計時
    this.legT = 0;                  // 小腿擺動相位
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }
  get centerX() { return this.x + this.w / 2; }
  get centerY() { return this.y + this.h / 2; }

  // 僅 IDLE 可站立
  isSolid() { return this.state === 'IDLE'; }

  update(dt, world) {
    const { player } = world;
    this.legT += dt * (this.state === 'IDLE' ? 2 : 10); // 移動時擺動加快

    switch (this.state) {
      case 'IDLE': {
        // 觸發偵測：玩家中心 vs 平台中心
        if (player && !player.dead) {
          const dx = Math.abs(player.centerX - this.centerX);
          const dy = Math.abs(player.centerY - this.centerY);
          if (dx < RP_TRIGGER_DX && dy < RP_TRIGGER_DY) {
            this.state = 'SLIDING_OUT';
            this.t = 0; // 重置滑出計時
            world.frameEvents.soundEvents.push('platform-slide');
          }
        }
        break;
      }
      case 'SLIDING_OUT': {
        // 平滑滑出：以進度套用 smoothstep 緩動
        this.t += dt;
        const p = Math.min(1, this.t / RP_SLIDE_OUT_T);
        this.slideX = RP_SLIDE_DIST * rpEase(p);
        if (p >= 1) {
          this.slideX = RP_SLIDE_DIST;
          this.state = 'WAITING';
          this.t = RP_WAIT_T;
        }
        break;
      }
      case 'WAITING': {
        this.t -= dt;
        if (this.t <= 0) { this.state = 'RETURNING'; this.t = 0; }
        break;
      }
      case 'RETURNING': {
        // 平滑返回：進度 0→1，slideX 由 100 緩動回到 0
        this.t += dt;
        const p = Math.min(1, this.t / RP_RETURN_T);
        this.slideX = RP_SLIDE_DIST * (1 - rpEase(p));
        if (p >= 1) {
          this.slideX = 0;
          this.state = 'IDLE';
          world.frameEvents.soundEvents.push('platform-land');
        }
        break;
      }
    }
    this.x = this.originX + this.slideX;
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    // 兩隻小腿（平台下方，搖擺）
    const swing = Math.sin(this.legT) * (this.state === 'IDLE' ? 3 : 6);
    ctx.strokeStyle = '#5a4632';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      const lx = x + w / 2 + s * w * 0.22;
      ctx.beginPath();
      ctx.moveTo(lx, y + h);
      ctx.lineTo(lx + swing * s, y + h + 10);
      ctx.stroke();
    }
    // 平台本體（木紋石台）
    ctx.fillStyle = '#8a7355';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 4);
    ctx.fill();
    ctx.fillStyle = '#a58a63';
    ctx.fillRect(x + 2, y + 2, w - 4, 4);
    ctx.strokeStyle = '#5a4632';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    // 滑動中提示箭頭
    if (this.state === 'SLIDING_OUT' || this.state === 'RETURNING') {
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(this.state === 'SLIDING_OUT' ? '»' : '«', x + w / 2, y - 3);
    }
    ctx.restore();
  }
}

// =============================================================
// DelaySpike — 延遲尖刺（代號 11）
// 狀態機：HIDDEN → WARNING → ACTIVE → HIDDEN（循環）
//   - HIDDEN：2.0s（規格未指定，取 2.0s），尖刺收起、無傷害。
//   - WARNING：0.4s 底座閃紅警示，無傷害。
//   - ACTIVE：1.5s 尖刺伸出，碰觸回傳 hurtPlayer:true。
// =============================================================
const DS_HIDDEN = 2.0;
const DS_WARNING = 0.4;
const DS_ACTIVE = 1.5;

export class DelaySpike {
  constructor(x, y, tileSize) {
    this.type = 'trap';
    this.x = x; this.y = y;
    this.w = tileSize; this.h = tileSize;
    this.state = 'HIDDEN';
    this.t = DS_HIDDEN;
    this.remove = false;
  }

  get bounds() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }

  // ACTIVE 時的碰撞盒（尖端略縮）
  hitBounds() {
    return { x: this.x + 4, y: this.y + 6, w: this.w - 8, h: this.h - 6 };
  }

  isActive() { return this.state === 'ACTIVE'; }

  update(dt, world) {
    this.t -= dt;
    if (this.t > 0) return;
    switch (this.state) {
      case 'HIDDEN':
        this.state = 'WARNING';
        this.t = DS_WARNING;
        break;
      case 'WARNING':
        this.state = 'ACTIVE';
        this.t = DS_ACTIVE;
        world.frameEvents.soundEvents.push('spike-out');
        break;
      case 'ACTIVE':
        this.state = 'HIDDEN';
        this.t = DS_HIDDEN;
        break;
    }
  }

  draw(ctx) {
    const { x, y, w, h } = this;
    ctx.save();
    // 底座
    ctx.fillStyle = '#4a4f5a';
    ctx.fillRect(x, y + h - 6, w, 6);
    if (this.state === 'WARNING') {
      // 閃紅警示（底座紅光 + 微露尖刺）
      const on = Math.floor(this.t * 10) % 2 === 0;
      ctx.fillStyle = on ? 'rgba(255,60,60,0.85)' : 'rgba(255,160,60,0.5)';
      ctx.fillRect(x + 2, y + h - 8, w - 4, 8);
      ctx.globalAlpha = 0.4;
      this._drawSpikes(ctx, 0.35);
    } else if (this.state === 'ACTIVE') {
      this._drawSpikes(ctx, 1);
    }
    // HIDDEN：只畫底座（無尖刺）
    ctx.restore();
  }

  _drawSpikes(ctx, k) {
    const { x, y, w, h } = this;
    const n = 4;
    const sw = w / n;
    const tipY = y + h - 6 - (h - 10) * k; // k=1 全伸出
    for (let i = 0; i < n; i++) {
      const bx = x + i * sw;
      ctx.fillStyle = '#c8ccd4';
      ctx.beginPath();
      ctx.moveTo(bx + 2, y + h - 6);
      ctx.lineTo(bx + sw / 2, tipY);
      ctx.lineTo(bx + sw - 2, y + h - 6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#3a3f4a';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

export { overlap };
