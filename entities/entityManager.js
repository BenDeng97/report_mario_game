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
//
// frameEvents 標準輸出：
//   { knockback: {vx,vy}|null, hitStopFrames: number, coinsGained: number,
//     soundEvents: string[], hurtPlayer: boolean, respawnSafe: boolean,
//     healed: number }
//   - knockback：玩家受擊時建議施加的/player 速度（由遊戲端套用）
//   - hurtPlayer / respawnSafe：碰觸荊棘等地形陷阱時為 true
//   - healed：能量球拾取次數（玩家 HP 已由 manager 上限內回復）
//
// 玩家端約定（與 sandbox 一致）：
//   player.x/y/w/h, player.vx/vy（px/frame @60fps）, player.hp/maxHp,
//   player.invuln（無敵計時）, player.dead,
//   player.attackBox = { x, y, w, h, dir } | null（dir: LEFT/RIGHT/UP/DOWN）
// =============================================================

import { PatrolCrawler, WingedFlyer, ShieldGuard, ENEMY_MAP_CODES } from './enemy.js';
import { QuestionTotem, PhysicsCoin, EnergyOrb } from './items.js';
import { SpikeHazard, CrumblingBridge, BounceMushroom, CrackedWall } from './traps.js';

function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x &&
         a.y < b.y + b.h && a.y + a.h > b.y;
}

const STOMP_BOUNCE = -8;    // 踩踏後小彈跳
const POGO_BOUNCE = -12;    // 下劈 Pogo 高彈跳
const HURT_INVULN = 1.2;    // 受擊無敵秒數

export class EntityManager {
  constructor() {
    this.tileSize = 32;
    this.enemies = [];
    this.items = [];      // QuestionTotem
    this.coins = [];      // PhysicsCoin
    this.orbs = [];       // EnergyOrb
    this.traps = [];      // Spike / Bridge / Mushroom / Wall
    this.particles = [];  // 碎裂 debris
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
          default: break; // 0/1/其他：非實體
        }
      }
    }
  }

  // ---- 固體矩形（供玩家碰撞）----
  // 回傳：碎裂橋（solid/shake 狀態）、未破壞秘道牆、問問圖騰。
  // 註：圖騰依 Mario 慣例為固體方塊（可站立、可頂撞），一併列入；
  //     若關卡端已自行處理代號 2 的固體判定，可將此段註解移除。
  getSolidBounds() {
    const out = [];
    for (const t of this.traps) {
      if (t instanceof CrumblingBridge && t.isSolid()) out.push({ ...t.bounds });
      else if (t instanceof CrackedWall && t.isSolid()) out.push({ ...t.bounds });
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
    };
  }

  // ---- 主更新 ----
  update(dt, mapGrid, player) {
    const frameEvents = {
      knockback: null,
      hitStopFrames: 0,
      coinsGained: 0,
      soundEvents: [],
      hurtPlayer: false,
      respawnSafe: false,
      healed: 0,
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
          player.vy = STOMP_BOUNCE;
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
            // 下劈 Pogo：高彈跳
            player.vy = POGO_BOUNCE;
            fe.hitStopFrames = Math.max(fe.hitStopFrames, 6);
          } else {
            fe.hitStopFrames = Math.max(fe.hitStopFrames, 3);
          }
          continue;
        }
      }

      // (3) 接觸傷害：玩家未無敵、非踩踏中、怪物非受擊無敵中
      if (player.invuln <= 0 && overlap(player, enemy) &&
          enemy.invuln <= 0 && player.vy <= 0) {
        player.hp -= 1;
        player.invuln = HURT_INVULN;
        fe.hurtPlayer = true;
        const dir = player.centerX < enemy.centerX ? -1 : 1;
        fe.knockback = { vx: dir * 6, vy: -6 };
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
        bounced = t.bounce(player, fe);
      }
      if (!bounced && attackBox && attackBox.dir === 'DOWN' && overlap(attackBox, t)) {
        bounced = t.bounce(player, fe);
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
        if (player.invuln <= 0) {
          player.hp -= 1;
          player.invuln = HURT_INVULN;
          const dir = player.centerX < t.x + t.w / 2 ? -1 : 1;
          fe.knockback = { vx: dir * 5, vy: -8 }; // 荊棘向上彈開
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
