// ============================================================
// memberC_levels/loader.js — C 組關卡載入器
//
// 職責：
//   1. 從 levels/*.json 讀取二維地圖資料
//   2. 驗證地格代號、出生點、旗幟與敵人配置
//   3. 建立可被 A（main.js／Player）與 B（Entities）直接使用的 LevelMap
//   4. 用「原始 JSON」重建關卡，提供 resetLevel()／nextLevel()
//
// 地格代號（與全隊約定一致）：
//   0 = 空氣、1 = 地板／牆壁、2 = 問號磚、3 = 巡邏怪出生點、9 = 終點旗
//   memberB 新增（圖例字元 a–d）：
//   14 = 天花板伏擊怪（a）、15 = 靈魂召喚者（b）、16 = 彈跳甲蟲（c）、17 = 噴唾飛兵（d）
//   13 = 盾衛 Boss（由 main.js 執行期寫入，JSON 不使用）
//
// 這個檔案只依賴 shared.js 的全域常數（若有載入）：
//   TILE、camera、CANVAS_W
// 若在 C 的 sandbox 單獨測試，沒有 shared.js 時會使用 32px／camera.x = 0。
// ============================================================

(function (global) {
  'use strict';

  const TILE_CODES = Object.freeze({
    AIR: 0,
    GROUND: 1,
    QUESTION: 2,
    ENEMY_SPAWN: 3,
    FLAG: 9,
    BOSS: 13,
    AMBUSHER: 14,
    SUMMONER: 15,
    SPRINGBEETLE: 16,
    SPITTER: 17,
  });

  const ALLOWED_CODES = new Set([0, 1, 2, 3, 9, 13, 14, 15, 16, 17]);
  const CHAR_TO_CODE = Object.freeze({
    '.': 0,
    '0': 0,
    '1': 1,
    '2': 2,
    '3': 3,
    '9': 9,
    'a': 14,
    'b': 15,
    'c': 16,
    'd': 17,
  });

  const FALLBACK_TILE_SIZE = 32;

  // 關卡順序。D 的選單可直接讀 LevelLoader.MANIFEST。
  const LEVEL_MANIFEST = Object.freeze([
    Object.freeze({
      id: 'tutorial',
      name: '草原教學',
      file: 'level_01_tutorial.json',
      order: 1,
    }),
    Object.freeze({
      id: 'platform',
      name: '機關跳躍關',
      file: 'level_02_platform.json',
      order: 2,
    }),
    Object.freeze({
      id: 'boss',
      name: '魔王城 Boss 關',
      file: 'level_03_boss.json',
      order: 3,
    }),
  ]);

  // 從 loader.js 自身位置推算 levels/，因此 index.html 或 sandbox.html
  // 放在哪裡都不影響 JSON 路徑。
  const LOADER_SRC =
    typeof document !== 'undefined' && document.currentScript
      ? document.currentScript.src
      : '';

  let DEFAULT_BASE_PATH = 'memberC_levels/levels/';
  if (LOADER_SRC) {
    try {
      DEFAULT_BASE_PATH = new URL('levels/', LOADER_SRC).href;
    } catch (_) {
      // 保留相對路徑 fallback
    }
  }

  // ------------------------------------------------------------
  // 全域環境讀取（shared.js 的 const 不會掛在 window 上，所以用 typeof）
  // ------------------------------------------------------------
  function getSharedTileSize() {
    try {
      if (typeof TILE === 'number' && TILE > 0) return TILE;
    } catch (_) {
      // TILE 尚未定義
    }
    return null;
  }

  function getCameraX() {
    try {
      if (typeof camera !== 'undefined' && camera && Number.isFinite(camera.x)) {
        return camera.x;
      }
    } catch (_) {
      // camera 尚未定義
    }
    return 0;
  }

  function getCanvasWidth(ctx) {
    if (ctx && ctx.canvas && Number.isFinite(ctx.canvas.width)) {
      return ctx.canvas.width;
    }
    try {
      if (typeof CANVAS_W === 'number') return CANVAS_W;
    } catch (_) {
      // CANVAS_W 尚未定義
    }
    return 800;
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function cloneJson(value) {
    // 只用在 meta：確保 resetLevel() 不會沿用上一輪被 B 改過的狀態。
    return JSON.parse(JSON.stringify(value));
  }

  function makeError(message) {
    return new Error('[LevelLoader] ' + message);
  }

  // ------------------------------------------------------------
  // JSON → 正規化關卡資料
  // ------------------------------------------------------------
  function normalizeLevel(raw, entry) {
    const label = entry && entry.name ? entry.name : '未命名關卡';

    if (!isPlainObject(raw)) {
      throw makeError(label + '：JSON 最外層必須是物件。');
    }

    const rowsSource = raw.rows !== undefined ? raw.rows : raw.map;
    if (!Array.isArray(rowsSource) || rowsSource.length === 0) {
      throw makeError(label + '：缺少 rows 二維陣列（或 map 別名）。');
    }

    const warnings = [];
    const rows = [];
    let maxLength = 0;

    for (let y = 0; y < rowsSource.length; y += 1) {
      const sourceRow = rowsSource[y];
      let cells;

      if (Array.isArray(sourceRow)) {
        cells = sourceRow;
      } else if (typeof sourceRow === 'string') {
        cells = Array.from(sourceRow);
      } else {
        throw makeError(
          label + `：rows[${y}] 必須是字串或陣列，實際是 ${typeof sourceRow}。`
        );
      }

      const row = [];
      for (let x = 0; x < cells.length; x += 1) {
        const cell = cells[x];
        let code;

        if (typeof cell === 'number') {
          code = cell;
        } else if (typeof cell === 'string') {
          const trimmed = cell.trim();
          if (trimmed.length === 0) {
            throw makeError(
              label + `：rows[${y}][${x}] 是空白字元，請使用圖例字元（0/1/2/3/9/a/b/c/d 或 '.'）。`
            );
          }
          if (trimmed.length > 1) {
            throw makeError(
              label + `：rows[${y}][${x}] 的值 "${trimmed}" 不是單一地格代號。`
            );
          }
          code = CHAR_TO_CODE[trimmed];
          if (code === undefined) {
            throw makeError(
              label + `：rows[${y}][${x}] 出現非法代號 "${trimmed}"，只允許 0/1/2/3/9/a/b/c/d 或 '.'。`
            );
          }
        } else {
          throw makeError(
            label + `：rows[${y}][${x}] 必須是數字或字串代號。`
          );
        }

        if (!ALLOWED_CODES.has(code)) {
          throw makeError(
            label + `：rows[${y}][${x}] 用了未定義代號 ${code}，只允許 0/1/2/3/9/13～17。`
          );
        }

        row.push(code);
      }

      maxLength = Math.max(maxLength, row.length);
      rows.push(row);
    }

    if (maxLength === 0) {
      throw makeError(label + '：地圖是空的。');
    }

    let width = maxLength;
    if (raw.width !== undefined) {
      if (!Number.isInteger(raw.width) || raw.width <= 0) {
        throw makeError(label + '：width 必須是正整數。');
      }
      if (maxLength > raw.width) {
        throw makeError(
          label + `：某一列長度 ${maxLength} 超過 width ${raw.width}。`
        );
      }
      width = raw.width;
    }

    let padded = false;
    for (const row of rows) {
      while (row.length < width) {
        row.push(TILE_CODES.AIR);
        padded = true;
      }
    }
    if (padded) {
      warnings.push('部分列長度不一致，loader 已用 0（空氣）補齊。');
    }

    if (raw.height !== undefined) {
      if (!Number.isInteger(raw.height) || raw.height <= 0) {
        throw makeError(label + '：height 必須是正整數。');
      }
      if (raw.height !== rows.length) {
        warnings.push(
          `宣告 height=${raw.height}，但實際有 ${rows.length} 列；以實際列數為準。`
        );
      }
    }

    const height = rows.length;

    function tileAt(tx, ty) {
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) {
        return TILE_CODES.AIR;
      }
      return rows[ty][tx];
    }

    // ---- 出生點 ----
    if (!isPlainObject(raw.spawn)) {
      throw makeError(label + '：缺少 spawn: { x, y } 出生點。');
    }
    const spawn = { x: raw.spawn.x, y: raw.spawn.y };
    if (!Number.isInteger(spawn.x) || !Number.isInteger(spawn.y)) {
      throw makeError(label + '：spawn.x／spawn.y 必須是整數地格座標。');
    }
    if (spawn.x < 0 || spawn.x >= width || spawn.y < 0 || spawn.y >= height) {
      throw makeError(
        label + `：出生點 (${spawn.x}, ${spawn.y}) 超出地圖 ${width}×${height}。`
      );
    }
    if (tileAt(spawn.x, spawn.y) === TILE_CODES.GROUND) {
      throw makeError(
        label + `：出生點 (${spawn.x}, ${spawn.y}) 在實心地板內，玩家會卡住。`
      );
    }
    if (tileAt(spawn.x, spawn.y) !== TILE_CODES.AIR) {
      warnings.push(
        `出生點 (${spawn.x}, ${spawn.y}) 不是空氣地格，建議改到空白處。`
      );
    }
    if (tileAt(spawn.x, spawn.y + 1) !== TILE_CODES.GROUND) {
      warnings.push(
        `出生點 (${spawn.x}, ${spawn.y}) 下方不是地板，玩家會往下掉。`
      );
    }

    // ---- 掃描旗幟、敵人、問號磚 ----
    const flagTiles = [];
    const enemySpawns = [];
    const specialEnemies = []; // memberB 新敵（14～17）
    const questionBlocks = [];

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const code = rows[y][x];
        if (code === TILE_CODES.FLAG) {
          flagTiles.push({ x, y });
        } else if (code === TILE_CODES.ENEMY_SPAWN) {
          enemySpawns.push({ x, y });
          if (tileAt(x, y + 1) !== TILE_CODES.GROUND) {
            warnings.push(
              `怪物出生點 (${x}, ${y}) 下方不是地板，巡邏怪可能會直接掉落。`
            );
          }
        } else if (code === TILE_CODES.SPRINGBEETLE) {
          // 彈跳甲蟲是地面型，需要地板
          specialEnemies.push({ x, y, code });
          if (tileAt(x, y + 1) !== TILE_CODES.GROUND) {
            warnings.push(
              `彈跳甲蟲出生點 (${x}, ${y}) 下方不是地板，甲蟲可能會直接掉落。`
            );
          }
        } else if (
          code === TILE_CODES.AMBUSHER ||
          code === TILE_CODES.SUMMONER ||
          code === TILE_CODES.SPITTER
        ) {
          // 伏擊怪／召喚者／飛兵都是懸浮或吊掛型，不需要地板
          specialEnemies.push({ x, y, code });
        } else if (code === TILE_CODES.QUESTION) {
          questionBlocks.push({ x, y });
        }
      }
    }

    if (flagTiles.length === 0) {
      throw makeError(label + '：找不到終點旗（代號 9），關卡無法過關。');
    }
    if (flagTiles.length > 1) {
      throw makeError(
        label + `：找到 ${flagTiles.length} 面終點旗，每關只能有一個代號 9。`
      );
    }

    const flagTile = flagTiles[0];
    if (tileAt(flagTile.x, flagTile.y + 1) !== TILE_CODES.GROUND) {
      warnings.push(
        `終點旗 (${flagTile.x}, ${flagTile.y}) 下方不是地板，可能浮在空中。`
      );
    }

    if (enemySpawns.length === 0 && specialEnemies.length === 0) {
      warnings.push('這關沒有任何怪物出生點（代號 3 或 a／b／c／d）。');
    }

    // ---- tileSize ----
    const sharedTileSize = getSharedTileSize();
    const tileSize =
      raw.tileSize !== undefined
        ? raw.tileSize
        : sharedTileSize !== null
          ? sharedTileSize
          : FALLBACK_TILE_SIZE;

    if (!Number.isInteger(tileSize) || tileSize <= 0) {
      throw makeError(label + `：tileSize 必須是正整數（目前是 ${tileSize}）。`);
    }
    if (sharedTileSize !== null && tileSize !== sharedTileSize) {
      throw makeError(
        label +
          `：JSON tileSize=${tileSize} 與 shared.js TILE=${sharedTileSize} 不一致。`
      );
    }

    // ---- metadata ----
    let meta = {};
    if (raw.meta !== undefined) {
      if (!isPlainObject(raw.meta)) {
        warnings.push('meta 必須是物件，已忽略。');
      } else {
        try {
          meta = cloneJson(raw.meta);
        } catch (_) {
          warnings.push('meta 無法複製，已忽略。');
        }
      }
    }

    // Boss 關的 meta.boss 應該對應地圖上的一個代號 3。
    if (isPlainObject(meta.boss)) {
      const bossX = meta.boss.tileX;
      const bossY = meta.boss.tileY;
      if (
        Number.isInteger(bossX) &&
        Number.isInteger(bossY) &&
        bossX >= 0 &&
        bossX < width &&
        bossY >= 0 &&
        bossY < height &&
        rows[bossY][bossX] !== TILE_CODES.ENEMY_SPAWN
      ) {
        warnings.push(
          `meta.boss 座標 (${bossX}, ${bossY}) 不是代號 3，B 可能找不到 Boss 出生點。`
        );
      }
    }

    return {
      id: typeof raw.id === 'string' ? raw.id : entry ? entry.id : 'level',
      name: typeof raw.name === 'string' ? raw.name : label,
      order:
        Number.isInteger(raw.order) && raw.order > 0
          ? raw.order
          : entry
            ? entry.order
            : 0,
      tileSize,
      rows,
      width,
      height,
      spawn,
      meta,
      flagTile,
      flagTiles,
      enemySpawns,
      specialEnemies,
      questionBlocks,
      warnings,
    };
  }

  // ------------------------------------------------------------
  // LevelMap — 可被 A／B 直接使用的關卡物件
  //   getTile(tx, ty)
  //   isSolid(tx, ty)
  //   update(dt)
  //   draw(ctx)
  // ------------------------------------------------------------
  class LevelMap {
    constructor(normalized) {
      this.id = normalized.id;
      this.name = normalized.name;
      this.order = normalized.order;
      this.tileSize = normalized.tileSize;
      this.meta = normalized.meta;
      this.warnings = normalized.warnings.slice();
      this.spawn = { x: normalized.spawn.x, y: normalized.spawn.y };
      this.rows = normalized.rows;
      this.width = normalized.width;
      this.height = normalized.height;
      this.pixelW = this.width * this.tileSize;
      this.pixelH = this.height * this.tileSize;
      this.debug = false;

      this.flagTile = normalized.flagTile
        ? { x: normalized.flagTile.x, y: normalized.flagTile.y }
        : null;
      this.flagTiles = normalized.flagTiles.map((tile) => ({ ...tile }));
      this.enemySpawns = normalized.enemySpawns.map((tile) => ({ ...tile }));
      this.specialEnemies = normalized.specialEnemies.map((e) => ({ ...e }));
      this.questionBlocks = normalized.questionBlocks.map((tile) => ({ ...tile }));

      const specialCounts = { ambushers: 0, summoners: 0, springBeetles: 0, spitters: 0 };
      for (const e of this.specialEnemies) {
        if (e.code === TILE_CODES.AMBUSHER) specialCounts.ambushers += 1;
        else if (e.code === TILE_CODES.SUMMONER) specialCounts.summoners += 1;
        else if (e.code === TILE_CODES.SPRINGBEETLE) specialCounts.springBeetles += 1;
        else if (e.code === TILE_CODES.SPITTER) specialCounts.spitters += 1;
      }

      this.stats = {
        width: this.width,
        height: this.height,
        pixelW: this.pixelW,
        pixelH: this.pixelH,
        enemyCount: this.enemySpawns.length,
        specialEnemyCount: this.specialEnemies.length,
        ...specialCounts,
        questionCount: this.questionBlocks.length,
        flagCount: this.flagTiles.length,
        tilesPerEnemy:
          this.enemySpawns.length + this.specialEnemies.length > 0
            ? Number(
                (
                  this.width /
                  (this.enemySpawns.length + this.specialEnemies.length)
                ).toFixed(2)
              )
            : null,
      };
    }

    /** 取得地格代號；超出範圍視為空氣。 */
    getTile(tx, ty) {
      if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) {
        return TILE_CODES.AIR;
      }
      return this.rows[ty][tx];
    }

    /** 只有代號 1（一般地板／牆壁）是實心。 */
    isSolid(tx, ty) {
      return this.getTile(tx, ty) === TILE_CODES.GROUND;
    }

    /** 找出某個代號的所有座標（給 B 或工具使用）。 */
    findTiles(code) {
      const found = [];
      for (let y = 0; y < this.height; y += 1) {
        for (let x = 0; x < this.width; x += 1) {
          if (this.rows[y][x] === code) found.push({ x, y });
        }
      }
      return found;
    }

    /** 預留給 A 的 MODULES 更新介面。 */
    update(_dt) {
      // 目前關卡是靜態的；未來若要做地格動畫可加在這裡。
    }

    /** 佔位渲染；之後可換成 D 的美術或 A 的正式渲染。 */
    draw(ctx) {
      const camX = getCameraX();
      const tileSize = this.tileSize;
      const screenW = getCanvasWidth(ctx);

      const startCol = Math.max(0, Math.floor(camX / tileSize));
      const endCol = Math.min(
        this.width - 1,
        Math.ceil((camX + screenW) / tileSize)
      );

      ctx.save();

      for (let ty = 0; ty < this.height; ty += 1) {
        for (let tx = startCol; tx <= endCol; tx += 1) {
          const code = this.getTile(tx, ty);
          if (code === TILE_CODES.AIR) continue;

          const sx = tx * tileSize - camX;
          const sy = ty * tileSize;

          if (code === TILE_CODES.GROUND) {
            ctx.fillStyle = '#9c5a2c';
            ctx.fillRect(sx, sy, tileSize, tileSize);
            ctx.strokeStyle = '#6b3d1c';
            ctx.lineWidth = 2;
            ctx.strokeRect(sx + 1, sy + 1, tileSize - 2, tileSize - 2);
          } else if (code === TILE_CODES.QUESTION) {
            ctx.fillStyle = '#f8b800';
            ctx.fillRect(sx, sy, tileSize, tileSize);
            ctx.strokeStyle = '#a06800';
            ctx.lineWidth = 2;
            ctx.strokeRect(sx + 1, sy + 1, tileSize - 2, tileSize - 2);
            ctx.fillStyle = '#7a4a00';
            ctx.font = `bold ${Math.floor(tileSize * 0.56)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('?', sx + tileSize / 2, sy + tileSize / 2 + 1);
          }

          // 9＝終點旗幟：任何模式都繪製（桿＋三角旗）。
          // 3 由 B 繪製（生成敵人實體）；除錯模式的出生點標記如下。
          if (code === TILE_CODES.FLAG) {
            // 金屬桿
            ctx.fillStyle = '#c8c8d0';
            ctx.fillRect(sx + tileSize / 2 - 2, sy, 4, tileSize);
            // 桿頂金色小球
            ctx.fillStyle = '#ffd800';
            ctx.beginPath();
            ctx.arc(sx + tileSize / 2, sy, 4, 0, Math.PI * 2);
            ctx.fill();
            // 三角旗
            ctx.fillStyle = '#1e9646';
            ctx.beginPath();
            ctx.moveTo(sx + tileSize / 2 + 2, sy + 2);
            ctx.lineTo(sx + tileSize - 2, sy + tileSize * 0.26);
            ctx.lineTo(sx + tileSize / 2 + 2, sy + tileSize * 0.5);
            ctx.closePath();
            ctx.fill();
          }

          // 除錯標記：3＝E、a＝A、b＝S、c＝B、d＝F
          const debugMark =
            code === TILE_CODES.ENEMY_SPAWN ? 'E'
            : code === TILE_CODES.AMBUSHER ? 'A'
            : code === TILE_CODES.SUMMONER ? 'S'
            : code === TILE_CODES.SPRINGBEETLE ? 'B'
            : code === TILE_CODES.SPITTER ? 'F'
            : null;
          if (this.debug && debugMark !== null) {
            ctx.fillStyle = 'rgba(220, 40, 40, 0.62)';
            ctx.fillRect(sx + 4, sy + 4, tileSize - 8, tileSize - 8);
            ctx.fillStyle = '#fff';
            ctx.font = `bold ${Math.floor(tileSize * 0.5)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(debugMark, sx + tileSize / 2, sy + tileSize / 2 + 1);
          }
        }
      }

      ctx.restore();
    }
  }

  // ------------------------------------------------------------
  // LevelLoader — 讀 JSON、切換關卡、重置關卡
  // ------------------------------------------------------------
  class LevelLoader {
    /**
     * @param {object} [options]
     * @param {string} [options.basePath] levels/ 資料夾路徑
     * @param {Function} [options.fetchImpl] 自訂 fetch（測試用）
     * @param {Function} [options.onLevelChange] 載入／重置後的回呼
     * @param {boolean} [options.debug] 是否畫出 3／9 除錯標記
     */
    constructor(options = {}) {
      this.basePath = options.basePath || DEFAULT_BASE_PATH;
      if (!this.basePath.endsWith('/')) this.basePath += '/';

      this.fetchImpl =
        typeof options.fetchImpl === 'function'
          ? options.fetchImpl
          : typeof fetch === 'function'
            ? fetch.bind(global)
            : null;

      this.onLevelChange =
        typeof options.onLevelChange === 'function'
          ? options.onLevelChange
          : null;
      this.debug = Boolean(options.debug);

      this._cache = new Map();
      this._listeners = new Set();
      this._current = null;
      this._index = -1;
      this._entry = null;
      this._raw = null;
    }

    static get MANIFEST() {
      return LEVEL_MANIFEST;
    }

    static get TILE_CODES() {
      return TILE_CODES;
    }

    /** 建立並立即載入第一關的便利方法。 */
    static async create(options = {}) {
      const loader = new LevelLoader(options);
      await loader.load(options.index === undefined ? 0 : options.index);
      return loader;
    }

    /** 訂閱載入／重置事件；回傳取消訂閱函式。 */
    onChange(listener) {
      if (typeof listener !== 'function') {
        throw new TypeError('[LevelLoader] onChange 需要一個函式。');
      }
      this._listeners.add(listener);
      return () => this._listeners.delete(listener);
    }

    /** onChange 的別名。 */
    subscribe(listener) {
      return this.onChange(listener);
    }

    get manifest() {
      return LEVEL_MANIFEST;
    }

    get current() {
      return this._current;
    }

    get level() {
      return this._current;
    }

    get index() {
      return this._index;
    }

    get currentIndex() {
      return this._index;
    }

    get entry() {
      return this._entry ? { ...this._entry } : null;
    }

    get spawn() {
      return this._current ? { ...this._current.spawn } : null;
    }

    get spawnTile() {
      return this.spawn;
    }

    get meta() {
      return this._current ? this._current.meta : null;
    }

    get warnings() {
      return this._current ? this._current.warnings.slice() : [];
    }

    get stats() {
      return this._current ? { ...this._current.stats } : null;
    }

    get flagTile() {
      return this._current && this._current.flagTile
        ? { ...this._current.flagTile }
        : null;
    }

    get flagTiles() {
      return this._current
        ? this._current.flagTiles.map((tile) => ({ ...tile }))
        : [];
    }

    get enemySpawns() {
      return this._current
        ? this._current.enemySpawns.map((tile) => ({ ...tile }))
        : [];
    }

    get specialEnemies() {
      return this._current
        ? this._current.specialEnemies.map((e) => ({ ...e }))
        : [];
    }

    get questionBlocks() {
      return this._current
        ? this._current.questionBlocks.map((tile) => ({ ...tile }))
        : [];
    }

    get width() {
      return this._requireCurrent().width;
    }

    get height() {
      return this._requireCurrent().height;
    }

    get pixelW() {
      return this._requireCurrent().pixelW;
    }

    get pixelH() {
      return this._requireCurrent().pixelH;
    }

    get rows() {
      return this._requireCurrent().rows;
    }

    get isFirst() {
      return this._index <= 0;
    }

    get isLast() {
      return this._index >= LEVEL_MANIFEST.length - 1;
    }

    get hasNext() {
      return this._index < LEVEL_MANIFEST.length - 1;
    }

    get hasPrevious() {
      return this._index > 0;
    }

    /** 載入指定關卡；indexOrId 可傳 0、1、2 或 'tutorial'、'platform'、'boss'。 */
    async load(indexOrId = 0) {
      const index = this._resolveIndex(indexOrId);
      const entry = LEVEL_MANIFEST[index];

      let raw = this._cache.get(entry.id);
      if (!raw) {
        raw = await this._fetchEntry(entry);
        this._cache.set(entry.id, raw);
      }

      return this._activate(index, entry, raw, 'load');
    }

    /** 用快取中的原始 JSON 重建目前關卡（地圖與 meta 都回到初始狀態）。 */
    resetLevel() {
      this._requireCurrent();
      return this._activate(this._index, this._entry, this._raw, 'reset');
    }

    /** 重新抓取目前關卡的 JSON，再做一次載入。 */
    async reloadLevel() {
      this._requireCurrent();
      const index = this._index;
      const entry = this._entry;
      const raw = await this._fetchEntry(entry);
      this._cache.set(entry.id, raw);
      return this._activate(index, entry, raw, 'reload');
    }

    /** 下一關；已在最後一關時回傳 null。 */
    async nextLevel() {
      const next = this._index < 0 ? 0 : this._index + 1;
      if (next >= LEVEL_MANIFEST.length) return null;
      return this.load(next);
    }

    /** 上一關；已在第一關時回傳 null。 */
    async previousLevel() {
      if (this._index <= 0) return null;
      return this.load(this._index - 1);
    }

    // ---- 代理 LevelMap 介面，讓 main.js 可以直接把 loader 當 level 使用 ----
    getTile(tx, ty) {
      return this._requireCurrent().getTile(tx, ty);
    }

    isSolid(tx, ty) {
      return this._requireCurrent().isSolid(tx, ty);
    }

    findTiles(code) {
      return this._requireCurrent().findTiles(code);
    }

    update(dt) {
      this._requireCurrent().update(dt);
    }

    draw(ctx) {
      this._requireCurrent().draw(ctx);
    }

    // ----------------------------------------------------------
    _requireCurrent() {
      if (!this._current) {
        throw makeError('尚未載入任何關卡，請先 await loader.load(0)。');
      }
      return this._current;
    }

    _resolveIndex(indexOrId) {
      if (typeof indexOrId === 'number') {
        if (
          !Number.isInteger(indexOrId) ||
          indexOrId < 0 ||
          indexOrId >= LEVEL_MANIFEST.length
        ) {
          throw makeError(
            `關卡索引必須是 0～${LEVEL_MANIFEST.length - 1} 的整數，收到 ${indexOrId}。`
          );
        }
        return indexOrId;
      }

      if (typeof indexOrId === 'string') {
        const value = indexOrId.trim();
        for (let i = 0; i < LEVEL_MANIFEST.length; i += 1) {
          const entry = LEVEL_MANIFEST[i];
          if (entry.id === value || entry.file === value || entry.name === value) {
            return i;
          }
        }
        if (/^\d+$/.test(value)) {
          const numeric = Number(value);
          if (numeric >= 0 && numeric < LEVEL_MANIFEST.length) {
            return numeric;
          }
        }
        throw makeError(`找不到關卡 "${indexOrId}"。`);
      }

      throw makeError('load() 需要關卡索引（數字）或關卡 id（字串）。');
    }

    _resolveUrl(file) {
      try {
        return new URL(file, this.basePath).href;
      } catch (_) {
        const documentBase =
          typeof document !== 'undefined' && document.baseURI
            ? document.baseURI
            : 'http://localhost/';
        return new URL(file, new URL(this.basePath, documentBase)).href;
      }
    }

    async _fetchEntry(entry) {
      if (!this.fetchImpl) {
        throw makeError('此環境沒有 fetch，無法讀取 JSON。');
      }

      const url = this._resolveUrl(entry.file);
      let response;

      try {
        response = await this.fetchImpl(url, { cache: 'no-store' });
      } catch (error) {
        throw makeError(
          `讀取 ${url} 失敗。\n` +
            '若你直接用 file:// 開啟 HTML，瀏覽器會封鎖 fetch；' +
            '請改用本地 HTTP server（例如：python -m http.server 8000）。\n' +
            `原始錯誤：${error && error.message ? error.message : error}`
        );
      }

      if (!response || !response.ok) {
        const status = response ? `${response.status} ${response.statusText}` : '無回應';
        throw makeError(`讀取 ${url} 失敗（${status}）。`);
      }

      try {
        return await response.json();
      } catch (error) {
        throw makeError(
          `解析 ${url} 的 JSON 失敗：${
            error && error.message ? error.message : error
          }`
        );
      }
    }

    _activate(index, entry, raw, reason) {
      const normalized = normalizeLevel(raw, entry);
      const level = new LevelMap(normalized);
      level.debug = this.debug;

      this._index = index;
      this._entry = entry;
      this._raw = raw;
      this._current = level;

      if (normalized.warnings.length > 0) {
        console.warn(
          `[LevelLoader] ${entry.name} 關卡警告：\n- ` +
            normalized.warnings.join('\n- ')
        );
      }

      this._emit(reason);
      return level;
    }

    _makeSnapshot(reason) {
      const level = this._current;
      return {
        reason,
        index: this._index,
        entry: this._entry ? { ...this._entry } : null,
        level,
        spawn: level ? { ...level.spawn } : null,
        meta: level ? level.meta : null,
        stats: level ? { ...level.stats } : null,
        warnings: level ? level.warnings.slice() : [],
        isFirst: this._index === 0,
        isLast: this._index === LEVEL_MANIFEST.length - 1,
      };
    }

    _emit(reason) {
      const snapshot = this._makeSnapshot(reason);

      if (typeof this.onLevelChange === 'function') {
        try {
          this.onLevelChange(snapshot);
        } catch (error) {
          console.error('[LevelLoader] onLevelChange 回呼發生錯誤：', error);
        }
      }

      for (const listener of Array.from(this._listeners)) {
        try {
          listener(snapshot);
        } catch (error) {
          console.error('[LevelLoader] onChange listener 發生錯誤：', error);
        }
      }

      return snapshot;
    }
  }

  LevelLoader.LevelMap = LevelMap;
  LevelLoader.DEFAULT_BASE_PATH = DEFAULT_BASE_PATH;

  // 暴露給 index.html／sandbox.html 的後續 script 使用
  global.LevelLoader = LevelLoader;
  global.LevelMap = LevelMap;
})(typeof globalThis !== 'undefined' ? globalThis : window);
