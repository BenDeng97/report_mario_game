// ============================================================
// core/state.js — 全域遊戲狀態（D 的 CONTRACT.md 契約）
//  window.State = { score, coins, lives, health, time, world, stage, ammo }
//  main.js 在關卡開始／玩家變動時更新；HUD／Menus 直接或經 refresh() 讀取。
// ============================================================
(function (global) {
  'use strict';

  global.State = {
    score: 0,
    coins: 0,
    lives: 3,
    health: 3,
    time: 400,
    world: 1,
    stage: 1,
    ammo: 0,
  };
})(window);