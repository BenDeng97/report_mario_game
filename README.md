# 馬力歐遊戲（四人分工整合版）

四位成員的分支已整合為完整可玩版本：A（主角物理）＋B（怪物／道具／陷阱）＋C（關卡系統）＋D（HUD／選單／音效）。

## 執行方式

**必須用本地伺服器開啟**（C 的關卡 JSON 用 `fetch` 載入，`file://` 會被 CORS 擋）：

```powershell
# 專案根目錄任一靜態伺服器皆可，例如：
npx serve .
# 或任何靜態檔案伺服器 → 開啟 http://localhost:<port>/index.html
```

## 操作

| 按鍵 | 功能 |
|---|---|
| ← → 或 A/D | 移動 |
| 空白鍵 / ↑ / W | 跳躍（長按大跳、短按小跳） |
| J 或 X | 攻擊（揮砍；也可向下劈） |
| ESC | 暫停／恢復 |
| F3 | 開關除錯面板 |
| H | 開關 hitbox 顯示 |

## 資料夾結構

| 資料夾 | 來源 | 內容 |
|---|---|---|
| `core/` | 整合新增 | `events.js`（事件匯流排）、`state.js`（全域 State） |
| `player/` | A | 主角物理、狀態機、地形碰撞 |
| `entities/` | B | `entityManager.js`（統一管理器）、`enemy.js`、`items.js`、`traps.js` |
| `memberC_levels/` | C | `loader.js`（關卡載入器）、`levels/*.json`（三關地圖） |
| `ui_assets/` | D | `hud.js`、`menus.js`、`audio.js` |
| 根目錄 | A／整合 | `shared.js`（契約）、`main.js`（銜接層）、`index.html` |

## 地格代號

| 代號 | 內容 | 代號 | 內容 |
|---|---|---|---|
| 0 | 空氣 | 1 | 固體地形 |
| 2 | 問號磚 | 3 | PatrolCrawler |
| 4 | SpikeHazard | 5 | CrumblingBridge |
| 6 | BounceMushroom | 7 | CrackedWall |
| 8 | WingedFlyer | **9** | **旗幟（終點）** |
| 10 | RunawayPlatform | 11 | DelaySpike |
| 12 | WonderSeed | **13** | **ShieldGuard** |

> 原始契約中 ShieldGuard 為 9，與 C 的旗幟衝突；整合分支改掛 **13**，9 保留給旗幟。

## 載入順序（`index.html`）

```
core/events.js → core/state.js → shared.js
→ memberC_levels/loader.js → player/player.js
→ ui_assets/hud.js → ui_assets/menus.js → ui_assets/audio.js
→ main.js（ES module）
```

## 架構重點

- `main.js` 為銜接層：組裝各模組、主迴圈、套用 `frameEvents`（踩踏彈跳、擊退、命中停格等）、場景流（title／playing／paused／clear／gameover）。
- `EntityManager` 只讀玩家狀態、只輸出事件，永不寫入玩家欄位；遊戲端負責套用。
- 攝影機：世界物件自扣 `camera.x`；EntityManager 的 `draw` 內部包 translate。
- HUD 計時真源在 `HUD.tick`，每幀回寫 `State.time`；時間歸零玩家扣血。
- 過關：碰到旗幟（代號 9）→ COURSE CLEAR 選單；最終關再按 NEXT LEVEL 回到標題。
- 除錯鉤子：`window.__game` 提供 `scene／player／manager／level／loader` 等唯讀 getter 與 `load(i)`、`start()`。

## 關卡

1. `level_01_tutorial` — 教學關
2. `level_02_platform` — 平台跳躍
3. `level_03_boss` — Boss 關（含 ShieldGuard）
