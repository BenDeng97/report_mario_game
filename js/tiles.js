// ============================================================
// tiles.js — 地圖資料層（A 負責）
//  responsibility：
//   1. 讀取 C 組約定的二維陣列（代號 0/1/2/3/9）
//   2. 提供 isSolid(tx, ty)：只有代號 1 是 solid（A/B 約定）
//   3. 佔位色塊渲染（等 C 的美術到位再換皮，render 介面不變）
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
    this.pixelW = this.width * CFG.TILE;
    this.pixelH = this.height * CFG.TILE;
  }

  /** 取得某地格座標的代號；超出範圍視為空氣 */
  getTile(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return TILE_CODE.AIR;
    return this.rows[ty][tx];
  }

  /**
   * A/B 碰撞約定的地形判定：只有代號 1（一般地板/牆壁）是 solid。
   * 0 空氣、2 問號磚、3 怪物出生點、9 旗幟 → 對玩家穿透。
   */
  isSolid(tx, ty) {
    return this.getTile(tx, ty) === TILE_CODE.GROUND;
  }

  /** 佔位色塊渲染（以攝影機 camX 為基準平移） */
  render(ctx, camX) {
    const T = CFG.TILE;
    const startCol = Math.floor(camX / T);
    const endCol = Math.min(this.width - 1, Math.ceil((camX + CFG.CANVAS_W) / T));

    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = startCol; tx <= endCol; tx++) {
        const code = this.getTile(tx, ty);
        if (code === TILE_CODE.AIR) continue;

        const sx = tx * T - camX;
        const sy = ty * T;

        if (code === TILE_CODE.GROUND) {
          // 一般地板/牆壁：棕色磚塊
          ctx.fillStyle = '#9c5a2c';
          ctx.fillRect(sx, sy, T, T);
          ctx.strokeStyle = '#6b3d1c';
          ctx.lineWidth = 2;
          ctx.strokeRect(sx + 1, sy + 1, T - 2, T - 2);
        } else if (code === TILE_CODE.QUESTION) {
          // 問號磚：黃色 + '?'（B 會在此生成實體，這裡只是佔位視覺）
          ctx.fillStyle = '#f8b800';
          ctx.fillRect(sx, sy, T, T);
          ctx.strokeStyle = '#a06800';
          ctx.lineWidth = 2;
          ctx.strokeRect(sx + 1, sy + 1, T - 2, T - 2);
          ctx.fillStyle = '#7a4a00';
          ctx.font = 'bold 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('?', sx + T / 2, sy + T / 2 + 1);
        }
        // 3（怪物出生點）、9（旗幟）由 B 負責渲染，A 的佔位層不畫
      }
    }
  }
}
