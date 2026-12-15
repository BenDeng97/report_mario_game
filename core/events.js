// ============================================================
// core/events.js — 核心事件匯流排（D 的 CONTRACT.md 契約）
//  window.Events = { emit(name, payload), on(name, fn), off(name, fn) }
//  main.js 每幀把 game 事件丟進來，HUD／Menus／AudioManager 自動訂閱。
// ============================================================
(function (global) {
  'use strict';

  const listeners = Object.create(null);

  global.Events = {
    /** 觸發事件；同名的所有回呼都會被呼叫（複製後 iterate，避免回呼中改動清單）。 */
    emit(name, payload) {
      const set = listeners[name];
      if (!set) return;
      for (const fn of [...set]) {
        try { fn(payload); } catch (err) { console.error('[Events] 回呼錯誤:', name, err); }
      }
    },
    /** 訂閱事件，回傳取消訂閱函式。 */
    on(name, fn) {
      (listeners[name] || (listeners[name] = new Set())).add(fn);
      return () => this.off(name, fn);
    },
    /** 取消訂閱。 */
    off(name, fn) {
      const set = listeners[name];
      if (set) set.delete(fn);
    },
  };
})(window);