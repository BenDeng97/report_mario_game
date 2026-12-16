/* =========================================================================
 * audio.js — 音效與背景音樂管理（SFX + BGM）
 * -------------------------------------------------------------------------
 * 使用 Web Audio API「即時合成」所有聲音，因此不需要任何外部音檔，
 * 完全離線可用，也易於調整音量／靜音。
 *
 * 提供：
 *   - 音效 SFX：跳躍、吃金幣、按鈕、頂方塊、踩踏、無敵、1UP、Game Over…
 *   - 背景音樂 BGM：overworld / underground / star（可循環播放）
 *   - 音量控制：master / sfx / bgm Separate、靜音、切換
 *
 * 注意：瀏覽器要求「使用者互動」後才能播放聲音。
 *       請在第一次點擊／按鍵時呼叫 AudioManager.resume()（本模組也會在
 *       首次播放時自動嘗試 resume）。
 * ========================================================================= */
(function (global) {
  'use strict';

  var ctx = null;            // AudioContext
  var masterGain, sfxGain, bgmGain;
  var noiseBuffer = null;

  var volumes = { master: 0.8, sfx: 0.9, bgm: 0.6 };
  var muted = false;

  // BGM 狀態
  var bgm = {
    current: null,           // 目前曲目名稱
    timer: null,             // scheduler interval id
    nextNoteTime: 0,
    index: 0,
    lookahead: 0.12,         // 秒：預排 ahead 時間
    interval: 25             // ms：scheduler 執行間隔
  };

  // ---- AudioContext 初始化 ----------------------------------------------
  function ensureCtx() {
    if (!ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      masterGain = ctx.createGain();
      sfxGain = ctx.createGain();
      bgmGain = ctx.createGain();
      sfxGain.connect(masterGain);
      bgmGain.connect(masterGain);
      masterGain.connect(ctx.destination);
      applyVolumes();
      noiseBuffer = makeNoise();
    }
    return ctx;
  }

  function makeNoise() {
    var len = ctx.sampleRate * 0.5;
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function applyVolumes() {
    if (!ctx) return;
    var m = muted ? 0 : volumes.master;
    masterGain.gain.value = m;
    sfxGain.gain.value = volumes.sfx;
    bgmGain.gain.value = volumes.bgm;
  }

  // ---- 音符 → 頻率 ------------------------------------------------------
  var NOTE_SEMI = { C:0,'C#':1,D:2,'D#':3,E:4,F:5,'F#':6,G:7,'G#':8,A:9,'A#':10,B:11 };
  function noteFreq(note) {
    var m = /^([A-G]#?)(-?\d)$/.exec(note);
    if (!m) return 440;
    var midi = NOTE_SEMI[m[1]] + (parseInt(m[2], 10) + 1) * 12;
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  // ---- 基礎發聲：tone ---------------------------------------------------
  // type: 'sine'|'square'|'triangle'|'sawtooth'
  function tone(opts) {
    if (!ensureCtx()) return;
    var o = opts || {};
    var type = o.type || 'square';
    var start = o.when != null ? o.when : ctx.currentTime;
    var dur = o.dur != null ? o.dur : 0.15;
    var vol = o.vol != null ? o.vol : 0.5;
    var dest = o.dest || sfxGain;

    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(o.freq, start);
    if (o.sweepTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.sweepTo), start + dur);
    }

    // ADSR 簡單包絡：快速起音、指數衰減
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(vol, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(start);
    osc.stop(start + dur + 0.05);
  }

  // 噪聲（踩踏／碰撞）
  function noise(opts) {
    if (!ensureCtx()) return;
    var o = opts || {};
    var start = o.when != null ? o.when : ctx.currentTime;
    var dur = o.dur != null ? o.dur : 0.12;
    var vol = o.vol != null ? o.vol : 0.4;

    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    var gain = ctx.createGain();
    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(o.filterFreq || 1200, start);
    filter.frequency.exponentialRampToValueAtTime(200, start + dur);

    gain.gain.setValueAtTime(vol, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    src.connect(filter); filter.connect(gain); gain.connect(sfxGain);
    src.start(start); src.stop(start + dur + 0.05);
  }

  // ---- SFX 定義 ---------------------------------------------------------
  var SFX = {
    jump: function (t) { tone({ freq: 220, sweepTo: 660, dur: 0.18, type: 'square', vol: 0.35 }); },
    coin: function (t) {
      tone({ freq: noteFreq('B5'), dur: 0.08, type: 'square', vol: 0.35 });
      tone({ freq: noteFreq('E6'), dur: 0.22, type: 'square', vol: 0.35, when: t + 0.08 });
    },
    button: function (t) { tone({ freq: 880, dur: 0.06, type: 'square', vol: 0.3 }); },
    bump: function (t) { tone({ freq: 120, sweepTo: 60, dur: 0.12, type: 'triangle', vol: 0.5 }); },
    stomp: function (t) { noise({ dur: 0.12, vol: 0.5, filterFreq: 1600 }); tone({ freq: 300, sweepTo: 80, dur: 0.12, type: 'square', vol: 0.3 }); },
    powerup: function (t) {
      var notes = ['C5','E5','G5','C6','E6','G6'];
      for (var i = 0; i < notes.length; i++)
        tone({ freq: noteFreq(notes[i]), dur: 0.09, type: 'square', vol: 0.3, when: t + i * 0.07 });
    },
    oneUp: function (t) {
      var notes = ['E5','G5','E6','C6','D6','G6'];
      for (var i = 0; i < notes.length; i++)
        tone({ freq: noteFreq(notes[i]), dur: 0.1, type: 'square', vol: 0.3, when: t + i * 0.09 });
    },
    fireball: function (t) { tone({ freq: 900, sweepTo: 200, dur: 0.12, type: 'sawtooth', vol: 0.25 }); },
    slash: function (t) { // 空手揮砍：刷風噪聲＋下滑音
      noise({ dur: 0.14, vol: 0.45, filterFreq: 2600 });
      tone({ freq: 700, sweepTo: 180, dur: 0.12, type: 'sawtooth', vol: 0.16 });
    },
    bossdown: function (t) { // Boss 擊倒：簡短凱旋音
      var notes = ['G4', 'C5', 'E5', 'G5', 'C6'];
      for (var i = 0; i < notes.length; i++)
        tone({ freq: noteFreq(notes[i]), dur: 0.14, type: 'square', vol: 0.35, when: t + i * 0.1 });
    },
    spit: function (t) { // 噴酸飛怪吐酸：短促下滑音＋酸液噴 Noise
      tone({ freq: 520, sweepTo: 140, dur: 0.09, type: 'sawtooth', vol: 0.18 });
      noise({ dur: 0.07, vol: 0.22, filterFreq: 3200 });
    },
    ambushDrop: function (t) { // 天花板伏擊怪俯衝：快速下墜 Whoosh
      tone({ freq: 820, sweepTo: 240, dur: 0.18, type: 'sawtooth', vol: 0.2 });
      noise({ dur: 0.12, vol: 0.15, filterFreq: 2400, when: t + 0.02 });
    },
    ambushLand: function (t) { // 伏擊 Landing：沉重低頻撞擊
      tone({ freq: 150, sweepTo: 45, dur: 0.16, type: 'triangle', vol: 0.5 });
      noise({ dur: 0.09, vol: 0.3, filterFreq: 500 });
    },
    soulSummon: function (t) { // 靈魂召喚：空靈上升音（雙層正弦）
      tone({ freq: 190, sweepTo: 620, dur: 0.32, type: 'sine', vol: 0.28 });
      tone({ freq: 380, sweepTo: 950, dur: 0.28, type: 'sine', vol: 0.1, when: t + 0.06 });
    },
    springBoing: function (t) { // 彈簧甲蟲彈飛：先升後降的彈簧音
      tone({ freq: 280, sweepTo: 920, dur: 0.07, type: 'square', vol: 0.28 });
      tone({ freq: 920, sweepTo: 260, dur: 0.14, type: 'square', vol: 0.22, when: t + 0.07 });
    },
    hurt: function (t) { tone({ freq: 400, sweepTo: 100, dur: 0.25, type: 'sawtooth', vol: 0.3 }); },
    levelclear: function (t) {
      var notes = ['C5','E5','G5','C6','E6','G6','C7'];
      for (var i = 0; i < notes.length; i++)
        tone({ freq: noteFreq(notes[i]), dur: 0.12, type: 'square', vol: 0.32, when: t + i * 0.11 });
    },
    gameover: function (t) {
      var notes = ['C5','G4','E4','C4','G3'];
      for (var i = 0; i < notes.length; i++)
        tone({ freq: noteFreq(notes[i]), dur: 0.22, type: 'triangle', vol: 0.4, when: t + i * 0.18 });
    },
    pause: function (t) { tone({ freq: noteFreq('G4'), dur: 0.1, type: 'square', vol: 0.3 }); tone({ freq: noteFreq('C4'), dur: 0.15, type: 'square', vol: 0.3, when: t + 0.1 }); }
  };

  // ---- BGM 曲目 ---------------------------------------------------------
  // 每首：tempo(BPM)、melody、bass。元素為 [note|null, beats]。
  var TRACKS = {
    overworld: {
      tempo: 180,
      melody: [
        ['C5',1],['E5',1],['G5',1],['C6',1],['G5',1],['E5',1],['A5',1],['G5',2],
        ['F5',1],['A5',1],['C6',1],['A5',1],['G5',1],['E5',1],['D5',1],['C5',2],
        ['E5',1],['G5',1],['C6',1],['G5',1],['E5',1],['C5',1],['D5',1],['E5',2],
        ['F5',1],['G5',1],['A5',1],['G5',1],['F5',1],['E5',1],['D5',1],['C5',2]
      ],
      bass: [
        ['C3',2],['G3',2],['A3',2],['G3',2],
        ['F3',2],['C3',2],['G3',2],['C3',2],
        ['A3',2],['E3',2],['F3',2],['G3',2],
        ['F3',2],['G3',2],['C3',2],['C3',2]
      ]
    },
    underground: {
      tempo: 150,
      melody: [
        ['C4',1],['C5',1],['A3',1],['A4',1],['F3',1],['F4',1],
        ['C4',1],['C5',1],['A3',1],['A4',1],['G3',1],['G4',1]
      ],
      bass: [
        ['C2',2],['F2',2],['C2',2],['G2',2]
      ]
    },
    star: {
      tempo: 220,
      melody: [
        ['C5',0.5],['D5',0.5],['E5',0.5],['D5',0.5],['E5',0.5],['F5',0.5],['G5',1],
        ['C6',0.5],['B5',0.5],['A5',0.5],['G5',0.5],['A5',0.5],['B5',0.5],['C6',1]
      ],
      bass: [
        ['C3',1],['G3',1],['A3',1],['G3',1],
        ['C3',1],['G3',1],['C3',1],['C3',1]
      ]
    }
  };

  // ---- BGM 排程器（lookahead 模式）-------------------------------------
  function scheduleNote(note, beats, when, type, vol, dest) {
    if (!note) return;
    tone({ freq: noteFreq(note), dur: beats * 0.9, type: type, vol: vol, when: when, dest: dest });
  }

  function scheduler() {
    if (!ctx || !bgm.current) return;
    var track = TRACKS[bgm.current];
    if (!track) return;
    var secondsPerBeat = 60 / track.tempo;

    while (bgm.nextNoteTime < ctx.currentTime + bgm.lookahead) {
      var mel = track.melody[bgm.index % track.melody.length];
      var bass = track.bass[bgm.index % track.bass.length];
      var beats = mel[1];
      scheduleNote(mel[0], beats, bgm.nextNoteTime, 'square', 0.16, bgmGain);
      scheduleNote(bass[0], beats, bgm.nextNoteTime, 'triangle', 0.20, bgmGain);
      bgm.nextNoteTime += beats * secondsPerBeat;
      bgm.index++;
    }
  }

  // ---- 事件綁定層（見 CONTRACT.md）--------------------------------------
  // 事件名稱 → SFX 名稱
  var EVENT_SFX = {
    JUMP: 'jump',
    PLAYER_HURT: 'hurt',
    COIN: 'coin',
    ENEMY_DEFEAT: 'stomp',
    GAME_OVER: 'gameover',
    BLOCK_BUMP: 'bump',
    POWERUP: 'powerup',
    ONE_UP: 'oneUp',
    FIREBALL: 'fireball'
    // LEVEL_COMPLETE / PAUSE 有專屬處理，見 bindEvents()
  };

  var boundHandlers = [];   // [{ name, handler }]，供 unbindEvents 使用
  var resumeTrack = null;   // PAUSE 後欲恢復的 BGM 曲目

  function onEvent(name, handler) {
    if (global.Events && typeof global.Events.on === 'function') {
      global.Events.on(name, handler);
      boundHandlers.push({ name: name, handler: handler });
    }
  }

  /**
   * 訂閱 window.Events（若存在）。重複呼叫會先解除舊訂閱。
   * @param {Object} [opts] { autoEvents: bool } — 預設 true
   */
  function bindEvents(opts) {
    opts = opts || {};
    unbindEvents();
    if (!global.Events || typeof global.Events.on !== 'function') return false;

    // SFX 類事件
    for (var ev in EVENT_SFX) {
      if (!EVENT_SFX.hasOwnProperty(ev)) continue;
      (function (sfxName) {
        onEvent(ev, function () { AudioManager.playSFX(sfxName); });
      })(EVENT_SFX[ev]);
    }

    // PAUSE：播放音效並暫停／恢復 BGM
    onEvent('PAUSE', function (payload) {
      AudioManager.playSFX('pause');
      var paused = payload && payload.paused;
      if (paused) {
        resumeTrack = bgm.current;
        AudioManager.stopBGM();
      } else if (resumeTrack) {
        AudioManager.playBGM(resumeTrack);
        resumeTrack = null;
      }
    });

    // LEVEL_COMPLETE：先停 BGM 再播過關音效，避免疊聲
    onEvent('LEVEL_COMPLETE', function () {
      AudioManager.stopBGM();
      AudioManager.playSFX('levelclear');
    });

    return true;
  }

  function unbindEvents() {
    if (global.Events && typeof global.Events.off === 'function') {
      for (var i = 0; i < boundHandlers.length; i++) {
        global.Events.off(boundHandlers[i].name, boundHandlers[i].handler);
      }
    }
    boundHandlers = [];
  }

  // ---- 公開 API ---------------------------------------------------------
  var AudioManager = {
    /** 解鎖／恢復音訊（需在使用者互動中呼叫） */
    resume: function () {
      if (!ensureCtx()) return;
      if (ctx.state === 'suspended') ctx.resume();
    },

    isReady: function () { return !!ctx && ctx.state === 'running'; },

    /** 播放音效。name 見 SFX 鍵值。 */
    playSFX: function (name) {
      if (!ensureCtx() || muted) return;
      if (ctx.state === 'suspended') ctx.resume();
      var fn = SFX[name];
      if (fn) fn(ctx.currentTime);
    },

    /** 播放背景音樂（循環）。name 見 TRACKS 鍵值。 */
    playBGM: function (name) {
      if (!ensureCtx()) return;
      if (!TRACKS[name]) return;
      if (bgm.current === name && bgm.timer) return; // 已在播放
      AudioManager.stopBGM();
      if (ctx.state === 'suspended') ctx.resume();
      bgm.current = name;
      bgm.index = 0;
      bgm.nextNoteTime = ctx.currentTime + 0.05;
      bgm.timer = setInterval(scheduler, bgm.interval);
    },

    stopBGM: function () {
      if (bgm.timer) { clearInterval(bgm.timer); bgm.timer = null; }
      bgm.current = null;
      bgm.index = 0;
    },

    currentBGM: function () { return bgm.current; },

    setVolume: function (channel, value) {
      // channel: 'master' | 'sfx' | 'bgm'；value 0~1
      if (volumes.hasOwnProperty(channel)) {
        volumes[channel] = Math.min(1, Math.max(0, value));
        applyVolumes();
      }
    },

    getVolume: function (channel) { return volumes[channel]; },

    mute: function () { muted = true; applyVolumes(); },
    unmute: function () { muted = false; applyVolumes(); },
    toggleMute: function () { muted = !muted; applyVolumes(); return muted; },
    isMuted: function () { return muted; },

    /** 訂閱 window.Events（若存在）。回傳 true 表示綁定成功。 */
    bindEvents: bindEvents,
    unbindEvents: unbindEvents
  };

  // 預設自動綁定（若 core/events.js 已先載入）
  bindEvents();

  global.AudioManager = AudioManager;
})(window);