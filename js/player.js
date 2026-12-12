// ============================================================
// player.js — 玩家（A 負責的核心）
//  包含：
//   1. 左右移動：加速度、摩擦力、最大速度
//   2. 重力、跳躍高度（長按大跳 / 短按小跳）
//   3. 狀態機：IDLE / RUN / JUMP / HURT（受傷無敵閃爍）
//   4. 與靜態地形（代號 1）的 AABB tile 碰撞
//   5. getBounds() → { x, y, width, height }（A/B 標準矩形接口）
// ============================================================

const PLAYER_STATE = {
  IDLE: 'idle',
  RUN: 'run',
  JUMP: 'jump',
  HURT: 'hurt',
};

class Player {
  constructor(tileX, tileY) {
    // 碰撞箱左上角像素座標
    this.x = tileX * CFG.TILE + (CFG.TILE - CFG.PLAYER_W) / 2;
    this.y = tileY * CFG.TILE + (CFG.TILE - CFG.PLAYER_H);
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;          // 1 右 / -1 左（渲染用）
    this.grounded = false;

    this.state = PLAYER_STATE.IDLE;
    this.invincible = 0;      // 無敵剩餘時間（秒），>0 時閃爍
    this.animTime = 0;        // 閃爍/動畫時鐘

    // 手感優化計時器
    this.coyote = 0;          // 土狼時間剩餘
    this.jumpBuffer = 0;      // 跳躍輸入緩衝剩餘
    this.jumping = false;     // 本次跳躍是否還處於「可變高度」階段
  }

  /** A/B 標準矩形接口：回傳 { x, y, width, height } */
  getBounds() {
    return { x: this.x, y: this.y, width: CFG.PLAYER_W, height: CFG.PLAYER_H };
  }

  /**
   * 受傷（提供給 B 的 onCollide(player) 呼叫）。
   * @param {number} dir 擊退方向：1 右 / -1 左（0 表示照現在位置背向彈開）
   * 無敵中則完全無效。
   */
  hurt(dir = 0) {
    if (this.invincible > 0) return false; // 無敵幀中，無效

    this.invincible = CFG.HURT_INVINCIBLE;
    this.state = PLAYER_STATE.HURT;

    // 擊退：水平反向彈開 + 小跳起
    let kb = dir;
    if (kb === 0) kb = this.facing * -1;
    this.vx = kb * CFG.HURT_KNOCKBACK_X;
    this.vy = -CFG.HURT_KNOCKBACK_Y;
    this.jumping = false;
    return true;
  }

  /**
   * 每幀更新。
   * @param {number} dt         deltaTime（秒），主迴圈已 clamp
   * @param {object} input     { left, right, jumpHeld, jumpPressed }
   *                           jumpPressed 是「本幀剛按下」的邊沿事件
   * @param {Level}  level     地圖（用 isSolid 做地形碰撞）
   */
  update(dt, input, level) {
    this.animTime += dt;
    this._updateTimers(dt);
    this._updateHorizontal(dt, input);
    this._updateJumpAndGravity(dt, input);
    this._moveAndCollide(dt, level);
    this._updateState();
  }

  // ------------------------------------------------------------
  // 計時器：土狼時間、跳躍緩衝、無敵
  // ------------------------------------------------------------
  _updateTimers(dt) {
    if (this.grounded) this.coyote = CFG.COYOTE_TIME;
    else this.coyote = Math.max(0, this.coyote - dt);

    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    if (this.invincible > 0) {
      this.invincible = Math.max(0, this.invincible - dt);
    }
  }

  // ------------------------------------------------------------
  // 水平移動：加速度 / 摩擦力
  // ------------------------------------------------------------
  _updateHorizontal(dt, input) {
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);

    if (dir !== 0) {
      // 有輸入：加速（地面加速大、空中操控略小）
      const accel = this.grounded ? CFG.MOVE_ACCEL_GROUND : CFG.MOVE_ACCEL_AIR;
      this.vx += dir * accel * dt;
      this.vx = Math.max(-CFG.MAX_SPEED, Math.min(CFG.MAX_SPEED, this.vx));
      this.facing = dir;
    } else {
      // 無輸入：摩擦力減速（地面強、空中弱）
      const drag = this.grounded ? CFG.FRICTION : CFG.AIR_DRAG;
      const drop = drag * dt;
      if (Math.abs(this.vx) <= drop) this.vx = 0;
      else this.vx -= Math.sign(this.vx) * drop;
    }
  }

  // ------------------------------------------------------------
  // 跳躍與重力：長按大跳 / 短按小跳
  // ------------------------------------------------------------
  _updateJumpAndGravity(dt, input) {
    // 輸入緩衝：按跳時先記下來，即使還沒落地
    if (input.jumpPressed) this.jumpBuffer = CFG.JUMP_BUFFER;

    // 起跳條件：緩衝內 且（踩地 或 土狼時間中）
    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0)) {
      this.vy = -CFG.JUMP_VELOCITY;
      this.grounded = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
      this.jumping = true;
    }

    // 可變跳躍高度：
    if (this.vy < 0 && this.jumping) {
      if (input.jumpHeld) {
        // 長按：上升期套用較小重力 → 跳比較高（大跳）
        this.vy += CFG.JUMP_HOLD_GRAVITY * dt;
      } else {
        // 提前放開：直接截斷上升速度 → 小跳
        this.vy *= CFG.JUMP_CUT;
        this.jumping = false;
      }
    } else {
      // 一般重力（下降期或跳躍已結束）
      this.vy += CFG.GRAVITY * dt;
      if (this.vy >= 0) this.jumping = false;
    }

    // 終端速度上限
    this.vy = Math.min(this.vy, CFG.TERMINAL_VY);
  }

  // ------------------------------------------------------------
  // 移動 + 與地形碰撞（X/Y 軸分離解析，避免斜角卡牆）
  // ------------------------------------------------------------
  _moveAndCollide(dt, level) {
    // 先水平後垂直
    this.x += this.vx * dt;
    this._resolveX(level);

    this.y += this.vy * dt;
    const wasGrounded = this.grounded;
    this.grounded = false;
    this._resolveY(level, wasGrounded);
  }

  /** 遍歷與碰撞箱重疊的所有地格，水平方向推出 */
  _resolveX(level) {
    const T = CFG.TILE;
    const minX = Math.floor(this.x / T);
    const maxX = Math.floor((this.x + CFG.PLAYER_W - 0.01) / T);
    const minY = Math.floor(this.y / T);
    const maxY = Math.floor((this.y + CFG.PLAYER_H - 0.01) / T);

    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (!level.isSolid(tx, ty)) continue;

        const left = tx * T, right = left + T;
        if (this.vx > 0 && this.x + CFG.PLAYER_W > left && this.x < left) {
          this.x = left - CFG.PLAYER_W;
          this.vx = 0;
        } else if (this.vx < 0 && this.x < right && this.x + CFG.PLAYER_W > right) {
          this.x = right;
          this.vx = 0;
        }
      }
    }
  }

  /** 垂直方向推出；向下碰撞時標記 grounded */
  _resolveY(level, wasGrounded) {
    const T = CFG.TILE;
    const minX = Math.floor(this.x / T);
    const maxX = Math.floor((this.x + CFG.PLAYER_W - 0.01) / T);
    const minY = Math.floor(this.y / T);
    const maxY = Math.floor((this.y + CFG.PLAYER_H - 0.01) / T);

    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (!level.isSolid(tx, ty)) continue;

        const top = ty * T, bottom = top + T;
        if (this.vy > 0 && this.y + CFG.PLAYER_H > top && this.y < top) {
          // 落地
          this.y = top - CFG.PLAYER_H;
          this.vy = 0;
          this.grounded = true;
          this.jumping = false;
        } else if (this.vy < 0 && this.y < bottom && this.y + CFG.PLAYER_H > bottom) {
          // 頭頂到地板（代號 1 的牆/天花板）
          this.y = bottom;
          this.vy = 0;
        }
      }
    }
  }

  // ------------------------------------------------------------
  // 狀態機：IDLE / RUN / JUMP / HURT
  // HURT 優先（無敵期間維持），其餘依速度與接地狀態自動切換
  // ------------------------------------------------------------
  _updateState() {
    if (this.invincible > 0) {
      this.state = PLAYER_STATE.HURT;
      return;
    }
    if (!this.grounded) {
      this.state = PLAYER_STATE.JUMP;
    } else if (Math.abs(this.vx) > 5) {
      this.state = PLAYER_STATE.RUN;
    } else {
      this.state = PLAYER_STATE.IDLE;
    }
  }

  // ------------------------------------------------------------
  // 佔位渲染：色塊 + 狀態視覺（等 C 的美術替換）
  // HURT 無敵期間以透明度閃爍
  // ------------------------------------------------------------
  render(ctx, camX) {
    const sx = this.x - camX;
    const sy = this.y;

    // 閃爍：無敵期間每 0.1 秒切換透明度
    let alpha = 1;
    if (this.invincible > 0) {
      alpha = Math.floor(this.animTime * 10) % 2 === 0 ? 0.25 : 1;
    }

    ctx.save();
    ctx.globalAlpha = alpha;

    // 身體（紅色）
    ctx.fillStyle = '#e52521';
    ctx.fillRect(sx, sy, CFG.PLAYER_W, CFG.PLAYER_H);

    // 帽檐（深紅，幫助辨識 facing）
    ctx.fillStyle = '#a01818';
    const brimW = 10;
    const brimX = this.facing === 1 ? sx + CFG.PLAYER_W - brimW : sx;
    ctx.fillRect(brimX, sy, brimW, 6);

    // 眼睛（白色小方塊，靠 facing 方向）
    ctx.fillStyle = '#ffffff';
    const eyeX = this.facing === 1 ? sx + CFG.PLAYER_W - 9 : sx + 4;
    ctx.fillRect(eyeX, sy + 8, 5, 5);

    // JUMP 狀態：腳邊兩條白色氣流線，方便看出跳躍中
    if (this.state === PLAYER_STATE.JUMP && this.vy < 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx + 3, sy + CFG.PLAYER_H + 2);
      ctx.lineTo(sx + 3, sy + CFG.PLAYER_H + 8);
      ctx.moveTo(sx + CFG.PLAYER_W - 3, sy + CFG.PLAYER_H + 2);
      ctx.lineTo(sx + CFG.PLAYER_W - 3, sy + CFG.PLAYER_H + 8);
      ctx.stroke();
    }

    ctx.restore();
  }
}
