/* =========================================================
 * 全體統計：Abacus 公開計數器（匿名、免註冊）
 * - 每次選擇 / 結局：/hit/<ns>/<key>（+1）
 * - 統計頁：/get/<ns>/<key> 讀取；免費方案限流 30 次/10 秒/IP，
 *   因此 35 個計數器會分兩波讀取（第二波等限流重置後補上）。
 * - 失敗的 hit 會排進 localStorage 佇列，下次開啟時補送。
 * ========================================================= */
(function () {
  'use strict';

  var BASE = 'https://abacus.jasoncameron.dev';
  var PROD_NS = 'mcdd-splash-2026';
  var DEV_NS = 'mcdd-splash-2026-dev';

  var host = location.hostname;
  var isLocal = location.protocol === 'file:' || host === '' || host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  var nsParam = null;
  try { nsParam = new URLSearchParams(location.search).get('ns'); } catch (e) { nsParam = null; }
  var NS = (nsParam && /^[A-Za-z0-9_.-]{3,64}$/.test(nsParam))
    ? nsParam
    : (isLocal ? DEV_NS : PROD_NS);

  var PENDING_KEY = 'mcdd_pending_v1';
  var CACHE_KEY = 'mcdd_stats_cache_v1';
  var CACHE_TTL_MS = 60 * 1000;

  var flushing = false;

  /* ---------- 小工具 ---------- */
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 無痕模式或空間不足：忽略 */ }
  }

  function fetchWithTimeout(url, timeoutMs) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
    return fetch(url, { method: 'GET', cache: 'no-store', signal: ctrl.signal, redirect: 'follow' })
      .then(function (res) { clearTimeout(timer); return res; })
      .catch(function (err) { clearTimeout(timer); throw err; });
  }

  function parseRetryMs(text, res) {
    var ms = 0;
    if (text) {
      var m = /try again in\s*([\d.]+)\s*s/i.exec(text);
      if (m) ms = Math.ceil(parseFloat(m[1]) * 1000);
    }
    if (!ms && res && res.headers) {
      var ra = parseInt(res.headers.get('retry-after') || '', 10);
      if (!isNaN(ra) && ra > 0) ms = ra < 1000 ? ra : ra + 0;
    }
    if (!ms) ms = 8000;
    return Math.min(ms + 350, 12500);
  }

  function counterUrl(kind, key) {
    return BASE + '/' + kind + '/' + encodeURIComponent(NS) + '/' + encodeURIComponent(key);
  }

  /* ---------- 計數器清單 ---------- */
  function choiceKeys() {
    var out = [];
    var story = window.GAME_STORY;
    if (!story) return out;
    story.chapters.forEach(function (ch) {
      ch.options.forEach(function (opt) {
        out.push(story.choiceKey(ch.id, opt.id));
      });
    });
    return out;
  }

  function endingKeys() {
    var story = window.GAME_STORY;
    if (!story) return [];
    return story.endingOrder.map(function (id) { return story.endingKey(id); });
  }

  // 第一波（30 個）先讀各章選項與 E1–E6，第二波再補 E7–E11；共 35 個
  function allKeys() {
    return choiceKeys().concat(endingKeys());
  }

  /* ---------- 單一請求 ---------- */
  function hitOne(key) {
    return fetchWithTimeout(counterUrl('hit', key), 9000).then(function (res) {
      if (res.ok) return { ok: true };
      if (res.status === 429) {
        return res.text().then(function (t) {
          return { ok: false, rateLimit: true, retryAfterMs: parseRetryMs(t, res) };
        }, function () { return { ok: false, rateLimit: true, retryAfterMs: 8300 }; });
      }
      return { ok: false, status: res.status };
    }).catch(function () {
      return { ok: false, network: true };
    });
  }

  function getOne(key) {
    return fetchWithTimeout(counterUrl('get', key), 9000).then(function (res) {
      if (res.status === 404) return { ok: true, value: 0, empty: true };
      if (res.status === 429) {
        return res.text().then(function (t) {
          return { ok: false, rateLimit: true, retryAfterMs: parseRetryMs(t, res) };
        }, function () { return { ok: false, rateLimit: true, retryAfterMs: 8300 }; });
      }
      if (!res.ok) return { ok: false, status: res.status };
      return res.json().then(function (j) {
        if (j && typeof j.value === 'number' && isFinite(j.value)) return { ok: true, value: j.value };
        return { ok: false, badJson: true };
      }, function () { return { ok: false, badJson: true }; });
    }).catch(function () {
      return { ok: false, network: true };
    });
  }

  /* ---------- 待補送佇列 ---------- */
  function readPending() {
    var q = readJSON(PENDING_KEY, []);
    return Array.isArray(q) ? q.filter(function (k) { return typeof k === 'string'; }) : [];
  }

  function queueKey(key) {
    var q = readPending();
    if (q.indexOf(key) === -1) {
      q.push(key);
      writeJSON(PENDING_KEY, q);
    }
  }

  function removePending(key) {
    var q = readPending();
    var idx = q.indexOf(key);
    if (idx !== -1) {
      q.splice(idx, 1);
      writeJSON(PENDING_KEY, q);
    }
  }

  function flushPending() {
    if (flushing) return Promise.resolve();
    flushing = true;
    return (function loop() {
      var q = readPending();
      if (!q.length) { flushing = false; return Promise.resolve(); }
      var key = q[0];
      return hitOne(key).then(function (r) {
        if (r.ok) {
          removePending(key);
          return sleep(260).then(loop);
        }
        if (r.rateLimit) {
          return sleep(Math.min(r.retryAfterMs || 8300, 12500)).then(function () {
            return hitOne(key);
          }).then(function (r2) {
            if (r2.ok) {
              removePending(key);
              return sleep(300).then(loop);
            }
            flushing = false;
          });
        }
        // 網路錯誤：保留佇列，等下次開啟再試
        flushing = false;
      });
    })();
  }

  /* ---------- 記錄事件 ---------- */
  function track(key) {
    if (!key) return;
    hitOne(key).then(function (r) {
      if (r.ok) return;
      queueKey(key);
    });
  }

  /* ---------- 快取 ---------- */
  function readCache() {
    var c = readJSON(CACHE_KEY, null);
    if (!c || c.ns !== NS || !c.counts || typeof c.ts !== 'number') return null;
    return c;
  }

  function writeCache(counts) {
    writeJSON(CACHE_KEY, { ns: NS, counts: counts, ts: Date.now() });
  }

  /* ---------- 批次讀取（限流感知） ---------- */
  function fetchAllCounts(onProgress) {
    var keys = allKeys();
    var counts = {};
    var pending = keys.slice();
    var attempts = 0;
    var hardFailures = {};

    function report(doneCount) {
      if (typeof onProgress === 'function') {
        try { onProgress(counts, keys.length, doneCount); } catch (e) { /* 不影響流程 */ }
      }
    }

    function step() {
      if (!pending.length || attempts >= 7) {
        for (var i = 0; i < keys.length; i++) {
          if (!(keys[i] in counts)) counts[keys[i]] = null;
        }
        report(keys.length);
        return Promise.resolve(counts);
      }
      attempts += 1;
      var wave = pending.splice(0, 30);
      return Promise.all(wave.map(getOne)).then(function (results) {
        var requeue = [];
        var waitMs = 0;
        for (var i = 0; i < wave.length; i++) {
          var k = wave[i];
          var r = results[i];
          if (r.ok) {
            counts[k] = r.value;
          } else if (r.rateLimit) {
            requeue.push(k);
            waitMs = Math.max(waitMs, r.retryAfterMs || 8300);
          } else {
            hardFailures[k] = (hardFailures[k] || 0) + 1;
            if (hardFailures[k] < 2) requeue.push(k);
            else counts[k] = null;
          }
        }
        report(keys.length - pending.length - requeue.length);
        if (!requeue.length) return step();
        pending = requeue.concat(pending);
        var delay = waitMs > 0 ? waitMs : 900;
        return sleep(delay).then(step);
      });
    }

    return step();
  }

  /* ---------- 對外：載入統計 ---------- */
  // 回傳 { counts, ts, partial, fromCache, stale }
  function loadStats(options) {
    options = options || {};
    var cache = readCache();
    var fresh = cache && (Date.now() - cache.ts) < CACHE_TTL_MS;
    if (!options.force && fresh) {
      return Promise.resolve({
        counts: cache.counts,
        ts: cache.ts,
        partial: false,
        fromCache: true,
        stale: false
      });
    }
    return fetchAllCounts(options.onProgress).then(function (counts) {
      var keys = allKeys();
      var known = 0;
      keys.forEach(function (k) { if (typeof counts[k] === 'number') known += 1; });
      // 完全讀不到（全為 null）＝服務或網路有問題：有快取就退快取，沒有就丟錯給畫面顯示錯誤卡片
      if (known === 0) {
        if (cache) {
          return { counts: cache.counts, ts: cache.ts, partial: false, fromCache: true, stale: true };
        }
        throw new Error('stats_unavailable');
      }
      var complete = known === keys.length;
      var out = { counts: counts, ts: Date.now(), partial: !complete, fromCache: false, stale: false };
      if (complete) writeCache(counts);
      return out;
    }).catch(function () {
      if (cache) {
        return { counts: cache.counts, ts: cache.ts, partial: false, fromCache: true, stale: true };
      }
      throw new Error('stats_unavailable');
    });
  }

  window.MCDD_STATS = {
    NS: NS,
    track: track,
    loadStats: loadStats,
    flushPending: flushPending,
    pendingCount: function () { return readPending().length; },
    allKeys: allKeys
  };
})();
