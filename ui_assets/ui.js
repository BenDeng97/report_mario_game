// ============================================================
// ui_assets/ui.js — 介面／音效（D 負責的領地）
//  ⚠️ 這是「最小佔位 stub」：只畫一個基本 HUD（分數／命次），
//     證明模組介面可跑。D 之後在本資料夾內換成正式 HUD／選單／音效，
//     對外介面（update／draw）保持不變。
//
//  注意：UI 畫在「螢幕座標」，不扣 camera.x（與 world 模組不同）。
//
//  模組介面：
//    update(dt)   // 更新 UI 狀態（計時、動畫等）
//    draw(ctx)    // 繪製在畫布最上層
// ============================================================

class UI {
  /**
   * @param {Player} player 用於讀取狀態顯示（只讀，不修改）
   */
  constructor(player) {
    this.player = player;
    this.score = 0;
    this.lives = 3;
    this.time = 0;
  }

  /** 標準更新接口 */
  update(dt) {
    this.time += dt;
    // 預留：D 可在這裡做計時、HUD 動畫、音效觸發等
  }

  /** 標準繪製接口（螢幕座標，不扣 camera.x） */
  draw(ctx) {
    // 左上角：分數與命次（半透明底 + 文字）
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(10, 10, 220, 56);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('SCORE ' + this.score, 22, 20);
    ctx.fillText('LIVES  ' + this.lives, 22, 42);
    ctx.restore();
  }
}