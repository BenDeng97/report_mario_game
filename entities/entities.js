// ============================================================
// entities/entities.js — 怪物／道具（B 負責的領地）
//  ⚠️ 這是「最小佔位 stub」：只放一隻示範小怪，證明
//     getBounds()／onCollide(player) 的碰撞管線可跑。
//     B 之後在本資料夾內換成正式怪物／道具／問號磚／旗幟邏輯，
//     對外介面（update／draw）保持不變。
//
//  模組介面：
//    update(dt)      // 更新所有實體
//    draw(ctx)       // 繪製所有實體（世界座標，扣 camera.x）
//  實體介面（本檔的 Patroller 示範）：
//    getBounds() → { x, y, width, height }
//    onCollide(player) // 被玩家碰撞箱重疊時由 main.js 呼叫
// ============================================================

// ---- 示範用：左右巡邏小怪（B 可參考／替換）----
class Patroller {
  constructor(tileX, tileY) {
    this.x = tileX * TILE + (TILE - 26) / 2;
    this.y = tileY * TILE + (TILE - 26);
    this.width = 26;
    this.height = 26;
    this.vx = 60;          // 巡邏速度
    this.vy = 0;
    this.grounded = false;
  }

  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  /** 被玩家碰到：呼叫 player.hurt() 讓玩家受傷（無敵中則回傳 false） */
  onCollide(player) {
    // 簡單判斷：玩家從上方踩下來 → 消滅(self)；否則玩家受傷
    const pb = player.getBounds();
    const stomped = player.vy > 0 && (pb.y + pb.height) - this.y < 12;
    if (stomped) {
      this.dead = true;
      player.vy = -300; // 踩怪後小彈跳
    } else {
      const dir = (player.x + player.width / 2) < (this.x + this.width / 2) ? 1 : -1;
      player.hurt(dir);
    }
  }

  update(dt, level) {
    if (this.dead) return;

    // 掉出世界底部 → 移除
    if (this.y > level.pixelH + RESPAWN_MARGIN) { this.dead = true; return; }

    // 重力
    this.vy = Math.min(this.vy + 1500 * dt, 700);

    // 水平移動 + 碰牆／到地圖邊界轉向
    this.x += this.vx * dt;
    if (this.x < 0) { this.x = 0; this.vx = Math.abs(this.vx); }
    if (this.x + this.width > level.pixelW) {
      this.x = level.pixelW - this.width;
      this.vx = -Math.abs(this.vx);
    }
    this._resolveX(level);

    // 垂直移動 + 落地
    this.y += this.vy * dt;
    this.grounded = false;
    this._resolveY(level);

    // 邊緣偵測：站在平台上、前方是懸空 → 轉向（不會走下平台邊緣）
    if (this.grounded) {
      const aheadX = this.vx > 0 ? this.x + this.width + 2 : this.x - 2;
      const belowY = this.y + this.height + 4;
      if (!level.isSolid(Math.floor(aheadX / TILE), Math.floor(belowY / TILE))) {
        this.vx = -this.vx;
      }
    }
  }

  _resolveX(level) {
    const minX = Math.floor(this.x / TILE);
    const maxX = Math.floor((this.x + this.width - 0.01) / TILE);
    const minY = Math.floor(this.y / TILE);
    const maxY = Math.floor((this.y + this.height - 0.01) / TILE);
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (!level.isSolid(tx, ty)) continue;
        const left = tx * TILE, right = left + TILE;
        if (this.vx > 0 && this.x + this.width > left && this.x < left) {
          this.x = left - this.width; this.vx = -this.vx;
        } else if (this.vx < 0 && this.x < right && this.x + this.width > right) {
          this.x = right; this.vx = -this.vx;
        }
      }
    }
  }

  _resolveY(level) {
    const minX = Math.floor(this.x / TILE);
    const maxX = Math.floor((this.x + this.width - 0.01) / TILE);
    const minY = Math.floor(this.y / TILE);
    const maxY = Math.floor((this.y + this.height - 0.01) / TILE);
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (!level.isSolid(tx, ty)) continue;
        const top = ty * TILE, bottom = top + TILE;
        if (this.vy > 0 && this.y + this.height > top && this.y < top) {
          this.y = top - this.height; this.vy = 0; this.grounded = true;
        } else if (this.vy < 0 && this.y < bottom && this.y + this.height > bottom) {
          this.y = bottom; this.vy = 0;
        }
      }
    }
  }

  draw(ctx) {
    const sx = this.x - camera.x;
    const sy = this.y;
    ctx.fillStyle = '#8a4b25';                 // 身體（棕色）
    ctx.fillRect(sx, sy, this.width, this.height);
    ctx.fillStyle = '#000';                    // 眼睛
    ctx.fillRect(sx + 5, sy + 7, 4, 4);
    ctx.fillRect(sx + this.width - 9, sy + 7, 4, 4);
  }
}

// ---- 實體容器模組（B 的正式內容放這裡）----
class Entities {
  /** @param {Level} level 用於讀取代號 3 的出生點、以及怪物地形碰撞 */
  constructor(level) {
    this.level = level;
    this.list = [];
    this._spawnFromLevel();
  }

  /** 掃描地圖，把代號 3（ENEMY_SPAWN）的位置生成示範小怪 */
  _spawnFromLevel() {
    for (let ty = 0; ty < this.level.height; ty++) {
      for (let tx = 0; tx < this.level.width; tx++) {
        if (this.level.getTile(tx, ty) === TILE_CODE.ENEMY_SPAWN) {
          this.list.push(new Patroller(tx, ty));
        }
      }
    }
  }

  /** 標準更新接口 */
  update(dt) {
    for (const ent of this.list) ent.update(dt, this.level);
    // 清掉被踩掉的
    this.list = this.list.filter(e => !e.dead);
  }

  /** 標準繪製接口 */
  draw(ctx) {
    for (const ent of this.list) ent.draw(ctx);
  }
}