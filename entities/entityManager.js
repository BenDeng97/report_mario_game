// =============================================================
// entities/entityManager.js — 統一實體管理器
//
// 公開 API：
//   new EntityManager()
//   .spawnFromMap(mapGrid, tileSize)   依地圖代號生成所有實體
//   .getSolidBounds()                  目前可站立的實體固體矩形陣列
//   .update(dt, mapGrid, player)       更新所有實體並回傳標準 frameEvents
//   .draw(ctx)                         繪製所有實體
//
// 地圖代號對照：
//   1 = 固體地形（由關卡方處理，本管理器只讀取）
//   2 = QuestionTotem      3 = PatrolCrawler     4 = SpikeHazard
//   5 = CrumblingBridge    6 = BounceMushroom    7 = CrackedWall
//   8 = WingedFlyer        9 = ShieldGuard
//   10 = RunawayPlatform   11 = DelaySpike       12 = WonderSeed
//
// frameEvents 標準輸出：
//   { knockback: {vx,vy}|null, bounceVy: number|null, damage: number,
//     hitStopFrames: number, coinsGained: number,
//     soundEvents: string[], hurtPlayer: boolean, respawnSafe: boolean,
//     healed: number, explosions: [], splits: [] }
//   - knockback / bounceVy：玩家受擊或踩踏/彈跳時建議施加的玩家速度（px/s，由遊戲端套用）
//   - damage：本幀玩家應受到的傷害點數；遊戲端套用後自行設定 player.invuln
//   - hurtPlayer / respawnSafe：碰觸荊棘等地形陷阱時為 true
//   - healed：能量球拾取次數（遊戲端於 maxHp 上限內回復 HP）
//   - explosions / splits：EXPLOSIVE / SPLITTER 詞綴事件，由本管理器自行解析
//   ※ 邊界約定：manager 只「讀取」玩家狀態、只「輸出」事件，永不寫入 player 欄位。
//
// 玩家端約定（與 sandbox 一致）：
//   player.x/y/w/h, player.vx/vy（px/s）, player.hp/maxHp,
//   player.invuln（無敵計時）, player.dead,
//   player.attackBox = { x, y, w, h, dir } | null（dir: LEFT/RIGHT/UP/DOWN）
// =============================================================

import { PatrolCrawler, WingedFlyer, ShieldGuard, ENEMY_MAP_CODES } from './enemy.js';
import { QuestionTotem, PhysicsCoin, EnergyOrb, WonderSeed } from './items.js';
import { SpikeHazard, CrumblingBridge, BounceMushroom, CrackedWall,
         RunawayPlatform, DelaySpike } from './traps.js';

function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x &&
         a.y < b.y + b.h && a.y + a.h > b.y;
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
    this.traps = [];      // Spike / Bridge / Mushroom / Wall / Platform / DelaySpike
    this.particles = [];  // 碎裂 debris
    this.flashes = [];    // 爆炸紅圓閃光 { x, y, r, t }
    this.wonderTimer = 0;     // 奇蹟時間剩餘秒數（WonderSeed 觸發）
    this.wonderSyncT = 0;     // 同步跳計時
    this.wonderCoinT = 0;     // 金幣雨計時
    this.lastFrameEvents = null;
  }

  // ---- 生成 ----
  spawnFromMap(mapGrid, tileSize = 32) {
    this.tileSize = tileSize;
    this.enemies = [];
    this.items = [];
    this.coins = [];
    this.orbs = [];
    this.traps = [];
    this.particles = [];
    this.flashes = [];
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
          case 9: this.enemies.push(new ShieldGuard(x, y, tileSize)); break;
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
      spawnDebris: (x, y, vx, vy, color) => this.particles.push({
        x, y, vx, vy, life: 0.6 + Math.random() * 0.4, color: color || '#999', size: 2 + Math.random() * 3,
      }),
      setWonder: (secs) => {
        this.wonderTimer = secs;
        this.wonderSyncT = WONDER_JUMP_EVERY;  // 首次同步跳於 1.2s 後
        this.wonderCoinT = WONDER_COIN_EVERY;  // 首場金幣雨於 0.8s 後
      },
    };
  }

  // ---- 主更新 ----
  update(dt, mapGrid, player) {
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
      explosions: [],   // EXPLOSIVE 詞綴事件（本管理器解析）
      splits: [],       // SPLITTER 詞綴事件（本管理器解析）
    };
    this.lastFrameEvents = frameEvents;
    const world = this._makeWorld(mapGrid, player, frameEvents);

    // 1) 更新所有實體
    for (const e of this.enemies) e.update(dt, world);
    for (const it of this.items) it.update(dt, world);
    for (const c of this.coins) c.update(dt, world);
    for (const o of this.orbs) o.update(dt, world);
    for (const t of this.traps) t.update(dt, world);
    this.updateParticles(dt);
    this.updateFlashes(dt);

    // 1.5) 詞綴事件解析（爆炸傷害 / 分裂子怪）與奇蹟時間
    this.resolveAffixEvents(frameEvents);
    this.updateWonder(dt, mapGrid);

    // 2) 戰鬥／互動判定
    if (player && !player.dead) {
      this.resolveCombat(player, frameEvents);
      this.resolveInteractions(player, world, frameEvents);
    }

    // 3) 清理移除標記
    this.enemies = this.enemies.filter(e => !e.remove);
    this.items = this.items.filter(i => !i.remove);
    this.coins = this.coins.filter(c => !c.remove);
    this.orbs = this.orbs.filter(o => !o.remove);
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

  // ---- 爆炸閃光計時 ----
  updateFlashes(dt) {
    for (const fl of this.flashes) fl.t -= dt;
    this.flashes = this.flashes.filter(fl => fl.t > 0);
  }

  // ----  combat：踩踏 / 揮砍 / 接觸傷害 ----
  resolveCombat(player, fe) {
    const attackBox = player.attackBox || null;

    for (const enemy of this.enemies) {
      if (enemy.dead) continue;

      // (1) 瑪利歐式踩踏：玩家下落中且腳部位於怪物上半部
      if (player.vy > 0 && overlap(player, enemy) &&
          (player.y + player.h) - enemy.y < enemy.h * 0.6) {
        const hit = enemy.hurt(1, player.centerX, 'stomp', fe);
        if (hit) {
          fe.bounceVy = STOMP_BOUNCE; // 遊戲端套用 player.vy
          fe.hitStopFrames = Math.max(fe.hitStopFrames, 4);
          continue; // 踩踏當幀不再判定接觸傷害
        }
      }

      // (2) 空洞騎士式揮砍：attackBox 重疊
      if (attackBox && overlap(attackBox, enemy)) {
        const method = attackBox.dir === 'DOWN' ? 'downslash' : 'slash';
        const hit = enemy.hurt(1, player.centerX, method, fe);
        if (hit) {
          if (attackBox.dir === 'DOWN') {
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
      if (player.invuln <= 0 && fe.damage === 0 && overlap(player, enemy) &&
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
    for (const c of this.coins) c.draw(ctx);
    // 怪物
    for (const e of this.enemies) e.draw(ctx);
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
  }
}

export { ENEMY_MAP_CODES };
