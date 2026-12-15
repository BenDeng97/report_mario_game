# CONTRACT.md — 模組整合契約（v1）

> 成員 D（UI / 音效 / 美術）提供 `ui_assets/` 模組，
> 其他成員（A：玩家、B：敵人與互動物、C：關卡）透過本契約整合。
> 本文件定義「事件名稱」與「狀態欄位」，是四人的共同介面。

---

## 1. 事件系統（Events）

### 1.1 介面

核心模組（`core/events.js`，尚未指派，建議由某人實作）需提供：

```js
window.Events = {
  emit(name, payload) { ... },   // 發送事件
  on(name, handler)   { ... },   // 訂閱事件，回傳取消訂閱函式
  off(name, handler)  { ... }    // 取消訂閱
};
```

### 1.2 事件名稱表（Team Contract）

| 事件名稱 | 觸發者 | payload 建議 | 訂閱者 |
|---|---|---|---|
| `JUMP` | 玩家（成員 A） | `{}` | Audio（跳躍音效） |
| `PLAYER_HURT` | 玩家／碰撞系統 | `{ source }` | HUD（扣血）、Audio |
| `COIN` | 金幣（成員 B） | `{ value }` | HUD（金幣+1）、Audio |
| `ENEMY_DEFEAT` | 敵人（成員 B） | `{ type, points }` | HUD（加分）、Audio |
| `GAME_OVER` | 玩家／生命系統 | `{}` | Menus（結算畫面）、Audio |
| `LEVEL_COMPLETE` | 關卡（成員 C） | `{ world, stage }` | Menus（過關畫面）、Audio |
| `PAUSE` | 任意（ESC 鍵） | `{ paused: bool }` | Menus（暫停選單）、Audio（BGM 暫停） |
| `BLOCK_BUMP` | 方塊／互動物（成員 B） | `{}` | Audio（頂方塊音效） |
| `POWERUP` | 道具（成員 B） | `{ type }` | HUD、Audio |
| `ONE_UP` | 道具／1UP 蘑菇（成員 B） | `{}` | HUD（生命+1）、Audio |
| `FIREBALL` | 玩家（成員 A） | `{}` | Audio（ fireball 音效） |

### 1.3 防禦性適配

`ui_assets/` 模組（HUD / Menus / AudioManager）在初始化時：

- 偵測 `window.Events`：存在 → 自動訂閱上述事件；
- 不存在 → 退回命令式 API（`HUD.addCoins()`、`Menus.show('gameover')`、`AudioManager.sfx('coin')`），
  遊戲主程式需自行呼叫。

---

## 2. 狀態系統（State）

### 2.1 介面

核心模組（`core/state.js`）需提供：

```js
window.State = {
  score: 0,
  coins: 0,
  lives: 3,
  health: 3,        // 血量（心形格線，上限由 HUD 設定決定）
  time: 400,
  world: 1,
  stage: 1
};
```

### 2.2 欄位說明

| 欄位 | 型別 | 說明 | 讀取者 |
|---|---|---|---|
| `score` | number | 分數 | HUD |
| `coins` | number | 金幣數 | HUD |
| `lives` | number | 剩餘生命 | HUD、Menus（結算） |
| `health` | number | 血量（心形） | HUD |
| `time` | number | 剩餘時間（秒） | HUD（倒數） |
| `world` | number | 世界編號 | HUD、Menus |
| `stage` | number | 關卡編號 | HUD、Menus |

### 2.3 防禦性適配

- `HUD.refresh()`：若 `window.State` 存在，從其讀取全部欄位並更新畫面；
  不存在則使用 HUD 內部狀態。
- `Menus.show('levelclear')`：過關畫面會顯示 `State.world` / `State.stage`。

---

## 3. ui_assets/ 檔案結構

```
report_mario_game/
├── CONTRACT.md          ← 本文件
├── sandbox.html         ← 整合測試頁（含 mock 事件匯流排）
└── ui_assets/
    ├── hud.js           ← window.HUD
    ├── menus.js         ← window.Menus
    ├── audio.js         ← window.AudioManager
    └── sprites/         ← 統一像素風 SVG 素材
        ├── mario.svg, goomba.svg, coin.svg, ...
        └── bg/          ← 背景圖（underground.svg, castle.svg）
```

## 4. 載入方式

 Classic `<script>` 標籤（支援 `file://` 直接開啟）：

```html
<script src="ui_assets/hud.js"></script>
<script src="ui_assets/menus.js"></script>
<script src="ui_assets/audio.js"></script>
```

## 5. 注意事項

- 不要修改 `main.js`、`index.html` 或其他成員資料夾。
- 所有模組自我注入 CSS，不污染全域。
- 音效以 Web Audio API 即時合成，無外部音檔。
- 像素圖樣以 `gen_sprites.ps1`（PowerShell）產生，重新產生請執行該腳本。