// ============================================================
// player/player.js — 主角（A 負責的領地）
//  內容：
//    1. 左右移動：加速度、摩擦力、最大速度
//    2. 重力、跳躍高度（長按大跳／短按小跳）
//    3. 狀態機：IDLE／RUN／JUMP／HURT（受傷無敵閃爍）
//    4. 與靜態地形（代號 1）的 AABB tile 碰撞
//    5. 標準介面：update(dt)／draw(ctx)／getBounds()
//    6. 主角狀態統一為 { x, y, width, height, vx, vy }（設為自身屬性）
//    7. 攻擊（B 契約）：J／X 揮砍；按住 ↓ 揮砍＝下踢（Pogo 彈跳）、
//       按住 ↑ 揮砍＝上揮。attackBox 由 EntityManager 讀取判定命中。
//    8. B 契約欄位：hp／maxHp／invuln／dead／attackBox／attackDir
//       （invuln 為 invincible 的別名、w／h 為 width／height 的別名）
//  依賴注入：level（地形碰撞）、input（鍵盤狀態）由 main.js 於建構時帶入。
//    input 契約：{ left, right, up, down, jumpHeld, jumpPressed, attackPressed }
// ============================================================

// ---- 物理常數（A 的手感調整集中處，只有主角會用到）----
const PLAYER_CFG = {
  // 碰撞箱
  W: 22,
  H: 30,

  // 水平移動
  MOVE_ACCEL_GROUND: 1400,  // 地面加速度 (px/s^2)
  MOVE_ACCEL_AIR: 900,      // 空中加速度（略小，模擬空中操控）
  FRICTION: 1600,           // 地面摩擦力減速 (px/s^2)
  AIR_DRAG: 400,            // 空中無輸入時的阻力（比地面弱）
  MAX_SPEED: 230,           // 水平最大速度 (px/s)

  // 重力與跳躍
  GRAVITY: 2000,            // 一般重力 (px/s^2)
  JUMP_HOLD_GRAVITY: 900,   // 「長按跳鍵且仍在上升」時的重力 → 形成大跳
  JUMP_VELOCITY: 700,       // 起跳初速 (px/s)
  JUMP_CUT: 0.45,           // 「放開跳鍵」時上升速度乘 this 值 → 短按小跳
  TERMINAL_VY: 900,         // 終端速度上限，防止掉太快穿地

  // 手感優化
  COYOTE_TIME: 0.10,        // 土狼時間：離開平台後短時間內仍可跳 (秒)
  JUMP_BUFFER: 0.12,        // 跳躍輸入緩衝：落地前按跳，落地瞬間自動起跳 (秒)

  // 受傷／無敵
  HURT_INVINCIBLE: 2.0,     // 受傷後無敵時間 (秒)，期間閃爍
  HURT_KNOCKBACK_X: 180,    // 受傷擊退水平速度
  HURT_KNOCKBACK_Y: 300,    // 受傷擊退向上速度

  // 攻擊（B 契約： EntityManager 讀 attackBox 判定命中）
  ATTACK_DURATION: 0.18,    // 揮砍生效秒數
  ATTACK_COOLDOWN: 0.4,     // 揮砍冷卻 (秒)
  ATTACK_REACH: 30,         // 攻擊盒長度 (px)
  ATTACK_SIZE: 30,          // 攻擊盒寬度 (px)
};

const PLAYER_STATE = {
  IDLE: 'idle',
  RUN: 'run',
  JUMP: 'jump',
  HURT: 'hurt',
};

class Player {
  /**
   * @param {number} spawnTileX 出生點地格 X
   * @param {number} spawnTileY 出生點地格 Y
   * @param {Level}  level      地圖（用 isSolid 做地形碰撞）
   * @param {object} input      { left, right, jumpHeld, jumpPressed }
   */
  constructor(spawnTileX, spawnTileY, level, input) {
    this.level = level;
    this.input = input;

    // ---- 主角狀態（統一格式 { x, y, width, height, vx, vy }）----
    this.x = spawnTileX * TILE + (TILE - PLAYER_CFG.W) / 2;
    this.y = spawnTileY * TILE + (TILE - PLAYER_CFG.H);
    this.width = PLAYER_CFG.W;
    this.height = PLAYER_CFG.H;
    this.vx = 0;
    this.vy = 0;

    this.facing = 1;        // 1 右 / -1 左（渲染用）
    this.grounded = false;

    this.state = PLAYER_STATE.IDLE;
    this.invincible = 0;    // 無敵剩餘時間（秒），>0 時閃爍
    this.animTime = 0;      // 閃爍／動畫時鐘

    // 手感優化計時器
    this.coyote = 0;        // 土狼時間剩餘
    this.jumpBuffer = 0;    // 跳躍輸入緩衝剩餘
    this.jumping = false;   // 本次跳躍是否還處於「可變高度」階段

    // ---- B 契約欄位（EntityManager combat 直接讀取；不進碰撞物理）----
    this.hp = 3;            // 目前血量（歸零 → 遊戲端標記 dead、扣命重生）
    this.maxHp = 3;         // 血量上限（HUD 心形上限對齊 3）
    this.dead = false;      // 死亡旗標（遊戲端於 hp<=0 時設定）
    this.attackT = 0;       // 揮砍生效秒數
    this.attackCd = 0;      // 揮砍冷卻
    this.attackDir = null;  // 'RIGHT' | 'LEFT' | 'UP' | 'DOWN'
    this.attackBox = null;  // { x, y, w, h, dir }（世界座標；EntityManager 讀取）

    // ---- 道具 ----
    this.hasGun = false;    // 是否持有手槍（問號磚掉落；死亡／換關重置）
    this.ammo = 0;          // 子彈數（每撿到一把槍 +6；打光 → hasGun 歸 false）
  }

  /** B 契約別名：invuln 即 invincible（EntityManager Combat 讀 player.invuln） */
  get invuln() { return this.invincible; }
  set invuln(v) { this.invincible = v; }

  /** B 契約別名：w／h（_normalizePlayer 優先讀 w／h，這裡直接對應） */
  get w() { return this.width; }
  get h() { return this.height; }

  /** B 契約別名：中心點（EnergyOrb 追蹤、ShieldGuard 衝刺、Enemy AI 都用 centerX／centerY） */
  get centerX() { return this.x + this.width / 2; }
  get centerY() { return this.y + this.height / 2; }

  /** 標準矩形接口：回傳 { x, y, width, height } */
  getBounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  /**
   * 受傷（提供給 B 的 onCollide(player) 呼叫）。
   * @param {number} dir 擊退方向：1 右 / -1 左（0 表示照現在位置背向彈開）
   * 無敵中則完全無效。
   */
  hurt(dir = 0) {
    if (this.dead) return false;
    if (this.invincible > 0) return false; // 無敵幀中，無效

    this.invincible = PLAYER_CFG.HURT_INVINCIBLE;
    this.state = PLAYER_STATE.HURT;

    // 擊退：水平反向彈開 + 小跳起
    let kb = dir;
    if (kb === 0) kb = this.facing * -1;
    this.vx = kb * PLAYER_CFG.HURT_KNOCKBACK_X;
    this.vy = -PLAYER_CFG.HURT_KNOCKBACK_Y;
    this.jumping = false;
    return true;
  }

  /** 標準更新接口。dt = deltaTime（秒），主迴圈已 clamp。 */
  update(dt) {
    if (this.dead) { this.attackBox = null; return; } // 死亡後凍結物理（遊戲端處理重生）
    this.animTime += dt;
    this._updateTimers(dt);
    this._updateHorizontal(dt);
    this._updateJumpAndGravity(dt);
    this._updateAttack(dt);
    this._moveAndCollide(dt);
    this._updateState();
  }

  // ------------------------------------------------------------
  // 計時器：土狼時間、跳躍緩衝、無敵
  // ------------------------------------------------------------
  _updateTimers(dt) {
    if (this.grounded) this.coyote = PLAYER_CFG.COYOTE_TIME;
    else this.coyote = Math.max(0, this.coyote - dt);

    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    if (this.invincible > 0) {
      this.invincible = Math.max(0, this.invincible - dt);
    }
  }

  // ------------------------------------------------------------
  // 水平移動：加速度／摩擦力
  // ------------------------------------------------------------
  _updateHorizontal(dt) {
    const input = this.input;
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);

    if (dir !== 0) {
      // 有輸入：加速（地面加速大、空中操控略小）
      const accel = this.grounded ? PLAYER_CFG.MOVE_ACCEL_GROUND : PLAYER_CFG.MOVE_ACCEL_AIR;
      this.vx += dir * accel * dt;
      this.vx = Math.max(-PLAYER_CFG.MAX_SPEED, Math.min(PLAYER_CFG.MAX_SPEED, this.vx));
      this.facing = dir;
    } else {
      // 無輸入：摩擦力減速（地面強、空中弱）
      const drag = this.grounded ? PLAYER_CFG.FRICTION : PLAYER_CFG.AIR_DRAG;
      const drop = drag * dt;
      if (Math.abs(this.vx) <= drop) this.vx = 0;
      else this.vx -= Math.sign(this.vx) * drop;
    }
  }

  // ------------------------------------------------------------
  // 跳躍與重力：長按大跳／短按小跳
  // ------------------------------------------------------------
  _updateJumpAndGravity(dt) {
    const input = this.input;

    // 輸入緩衝：按跳時先記下來，即使還沒落地
    if (input.jumpPressed) this.jumpBuffer = PLAYER_CFG.JUMP_BUFFER;

    // 起跳條件：緩衝內 且（踩地 或 土狼時間中）
    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0)) {
      this.vy = -PLAYER_CFG.JUMP_VELOCITY;
      this.grounded = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
      this.jumping = true;
      if (window.Events) window.Events.emit('JUMP', {}); // D 契約：音效
    }

    // 可變跳躍高度：
    if (this.vy < 0 && this.jumping) {
      if (input.jumpHeld) {
        // 長按：上升期套用較小重力 → 跳比較高（大跳）
        this.vy += PLAYER_CFG.JUMP_HOLD_GRAVITY * dt;
      } else {
        // 提前放開：直接截斷上升速度 → 小跳（見 PLAYER_CFG.JUMP_CUT）
        this.vy *= PLAYER_CFG.JUMP_CUT;
        this.jumping = false;
      }
    } else {
      // 一般重力（下降期或跳躍已結束）
      this.vy += PLAYER_CFG.GRAVITY * dt;
      if (this.vy >= 0) this.jumping = false;
    }

    // 終端速度上限
    this.vy = Math.min(this.vy, PLAYER_CFG.TERMINAL_VY);
  }

  // ------------------------------------------------------------
  // 攻擊（B 契約）：J／X 揮砍。
  //   按住 ↓ 按攻擊鍵 → DOWN（空中下踢，EntityManager 給 Pogo 反彈 vy）
  //   按住 ↑ 按攻擊鍵 → UP（上揮）
  //   其餘 → 依 facing 的 RIGHT／LEFT 橫向揮砍
  // attackBox 為世界座標， EntityManager 每幀讀取判定命中。
  // ------------------------------------------------------------
  _updateAttack(dt) {
    if (this.attackT > 0) this.attackT -= dt;
    if (this.attackCd > 0) this.attackCd -= dt;

    const input = this.input;
    if (input && input.attackPressed && this.attackCd <= 0) {
      let dir = this.facing === 1 ? 'RIGHT' : 'LEFT';
      if (input.down) dir = 'DOWN';
      else if (input.up) dir = 'UP';
      this.attackT = PLAYER_CFG.ATTACK_DURATION;
      this.attackCd = PLAYER_CFG.ATTACK_COOLDOWN;
      this.attackDir = dir;
    }

    // 每幀重建攻擊盒（attackT 歸零即失效）
    if (this.attackT <= 0) { this.attackBox = null; return; }
    const reach = PLAYER_CFG.ATTACK_REACH, size = PLAYER_CFG.ATTACK_SIZE;
    if (this.attackDir === 'DOWN' || this.attackDir === 'UP') {
      this.attackBox = {
        x: this.x + this.width / 2 - size / 2,
        y: this.attackDir === 'DOWN' ? this.y + this.height : this.y - reach,
        w: size, h: reach, dir: this.attackDir,
      };
    } else {
      this.attackBox = {
        x: this.attackDir === 'RIGHT' ? this.x + this.width : this.x - reach,
        y: this.y + this.height / 2 - size / 2,
        w: reach, h: size, dir: this.attackDir,
      };
    }
  }

  // ------------------------------------------------------------
  // 移動 + 與地形碰撞（X/Y 軸分離解析，避免斜角卡牆）
  // ------------------------------------------------------------
  _moveAndCollide(dt) {
    const level = this.level;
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
    const minX = Math.floor(this.x / TILE);
    const maxX = Math.floor((this.x + this.width - 0.01) / TILE);
    const minY = Math.floor(this.y / TILE);
    const maxY = Math.floor((this.y + this.height - 0.01) / TILE);

    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (!level.isSolid(tx, ty)) continue;

        const left = tx * TILE, right = left + TILE;
        if (this.vx > 0 && this.x + this.width > left && this.x < left) {
          this.x = left - this.width;
          this.vx = 0;
        } else if (this.vx < 0 && this.x < right && this.x + this.width > right) {
          this.x = right;
          this.vx = 0;
        }
      }
    }
  }

  /** 垂直方向推出；向下碰撞時標記 grounded */
  _resolveY(level, wasGrounded) {
    const minX = Math.floor(this.x / TILE);
    const maxX = Math.floor((this.x + this.width - 0.01) / TILE);
    const minY = Math.floor(this.y / TILE);
    const maxY = Math.floor((this.y + this.height - 0.01) / TILE);

    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (!level.isSolid(tx, ty)) continue;

        const top = ty * TILE, bottom = top + TILE;
        if (this.vy > 0 && this.y + this.height > top && this.y < top) {
          // 落地
          this.y = top - this.height;
          this.vy = 0;
          this.grounded = true;
          this.jumping = false;
        } else if (this.vy < 0 && this.y < bottom && this.y + this.height > bottom) {
          // 頭頂到地板（代號 1 的牆／天花板）
          this.y = bottom;
          this.vy = 0;
        }
      }
    }
  }

  // ------------------------------------------------------------
  // 狀態機：IDLE／RUN／JUMP／HURT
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
  // HURT 無敵期間以透明度閃爍。世界座標 → 扣 camera.x。
  // ------------------------------------------------------------
  draw(ctx) {
    const sx = this.x - camera.x;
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
    ctx.fillRect(sx, sy, this.width, this.height);

    // 帽檐（深紅，幫助辨識 facing）
    ctx.fillStyle = '#a01818';
    const brimW = 10;
    const brimX = this.facing === 1 ? sx + this.width - brimW : sx;
    ctx.fillRect(brimX, sy, brimW, 6);

    // 眼睛（白色小方塊，靠 facing 方向）
    ctx.fillStyle = '#ffffff';
    const eyeX = this.facing === 1 ? sx + this.width - 9 : sx + 4;
    ctx.fillRect(eyeX, sy + 8, 5, 5);

    // 揮砍特效：攻擊盒以半透明白色弧面顯示，隨 attackT 淡出
    if (this.attackBox && this.attackT > 0) {
      const b = this.attackBox;
      ctx.globalAlpha = alpha * Math.min(1, this.attackT / PLAYER_CFG.ATTACK_DURATION) * 0.9;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(b.x - camera.x, b.y, b.w, b.h);
      ctx.globalAlpha = alpha;
    }

    // JUMP 狀態：腳邊兩條白色氣流線，方便看出跳躍中
    if (this.state === PLAYER_STATE.JUMP && this.vy < 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx + 3, sy + this.height + 2);
      ctx.lineTo(sx + 3, sy + this.height + 8);
      ctx.moveTo(sx + this.width - 3, sy + this.height + 2);
      ctx.lineTo(sx + this.width - 3, sy + this.height + 8);
      ctx.stroke();
    }

    // 持有手槍：依 facing 顯示在身前（像素手槍）
    if (this.hasGun) {
      const gy = sy + 14;
      const dir = this.facing; // 1 右 / -1 左
      ctx.save();
      ctx.translate(dir === 1 ? sx + this.width - 2 : sx + 2, gy);
      ctx.scale(dir, 1);
      ctx.fillStyle = '#3b3b46';
      ctx.fillRect(0, 0, 14, 4);   // 槍身
      ctx.fillStyle = '#5a5a68';
      ctx.fillRect(0, 0, 14, 1.5); // 上高光
      ctx.fillStyle = '#6b4a2b';
      ctx.fillRect(1, 4, 4, 5);    // 握把
      ctx.restore();
    }

    ctx.restore();
  }
}