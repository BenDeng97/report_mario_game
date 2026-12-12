# 馬力歐遊戲（四人分工版）

## 資料夾＝領地

| 資料夾 | 負責人 | 內容 |
|---|---|---|
| `player/` | A | 主角物理、狀態機、地形碰撞、`sandbox.html` |
| `entities/` | B | 怪物、道具、問號磚、旗幟、`sandbox.html` |
| `levels/` | C | 關卡地圖、地格資料、`sandbox.html` |
| `ui_assets/` | D | HUD、選單、音效、`sandbox.html` |
| 根目錄 | A | `shared.js`（共用契約）、`main.js`（銜接層）、`index.html` |

**規則：每人只改自己資料夾內的檔案。** 各自開 branch、各自 push，因為改動的檔案互不重疊，所以 100% 零衝突。

## 共用契約（`shared.js`，只讀不改）

- **地格代號**：`0` 空氣、`1` 地板、`2` 問號磚、`3` 怪物出生點、`9` 終點
- **玩家狀態格式**：`{ x, y, width, height, vx, vy }`
- **全域常數**：`TILE`、`CANVAS_W/H`、`camera`（攝影機共用狀態）

要改契約數值請找 A。

## 統一模組介面

每個模組對外都提供：

```js
update(dt)   // dt = deltaTime（秒），主迴圈已 clamp
draw(ctx)    // world 模組要扣 camera.x；UI 模組畫螢幕座標
```

所有「實體」（主角、怪物、道具）另提供：

```js
getBounds()      // → { x, y, width, height } 世界座標容納盒
onCollide(player) // 被 main.js 偵測到重疊時呼叫；要玩家受傷就 player.hurt(方向)
```

`main.js` 只負責：實例化四模組 → 照序 `update(dt)` → 重疊偵測觸發 `onCollide` → 照序 `draw(ctx)`。** nobody 看得到別人的程式碼，只看介面。**

## 載入順序（`index.html`）

```
shared.js → levels/ → player/ → entities/ → ui_assets/ → main.js
```

## 獨立測試

每人在自己的資料夾開 `sandbox.html`（雙擊或用本地伺服器開啟），不用整合其他人的模組：

- `player/sandbox.html`：測主角手感
- `levels/sandbox.html`：測地圖預覽（← → 平移攝影機）
- `entities/sandbox.html`：測碰撞管線（含踩踏／受傷）
- `ui_assets/sandbox.html`：測 UI 層

> ** Troubleshooting **：sandbox 會用 `../shared.js` 等父層路徑。一般瀏覽器（Chrome／Edge）雙擊即可；
> 若某些內建／受限瀏覽器封鎖 file:// 的 `..` 資源載入（主控台出現 ERR_FAILED），
> 請改用本地伺服器開啟（例如 `python -m http.server` 或任何靜態伺服器）再連 `http://localhost:…`。

## 工作流程

1. 各自切出自己的 branch（如 `feature/memberB_enemy_item_trap`）
2. 只在自己資料夾內開發、用自己的 `sandbox.html` 測試
3. commit → push 自己的 branch；因為領地不重疊，合併時零衝突
4. 正式整合：把各自的 branch 合進 `main`（`main.js`／`index.html` 由 A 維護，如有衝突由 A 處理）

## 操作

← → 或 A/D 移動｜空白鍵 / ↑ / W 跳躍（長按大跳、短按小跳）｜F3 開關除錯面板