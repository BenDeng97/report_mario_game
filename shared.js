// ============================================================
// shared.js — 共用契約（A 負責的「銜接層」一部分）
//  這裡放「四個模組都會用到、且必須一致」的東西：
//    1. 地格代號（C 的地圖二維陣列約定）
//    2. 全域尺寸／地格大小
//    3. 攝影機（世界座標 → 畫面的水平偏移）
//    4. 玩家狀態格式與模組介面的「書面約定」（註解）
//  B／C／D 只讀不改；要改數值請找 A（這是大家的契約）。
// ============================================================

// ---- 地格代號（C 的地圖二維陣列約定，四人一致）----
const TILE_CODE = {
  AIR: 0,          // 空氣（可通行）
  GROUND: 1,       // 一般地板／牆壁（solid，玩家可站立／碰撞）
  QUESTION: 2,     // 問號磚塊（B：生成磚塊實體；對玩家穿透）
  ENEMY_SPAWN: 3,  // 怪物出生點（B）
  FLAG: 9,         // 終點旗幟（B：判定過關）
};

// ---- 全域尺寸 ----
const TILE = 32;        // 單一地格像素大小
const CANVAS_W = 800;   // 畫布寬
const CANVAS_H = 480;   // 畫布高
const RESPAWN_MARGIN = 150; // 掉出地圖底部多少像素後重生

// ---- 攝影機（共用狀態）----
// main.js 每幀更新 camera.x；world 模組（levels／player／entities）
// 在 draw(ctx) 內讀取 camera.x 做世界→畫面平移。UI 模組不讀（畫在螢幕座標）。
const camera = { x: 0 };

// ============================================================
// 【介面約定】（文件性質，寫給 B／C／D）
//
//  1. 四個模組（player／entities／levels／ui_assets）對外都提供：
//       update(dt)        // dt = deltaTime（秒），主迴圈已 clamp
//       draw(ctx)         // 在各自層級繪製（world 模組要扣 camera.x）
//
//  2. 所有「實體物件」（主角、怪物、道具）額外提供：
//       getBounds() → { x, y, width, height }   // 世界座標的長方形容納盒
//
//  3. 主角狀態統一包含：{ x, y, width, height, vx, vy }
//     （Player 類別直接把這些設為自身屬性，getBounds() 取前四個）
//
//  4. 碰撞流程（由 main.js this 銜接，雙方不看對方程式碼）：
//     - main.js 每幀檢查 player.getBounds() 與每個 entity.getBounds()
//     - 重疊時呼叫 entity.onCollide(player)
//     - entity 要讓玩家受傷就呼叫 player.hurt(方向)
// ============================================================