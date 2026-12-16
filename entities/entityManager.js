// =============================================================
// entities/entityManager.js — 統一實體管理器
//
// 公開 API：
//   new EntityManager()
//   .spawnFromMap(mapGrid, tileSize)   依地圖代號生成所有實體
//   .getSolidBounds()                  目前可站立的實體固體矩形陣列
//   .update(dt, mapGrid, player)       更新所有實體並回傳標準 frameEvents
//   .draw(ctx)                         繪製所有實體
//   .drawUI(ctx, viewW, viewH)         戰鬥 UI：怪物頭頂血條 + 精英條
//
// 地圖代號對照：
//   1 = 固體地形（由關卡方處理，本管理器只讀取）
//   2 = QuestionTotem      3 = PatrolCrawler     4 = SpikeHazard
//   5 = CrumblingBridge    6 = BounceMushroom    7 = CrackedWall
//   8 = WingedFlyer       13 = ShieldGuard（整合分支改掛 13；9 保留給關卡方旗幟）
//   14 = CeilingAmbusher  15 = SoulSummoner     16 = SpringBeetle
//   17 = SpitterFlyer     10 = RunawayPlatform  11 = DelaySpike   12 = WonderSeed
//
// 敵方投射物（本管理器管理）：
//   world.spawnProjectile(x, y, vx, vy, opts) 供 enemy.js 發射；
//   酸液彈可被玩家揮砍反彈（方向反轉 + 2 點傷害回源怪）；
//   靈魂彈緩慢追蹤玩家，召喚師死亡時一併清除。
//
// frameEvents 標準輸出：
//   { knockback: {vx,vy}|null, bounceVy: number|null, damage: number,
//     hitStopFrames: number, coinsGained: number,
//     soundEvents: string[], hurtPlayer: boolean, respawnSafe: boolean,
//     healed: number, pickupGun: boolean, explosions: [], splits: [] }
//   - knockback / bounceVy：玩家受擊或踩踏/彈跳時建議施加的玩家速度（px/s，由遊戲端套用）
//   - damage：本幀玩家應受到的傷害點數；遊戲端套用後自行設定 player.invuln
//   - hurtPlayer / respawnSafe：碰觸荊棘等地形陷阱時為 true
//   - healed：能量球拾取次數（遊戲端於 maxHp 上限內回復 HP）
//   - pickupGun：本幀拾取 GunPickup（遊戲端據以設定 player.hasGun = true）
//   - explosions / splits：EXPLOSIVE / SPLITTER 詞綴事件，由本管理器自行解析
//   ※ 邊界約定：manager 只「讀取」玩家狀態、只「輸出」事件，永不寫入 player 欄位。
//
// 玩家端約定（與 sandbox 一致）：
//   player.x/y/w/h, player.vx/vy（px/s）, player.hp/maxHp,
//   player.invuln（無敵計時）, player.dead,
//   player.attackBox = { x, y, w, h, dir } | null（dir: LEFT/RIGHT/UP/DOWN）
// =============================================================

import { PatrolCrawler, WingedFlyer, ShieldGuard, CeilingAmbusher,
         SoulSummoner, SpringBeetle, SpitterFlyer, ENEMY_MAP_CODES } from './enemy.js';
import { QuestionTotem, PhysicsCoin, EnergyOrb, WonderSeed, GunPickup } from './items.js';
import { SpikeHazard, CrumblingBridge, BounceMushroom, CrackedWall,
         RunawayPlatform, DelaySpike } from './traps.js';

function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x &&
         a.y < b.y + b.h && a.y + a.h > b.y;
}

// 固體地格判定（投射物碰撞用；與 enemy.js 同慣例）
function tileSolidAt(mapGrid, col, row) {
  if (!mapGrid) return false;
  if (row < 0 || row >= mapGrid.length) return false;
  const rowArr = mapGrid[row];
  if (!rowArr || col < 0 || col >= rowArr.length) return false;
  return rowArr[col] === 1;
}

// Phase 3 非對稱判定盒：以中心為基準縮放包圍盒（k>1 放大、k<1 縮小）
function scaleBox(b, k) {
  const w = b.w * k, h = b.h * k;
  return {
    x: b.x + b.w / 2 - w / 2,
    y: b.y + b.h / 2 - h / 2,
    w, h,
    dir: b.dir,
  };
}

const STOMP_BOUNCE = -480;  // 踩踏後小彈跳（px/s）
const POGO_BOUNCE = -720;   // 下劈 Pogo 高彈跳（px/s）
const WONDER_JUMP_EVERY = 1.2; // 奇蹟時間：同步跳間隔（秒）
const WONDER_COIN_EVERY = 0.8; // 奇蹟時間：金幣雨間隔（秒）
const WONDER_JUMP_V = -360; // 奇蹟時間：同步跳初速（px/s）

export class EntityManager {
  constructor() {
    this.tileSize = 32;
    this.enemies = [];
    this.items = [];      // QuestionTotem / WonderSeed
    this.coins = [];      // PhysicsCoin
    this.orbs = [];       // EnergyOrb
    this.gunPickups = []; // GunPickup（問號磚稀有掉落）
    this.bullets = [];    // 玩家子彈 { x, y, vx, t, remove }
    this.projectiles = []; // 敵方投射物 { x, y, vx, vy, r, dmg, life, source, kind, ... }
    this.traps = [];      // Spike / Bridge / Mushroom / Wall / Platform / DelaySpike
    this.particles = [];  // 碎裂 debris
    this.flashes = [];    // 爆炸紅圓閃光 { x, y, r, t }
    this.slashes = [];    // 揮砍新月弧 { x, y, dir, t }
    this.rings = [];      // Pogo 衝擊波環 { x, y, r, vr, t }
    this.uiT = 0;         // UI 動畫相位（暈眩符號旋轉等）
    this.wonderTimer = 0;     // 奇蹟時間剩餘秒數（WonderSeed 觸發）
    this.wonderSyncT = 0;     // 同步跳計時
    this.wonderCoinT = 0;     // 金幣雨計時
    this.lastFrameEvents = null;
    this.debugHitboxes = false;  // Phase 3：除錯判定盒顯示開關（sandbox 以 H 鍵切換）
  }

  // ---- 生成 ----
  spawnFromMap(mapGrid, tileSize = 32) {
    this.tileSize = tileSize;
    this.enemies = [];
    this.items = [];
    this.coins = [];
    this.orbs = [];
    this.gunPickups = [];
    this.bullets = [];
    this.projectiles = [];
    this.traps = [];
    this.particles = [];
    this.flashes = [];
    this.slashes = [];
    this.rings = [];
    this.uiT = 0;
    this.wonderTimer = 0;
    this.wonderSyncT = 0;
    this.wonderCoinT = 0;

    for (let r = 0; r < mapGrid.length; r++) {
      const row = mapGrid[r] || [];
      for (let c = 0; c < row.length; c++) {
        const code = row[c];
        const x = c * tileSize;
        const y = r * tileSize;
        switch (code) {
          case 2: this.items.push(new QuestionTotem(x, y, tileSize)); break;
          case 3: this.enemies.push(new PatrolCrawler(x, y, tileSize)); break;
          case 4: this.traps.push(new SpikeHazard(x, y, tileSize)); break;
          case 5: this.traps.push(new CrumblingBridge(x, y, tileSize)); break;
          case 6: this.traps.push(new BounceMushroom(x, y, tileSize)); break;
          case 7: this.traps.push(new CrackedWall(x, y, tileSize)); break;
          case 8: this.enemies.push(new WingedFlyer(x, y, tileSize)); break;
          case 13: this.enemies.push(new ShieldGuard(x, y, tileSize)); break;
          case 14: this.enemies.push(new CeilingAmbusher(x, y, tileSize)); break;
          case 15: this.enemies.push(new SoulSummoner(x, y, tileSize)); break;
          case 16: this.enemies.push(new SpringBeetle(x, y, tileSize)); break;
          case 17: this.enemies.push(new SpitterFlyer(x, y, tileSize)); break;
          case 10: this.traps.push(new RunawayPlatform(x, y, tileSize)); break;
          case 11: this.traps.push(new DelaySpike(x, y, tileSize)); break;
          case 12: this.items.push(new WonderSeed(x, y, tileSize)); break;
          default: break; // 0/1/其他：非實體
        }
      }
    }
  }

  // ---- 固體矩形（供玩家碰撞）----
  // 回傳：碎裂橋（solid/shake 狀態）、未破壞秘道牆、問問圖騰、
  //       逃脫平台（僅 IDLE 狀態；滑走瞬間移出固體清單，玩家會落空）。
  // 註：圖騰依 Mario 慣例為固體方塊（可站立、可頂撞），一併列入；
  //     若關卡端已自行處理代號 2 的固體判定，可將此段註解移除。
  getSolidBounds() {
    const out = [];
    for (const t of this.traps) {
      if (t instanceof CrumblingBridge && t.isSolid()) out.push({ ...t.bounds });
      else if (t instanceof CrackedWall && t.isSolid()) out.push({ ...t.bounds });
      else if (t instanceof RunawayPlatform && t.isSolid()) out.push({ ...t.bounds });
    }
    for (const it of this.items) {
      if (it instanceof QuestionTotem && it.isSolid()) out.push({ ...it.bounds });
    }
    return out;
  }

  // ---- 生成回呼（供 items/traps 使用）----
  _makeWorld(mapGrid, player, frameEvents) {
    return {
      mapGrid,
      tileSize: this.tileSize,
      player,
      frameEvents,
      spawnCoin: (x, y, vx, vy) => this.coins.push(new PhysicsCoin(x, y, vx, vy)),
      spawnOrb: (x, y) => this.orbs.push(new EnergyOrb(x, y)),
      spawnGun: (x, y) => this.gunPickups.push(new GunPickup(x, y)),
      spawnDebris: (x, y, vx, vy, color) => this.particles.push({
        x, y, vx, vy, life: 0.6 + Math.random() * 0.4, color: color || '#999', size: 2 + Math.random() * 3,
      }),
      setWonder: (secs) => this.triggerWonder(secs),
      spawnProjectile: (x, y, vx, vy, opts) => this.spawnProjectile(x, y, vx, vy, opts),
    };
  }

  // Phase 3 相容適配：不同成員的玩家實作物件欄位名稱不統一
  // （w/width、h/height、vx/velX、vy/velY），此處正規化為 EntityManager 內部
  // 慣用名稱。回傳「唯讀檢視物件」：只複製欄位、不回寫任何狀態到原 player
  // （邊界契約：entities 不寫玩家狀態；遊戲端仍持有並更新自己的 player）。
  _normalizePlayer(rawPlayer) {
    if (!rawPlayer) return null;
    const p = rawPlayer;
    const w = p.w ?? p.width ?? 24;
    const h = p.h ?? p.height ?? 44;
    return {
      x: p.x ?? 0,
      y: p.y ?? 0,
      w,
      h,
      vx: p.vx ?? p.velX ?? 0,
      vy: p.vy ?? p.velY ?? 0,
      hp: p.hp ?? 0,
      maxHp: p.maxHp ?? 3,
      invuln: p.invuln ?? 0,
      dead: p.dead ?? false,
      attackBox: p.attackBox ?? null,
      attackDir: p.attackDir ?? null,
      centerX: p.centerX ?? p.x + w / 2,
      centerY: p.centerY ?? p.y + h / 2,
    };
  }

  // ---- 主更新 ----
  update(dt, mapGrid, rawPlayer) {
    const player = this._normalizePlayer(rawPlayer);
    const frameEvents = {
      knockback: null,
      bounceVy: null,    // 建議施加給玩家的垂直速度（踩踏/Pogo/蘑菇；由遊戲端套用）
      damage: 0,         // 本幀玩家應受到的傷害點數（由遊戲端套用並設無敵）
      hitStopFrames: 0,
      coinsGained: 0,
      soundEvents: [],
      hurtPlayer: false,
      respawnSafe: false,
      healed: 0,
      pickupGun: false,  // 本幀玩家拾取了 GunPickup（遊戲端據以設定 player.hasGun）
      explosions: [],   // EXPLOSIVE 詞綴事件（本管理器解析）
      splits: [],       // SPLITTER 詞綴事件（本管理器解析）
    };
    this.lastFrameEvents = frameEvents;
    const world = this._makeWorld(mapGrid, player, frameEvents);

    // 1) 更新所有實體
    // Phase 3：距離玩家水平 >850px 的存活怪物暫停 AI 移動（防止關卡預啟動掉落）；
    //        死亡實體（爆炸/分裂動畫）仍持續更新以播完生命周期。
    for (const e of this.enemies) {
      if (!e.dead && player && Math.abs(e.centerX - player.centerX) > 850) continue;
      e.update(dt, world);
    }
    for (const it of this.items) it.update(dt, world);
    for (const c of this.coins) c.update(dt, world);
    for (const o of this.orbs) o.update(dt, world);
    for (const g of this.gunPickups) g.update(dt, world);
    this.updateBullets(dt);
    this.updateProjectiles(dt, mapGrid, player);
    for (const t of this.traps) t.update(dt, world);
    this.updateParticles(dt);
    this.updateFlashes(dt);
    this.updateCombatFx(dt);
    this.uiT += dt;

    // 1.5) 詞綴事件解析（爆炸傷害 / 分裂子怪）與奇蹟時間
    this.resolveAffixEvents(frameEvents);
    this.updateWonder(dt, mapGrid);

    // 2) 戰鬥／互動判定
    if (player && !player.dead) {
      this.resolveCombat(player, frameEvents);
      this.resolveInteractions(player, world, frameEvents);
    }

    // 3) 清理移除標記（Phase 3 強化：墜出世界的金幣一併回收）
    this.enemies = this.enemies.filter(e => !e.remove);
    this.items = this.items.filter(i => !i.remove);
    this.coins = this.coins.filter(c => !c.remove && c.y <= 1200);
    this.orbs = this.orbs.filter(o => !o.remove);
    this.gunPickups = this.gunPickups.filter(g => !g.remove);
    this.traps = this.traps.filter(t => !t.remove);

    return frameEvents;
  }

  updateParticles(dt) {
    const f = dt * 60;
    for (const p of this.particles) {
      p.vy += 0.4 * f;
      p.x += p.vx * f;
      p.y += p.vy * f;
      p.life -= dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
  }

  // ---- 子彈系統（玩家手槍，遊戲端按 K 觸發）----
  BULLET_SPEED = 560;     // px/s
  BULLET_LIFE = 1.3;      // 秒
  BULLET_DMG = 1;

  spawnGun(x, y) { this.gunPickups.push(new GunPickup(x, y)); }

  spawnBullet(x, y, dir) {
    this.bullets.push({
      x, y,
      vx: dir * this.BULLET_SPEED,
      dir,
      t: 0,
      remove: false,
    });
  }

  // ---- 敵方投射物系統（SpitterFlyer 酸液 / SoulSummoner 追蹤靈魂）----
  // 契約：enemy.js 透過 world.spawnProjectile(x, y, vx, vy, opts) 發射，
  //   opts = { kind:'acid'|'soul', r, dmg, life, source, homing?, turn?, speed? }
  // 酸液彈被玩家 attackBox 覆蓋時反彈：方向反轉 + 對 source 造成 2 點傷害；
  // source 死亡時其所有投射物清除；撞上固體地格立即移除。
  spawnProjectile(x, y, vx, vy, opts = {}) {
    this.projectiles.push({
      x, y, vx, vy,
      r: opts.r ?? 5,
      dmg: opts.dmg ?? 1,
      life: opts.life ?? 4,
      source: opts.source ?? null,
      kind: opts.kind ?? 'acid',
      homing: !!opts.homing,
      turn: opts.turn ?? 0,     // 追蹤轉向率 rad/s
      speed: opts.speed ?? 0,   // 追蹤彈恆定速率 px/s
      reflected: false,
      t: 0,
      remove: false,
    });
  }

  updateBullets(dt) {
    const fe = this.lastFrameEvents;
    for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.t += dt;
      if (b.t > this.BULLET_LIFE) { b.remove = true; continue; }
      // 與存活怪物碰撞
      const box = { x: b.x - 4, y: b.y - 2, w: 8, h: 4 };
      for (const e of this.enemies) {
        if (e.dead) continue;
        if (overlap(box, e.bounds)) {
          if (e.hurt(this.BULLET_DMG, b.x, 'slash', fe)) b.remove = true;
          break;
        }
      }
    }
    this.bullets = this.bullets.filter(b => !b.remove);
  }

  updateProjectiles(dt, mapGrid, player) {
    const fe = this.lastFrameEvents;
    // 來源Monster死亡（如 SoulSummoner 被擊殺）：清除其投射物；
    // 已反彈的酸液例外（玩家成功反彈後可繼續命中其他怪物）
    this.projectiles = this.projectiles.filter(p => !p.source || !p.source.dead || p.reflected);

    // 玩家 attackBox（與 combat 一致 ×1.15 寬容）
    const attackBox = (player && !player.dead) ? player.attackBox : null;
    const reflBox = attackBox ? scaleBox(attackBox, 1.15) : null;

    for (const p of this.projectiles) {
      p.t += dt;
      p.life -= dt;
      if (p.life <= 0) { p.remove = true; continue; }

      // homing：以 turn 速率緩慢把速度向量轉向您玩家
      if (p.homing && p.turn > 0 && player && !player.dead) {
        const dx = player.centerX - p.x;
        const dy = player.centerY - p.y;
        const cur = Math.atan2(p.vy, p.vx);
        const want = Math.atan2(dy, dx);
        let diff = want - cur;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const maxTurn = p.turn * dt;
        const na = cur + Math.max(-maxTurn, Math.min(maxTurn, diff));
        const sp = p.speed || Math.hypot(p.vx, p.vy);
        p.vx = Math.cos(na) * sp;
        p.vy = Math.sin(na) * sp;
      }

      // 移動
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // 固體地格碰撞：立即移除
      if (tileSolidAt(mapGrid, Math.floor(p.x / this.tileSize),
                                Math.floor(p.y / this.tileSize))) {
        p.remove = true; continue;
      }

      const box = { x: p.x - p.r, y: p.y - p.r, w: p.r * 2, h: p.r * 2 };

      // 已反彈：命中怪物 → 2 點傷害並移除；不再傷玩家
      if (p.reflected) {
        for (const e of this.enemies) {
          if (e.dead) continue;
          if (overlap(box, e)) { e.hurt(2, p.x, 'slash', fe); p.remove = true; break; }
        }
        continue;
      }

      // 玩家揮砍反彈（僅酸液）：方向反轉 + 2 點傷害回源怪
      if (p.kind === 'acid' && reflBox && overlap(reflBox, box)) {
        p.reflected = true;
        p.vx = -p.vx;
        p.vy = -p.vy;
        p.life = Math.max(p.life, 2); // 反彈後保留至少 2 秒飛行時間
        if (p.source && !p.source.dead) p.source.hurt(2, p.x, 'slash', fe);
        continue;
      }

      // 命中玩家：fe.damage + 擊退（與接觸傷害同幀不重複計傷）
      if (player && !player.dead && player.invuln <= 0 && fe.damage === 0 &&
          overlap(box, player)) {
        fe.damage = p.dmg;
        fe.hurtPlayer = true;
        const dir = player.centerX < p.x ? -1 : 1;
        fe.knockback = { vx: dir * 240, vy: -240 };
        fe.hitStopFrames = Math.max(fe.hitStopFrames, 6);
        fe.soundEvents.push('hurt');
        p.remove = true;
      }
    }
    this.projectiles = this.projectiles.filter(p => !p.remove);
  }

  // ---- 詞綴事件解析 ----
  // EXPLOSIVE：以爆炸中心為圓心，對半徑 85px 內「其他」怪物施加 2 點傷害
  //            （不傷玩家；若目標也是 EXPLOSIVE 會連鎖點燃引信）。
  // SPLITTER：於死亡位置生成 2 隻 0.6x 體型、1.3x 速度的巡邏子怪（無詞綴）。
  resolveAffixEvents(fe) {
    // 爆炸傷害
    for (const ex of fe.explosions) {
      // 視覺：紅色爆炸圓閃光 + 碎屑
      this.flashes.push({ x: ex.x, y: ex.y, r: ex.radius, t: 0.3 });
      for (let i = 0; i < 10; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 2 + Math.random() * 4;
        this.particles.push({
          x: ex.x, y: ex.y,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 2,
          life: 0.35 + Math.random() * 0.3,
          color: Math.random() < 0.5 ? '#ff5a3c' : '#ffb03c',
          size: 3 + Math.random() * 3,
        });
      }
      for (const other of this.enemies) {
        if (other === ex.source || other.dead) continue;
        const d = Math.hypot(other.centerX - ex.x, other.centerY - ex.y);
        if (d <= ex.radius) {
          other.hurt(ex.dmg, ex.x, 'slash', fe);
        }
      }
    }
    // 分裂子怪（sp.y 為母怪底部；constructor 以「地格頂」為 y 輸入、底部落在 y+tileSize，
    // 故傳 sp.y - tileSize 讓子怪底部貼齊母怪底部）
    for (const sp of fe.splits) {
      for (let i = 0; i < 2; i++) {
        const child = new PatrolCrawler(
          sp.x - this.tileSize / 2 + i * this.tileSize * 0.5, sp.y - this.tileSize, this.tileSize);
        // 0.6x 體型（底部貼齊原位置，避免陷地）
        const ow = child.w, oh = child.h;
        child.w = Math.round(ow * 0.6);
        child.h = Math.round(oh * 0.6);
        child.x += (ow - child.w) / 2;
        child.y += oh - child.h;
        child.speed *= 1.3;
        child.vx = (i === 0 ? -1 : 1) * child.speed;
        child.facing = i === 0 ? -1 : 1;
        child.affix = 'NONE';
        this.enemies.push(child);
      }
    }
  }

  // ---- 奇蹟時間（WonderSeed 觸發，15 秒）----
  // (a) 地面巡邏怪每 1.2s 同步跳起 vy = -360 px/s
  // (b) 每 0.8s 於畫面頂端隨機 X 生成金幣雨
  updateWonder(dt, mapGrid) {
    if (this.wonderTimer <= 0) return;
    this.wonderTimer -= dt;

    this.wonderSyncT -= dt;
    if (this.wonderSyncT <= 0) {
      this.wonderSyncT += WONDER_JUMP_EVERY;
      for (const e of this.enemies) {
        if (e instanceof PatrolCrawler && !e.dead && e.grounded) {
          e.vy = WONDER_JUMP_V;
          e.grounded = false;
        }
      }
    }

    this.wonderCoinT -= dt;
    if (this.wonderCoinT <= 0) {
      this.wonderCoinT += WONDER_COIN_EVERY;
      const cols = (mapGrid && mapGrid[0]) ? mapGrid[0].length : 30;
      const rx = Math.random() * cols * this.tileSize;
      this.coins.push(new PhysicsCoin(rx, -16,
        (Math.random() - 0.5) * 2, 1 + Math.random() * 2));
    }
  }

  // Phase 3：公開觸發奇蹟時間（WonderSeed 拾取 / sandbox K 鍵展示用）
  triggerWonder(secs = 15.0) {
    this.wonderTimer = secs;
    this.wonderSyncT = WONDER_JUMP_EVERY;  // 首次同步跳於 1.2s 後
    this.wonderCoinT = WONDER_COIN_EVERY;  // 首場金幣雨於 0.8s 後
  }

  // ---- 爆炸閃光計時 ----
  updateFlashes(dt) {
    for (const fl of this.flashes) fl.t -= dt;
    this.flashes = this.flashes.filter(fl => fl.t > 0);
  }

  // ----  combat 視覺計時：揮砍新月弧 / Pogo 衝擊波環 ----
  updateCombatFx(dt) {
    for (const s of this.slashes) s.t -= dt;
    this.slashes = this.slashes.filter(s => s.t > 0);
    for (const r of this.rings) { r.t -= dt; r.r += r.vr * dt; }
    this.rings = this.rings.filter(r => r.t > 0);
  }

  // ----  combat：踩踏 / 揮砍 / 接觸傷害 ----
  resolveCombat(player, fe) {
    const attackBox = player.attackBox || null;
    // Phase 3 非對稱判定盒：玩家攻擊/踩踏判定 ×1.15 放大（手感寬容）、
    // 怪物接觸傷害 hurtbox ×0.8 縮小（避免擦邊誤傷）
    const playerHitBox = attackBox ? scaleBox(attackBox, 1.15) : null;
    const stompBox = scaleBox(player, 1.15);

    for (const enemy of this.enemies) {
      if (enemy.dead) continue;
      const enemyHurtBox = scaleBox(enemy, 0.8);

      // (1) 瑪利歐式踩踏：玩家下落中且腳部位於怪物上半部
      if (player.vy > 0 && overlap(stompBox, enemy) &&
          (player.y + player.h) - enemy.y < enemy.h * 0.6) {
        const hit = enemy.hurt(1, player.centerX, 'stomp', fe);
        if (hit) {
          fe.bounceVy = STOMP_BOUNCE; // 遊戲端套用 player.vy
          fe.hitStopFrames = Math.max(fe.hitStopFrames, 4);
          continue; // 踩踏當幀不再判定接觸傷害
        }
      }

      // (2) 空洞騎士式揮砍：attackBox 重疊
      if (playerHitBox && overlap(playerHitBox, enemy)) {
        const method = attackBox.dir === 'DOWN' ? 'downslash' : 'slash';
        const hit = enemy.hurt(1, player.centerX, method, fe, attackBox.dir);
        if (hit) {
          // 視覺：命中點新月弧；下劈另加 Pogo 衝擊波環 + 向上氣爆粒子
          this.slashes.push({
            x: enemy.centerX, y: enemy.centerY,
            dir: attackBox.dir || 'RIGHT', t: 0.16,
          });
          if (attackBox.dir === 'DOWN') {
            this.rings.push({
              x: enemy.centerX, y: enemy.y + enemy.h,
              r: 6, vr: 170, t: 0.25,
            });
            for (let i = 0; i < 8; i++) {
              this.particles.push({
                x: enemy.centerX + (Math.random() - 0.5) * 12,
                y: enemy.y + enemy.h * 0.6,
                vx: (Math.random() - 0.5) * 1.6,
                vy: -(2.4 + Math.random() * 2.6),
                life: 0.3 + Math.random() * 0.25,
                color: Math.random() < 0.5 ? '#cfe8ff' : '#ffffff',
                size: 2 + Math.random() * 2,
              });
            }
            // 下劈 Pogo：高彈跳（遊戲端套用 player.vy）
            fe.bounceVy = POGO_BOUNCE;
            fe.hitStopFrames = Math.max(fe.hitStopFrames, 6);
          } else {
            fe.hitStopFrames = Math.max(fe.hitStopFrames, 3);
          }
          continue;
        }
      }

      // (3) 接觸傷害：玩家未無敵、非踩踏中、怪物非受擊無敵中
      //     fe.damage === 0 守衛：同幀多隻怪物不重複計傷（無敵由遊戲端套用傷害後設定）
      //     Phase 3：怪物 hurtbox ×0.8 縮小，擦邊不誤傷
      if (player.invuln <= 0 && fe.damage === 0 && overlap(player, enemyHurtBox) &&
          enemy.invuln <= 0 && player.vy <= 0) {
        fe.damage = 1; // 遊戲端套用：HP -1、player.invuln = 無敵秒數
        fe.hurtPlayer = true;
        const dir = player.centerX < enemy.centerX ? -1 : 1;
        fe.knockback = { vx: dir * 360, vy: -360 }; // px/s
        fe.hitStopFrames = Math.max(fe.hitStopFrames, 8);
        fe.soundEvents.push('hurt');
      }
    }
  }

  // ---- 互動：圖騰頂撞/揮砍、蘑菇彈跳、裂牆揮砍、荊棘 ----
  resolveInteractions(player, world, fe) {
    const attackBox = player.attackBox || null;

    // QuestionTotem：頂撞（上升中頭部頂到底面）或揮砍
    for (const it of this.items) {
      if (!(it instanceof QuestionTotem) || it.used) continue;
      let triggered = false;
      // 頂撞偵測 A：上升中重疊且頭部接近底面
      const risingHit = player.vy < 0 && overlap(player, it) &&
        (it.y + it.h) - player.y < player.h * 0.6;
      // 頂撞偵測 B：碰撞解析已將玩家頂回（vy 歸零、頭部貼著底面）
      const justBumped = player.vy <= 0 &&
        Math.abs(player.y - (it.y + it.h)) < 4 &&
        player.x < it.x + it.w && player.x + player.w > it.x;
      if (risingHit || justBumped) {
        triggered = it.trigger(world);
      }
      if (!triggered && attackBox && overlap(attackBox, it)) {
        triggered = it.trigger(world);
      }
    }

    // BounceMushroom：踩踏或下劈
    for (const t of this.traps) {
      if (!(t instanceof BounceMushroom)) continue;
      let bounced = false;
      if (player.vy > 0 && overlap(player, t) &&
          (player.y + player.h) - t.y < t.h * 0.7) {
        bounced = t.bounce(fe);
      }
      if (!bounced && attackBox && attackBox.dir === 'DOWN' && overlap(attackBox, t)) {
        bounced = t.bounce(fe);
      }
    }

    // CrackedWall：揮砍 3 次
    if (attackBox) {
      for (const t of this.traps) {
        if (t instanceof CrackedWall && !t.destroyed && overlap(attackBox, t)) {
          t.slash(fe);
        }
      }
    }

    // SpikeHazard：碰觸 → hurtPlayer + respawnSafe
    for (const t of this.traps) {
      if (!(t instanceof SpikeHazard)) continue;
      if (overlap(player, t.hitBounds())) {
        fe.hurtPlayer = true;
        fe.respawnSafe = true;
        if (player.invuln <= 0 && fe.damage === 0) {
          fe.damage = 1; // 遊戲端套用：HP -1、無敵
          const dir = player.centerX < t.x + t.w / 2 ? -1 : 1;
          fe.knockback = { vx: dir * 300, vy: -480 }; // 荊棘向上彈開（px/s）
          fe.hitStopFrames = Math.max(fe.hitStopFrames, 6);
          fe.soundEvents.push('hurt');
        }
      }
    }

    // DelaySpike：僅 ACTIVE 狀態有傷害（WARNING/HIDDEN 無害）
    for (const t of this.traps) {
      if (!(t instanceof DelaySpike) || !t.isActive()) continue;
      if (overlap(player, t.hitBounds())) {
        fe.hurtPlayer = true;
        if (player.invuln <= 0 && fe.damage === 0) {
          fe.damage = 1; // 遊戲端套用：HP -1、無敵
          const dir = player.centerX < t.x + t.w / 2 ? -1 : 1;
          fe.knockback = { vx: dir * 240, vy: -420 }; // px/s
          fe.hitStopFrames = Math.max(fe.hitStopFrames, 6);
          fe.soundEvents.push('hurt');
        }
      }
    }
  }

  // ---- 繪製 ----
  draw(ctx) {
    // 地形陷阱在底層
    for (const t of this.traps) t.draw(ctx);
    // 道具
    for (const it of this.items) it.draw(ctx);
    for (const o of this.orbs) o.draw(ctx);
    for (const g of this.gunPickups) g.draw(ctx);
    // 子彈：黃色曳光小膠囊
    for (const b of this.bullets) {
      ctx.fillStyle = '#ffd94a';
      ctx.fillRect(b.x - 4, b.y - 1.5, 8, 3);
      ctx.fillStyle = 'rgba(255,217,74,0.35)';
      ctx.fillRect(b.x - 10, b.y - 1, 8, 2);
    }
    // 敵方投射物：酸液 = 酸綠發光液滴（反彈後偏黃）／靈魂 = 半透明追蹤幽光
    for (const p of this.projectiles) {
      ctx.save();
      if (p.kind === 'soul') {
        ctx.shadowColor = 'rgba(150,220,255,0.95)';
        ctx.shadowBlur = 8;
        ctx.globalAlpha = 0.75;
        ctx.fillStyle = '#bfe6ff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.4;
        ctx.fillStyle = '#eaf6ff';
        ctx.beginPath();
        ctx.arc(p.x, p.y - 1, p.r * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.shadowColor = 'rgba(140,255,110,0.9)';
        ctx.shadowBlur = 6;
        ctx.fillStyle = p.reflected ? '#d8ff8a' : '#8fe23c';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    for (const c of this.coins) c.draw(ctx);
    // 怪物（受擊閃白期間附帶輕微抖動）
    for (const e of this.enemies) {
      ctx.save();
      if (!e.dead && e.hitFlash > 0) {
        ctx.translate((Math.random() - 0.5) * 2.4, (Math.random() - 0.5) * 2.4);
      }
      e.draw(ctx);
      ctx.restore();
    }
    // 揮砍新月弧（半透明白/淡藍）
    for (const s of this.slashes) {
      const k = 1 - s.t / 0.16; // 0 → 1
      ctx.save();
      ctx.globalAlpha = (1 - k) * 0.85;
      ctx.translate(s.x, s.y);
      let rot = 0;
      if (s.dir === 'LEFT') rot = Math.PI;
      else if (s.dir === 'UP') rot = -Math.PI / 2;
      else if (s.dir === 'DOWN') rot = Math.PI / 2;
      ctx.rotate(rot);
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(235,245,255,0.95)';
      ctx.lineWidth = 3.5 * (1 - k * 0.5);
      ctx.beginPath();
      ctx.arc(6 + k * 10, 0, 13 + k * 9, -1.15, 1.15);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(165,205,255,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(6 + k * 10, 0, 9 + k * 9, -0.9, 0.9);
      ctx.stroke();
      ctx.restore();
    }
    // Pogo 衝擊波環
    for (const r of this.rings) {
      const k = Math.max(0, r.t / 0.25);
      ctx.save();
      ctx.globalAlpha = k * 0.7;
      ctx.strokeStyle = '#cfe8ff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // 爆炸閃光（紅色圓形擴散）
    for (const fl of this.flashes) {
      const k = 1 - fl.t / 0.3; // 0 → 1
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k) * 0.75;
      ctx.fillStyle = '#ff3b30';
      ctx.beginPath();
      ctx.arc(fl.x, fl.y, fl.r * (0.4 + 0.6 * k), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.strokeStyle = '#ffcc00';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(fl.x, fl.y, fl.r * (0.4 + 0.6 * k), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // 粒子
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
      ctx.restore();
    }
    // Phase 3 除錯判定盒（H 鍵切換）
    if (this.debugHitboxes) this._drawDebugHitboxes(ctx);
  }

  // ---- Phase 3 除錯視覺 ----
  // 紅＝怪物傷害盒（接觸 hurtbox ×0.8）、藍＝怪物受擊盒（本體包圍盒）、
  // 綠＝可站立機構（isSolid() 陷阱）、黃虛線圓＝偵測範圍、頭頂狀態文字。
  _drawDebugHitboxes(ctx) {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.font = '10px monospace';
    ctx.textAlign = 'center';
    for (const e of this.enemies) {
      if (e.dead) continue;
      // 藍：受擊盒（本體）
      ctx.strokeStyle = 'rgba(80,160,255,0.9)';
      ctx.strokeRect(e.x, e.y, e.w, e.h);
      // 紅：傷害盒（×0.8 縮小）
      const hb = scaleBox(e, 0.8);
      ctx.strokeStyle = 'rgba(255,70,60,0.9)';
      ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);
      // 黃虛線圓：偵測範圍
      const dr = e instanceof ShieldGuard ? e.detectRange
               : e instanceof WingedFlyer ? e.CHASE_RANGE : 0;
      if (dr > 0) {
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = 'rgba(255,215,94,0.75)';
        ctx.beginPath();
        ctx.arc(e.centerX, e.centerY, dr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // 頭頂狀態文字（置於血條上方）
      if (e.state) {
        ctx.fillStyle = '#ffe9a0';
        ctx.fillText(e.state, e.centerX, e.y - 28);
      }
    }
    // 綠：可站立機構
    for (const t of this.traps) {
      if (typeof t.isSolid === 'function' && t.isSolid()) {
        ctx.strokeStyle = 'rgba(90,230,120,0.9)';
        ctx.strokeRect(t.x, t.y, t.w, t.h);
      }
    }
    ctx.restore();
  }

  // ---- 戰鬥 UI ----
  // drawUI(ctx, viewW, viewH)：
  //   (a) 每隻存活怪物頭頂：HK 風血條（左圓形靈魂徽章 + 右缺刻生命段）
  //       ShieldGuard 持盾時顯示盾icon、硬直時顯示旋轉暈眩符號
  //   (b) 畫面底部中央：ShieldGuard 精英條（巴洛克骨/鐵框 + 靈魂徽章 +
  //       紅/暗紅漸層槽 + 圓形缺刻 + 名稱標籤 + 狀態標籤）
  drawUI(ctx, viewW = 960, viewH = 540) {
    for (const e of this.enemies) {
      if (e.dead) continue;
      this._drawOverheadUI(ctx, e);
    }
    const elite = this.enemies.find(e => e instanceof ShieldGuard && !e.dead);
    if (elite) this._drawEliteBar(ctx, viewW, viewH, elite);
  }

  _drawOverheadUI(ctx, e) {
    const segW = 7, segH = 6, gap = 2;
    const n = e.maxHp;
    const barW = n * segW + (n - 1) * gap;
    const emblemR = 5;
    const totalW = emblemR * 2 + 4 + barW;
    const x0 = e.centerX - totalW / 2;
    const y0 = e.y - 16;

    ctx.save();
    // ---- 靈魂徽章（左）：暗底圓 + 白藍 soul 光 ----
    ctx.beginPath();
    ctx.arc(x0 + emblemR, y0 + segH / 2, emblemR, 0, Math.PI * 2);
    ctx.fillStyle = '#14141c';
    ctx.fill();
    ctx.strokeStyle = 'rgba(240,236,216,0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.save();
    ctx.shadowColor = 'rgba(160,220,255,0.9)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#eaf6ff';
    ctx.beginPath();
    ctx.ellipse(x0 + emblemR, y0 + segH / 2 + 0.5, 1.8, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // ---- 缺刻生命段（右）：六角缺刻、已損為暗色 ----
    const sx = x0 + emblemR * 2 + 4;
    for (let i = 0; i < n; i++) {
      const segX = sx + i * (segW + gap);
      ctx.fillStyle = i < e.hp ? '#f0ead8' : '#20202c';
      ctx.beginPath();
      const notch = 2;
      ctx.moveTo(segX + notch, y0);
      ctx.lineTo(segX + segW - notch, y0);
      ctx.lineTo(segX + segW, y0 + segH / 2);
      ctx.lineTo(segX + segW - notch, y0 + segH);
      ctx.lineTo(segX + notch, y0 + segH);
      ctx.lineTo(segX, y0 + segH / 2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,20,28,0.9)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // ---- 盾 icon（ShieldGuard 持盾狀態；硬直/暈眩時不顯示）----
    if (e instanceof ShieldGuard && e.state !== 'COOLDOWN' && e.state !== 'STAGGERED') {
      const ix = sx + barW + 6, iy = y0 + segH / 2;
      ctx.fillStyle = '#9aa3b5';
      ctx.strokeStyle = '#4a5160';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ix, iy - 4);
      ctx.lineTo(ix + 4.5, iy - 2.5);
      ctx.lineTo(ix + 4.5, iy + 1);
      ctx.quadraticCurveTo(ix + 4.5, iy + 4, ix, iy + 5);
      ctx.quadraticCurveTo(ix - 4.5, iy + 4, ix - 4.5, iy + 1);
      ctx.lineTo(ix - 4.5, iy - 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // ---- 暈眩符號（ShieldGuard 硬直）：頭頂上方旋轉三星 ----
    if (e instanceof ShieldGuard && e.state === 'COOLDOWN') {
      ctx.translate(e.centerX, e.y - 26);
      ctx.rotate(this.uiT * 6);
      ctx.fillStyle = '#ffd76a';
      for (let i = 0; i < 3; i++) {
        ctx.rotate(Math.PI * 2 / 3);
        ctx.beginPath();
        ctx.ellipse(6, 0, 2.4, 1.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawEliteBar(ctx, viewW, viewH, g) {
    const bw = 340, bh = 24;
    const bx = viewW / 2 - bw / 2;
    const by = viewH - 52;

    ctx.save();
    // ---- 巴洛克骨/鐵框 ----
    ctx.fillStyle = '#0e0b10';
    ctx.strokeStyle = '#cfc4ae';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 8);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(90,96,110,0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx + 3, by + 3, bw - 6, bh - 6, 6);
    ctx.stroke();
    // 四角鐵鉚釘
    ctx.fillStyle = '#cfc4ae';
    for (const [rx, ry] of [
      [bx + 8, by + 8], [bx + bw - 8, by + 8],
      [bx + 8, by + bh - 8], [bx + bw - 8, by + bh - 8],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // ---- 左側圓形靈魂徽章 ----
    const badgeX = bx + 22, badgeY = by + bh / 2;
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#14141c';
    ctx.fill();
    ctx.strokeStyle = '#cfc4ae';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.save();
    ctx.shadowColor = 'rgba(160,220,255,0.9)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#eaf6ff';
    ctx.beginPath();
    ctx.ellipse(badgeX, badgeY + 0.5, 3.2, 4.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // ---- 紅/暗紅漸層血槽 ----
    const troughX = bx + 38, troughW = bw - 38 - 12;
    const troughY = by + 6, troughH = bh - 12;
    ctx.fillStyle = '#1a0d0d';
    ctx.beginPath();
    ctx.roundRect(troughX, troughY, troughW, troughH, 4);
    ctx.fill();
    const ratio = Math.max(0, g.hp / g.maxHp);
    if (ratio > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(troughX, troughY, troughW * ratio, troughH, 4);
      ctx.clip();
      const grad = ctx.createLinearGradient(0, troughY, 0, troughY + troughH);
      grad.addColorStop(0, '#a01c1c');
      grad.addColorStop(1, '#4a0a0a');
      ctx.fillStyle = grad;
      ctx.fillRect(troughX, troughY, troughW, troughH);
      ctx.fillStyle = 'rgba(255,130,105,0.35)';
      ctx.fillRect(troughX, troughY, troughW, 3);
      ctx.restore();
    }

    // ---- 圓形缺刻（生命段邊界）----
    for (let i = 1; i < g.maxHp; i++) {
      const nx = troughX + troughW * (i / g.maxHp);
      ctx.fillStyle = '#0e0b10';
      ctx.strokeStyle = 'rgba(207,196,174,0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(nx, troughY + troughH / 2, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // ---- 名稱標籤 ----
    ctx.fillStyle = '#e8e0cc';
    ctx.font = 'bold 11px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('Husk Shell Guard - Elite Patrol', viewW / 2, by - 8);

    // ---- 狀態標籤 ----
    ctx.font = 'bold 10px monospace';
    const staggered = g.state === 'COOLDOWN' || g.state === 'STAGGERED';
    const blocked = g.state === 'BLOCKED';
    if (staggered) {
      ctx.fillStyle = '#ffd76a';
      ctx.fillText('[Staggered]', viewW / 2 - 52, by + bh + 14);
    } else if (blocked) {
      ctx.fillStyle = '#ffe9a0';
      ctx.fillText('[Guard]', viewW / 2 - 52, by + bh + 14);
    } else {
      ctx.fillStyle = '#9ad0ff';
      ctx.fillText('[Shield Active]', viewW / 2 - 52, by + bh + 14);
    }
    if (!staggered && !blocked) {
      // 預備衝刺提示
      if (g.state === 'TELEGRAPH') {
        ctx.fillStyle = '#ffb43c';
        ctx.fillText('[Charging]', viewW / 2 + 52, by + bh + 14);
      }
    }
    ctx.restore();
  }
}

export { ENEMY_MAP_CODES };
