# memberC_levels — 關卡與載入器（C 組）

這個資料夾只屬於 C，其他組員不需要（也不應該）修改裡面的檔案。

## 檔案

```text
memberC_levels/
├── loader.js                      # 讀 JSON、驗證、建立關卡、重置／切換
├── levels/
│   ├── level_01_tutorial.json     # 教學關
│   ├── level_02_platform.json     # 機關跳躍關
│   └── level_03_boss.json         # Boss 關
├── sandbox.html                   # 關卡預覽與驗證（C 專用）
└── README.md
```

## 地格代號

| 代號 | 圖例字元 | 意義 | 誰處理 |
|---:|:---:|---|---|
| 0 | `0` 或 `.` | 空氣（可通行） | C／A |
| 1 | `1` | 一般地板／牆壁（solid） | A 碰撞 |
| 2 | `2` | 問號磚塊 | B 生成實體 |
| 3 | `3` | 巡邏小怪出生點 | B 生成怪物 |
| 9 | `9` | 終點旗幟 | B 判定過關 |
| 13 | — | 盾衛 Boss（main.js 執行期寫入，JSON 不使用） | B |
| 14 | `a` | 天花板伏擊怪出生點（吊掛型，不需地板） | B 生成怪物 |
| 15 | `b` | 靈魂召喚者出生點（懸浮型，不需地板） | B 生成怪物 |
| 16 | `c` | 彈跳甲蟲出生點（地面型，需要地板） | B 生成怪物 |
| 17 | `d` | 噴唾飛兵出生點（懸浮型，不需地板） | B 生成怪物 |

- 只有 `1` 是實心；`2/3/9` 與 `13–17` 對玩家穿透。
- `3` 與 `c`（彈跳甲蟲）必須放在實心地板的上方一格（loader 會警告）。
- `a`／`b`／`d` 是懸浮或吊掛型，放在空中即可。
- 每關必須剛好一個 `9`。
- 地圖固定 15 列高（480 px），寬度依關卡不同。

## 三關規格

| 關卡 | 尺寸（格） | 長度 | 平台高度差 | 最大缺口 | 怪物 | 問號磚 |
|---|---:|---:|---:|---:|---:|---:|
| 草原教學 | 100 × 15 | 3200 px | 1–3 格 | 2 格 | 5 | 7 |
| 機關跳躍關 | 140 × 15 | 4480 px | 2–4 格 | 4 格 | 9 | 10 |
| 魔王城 Boss 關 | 160 × 15 | 5120 px | 2–4 格 | 3 格 | 8 + 2 小怪 + Boss | 8 |

A 目前的玩家跳躍參數最大可跳約 8 格高，關卡刻意把上限壓在 4 格內，保留操作容錯。

## JSON 格式

```json
{
  "id": "tutorial",
  "name": "草原教學",
  "order": 1,
  "tileSize": 32,
  "width": 100,
  "height": 15,
  "spawn": { "x": 2, "y": 12 },
  "meta": {
    "theme": "grass"
  },
  "rows": [
    "0000000000...",
    "1111111111..."
  ]
}
```

- `rows` 可以用字串列（推薦給手繪地圖）或數字二維陣列。
- 字串中的 `.` 也代表空氣，方便辨識空白。
- `loader.js` 會自動把長度不足的列補 `0` 並警告；超過 `width` 會報錯。
- `meta` 會保留給 B／D／A 使用，loader 不限制內容。
- Boss 關的 `meta.boss` 是「這個座標的 `3` 請生成 Boss」的提示；若 B 尚未支援，該格仍是一隻普通怪，不會破壞地圖。

### 編輯規則

1. 每列長度要一致，或至少不要超過 `width`。
2. `3` 的下面一格要是 `1`。
3. `9` 的下面一格要是 `1`。
4. 出生點 `spawn` 不要放在 `1` 裡面。
5. 缺口寬度：教學 ≤ 2 格、機關關 ≤ 4 格、Boss 關 ≤ 3 格。
6. 平台高度差：一般 ≤ 4 格；超過 5 格請確認玩家跳得到。
7. 怪物不要放在出生點 6 格內，也不要放在缺口正上方。
8. 一次只改一個 `rows` 字串，改完重新整理 `sandbox.html` 檢查。

## Loader API

`loader.js` 是傳統 script（不是 ES module），載入後提供全域 `LevelLoader` 與 `LevelMap`。

### 建立與載入

```js
const levels = new LevelLoader();       // basePath 自動指向 memberC_levels/levels/
await levels.load(0);                   // 0 = 教學關
await levels.load('platform');          // 也可以用 id
await levels.nextLevel();               // 下一關；最後一關回傳 null
levels.resetLevel();                    // 用原始 JSON 重建目前關卡
await levels.reloadLevel();             // 重新抓 JSON
```

索引是 **0 開始**：

| index | id | 關卡 |
|---:|---|---|
| 0 | `tutorial` | 草原教學 |
| 1 | `platform` | 機關跳躍關 |
| 2 | `boss` | 魔王城 Boss 關 |

### 讀取目前關卡

```js
levels.current;        // 目前 LevelMap
levels.spawn;          // { x, y }
levels.meta;           // 目前 meta（重置時會重新複製）
levels.stats;          // 怪物數、問號磚數、旗幟數、密度
levels.flagTile;       // { x, y }
levels.enemySpawns;    // [{ x, y }, ...]
levels.questionBlocks; // [{ x, y }, ...]
levels.warnings;       // 關卡驗證警告
```

### 當成 level 使用

`LevelLoader` 直接代理 `LevelMap` 的介面，所以 A 的 `Player`、B 的 `Entities` 可以照原本方式使用：

```js
levels.getTile(tx, ty);
levels.isSolid(tx, ty);
levels.update(dt);
levels.draw(ctx);
levels.width;
levels.height;
levels.pixelW;
levels.pixelH;
```

### 載入／重置通知

```js
const levels = new LevelLoader({
  onLevelChange({ reason, index, level, spawn, meta, stats, warnings }) {
    // reason: 'load' | 'reset' | 'reload'
    // 在這裡重建 Player／Entities，或把玩家移到 spawn
  },
});

// 或之後訂閱
const unsubscribe = levels.onChange((snapshot) => {
  console.log(snapshot.reason, snapshot.level.name);
});
```

`resetLevel()` 每次都會用快取的原始 JSON 重新產生 `LevelMap`，所以被 B 改過的 meta（例如 `bossDefeated`）也會回到初始狀態。

## 給 A 的整合範例

A 目前的 `main.js` 是同步建立關卡：

```js
const level = new Level(TEST_LEVEL);
```

因為 JSON 是 async 載入，請 A 在自己的 `main.js` 改成類似：

```js
const level = new LevelLoader();

await level.load(0);

const player = new Player(level.spawn.x, level.spawn.y, level, input);
const entities = new Entities(level);
```

之後 `Player`、`Entities`、`camera`、`level.pixelW/pixelH` 都照舊。切換關卡時由 A 的流程重建 player／entities：

```js
level.onLevelChange = ({ reason, spawn }) => {
  if (reason === 'reset' || reason === 'reload') {
    // 把玩家放回 spawn
    player.x = spawn.x * TILE + (TILE - player.width) / 2;
    player.y = spawn.y * TILE + (TILE - player.height);
    player.vx = 0;
    player.vy = 0;
  }
  // 換關時也要重建 B 的 Entities，讓怪物重設
};
```

> C 不修改 `main.js`；上面的片段是給 A 參考的接法。

## 給 B 的整合範例

- `Entities` 照舊掃描 `level.getTile()` 的 `2/3/9`。
- 問號磚、旗幟、巡邏怪的行為都在 B 的資料夾。
- Boss 關請讀 `level.meta.boss`，把該座標的 `3` 生成為 Boss：

```js
const bossDef = level.meta && level.meta.boss;
if (bossDef) {
  // bossDef = { tileX, tileY, type, defeatRequired }
}
```

- 旗幟碰觸後請通知 A 呼叫 `levels.nextLevel()`；B 不需要直接依賴 loader。
- 如果要做「擊敗 Boss 才能過關」，請由 B 的旗幟／Boss 共用狀態判斷 `meta.boss.defeatRequired`。

## 給 D 的整合範例

```js
LevelLoader.MANIFEST; // [{ id, name, file, order }, ...]
```

選單可直接用這份 manifest 產生三關按鈕，再呼叫 `levels.load(index)`。

## 測試

### 直接用 sandbox

1. 在 `report_mario_game` 根目錄啟動本地伺服器：

   ```powershell
   python -m http.server 8000
   ```

2. 開啟：

   ```text
   http://localhost:8000/memberC_levels/sandbox.html
   ```

3. 操作：
   - `1 / 2 / 3`：切換關卡
   - `← / →`：平移攝影機
   - `R`：重置目前關卡
   - `D`：開關怪物／旗幟除錯標記

> 不要直接用 `file://` 開啟，瀏覽器會阻擋 `fetch` 讀取 JSON。若真的看到 fetch 錯誤，loader 會提示改開本地 HTTP server。

### 驗證檢查

`sandbox.html` 與 loader 會檢查：

- 每列寬度一致
- 非法代號
- 是否剛好一個旗幟
- 出生點是否在實心磚內
- 出生點／旗幟下方是否有地板
- 怪物下方是否有地板
- `tileSize` 是否和 `shared.js` 的 `TILE` 一致

## 檔案邊界

C 只新增／修改 `memberC_levels/` 內的檔案。`main.js`、`index.html`、`shared.js`、`player/`、`entities/`、`ui_assets/` 都不屬於 C 的修改範圍。
