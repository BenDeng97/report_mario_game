/* =========================================================================
 * hud.js — Heads-Up Display（抬頭顯示器／狀態列）
 * -------------------------------------------------------------------------
 * 負責畫面上「常駐」的遊戲狀態資訊：分數、金幣、血量（心形格線）、關卡編號、計時器。
 * 本模組完全獨立，不依賴其他模組，也不修改任何外部檔案。
 * 若存在 core/state.js（window.State），可呼叫 HUD.refresh() 同步數值（見 CONTRACT.md）。
 *
 * 使用方式（於 sandbox.html 或遊戲主程式）：
 *   HUD.init(document.getElementById('game'), { health: 3, time: 400 });
 *   HUD.addScore(100);
 *   HUD.addCoins(1);
 *   HUD.setHealth(2);
 *   HUD.setWorld(1, 1);
 *   // 每幀呼叫 tick(dt) 讓計時器倒數
 *   HUD.tick(deltaSeconds);
 * ========================================================================= */
(function (global) {
  'use strict';

  // ---- 內部狀態 ----------------------------------------------------------
  var state = {
    score: 0,
    coins: 0,
    lives: 3,
    health: 3,
    world: 1,
    stage: 1,
    time: 400,
    maxTime: 400,
    ammo: 0,
    visible: false
  };

  var els = {};        // 各 DOM 節點參照
  var root = null;     // HUD 容器
  var styleInjected = false;
  var animTimer = null;
  var assetPath = 'ui_assets/sprites/';  // 素材路徑（可由 opts.assetPath 覆蓋）
  var maxHealth = 3;                     // 心形格線最大格數

  // ---- 樣式（注入一次，避免污染全域 CSS）--------------------------------
  var CSS = [
    '.mario-hud{',
    '  position:absolute; top:0; left:0; right:0;',
    '  display:flex; justify-content:space-between; align-items:flex-start;',
    '  gap:24px; padding:14px 22px; pointer-events:none;',
    '  font-family:"Courier New",Consolas,monospace;',
    '  color:#fff; text-transform:uppercase; z-index:50;',
    '  text-shadow:2px 2px 0 rgba(0,0,0,.55);',
    '  letter-spacing:1px; user-select:none;',
    '  transition:opacity .25s ease, transform .25s ease;',
    '}',
    '.mario-hud.hidden{ opacity:0; transform:translateY(-12px); }',
    '.mario-hud .col{ display:flex; flex-direction:column; gap:2px; }',
    '.mario-hud .label{ font-size:11px; opacity:.85; }',
    '.mario-hud .value{ font-size:20px; font-weight:700; line-height:1; }',
    '.mario-hud .coins .value{ display:flex; align-items:center; gap:6px; }',
    '.mario-hud .coin-icon{ width:18px; height:18px; image-rendering:pixelated; }',
    '.mario-hud .health .value{ display:flex; align-items:center; gap:4px; }',
    '.mario-hud .ammo .value{ font-size:14px; }',
    '.mario-hud .ammo .value.hidden{ display:none; }',
    '.mario-hud .heart{ width:20px; height:20px; image-rendering:pixelated; }',
    '.mario-hud .heart.empty{ opacity:.28; filter:grayscale(1); }',
    '.mario-hud .time.low .value{ color:#ff5a5a; animation:hud-blink .5s steps(2) infinite; }',
    '.mario-hud .bump{ animation:hud-bump .3s ease; }',
    '.mario-hud .flash{ animation:hud-flash .4s ease; }',
    '@keyframes hud-bump{ 0%{transform:scale(1)} 40%{transform:scale(1.25)} 100%{transform:scale(1)} }',
    '@keyframes hud-blink{ 50%{opacity:.35} }',
    '@keyframes hud-flash{ 0%,100%{opacity:1} 50%{opacity:.2} }'
  ].join('\n');

  function injectStyle() {
    if (styleInjected) return;
    var s = document.createElement('style');
    s.id = 'mario-hud-style';
    s.textContent = CSS;
    document.head.appendChild(s);
    styleInjected = true;
  }

  // ---- 工具 --------------------------------------------------------------
  function pad(n, len) {
    var s = String(Math.max(0, Math.floor(n)));
    while (s.length < len) s = '0' + s;
    return s;
  }

  function sprite(name) {
    return assetPath + name + '.svg';
  }

  // 像素風心形 SVG（內嵌，不依賴外部檔案）
  function heartSVG(filled) {
    // 16x16 像素心形
    var px = [
      '................',
      '.....RR..RR.....',
      '....RRRRRRRR....',
      '...RRRRRRRRRR...',
      '...RRRRRRRRRR...',
      '...RRRRRRRRRR...',
      '....RRRRRRRR....',
      '.....RRRRRR.....',
      '......RRRR......',
      '.......RR.......',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................'
    ];
    var color = filled ? '#e43b44' : '#555555';
    var rects = '';
    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        if (px[y][x] === 'R') {
          rects += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' + color + '"/>';
        }
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">' + rects + '</svg>';
  }

  // 觸發一個 briefly 的動畫 class（用於加分／扣血回饋）
  function bump(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    // 強制 reflow 以重启动画
    void el.offsetWidth;
    el.classList.add(cls);
    clearTimeout(animTimer);
    animTimer = setTimeout(function () {
      el.classList.remove(cls);
    }, 450);
  }

  // ---- 建立 DOM ----------------------------------------------------------
  function build() {
    root = document.createElement('div');
    root.className = 'mario-hud hidden';
    root.setAttribute('aria-hidden', 'true');

    root.innerHTML =
      '<div class="col score">' +
        '<span class="label">Score</span>' +
        '<span class="value" data-role="score">000000</span>' +
        '<span class="value ammo hidden" data-role="ammo">🔫 ×0</span>' +
      '</div>' +
      '<div class="col coins">' +
        '<span class="label">Coins</span>' +
        '<span class="value"><img class="coin-icon" src="' + sprite('coin') + '" alt="">' +
        '<span data-role="coins">×00</span></span>' +
      '</div>' +
      '<div class="col world">' +
        '<span class="label">World</span>' +
        '<span class="value" data-role="world">1-1</span>' +
      '</div>' +
      '<div class="col lives">' +
        '<span class="label">Lives</span>' +
        '<span class="value" data-role="lives">×3</span>' +
      '</div>' +
      '<div class="col health">' +
        '<span class="label">Health</span>' +
        '<span class="value" data-role="hearts"></span>' +
      '</div>' +
      '<div class="col time">' +
        '<span class="label">Time</span>' +
        '<span class="value" data-role="time">400</span>' +
      '</div>';

    els.score = root.querySelector('[data-role="score"]');
    els.ammo = root.querySelector('[data-role="ammo"]');
    els.coins = root.querySelector('[data-role="coins"]');
    els.world = root.querySelector('[data-role="world"]');
    els.lives = root.querySelector('[data-role="lives"]');
    els.hearts = root.querySelector('[data-role="hearts"]');
    els.time = root.querySelector('[data-role="time"]');
    els.timeCol = root.querySelector('.time');
    els.coinsCol = root.querySelector('.coins .value');
    els.healthCol = root.querySelector('.health .value');
  }

  function renderHearts() {
    if (!els.hearts) return;
    var html = '';
    for (var i = 0; i < maxHealth; i++) {
      var filled = i < state.health;
      html += '<span class="heart' + (filled ? '' : ' empty') + '">' + heartSVG(filled) + '</span>';
    }
    els.hearts.innerHTML = html;
  }

  function render() {
    if (!els.score) return;
    els.score.textContent = pad(state.score, 6);
    if (els.ammo) {
      els.ammo.textContent = '🔫 ×' + state.ammo;
      els.ammo.classList.toggle('hidden', state.ammo <= 0);
    }
    els.coins.textContent = '×' + pad(state.coins, 2);
    els.world.textContent = state.world + '-' + state.stage;
    if (els.lives) els.lives.textContent = '×' + state.lives;
    renderHearts();
    els.time.textContent = pad(Math.ceil(state.time), 3);
    els.timeCol.classList.toggle('low', state.time <= 60);
  }

  // ---- 公開 API ----------------------------------------------------------
  var HUD = {
    /**
     * 初始化 HUD。
     * @param {HTMLElement} container 要掛載 HUD 的容器（需為 relative/absolute 定位）
     * @param {Object} [opts] 初始值 { score, coins, lives, health, world, stage, time, assetPath, maxHealth }
     */
    init: function (container, opts) {
      opts = opts || {};
      injectStyle();
      if (opts.assetPath) assetPath = opts.assetPath;
      if (opts.maxHealth) maxHealth = Math.max(1, Math.floor(opts.maxHealth));
      if (root && root.parentNode) root.parentNode.removeChild(root);
      build();
      container.appendChild(root);

      state.score = opts.score || 0;
      state.coins = opts.coins || 0;
      state.lives = (opts.lives == null) ? 3 : opts.lives;
      state.health = (opts.health == null) ? 3 : Math.min(maxHealth, Math.max(0, opts.health));
      state.world = opts.world || 1;
      state.stage = opts.stage || 1;
      state.time = (opts.time == null) ? 400 : opts.time;
      state.maxTime = state.time;
      render();
      return HUD;
    },

    show: function () {
      state.visible = true;
      if (root) {
        root.classList.remove('hidden');
        root.setAttribute('aria-hidden', 'false');
      }
    },

    hide: function () {
      state.visible = false;
      if (root) {
        root.classList.add('hidden');
        root.setAttribute('aria-hidden', 'true');
      }
    },

    isVisible: function () { return state.visible; },

    setScore: function (v) {
      state.score = Math.max(0, Math.floor(v));
      render();
    },

    addScore: function (delta) {
      state.score = Math.max(0, state.score + Math.floor(delta));
      render();
      bump(els.score, 'bump');
    },

    setCoins: function (v) {
      state.coins = Math.max(0, Math.floor(v));
      render();
    },

    addCoins: function (delta) {
      state.coins = Math.max(0, state.coins + Math.floor(delta));
      render();
      bump(els.coinsCol, 'bump');
    },

    setLives: function (v) {
      var prev = state.lives;
      state.lives = Math.max(0, Math.floor(v));
      render();
      if (state.lives < prev) bump(els.healthCol, 'flash');
    },

    /** 設定血量（心形格線）。超過 maxHealth 會被夾限。 */
    setHealth: function (v) {
      var prev = state.health;
      state.health = Math.min(maxHealth, Math.max(0, Math.floor(v)));
      render();
      if (state.health < prev) bump(els.healthCol, 'flash');
    },

    getHealth: function () { return state.health; },

    /**
     * 從 window.State（core/state.js，見 CONTRACT.md）同步所有數值。
     * 若 State 不存在則什麼也不做（退回命令式 API）。
     */
    refresh: function () {
      var S = global.State;
      if (!S) return false;
      if (S.score != null) state.score = S.score;
      if (S.coins != null) state.coins = S.coins;
      if (S.lives != null) state.lives = S.lives;
      if (S.health != null) state.health = Math.min(maxHealth, Math.max(0, S.health));
      if (S.time != null) state.time = S.time;
      if (S.world != null) state.world = S.world;
      if (S.stage != null) state.stage = S.stage;
      if (S.ammo != null) state.ammo = Math.max(0, Math.floor(S.ammo));
      render();
      return true;
    },

    /** 設定子彈數（顯示在 Score 下方；0 時隱藏）。 */
    setAmmo: function (v) {
      state.ammo = Math.max(0, Math.floor(v));
      render();
    },

    setWorld: function (world, stage) {
      state.world = world || 1;
      state.stage = stage || 1;
      render();
    },

    setTime: function (seconds) {
      state.time = Math.max(0, seconds);
      render();
    },

    /** 每幀呼叫：讓計時器依 dt（秒）倒數。歸零時觸發 onTimeUp 回呼。 */
    tick: function (dt, onTimeUp) {
      if (!state.visible) return;
      if (state.time > 0) {
        state.time = Math.max(0, state.time - dt);
        render();
        if (state.time === 0 && typeof onTimeUp === 'function') onTimeUp();
      }
    },

    getState: function () {
      return {
        score: state.score, coins: state.coins, lives: state.lives,
        health: state.health, world: state.world, stage: state.stage, time: state.time,
        ammo: state.ammo
      };
    },

    destroy: function () {
      if (root && root.parentNode) root.parentNode.removeChild(root);
      root = null;
      els = {};
    }
  };

  global.HUD = HUD;
})(window);