/* =========================================================================
 * menus.js — 選單系統（Start / Pause / Level Select / Settings / Game Over / Level Clear）
 * -------------------------------------------------------------------------
 * 負責所有「非遊戲進行中」的畫面。以全螢幕 overlay 呈現，
 * 支援滑鼠點擊與鍵盤（↑↓ 移動、Enter 確認、Esc 返回／關閉）。
 * 若存在 core/events.js（window.Events），預設會自動訂閱
 * GAME_OVER / LEVEL_COMPLETE / PAUSE 事件（見 CONTRACT.md）。
 *
 * 使用方式：
 *   Menus.init();
 *   Menus.show('start', { onStart: fn, onSettings: fn, onLevels: fn });
 *   Menus.show('pause',  { onResume: fn, onRestart: fn, onSettings: fn, onQuit: fn });
 *   Menus.show('levels', { levels: [...], onPick: fn, onBack: fn });
 *   Menus.show('settings', { settings: {...}, onChange: fn, onBack: fn });
 *   Menus.show('gameover', { score: 12345, onRetry: fn, onMenu: fn });
 *   Menus.show('levelclear', { world: 1, stage: 1, score: 12345, onNext: fn, onMenu: fn });
 *   Menus.hide();
 * ========================================================================= */
(function (global) {
  'use strict';

  var root = null;          // overlay 容器
  var styleInjected = false;
  var currentName = null;   // 目前顯示的選單名稱
  var handlers = {};        // 各選單callbacks
  var keyHandler = null;    // 按鍵監聽器參照（供移除）
  var assetPath = 'ui_assets/sprites/';  // 素材路徑（可由 opts.assetPath 覆蓋）
  var eventHandlers = {};   // 事件訂閱時使用的 callbacks（setEventHandlers 可覆蓋）
  var boundEvents = [];     // [{ name, handler }]

  // ---- 樣式 --------------------------------------------------------------
  var CSS = [
    '.mario-menus{',
    '  position:absolute; inset:0; z-index:100;',
    '  display:none; align-items:center; justify-content:center;',
    '  font-family:"Courier New",Consolas,monospace; color:#fff;',
    '  background:rgba(0,0,20,.55);',
    '  -webkit-user-select:none; user-select:none;',
    '}',
    '.mario-menus.open{ display:flex; }',
    '.mario-menus .panel{',
    '  background:#101830; border:4px solid #f8c830; border-radius:10px;',
    '  padding:28px 36px; min-width:320px; max-width:90%;',
    '  box-shadow:0 8px 0 rgba(0,0,0,.4), 0 0 40px rgba(248,200,48,.15);',
    '  text-align:center;',
    '}',
    '.mario-menus h1{',
    '  margin:0 0 6px; font-size:34px; letter-spacing:2px;',
    '  color:#f8c830; text-shadow:3px 3px 0 #a03000;',
    '}',
    '.mario-menus h2{ margin:0 0 18px; font-size:20px; color:#8ad0ff; }',
    '.mario-menus .subtitle{ font-size:13px; opacity:.8; margin-bottom:20px; }',
    '.mario-menus .menu-list{ display:flex; flex-direction:column; gap:8px; margin:18px 0 6px; }',
    '.mario-menus .menu-item{',
    '  padding:10px 26px; font-size:18px; font-weight:700; letter-spacing:1px;',
    '  background:transparent; border:3px solid transparent; border-radius:6px;',
    '  color:#fff; cursor:pointer; text-transform:uppercase;',
    '  font-family:inherit; transition:background .12s, border-color .12s;',
    '}',
    '.mario-menus .menu-item.selected{',
    '  background:#f8c830; border-color:#fff; color:#201400;',
    '  box-shadow:0 3px 0 #a07000;',
    '}',
    '.mario-menus .menu-item:focus{ outline:none; }',
    '.mario-menus .hint{ margin-top:16px; font-size:11px; opacity:.6; }',
    '.mario-menus .score-big{ font-size:40px; color:#f8c830; margin:10px 0 4px; text-shadow:2px 2px 0 #000; }',
    '.mario-menus .level-grid{',
    '  display:grid; grid-template-columns:repeat(4, 64px); gap:10px;',
    '  justify-content:center; margin:16px 0;',
    '}',
    '.mario-menus .level-btn{',
    '  width:64px; height:64px; font-size:20px; font-weight:700;',
    '  background:#1c2a50; border:3px solid #4a6ab0; border-radius:8px;',
    '  color:#fff; cursor:pointer; font-family:inherit;',
    '}',
    '.mario-menus .level-btn.selected{ background:#f8c830; border-color:#fff; color:#201400; }',
    '.mario-menus .level-btn.locked{ opacity:.35; cursor:not-allowed; }',
    '.mario-menus .setting-row{',
    '  display:flex; align-items:center; justify-content:space-between;',
    '  gap:16px; margin:12px 0; font-size:15px;',
    '}',
    '.mario-menus .setting-row input[type=range]{ width:160px; accent-color:#f8c830; }',
    '.mario-menus .setting-row .val{ min-width:42px; text-align:right; color:#8ad0ff; }',
    '.mario-menus .toggle{',
    '  padding:6px 18px; font-size:14px; font-weight:700; cursor:pointer;',
    '  background:#1c2a50; border:2px solid #4a6ab0; border-radius:6px; color:#fff;',
    '  font-family:inherit;',
    '}',
    '.mario-menus .toggle.on{ background:#3aa832; border-color:#8aff80; }',
    '.mario-menus .sprite-row{ display:flex; gap:14px; justify-content:center; margin:14px 0; }',
    '.mario-menus .sprite-row img{ width:40px; height:40px; image-rendering:pixelated; }',
    '.mario-menus .bg-scene{',
    '  position:absolute; inset:0; z-index:-1;',
    '  background:var(--menu-bg, url("ui_assets/sprites/title-bg.svg")) center/cover no-repeat;',
    '}',
    '.mario-menus.plain{ background:rgba(0,0,20,.7); }',
    '.mario-menus.plain .bg-scene{ display:none; }'
  ].join('\n');

  function injectStyle() {
    if (styleInjected) return;
    var s = document.createElement('style');
    s.id = 'mario-menus-style';
    s.textContent = CSS;
    document.head.appendChild(s);
    styleInjected = true;
  }

  function sprite(name) { return assetPath + name + '.svg'; }

  // ---- 選單項建立 --------------------------------------------------------
  function makeItem(label, onClick) {
    var b = document.createElement('button');
    b.className = 'menu-item';
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', function () {
      if (global.AudioManager && global.AudioManager.playSFX) global.AudioManager.playSFX('button');
      onClick();
    });
    b.addEventListener('mouseenter', function () { selectItem(b); });
    return b;
  }

  var items = [];   // 目前選單中可聚焦的項目

  // 內部小幫手：關閉選單（Menus 定義於下方，但 builder 呼叫時已存在）
  function hide() { Menus.hide(); }

  function selectItem(el) {
    items.forEach(function (i) { i.classList.remove('selected'); });
    if (el) {
      el.classList.add('selected');
      el.focus();
    }
  }

  function moveSelection(dir) {
    if (!items.length) return;
    var idx = items.findIndex(function (i) { return i.classList.contains('selected'); });
    if (idx === -1) idx = 0;
    else idx = (idx + dir + items.length) % items.length;
    selectItem(items[idx]);
    if (global.AudioManager && global.AudioManager.playSFX) global.AudioManager.playSFX('button');
  }

  // ---- 各選單內容 --------------------------------------------------------
  function buildStart(panel, h) {
    panel.innerHTML =
      '<div class="bg-scene"></div>' +
      '<div class="sprite-row">' +
        '<img src="' + sprite('mario') + '" alt="">' +
        '<img src="' + sprite('coin') + '" alt="">' +
        '<img src="' + sprite('mushroom') + '" alt="">' +
        '<img src="' + sprite('star') + '" alt="">' +
      '</div>' +
      '<h1>SUPER PIXEL BROS</h1>' +
      '<div class="subtitle">A Mario-style UI demo</div>';

    var list = document.createElement('div');
    list.className = 'menu-list';
    var start = makeItem('Start Game', function () { hide(); if (h.onStart) h.onStart(); });
    var levels = makeItem('Level Select', function () { hide(); if (h.onLevels) h.onLevels(); });
    var settings = makeItem('Settings', function () { hide(); if (h.onSettings) h.onSettings(); });
    list.appendChild(start); list.appendChild(levels); list.appendChild(settings);
    panel.appendChild(list);
    items = [start, levels, settings];
    selectItem(start);

    var hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = '↑↓ Move · Enter Select · M Mute';
    panel.appendChild(hint);
  }

  function buildPause(panel, h) {
    panel.innerHTML = '<h1>PAUSED</h1>';
    var list = document.createElement('div');
    list.className = 'menu-list';
    var resume = makeItem('Resume', function () { hide(); if (h.onResume) h.onResume(); });
    var restart = makeItem('Restart Level', function () { hide(); if (h.onRestart) h.onRestart(); });
    var settings = makeItem('Settings', function () { hide(); if (h.onSettings) h.onSettings(); });
    var quit = makeItem('Quit to Title', function () { hide(); if (h.onQuit) h.onQuit(); });
    list.appendChild(resume); list.appendChild(restart);
    list.appendChild(settings); list.appendChild(quit);
    panel.appendChild(list);
    items = [resume, restart, settings, quit];
    selectItem(resume);
  }

  function buildLevels(panel, h) {
    var levels = h.levels || [1, 2, 3, 4, 5, 6, 7, 8];
    var unlocked = h.unlocked == null ? levels.length : h.unlocked;

    panel.innerHTML = '<h1>WORLD SELECT</h1>';
    var grid = document.createElement('div');
    grid.className = 'level-grid';
    items = [];
    levels.forEach(function (lv, i) {
      var b = document.createElement('button');
      b.className = 'level-btn';
      b.type = 'button';
      b.textContent = lv;
      if (i >= unlocked) {
        b.classList.add('locked');
        b.disabled = true;
      } else {
        b.addEventListener('click', function () {
          if (global.AudioManager && global.AudioManager.playSFX) global.AudioManager.playSFX('button');
          hide();
          if (h.onPick) h.onPick(lv);
        });
        b.addEventListener('mouseenter', function () { selectItem(b); });
        items.push(b);
      }
      grid.appendChild(b);
    });
    panel.appendChild(grid);

    var back = makeItem('Back', function () { hide(); if (h.onBack) h.onBack(); });
    var list = document.createElement('div');
    list.className = 'menu-list';
    list.appendChild(back);
    panel.appendChild(list);
    items.push(back);
    if (items.length) selectItem(items[0]);
  }

  function buildSettings(panel, h) {
    var s = h.settings || {};
    panel.innerHTML = '<h1>SETTINGS</h1>';

    function row(label, control) {
      var r = document.createElement('div');
      r.className = 'setting-row';
      var l = document.createElement('span');
      l.textContent = label;
      r.appendChild(l);
      r.appendChild(control);
      panel.appendChild(r);
      return r;
    }

    // 音量滑桿（master / sfx / bgm）
    ['master', 'sfx', 'bgm'].forEach(function (ch) {
      var wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '8px';
      var input = document.createElement('input');
      input.type = 'range';
      input.min = '0'; input.max = '100'; input.step = '1';
      var cur = (global.AudioManager && global.AudioManager.getVolume) ? global.AudioManager.getVolume(ch) : 0.8;
      input.value = Math.round((s[ch] != null ? s[ch] : cur) * 100);
      var val = document.createElement('span');
      val.className = 'val';
      val.textContent = input.value + '%';
      input.addEventListener('input', function () {
        val.textContent = input.value + '%';
        if (global.AudioManager && global.AudioManager.setVolume) global.AudioManager.setVolume(ch, input.value / 100);
        if (h.onChange) h.onChange(ch, input.value / 100);
      });
      wrap.appendChild(input); wrap.appendChild(val);
      row(ch.toUpperCase() + ' VOLUME', wrap);
    });

    // 靜音切換
    var muteBtn = document.createElement('button');
    muteBtn.className = 'toggle';
    muteBtn.type = 'button';
    var isMuted = global.AudioManager && global.AudioManager.isMuted ? global.AudioManager.isMuted() : false;
    function paintMute() {
      muteBtn.textContent = isMuted ? 'MUTED' : 'SOUND ON';
      muteBtn.classList.toggle('on', !isMuted);
    }
    muteBtn.addEventListener('click', function () {
      if (global.AudioManager && global.AudioManager.toggleMute) isMuted = global.AudioManager.toggleMute();
      else isMuted = !isMuted;
      paintMute();
      if (h.onChange) h.onChange('muted', isMuted);
    });
    paintMute();
    row('SOUND', muteBtn);

    var back = makeItem('Back', function () { hide(); if (h.onBack) h.onBack(); });
    var list = document.createElement('div');
    list.className = 'menu-list';
    list.appendChild(back);
    panel.appendChild(list);
    items = [back];
    selectItem(back);
  }

  function buildGameOver(panel, h) {
    panel.innerHTML =
      '<h1>GAME OVER</h1>' +
      '<div class="score-big">' + String(h.score || 0).padStart(6, '0') + '</div>' +
      '<div class="subtitle">FINAL SCORE</div>';

    var list = document.createElement('div');
    list.className = 'menu-list';
    var retry = makeItem('Try Again', function () { hide(); if (h.onRetry) h.onRetry(); });
    var menu = makeItem('Main Menu', function () { hide(); if (h.onMenu) h.onMenu(); });
    list.appendChild(retry); list.appendChild(menu);
    panel.appendChild(list);
    items = [retry, menu];
    selectItem(retry);
  }

  function buildLevelClear(panel, h) {
    var S = global.State || {};
    var world = h.world != null ? h.world : (S.world || 1);
    var stage = h.stage != null ? h.stage : (S.stage || 1);
    var score = h.score != null ? h.score : (S.score || 0);

    panel.innerHTML =
      '<h1>COURSE CLEAR!</h1>' +
      '<h2>WORLD ' + world + '-' + stage + '</h2>' +
      '<div class="score-big">' + String(score).padStart(6, '0') + '</div>' +
      '<div class="subtitle">SCORE</div>';

    var list = document.createElement('div');
    list.className = 'menu-list';
    var next = makeItem('Next Level', function () { hide(); if (h.onNext) h.onNext(); });
    var menu = makeItem('Main Menu', function () { hide(); if (h.onMenu) h.onMenu(); });
    list.appendChild(next); list.appendChild(menu);
    panel.appendChild(list);
    items = [next, menu];
    selectItem(next);
  }

  var BUILDERS = {
    start: buildStart,
    pause: buildPause,
    levels: buildLevels,
    settings: buildSettings,
    gameover: buildGameOver,
    levelclear: buildLevelClear
  };

  // ---- 鍵盤 --------------------------------------------------------------
  function onKey(e) {
    if (!root || !root.classList.contains('open')) return;
    switch (e.key) {
      case 'ArrowUp': case 'w': case 'W':
        e.preventDefault(); moveSelection(-1); break;
      case 'ArrowDown': case 's': case 'S':
        e.preventDefault(); moveSelection(1); break;
      case 'Enter': case ' ':
        e.preventDefault();
        var sel = root.querySelector('.menu-item.selected, .level-btn.selected');
        if (sel) sel.click();
        break;
      case 'Escape':
        e.preventDefault();
        // Esc = 返回上一層（以 onBack 或預設關閉）
        var backFn = handlers[currentName] && handlers[currentName].onBack;
        if (backFn) { hide(); backFn(); }
        else hide();
        break;
      case 'm': case 'M':
        if (global.AudioManager && global.AudioManager.toggleMute) global.AudioManager.toggleMute();
        break;
    }
  }

  // ---- 事件綁定層（見 CONTRACT.md）--------------------------------------
  function onEvent(name, handler) {
    if (global.Events && typeof global.Events.on === 'function') {
      global.Events.on(name, handler);
      boundEvents.push({ name: name, handler: handler });
    }
  }

  /**
   * 訂閱 window.Events（若存在）。重複呼叫會先解除舊訂閱。
   * 需要自訂 callbacks 時請先呼叫 Menus.setEventHandlers()。
   * @returns {boolean} 綁定成功與否
   */
  function bindEvents() {
    unbindEvents();
    if (!global.Events || typeof global.Events.on !== 'function') return false;

    onEvent('GAME_OVER', function () {
      var S = global.State || {};
      Menus.show('gameover', {
        score: eventHandlers.score != null ? eventHandlers.score : (S.score || 0),
        onRetry: eventHandlers.onRetry || function () {},
        onMenu: eventHandlers.onMenu || function () {}
      });
    });

    onEvent('LEVEL_COMPLETE', function (payload) {
      var S = global.State || {};
      Menus.show('levelclear', {
        world: (payload && payload.world) || S.world,
        stage: (payload && payload.stage) || S.stage,
        score: eventHandlers.score != null ? eventHandlers.score : (S.score || 0),
        onNext: eventHandlers.onNext || function () {},
        onMenu: eventHandlers.onMenu || function () {}
      });
    });

    onEvent('PAUSE', function (payload) {
      if (payload && payload.paused) {
        Menus.show('pause', {
          onResume: eventHandlers.onResume || function () {},
          onRestart: eventHandlers.onRestart || function () {},
          onSettings: eventHandlers.onSettings || function () {},
          onQuit: eventHandlers.onQuit || function () {}
        });
      } else {
        Menus.hide();
      }
    });

    return true;
  }

  function unbindEvents() {
    if (global.Events && typeof global.Events.off === 'function') {
      for (var i = 0; i < boundEvents.length; i++) {
        global.Events.off(boundEvents[i].name, boundEvents[i].handler);
      }
    }
    boundEvents = [];
  }

  // ---- 公開 API ----------------------------------------------------------
  var Menus = {
    /**
     * 初始化（建立 overlay 容器與按鍵監聽）。
     * @param {HTMLElement} [container] 掛載容器，預設 document.body
     * @param {Object} [opts] { assetPath, autoEvents } — autoEvents 預設 true
     */
    init: function (container, opts) {
      opts = opts || {};
      if (opts.assetPath) assetPath = opts.assetPath;
      injectStyle();
      if (root && root.parentNode) root.parentNode.removeChild(root);
      root = document.createElement('div');
      root.className = 'mario-menus';
      root.style.setProperty('--menu-bg', 'url("' + assetPath + 'title-bg.svg")');
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      var panel = document.createElement('div');
      panel.className = 'panel';
      root.appendChild(panel);
      (container || document.body).appendChild(root);

      keyHandler = onKey;
      document.addEventListener('keydown', keyHandler);

      if (opts.autoEvents !== false) bindEvents();
      return Menus;
    },

    /**
     * 顯示指定選單。
     * @param {string} name 'start'|'pause'|'levels'|'settings'|'gameover'|'levelclear'
     * @param {Object} [h] callbacks 與資料（見各 builder）
     */
    show: function (name, h) {
      if (!root) Menus.init();
      if (!BUILDERS[name]) return;
      h = h || {};
      handlers[name] = h;
      currentName = name;

      var panel = root.querySelector('.panel');
      panel.innerHTML = '';
      items = [];
      BUILDERS[name](panel, h);

      root.classList.toggle('plain', name !== 'start');
      root.classList.add('open');
    },

    hide: function () {
      currentName = null;
      if (root) root.classList.remove('open');
    },

    isVisible: function () {
      return !!(root && root.classList.contains('open'));
    },

    destroy: function () {
      unbindEvents();
      if (keyHandler) document.removeEventListener('keydown', keyHandler);
      if (root && root.parentNode) root.parentNode.removeChild(root);
      root = null;
      items = [];
      handlers = {};
    },

    /** 設定事件訂閱時使用的 callbacks（onRetry/onMenu/onNext/onResume/...）。 */
    setEventHandlers: function (h) {
      eventHandlers = h || {};
      return Menus;
    },

    /** 訂閱 window.Events（若存在）。回傳 true 表示綁定成功。 */
    bindEvents: bindEvents,
    unbindEvents: unbindEvents
  };

  global.Menus = Menus;
})(window);