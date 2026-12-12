// ============================================================
// levels/levels.js — 關卡地圖（C 負責的領地）
//  這是 A 先放的「起始測試關卡」，C 之後直接在此換成正式地圖，
//  對外介面（update／draw／isSolid／getTile）保持不變。
//
//  內容：
//    1. Level 類別：讀取二維陣列（代號 0/1/2/3/9）、isSolid() 判定、佔位渲染
//    2. TEST_LEVEL：測試用地圖（只有 0/1/2），'.' 代表 0（空氣）
//    3. SPAWN_TILE：玩家出生點（地格座標）
// ============================================================

class Level {
  /**
   * @param {Array<Array<number|string>>} data
   *        二維陣列：數字代號，或 '.'(0) 與 '0'~'9' 字串
   */
  constructor(data) {
    // 正規化成數字二維陣列（支援字串 '.' = 0 的寫法）
    this.rows = data.map(row =>
      Array.from(row, ch => (typeof ch === 'number' ? ch : Number(ch)))
    );
    this.height = this.rows.length;
    this.width = Math.max(...this.rows.map(r => r.length));
    this.pixelW = this.width * TILE;
    this.pixelH = this.height * TILE;
  }

  /** 取得某地格座標的代號；超出範圍視為空氣 */
  getTile(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return TILE_CODE.AIR;
    return this.rows[ty][tx];
  }

  /**
   * 碰撞約定的地形判定：只有代號 1（一般地板／牆壁）是 solid。
   * 0 空氣、2 問號磚、3 怪物出生點、9 旗幟 → 對玩家穿透。
   */
  isSolid(tx, ty) {
    return this.getTile(tx, ty) === TILE_CODE.GROUND;
  }

  /** 標準更新接口（目前地圖為靜態，保留供 C 做動態關卡／動畫用） */
  update(dt) {
    // 保留：C 可在此做地格動畫、計時器等
  }

  /** 標準繪製接口（佔位色塊，以 camera.x 為基準平移；等 C 的美術到位再換皮） */
  draw(ctx) {
    const camX = camera.x;
    const startCol = Math.floor(camX / TILE);
    const endCol = Math.min(this.width - 1, Math.ceil((camX + CANVAS_W) / TILE));

    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = startCol; tx <= endCol; tx++) {
        const code = this.getTile(tx, ty);
        if (code === TILE_CODE.AIR) continue;

        const sx = tx * TILE - camX;
        const sy = ty * TILE;

        if (code === TILE_CODE.GROUND) {
          // 一般地板／牆壁：棕色磚塊
          ctx.fillStyle = '#9c5a2c';
          ctx.fillRect(sx, sy, TILE, TILE);
          ctx.strokeStyle = '#6b3d1c';
          ctx.lineWidth = 2;
          ctx.strokeRect(sx + 1, sy + 1, TILE - 2, TILE - 2);
        } else if (code === TILE_CODE.QUESTION) {
          // 問號磚：黃色 + '?'（B 會在此生成實體，這裡只是佔位視覺）
          ctx.fillStyle = '#f8b800';
          ctx.fillRect(sx, sy, TILE, TILE);
          ctx.strokeStyle = '#a06800';
          ctx.lineWidth = 2;
          ctx.strokeRect(sx + 1, sy + 1, TILE - 2, TILE - 2);
          ctx.fillStyle = '#7a4a00';
          ctx.font = 'bold 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('?', sx + TILE / 2, sy + TILE / 2 + 1);
        }
        // 3（怪物出生點）、9（旗幟）由 B 負責渲染，這裡不畫
      }
    }
  }
}

// ============================================================
// 測試用地圖（A 放的起始關卡，等 C 的正式地圖替換）
// '.' 代表 0（空氣），方便手寫維護。
// ============================================================
const TEST_LEVEL = [
  '................................................................',
  '................................................................',
  '................................................................',
  '................................................................',
  '................................................................',
  '................................................................',
  '..............................3...............................',
  '...............................2222.............................',
  '................................................................',
  '....................11111.......................................',
  '................................................................',
  '................................................................',
  '................................................................',
  '111111111111111111..111111111111111111111....1111111111111111111',
  '111111111111111111..111111111111111111111....1111111111111111111',
];

// 玩家出生點（地格座標）
const SPAWN_TILE = { x: 2, y: 11 };