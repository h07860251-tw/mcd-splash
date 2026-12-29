/* =========================================================
 * 麥當當激戰：那一杯檸檬紅茶 — 遊戲主程式
 * 純靜態、無建置：story.js（劇情）＋ stats.js（Abacus 統計）＋ app.js（流程）
 * ========================================================= */
(function () {
  'use strict';

  var STORY = window.GAME_STORY;
  var STATS = window.MCDD_STATS;

  var STORE_RUN = 'mcdd_run_v1';
  var STORE_GALLERY = 'mcdd_gallery_v1';
  var STORE_LAST = 'mcdd_last_v1';

  var topbarEl = document.getElementById('topbar');
  var screenEl = document.getElementById('screen');
  var toastEl = document.getElementById('toast');
  var aboutDialog = document.getElementById('about-dialog');

  var LETTERS = ['A', 'B', 'C', 'D'];
  var VALID_SCREENS = ['title', 'intro', 'play', 'ending', 'stats', 'gallery'];

  var screen = 'title';
  var run = null;
  var view = {
    stats: null,
    statsLoading: false,
    statsError: false,
    statsProgress: null,
    newlyUnlocked: null
  };
  var toastTimer = null;

  /* =========================================================
   * 儲存
   * ========================================================= */
  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ }
  }

  function isValidRun(r) {
    return !!(r && typeof r === 'object' && r.choices && typeof r.index === 'number' &&
      r.index >= 0 && r.index < STORY.chapters.length &&
      (r.step === 'question' || r.step === 'result' || r.step === 'ending'));
  }

  function isPlayableRun(r) {
    return isValidRun(r) && (r.step === 'question' || r.step === 'result');
  }

  function loadRun() {
    var r = readJSON(STORE_RUN, null);
    return isValidRun(r) ? r : null;
  }

  function saveRun() {
    if (run) writeJSON(STORE_RUN, run);
    else { try { localStorage.removeItem(STORE_RUN); } catch (e) { /* ignore */ } }
  }

  function getGallery() {
    var g = readJSON(STORE_GALLERY, []);
    if (!Array.isArray(g)) g = [];
    return g.filter(function (id) { return !!STORY.endings[id]; });
  }

  function unlockEnding(id) {
    var g = getGallery();
    if (g.indexOf(id) !== -1) return false;
    g.push(id);
    writeJSON(STORE_GALLERY, g);
    return true;
  }

  function getLastRun() {
    var last = readJSON(STORE_LAST, null);
    if (!last || !STORY.endings[last.endingId] || !last.choices) return null;
    return last;
  }

  /* =========================================================
   * 路由
   * ========================================================= */
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '').split(/[?&/]/)[0];
    return VALID_SCREENS.indexOf(h) !== -1 ? h : 'title';
  }

  function resolveScreen(name) {
    if (name === 'play' && !isPlayableRun(run)) {
      return (run && run.step === 'ending' && run.endingId) ? 'ending' : 'title';
    }
    if (name === 'ending' && !(run && run.step === 'ending' && run.endingId && STORY.endings[run.endingId])) {
      return 'title';
    }
    return name;
  }

  function navigate(name, opts) {
    opts = opts || {};
    var target = resolveScreen(name);
    screen = target;
    var hash = '#/' + target;
    if (opts.replace) {
      history.replaceState(null, '', hash);
    } else if (location.hash !== hash) {
      history.pushState(null, '', hash);
    }
    render();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }

  // popstate：上一頁／下一頁；hashchange：手動改網址列 hash 或外部連結跳到錨點
  function syncFromLocation() {
    var target = parseHash();
    var resolved = resolveScreen(target);
    // 一併把無效／非標準 hash（例如 #/bogus、#stats、空 hash）校正成標準路由
    if (location.hash !== '#/' + resolved) history.replaceState(null, '', '#/' + resolved);
    screen = resolved;
    render();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  window.addEventListener('popstate', syncFromLocation);
  window.addEventListener('hashchange', syncFromLocation);

  // 跳至主要內容：只移動鍵盤焦點，不更動 hash 路由
  var skipLink = document.querySelector('.skip-link');
  if (skipLink) {
    skipLink.addEventListener('click', function (e) {
      e.preventDefault();
      try { screenEl.focus(); } catch (err) { /* ignore */ }
    });
  }

  /* =========================================================
   * 遊戲流程
   * ========================================================= */
  function newRun() {
    run = {
      v: 1,
      choices: {},
      index: 0,
      step: 'question',
      chosen: null,
      endingId: null,
      reportedEnding: false,
      startedAt: Date.now()
    };
    view.newlyUnlocked = null;
    saveRun();
  }

  function beginIntro() {
    // 清除舊進度，進入序章（尚未建立新 run）
    run = null;
    saveRun();
    navigate('intro');
  }

  function beginRunFromIntro() {
    newRun();
    navigate('play');
  }

  function chooseOption(optId) {
    if (!run || run.step !== 'question') return;
    var ch = STORY.chapters[run.index];
    var opt = STORY.getOption(ch.id, optId);
    if (!opt) return;
    run.choices[ch.id] = optId;
    run.chosen = optId;
    run.step = 'result';
    saveRun();
    STATS.track(STORY.choiceKey(ch.id, optId));
    render();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }

  function nextStep() {
    if (!run || run.step !== 'result') return;
    if (run.index < STORY.chapters.length - 1) {
      run.index += 1;
      run.step = 'question';
      run.chosen = null;
      saveRun();
      render();
      try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
    } else {
      finishRun();
    }
  }

  function finishRun() {
    var endingId = STORY.resolveEnding(run.choices);
    run.endingId = endingId;
    run.step = 'ending';
    var isNew = unlockEnding(endingId);
    view.newlyUnlocked = isNew ? endingId : null;
    if (!run.reportedEnding) {
      run.reportedEnding = true;
      STATS.track(STORY.endingKey(endingId));
    }
    saveRun();
    writeJSON(STORE_LAST, {
      endingId: endingId,
      choices: Object.assign({}, run.choices),
      support: STORY.computeSupport(run.choices),
      completedAt: Date.now()
    });
    navigate('ending');
  }

  function replay() {
    newRun();
    navigate('play');
  }

  /* =========================================================
   * 統計載入
   * ========================================================= */
  function ensureStats(force) {
    if (view.statsLoading) return;
    view.statsLoading = true;
    view.statsError = false;
    if (force) {
      view.stats = null;
      view.statsProgress = null;
    }
    if (screen === 'stats') render();

    STATS.loadStats({
      force: !!force,
      onProgress: function (counts) {
        view.statsProgress = Object.assign({}, counts);
        if (screen === 'stats') {
          var y = 0;
          try { y = window.pageYOffset || 0; } catch (e) { y = 0; }
          render();
          try { window.scrollTo(0, y); } catch (e) { /* ignore */ }
        }
      }
    }).then(function (res) {
      view.stats = res;
      view.statsLoading = false;
      view.statsProgress = null;
      view.statsError = false;
      if (screen === 'stats') {
        var y = 0;
        try { y = window.pageYOffset || 0; } catch (e) { y = 0; }
        render();
        try { window.scrollTo(0, y); } catch (e) { /* ignore */ }
      }
      if (STATS.pendingCount() > 0) {
        setTimeout(function () { STATS.flushPending(); }, 1500);
      }
    }).catch(function () {
      view.statsLoading = false;
      view.statsError = true;
      if (screen === 'stats') render();
    });
  }

  /* =========================================================
   * 小工具
   * ========================================================= */
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function paras(text) {
    return String(text).split(/\n{2,}/).map(function (p) {
      return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>';
    }).join('');
  }

  function fmtNum(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '…';
    return n.toLocaleString('en-US');
  }

  function fmtTime(ts) {
    try {
      var d = new Date(ts);
      function p(n) { return n < 10 ? '0' + n : '' + n; }
      return p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) { return ''; }
  }

  function sumKnown(counts, keys) {
    var s = 0, known = 0;
    for (var i = 0; i < keys.length; i++) {
      var v = counts[keys[i]];
      if (typeof v === 'number') { s += v; known++; }
    }
    return { sum: s, known: known };
  }

  function pct(v, total) {
    if (typeof v !== 'number' || !total || total <= 0) return 0;
    return Math.round(v / total * 100);
  }

  function barW(v, total) {
    if (typeof v !== 'number' || !total || total <= 0 || v <= 0) return 0;
    return Math.max(3, Math.min(100, Math.round(v / total * 100)));
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  function openAbout() {
    if (!aboutDialog) return;
    try {
      if (typeof aboutDialog.showModal === 'function') aboutDialog.showModal();
      else aboutDialog.setAttribute('open', '');
    } catch (e) { aboutDialog.setAttribute('open', ''); }
  }

  function closeAbout() {
    if (!aboutDialog) return;
    try {
      if (typeof aboutDialog.close === 'function') aboutDialog.close();
      else aboutDialog.removeAttribute('open');
    } catch (e) { aboutDialog.removeAttribute('open'); }
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-2000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    var ok = false;
    try {
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      ok = document.execCommand('copy');
    } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function shareResult() {
    if (!run || !run.endingId) return;
    var e = STORY.endings[run.endingId];
    var baseUrl = location.href.split('#')[0];
    var text = '我在《麥當當激戰：那一杯檸檬紅茶》走到結局 E' + e.no + '「' + e.title + '」——' + e.subtitle;
    if (navigator.share) {
      navigator.share({ title: '麥當當激戰：那一杯檸檬紅茶', text: text, url: baseUrl }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        copyText(text + '\n' + baseUrl).then(function (ok) {
          showToast(ok ? '已複製結局與網址，快去分享！' : '複製失敗，請手動複製網址');
        });
      });
      return;
    }
    copyText(text + '\n' + baseUrl).then(function (ok) {
      showToast(ok ? '已複製結局與網址，快去分享！' : '複製失敗，請手動複製網址');
    });
  }

  /* =========================================================
   * 圖示（原創 inline SVG）
   * ========================================================= */
  var ICON = {
    stats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 20v-8M12 20V4M19 20v-5"/></svg>',
    gallery: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.5" r="1.2" fill="currentColor" stroke="none"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    cup: '<svg viewBox="0 0 420 270" class="cup-svg" role="img" aria-label="一杯打翻的檸檬紅茶插畫"><defs><linearGradient id="cupg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFDF6"/><stop offset="1" stop-color="#F3E2C4"/></linearGradient><linearGradient id="teag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E0903A"/><stop offset="1" stop-color="#A85516"/></linearGradient></defs>' +
      '<ellipse cx="222" cy="236" rx="150" ry="20" fill="#2B1A12" opacity=".14"/>' +
      '<path d="M176 238c22-13 76-16 120-8 26 5 35 12 10 17-42 8-118 6-146-1-9-3-1-5 16-8Z" fill="#B8611E" opacity=".92"/>' +
      '<path d="M138 112c-30-32-64-18-78-48 30 6 44-20 72-4 3-26 40-26 44-2 20-13 44-2 38 26 24 2 28 30 10 44-14-24-44-12-60-26-8 14-18 22-26 10Z" fill="url(#teag)" opacity=".9"/>' +
      '<g fill="#FFF6E2" opacity=".95"><rect x="86" y="52" width="24" height="24" rx="5" transform="rotate(-18 98 64)"/><rect x="128" y="26" width="20" height="20" rx="5" transform="rotate(24 138 36)"/><rect x="164" y="58" width="18" height="18" rx="4" transform="rotate(40 173 67)"/></g>' +
      '<g transform="rotate(-19 245 160)">' +
      '<rect x="200" y="46" width="92" height="15" rx="7.5" fill="#FFC72C" stroke="#2B1A12" stroke-width="5"/>' +
      '<path d="M206 61h80l-15 150c-1 9-9 15-18 15h-14c-9 0-17-6-18-15Z" fill="url(#cupg)" stroke="#2B1A12" stroke-width="5" stroke-linejoin="round"/>' +
      '<path d="M211 122h70l-5 42h-60Z" fill="#D7261E"/>' +
      '<circle cx="231" cy="143" r="7" fill="#FFC72C"/><circle cx="246" cy="143" r="7" fill="#FFF6E2"/><circle cx="261" cy="143" r="7" fill="#FFC72C"/>' +
      '<path d="M214 98h64" stroke="#2B1A12" stroke-width="4" stroke-linecap="round" opacity=".22"/>' +
      '<path d="M246 50 268 9c3-6 12-2 9 5l-21 39Z" fill="#FFF6E2" stroke="#2B1A12" stroke-width="5" stroke-linejoin="round"/>' +
      '</g>' +
      '<g fill="#B8611E"><circle cx="112" cy="154" r="7"/><circle cx="92" cy="178" r="4.5"/><circle cx="150" cy="180" r="5"/><circle cx="128" cy="204" r="3.5"/></g>' +
      '<path d="M318 52c10-6 24-4 30 4M330 82c8-5 18-3 23 3M56 108c8-4 17-3 23 2" fill="none" stroke="#2B1A12" stroke-width="4" stroke-linecap="round" opacity=".5"/>' +
      '</svg>'
  };

  /* =========================================================
   * 畫面：標題
   * ========================================================= */
  function heroArtHTML() {
    return '<div class="hero-art">' +
      ICON.cup +
      '<span class="art-bubble b1">主管反擊啦！</span>' +
      '<span class="art-bubble b2">先擋在員工前面qq</span>' +
      '<span class="art-bubble b3">補一杯？蛤</span>' +
      '<span class="art-sticker">脆友熱議中</span>' +
      '</div>';
  }

  function renderTitle() {
    var galleryN = getGallery().length;
    var resumable = isPlayableRun(run);
    var actions;
    if (resumable) {
      var ch = STORY.chapters[run.index];
      actions =
        '<button type="button" class="btn btn-primary btn-xl" data-action="resume">' +
          '<span>繼續值班</span><small>' + esc(ch.tag) + '｜' + esc(ch.title) + '</small>' +
        '</button>' +
        '<button type="button" class="btn btn-ghost" data-action="start-new">重新開始一輪</button>';
    } else {
      actions =
        '<button type="button" class="btn btn-primary btn-xl" data-action="start">' +
          '<span>開始值班</span><small>約 5–8 分鐘｜11 種結局</small>' +
        '</button>';
    }
    return '<section class="title-screen">' +
      '<div class="hero">' +
        '<div class="hero-badges">' +
          '<span class="badge badge-red">非官方改編互動遊戲</span>' +
          '<span class="badge badge-cream">脆友風向 × 選擇結局</span>' +
        '</div>' +
        heroArtHTML() +
        '<p class="hero-kicker">' + esc(STORY.meta.kicker) + '</p>' +
        '<h1 class="hero-title"><span class="hero-brand">麥當當</span><span class="hero-big">激戰</span></h1>' +
        '<p class="hero-sub">那一杯檸檬紅茶</p>' +
        '<p class="hero-tagline">如果那天，你是現場主管<span class="dot">。</span></p>' +
        '<div class="hero-facts">' +
          '<div><strong>6</strong><span>個決定</span></div><i></i>' +
          '<div><strong>4</strong><span>個選項</span></div><i></i>' +
          '<div><strong>11</strong><span>種結局</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="title-actions">' + actions +
        '<div class="title-links">' +
          '<button type="button" data-action="go-stats">' + ICON.stats + '<span>全體玩家統計</span></button>' +
          '<button type="button" data-action="go-gallery">' + ICON.gallery + '<span>結局圖鑑 ' + galleryN + '/11</span></button>' +
        '</div>' +
      '</div>' +
      '<footer class="site-foot">' +
        '<p>' + esc(STORY.meta.disclaimerShort) + '</p>' +
        '<button type="button" class="text-btn" data-action="open-about">關於本作與資料來源</button>' +
      '</footer>' +
      '<p class="title-corner">建議以手機直式遊玩・桌機也支援</p>' +
    '</section>';
  }

  /* =========================================================
   * 畫面：序章
   * ========================================================= */
  function renderIntro() {
    var blocks = STORY.intro.map(function (b, i) {
      return '<div class="intro-block" style="--i:' + i + '">' +
        '<p class="intro-kicker">' + esc(b.kicker) + '</p>' +
        '<div class="intro-text">' + paras(b.text) + '</div>' +
      '</div>';
    }).join('');
    return '<section class="intro-screen">' +
      '<div class="page-head intro-head">' +
        '<span class="kicker">序章｜12 月 27 日，16:50</span>' +
        '<h2 class="page-title">那一杯，潑出去了。</h2>' +
      '</div>' +
      '<div class="intro-body">' + blocks + '</div>' +
      '<div class="rule-note">' +
        '<strong>玩法：</strong>6 章、每章 4 個選項，選了不能改、也沒有讀檔。每個選擇都會匿名計入全體統計；走到結局後，看得到全體玩家怎麼選，還有你的選擇落在統計的哪一格。' +
      '</div>' +
      '<button type="button" class="btn btn-primary btn-block" data-action="begin-run">我準備好了，開始值班 ' + ICON.arrow + '</button>' +
      '<p class="fineprint center">按鈕上的「立場」是網友風向，不是標準答案。本作非官方改編；人物化名，部分情節與結局為虛構。</p>' +
    '</section>';
  }

  /* =========================================================
   * 畫面：遊玩（題目／後果）
   * ========================================================= */
  function progressHTML(index) {
    var segs = '';
    for (var i = 0; i < STORY.chapters.length; i++) {
      var cls = i < index ? 'done' : (i === index ? 'now' : 'todo');
      segs += '<span class="seg ' + cls + '"></span>';
    }
    return '<div class="progress" aria-label="第 ' + (index + 1) + ' 章，共 ' + STORY.chapters.length + ' 章">' +
      '<div class="progress-top"><span class="progress-count">第 ' + (index + 1) + ' / ' + STORY.chapters.length + ' 章</span>' +
      '<span class="progress-hint">' + (index < STORY.chapters.length - 1 ? '還剩 ' + (STORY.chapters.length - 1 - index) + ' 個決定' : '最後一個決定了') + '</span></div>' +
      '<div class="segments">' + segs + '</div>' +
    '</div>';
  }

  function renderPlay() {
    if (!run || !isPlayableRun(run)) return '';
    var ch = STORY.chapters[run.index];

    if (run.step === 'result' && run.chosen) {
      var opt = STORY.getOption(ch.id, run.chosen);
      var letter = LETTERS[ch.options.indexOf(opt)];
      var isLast = run.index === STORY.chapters.length - 1;
      var comments = opt.comments.map(function (c, i) {
        return '<div class="comment">' +
          '<span class="avatar av' + (i % 4) + '">' + ['脆', '友', '酸', '路'][i % 4] + '</span>' +
          '<p>' + esc(c) + '</p>' +
        '</div>';
      }).join('');
      return '<section class="play-screen">' +
        progressHTML(run.index) +
        '<article class="card result-card">' +
          '<div class="result-head">' +
            '<span class="pill pill-red">' + esc(ch.tag) + '</span>' +
            '<span class="pill pill-line">你的選擇</span>' +
          '</div>' +
          '<div class="chosen-box">' +
            '<span class="letter letter-static">' + letter + '</span>' +
            '<div class="chosen-main">' +
              '<p class="chosen-label">' + esc(opt.label) + '</p>' +
              '<p class="chosen-meta"><span class="stance">' + esc(opt.stance) + '</span><span class="chosen-sub">' + esc(opt.sub) + '</span></p>' +
            '</div>' +
          '</div>' +
          '<h3 class="section-label">現場後果</h3>' +
          '<div class="story result-story">' + paras(opt.result.join('\n\n')) + '</div>' +
          '<div class="comments">' +
            '<div class="comments-head"><span class="comments-title">脆友怎麼說</span><span class="comments-sub">模擬留言區・改寫自網友風向</span></div>' +
            '<div class="comments-list">' + comments + '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-primary btn-block" data-action="next">' + (isLast ? '查看我的結局 ' : '下一章 ') + ICON.arrow + '</button>' +
          '<p class="fineprint center">此選擇已匿名計入全體統計' + (STATS.pendingCount() > 0 ? '（部分資料待補送）' : '') + '。</p>' +
        '</article>' +
      '</section>';
    }

    // 題目
    var opts = ch.options.map(function (o, i) {
      return '<button type="button" class="option" data-action="choose" data-opt="' + esc(o.id) + '" style="--i:' + i + '">' +
        '<span class="letter">' + LETTERS[i] + '</span>' +
        '<span class="option-main">' +
          '<span class="option-label">' + esc(o.label) + '</span>' +
          '<span class="option-meta"><span class="option-sub">' + esc(o.sub) + '</span><span class="stance">' + esc(o.stance) + '</span></span>' +
        '</span>' +
        '<span class="option-arrow" aria-hidden="true">' + ICON.arrow + '</span>' +
      '</button>';
    }).join('');

    return '<section class="play-screen">' +
      progressHTML(run.index) +
      '<article class="card chapter-card">' +
        '<div class="chapter-head">' +
          '<span class="pill pill-red">' + esc(ch.tag) + '</span>' +
          '<h2 class="chapter-title">' + esc(ch.title) + '</h2>' +
        '</div>' +
        '<div class="story scene">' + ch.scene.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>' +
        '<div class="prompt">' +
          '<span class="prompt-label">你的決定</span>' +
          '<p>' + esc(ch.prompt) + '</p>' +
        '</div>' +
        '<div class="options" role="group" aria-label="選項">' + opts + '</div>' +
      '</article>' +
      '<p class="fineprint center">選了就回不去了。每個選項都會匿名計入全體統計。</p>' +
    '</section>';
  }

  /* =========================================================
   * 畫面：結局
   * ========================================================= */
  function renderEnding() {
    if (!run || !run.endingId) return '';
    var e = STORY.endings[run.endingId];
    var epilogue = STORY.getEpilogue(e.id, run.choices);
    var galleryN = getGallery().length;
    var isNew = view.newlyUnlocked === e.id;

    var recap = STORY.chapters.map(function (ch) {
      var oid = run.choices[ch.id];
      var opt = STORY.getOption(ch.id, oid);
      var idx = opt ? ch.options.indexOf(opt) : 0;
      return '<li class="recap-row">' +
        '<span class="recap-ch">' + esc(ch.tag) + '</span>' +
        '<span class="letter letter-sm letter-static">' + LETTERS[idx] + '</span>' +
        '<span class="recap-main"><b>' + (opt ? esc(opt.short) : '—') + '</b><small>' + (opt ? esc(opt.stance) : '') + '</small></span>' +
      '</li>';
    }).join('');

    return '<section class="ending-screen ending-' + e.typeKey + '">' +
      '<div class="ending-hero">' +
        '<div class="ending-topline">' +
          '<span class="ending-no">結局 E' + e.no + ' / ' + STORY.meta.totalEndings + '</span>' +
          (isNew ? '<span class="new-pill">新結局解鎖！</span>' : '<span class="pill pill-line">' + esc(e.route) + '</span>') +
        '</div>' +
        '<div class="grade grade-' + e.typeKey + '" aria-label="評價 ' + e.grade + '">' + e.grade + '</div>' +
        '<span class="type-pill type-' + e.typeKey + '">' + esc(e.type) + '</span>' +
        '<h1 class="ending-title">' + esc(e.title) + '</h1>' +
        '<p class="ending-sub">' + esc(e.subtitle) + '</p>' +
      '</div>' +
      '<article class="card ending-card">' +
        '<div class="story ending-story">' + e.body.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>' +
        (epilogue ? '<div class="epilogue"><h3>後日談</h3><p>' + esc(epilogue) + '</p></div>' : '') +
        '<div class="tip"><span class="tip-label">給阿明的一句話</span><p>' + esc(e.tip) + '</p></div>' +
      '</article>' +
      '<article class="card recap-card">' +
        '<h3 class="section-label">你的值班紀錄</h3>' +
        '<ol class="recap-list">' + recap + '</ol>' +
      '</article>' +
      '<div class="ending-actions">' +
        '<button type="button" class="btn btn-primary btn-block" data-action="replay">再玩一次，解鎖其他結局 ↻</button>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn-secondary" data-action="go-stats">' + ICON.stats + '<span>看全體統計</span></button>' +
          '<button type="button" class="btn btn-secondary" data-action="go-gallery">' + ICON.gallery + '<span>結局圖鑑 ' + galleryN + '/11</span></button>' +
        '</div>' +
        '<button type="button" class="btn btn-ghost" data-action="share">分享我的結局</button>' +
      '</div>' +
      '<p class="fineprint center">模擬結局，非真實判決；人物化名，部分情節與結局為虛構。你的選擇已匿名計入全體統計。</p>' +
    '</section>';
  }

  /* =========================================================
   * 畫面：全體統計
   * ========================================================= */
  function renderStats() {
    var galleryN = getGallery().length;
    var last = getLastRun();
    var loading = view.statsLoading;
    var res = view.stats;
    var counts = res ? res.counts : (view.statsProgress || {});
    var endKeys = STORY.endingOrder.map(function (id) { return STORY.endingKey(id); });
    var endSum = sumKnown(counts, endKeys);
    var total = endSum.sum;
    var updatedAt = res ? fmtTime(res.ts) : '';

    var heads = '<div class="page-head">' +
      '<span class="kicker">LIVE｜匿名計數</span>' +
      '<h1 class="page-title">全體玩家統計</h1>' +
      '<p class="page-lead">目前共有 <strong class="accent-num">' + (endSum.known ? fmtNum(total) : '…') + '</strong> 人次走到結局。重玩會重複計入，單位是「人次」。</p>' +
    '</div>';

    if (view.statsError && !res) {
      return '<section class="stats-screen">' + heads +
        '<div class="card error-card">' +
          '<h2>統計訊號不良</h2>' +
          '<p>連不上全體計數器。可能是你的網路不穩，或免費計數服務暫時忙碌中。</p>' +
          '<button type="button" class="btn btn-primary" data-action="refresh-stats">重新整理</button>' +
        '</div>' +
        '<p class="stats-note">統計由 Abacus 公開計數器提供（' + esc(STATS.NS) + '）。</p>' +
      '</section>';
    }

    var banners = '';
    if (loading) {
      banners += '<div class="stat-banner loading"><span class="spinner" aria-hidden="true"></span><span>正在讀取全體數據… 各章選擇與前 6 個結局通常會先出現，其餘 5 個結局約需數秒補齊。</span></div>';
    }
    if (res && res.stale) {
      banners += '<div class="stat-banner warn">即時資料暫時忙碌中，目前顯示 ' + esc(updatedAt) + ' 的暫存資料。稍後可按「重新整理」再試。</div>';
    } else if (res && res.partial) {
      banners += '<div class="stat-banner warn">部分數據這次沒有讀到（顯示為「…」），可按「重新整理」再試一次。</div>';
    } else if (res && res.fromCache && !loading) {
      banners += '<div class="stat-banner subtle">顯示 ' + esc(updatedAt) + ' 的快取資料（60 秒內）</div>';
    }

    // 統計摘要
    var summary = '<div class="stat-summary card">' +
      '<div class="summary-main">' +
        '<span class="summary-label">完成人次</span>' +
        '<strong class="summary-total">' + (endSum.known ? fmtNum(total) : '…') + '</strong>' +
        '<span class="summary-sub">11 個結局的計數加總' + (endSum.known < 11 && endSum.known > 0 ? '（讀取中：' + endSum.known + '/11）' : '') + '</span>' +
      '</div>' +
      '<div class="summary-side">' +
        '<span>' + (loading ? '更新中…' : (updatedAt ? '更新於 ' + updatedAt : '—')) + '</span>' +
        '<button type="button" class="btn btn-mini" data-action="refresh-stats"' + (loading ? ' disabled' : '') + '>↻ 重新整理</button>' +
      '</div>' +
    '</div>';

    // 你的選擇提示
    var meNote;
    if (last) {
      var meEnding = STORY.endings[last.endingId];
      meNote = '<div class="me-summary">' +
        '<span class="me-chip">你的上一輪</span>' +
        '<span>結局：<b>E' + meEnding.no + '「' + esc(meEnding.title) + '」</b>・路線：' + esc(meEnding.route) + '</span>' +
      '</div>';
    } else {
      meNote = '<div class="me-summary empty">' +
        '<span>你還沒有完成任何結局。先玩完一輪，這裡會標出你的選擇和全體分布的差距。</span>' +
        '<button type="button" class="btn btn-mini" data-action="go-home">去玩一輪 →</button>' +
      '</div>';
    }

    // 各章選擇分布
    var chapterBlocks = STORY.chapters.map(function (ch) {
      var keys = ch.options.map(function (o) { return STORY.choiceKey(ch.id, o.id); });
      var s = sumKnown(counts, keys);
      var knownAll = s.known === keys.length;
      var rows = ch.options.map(function (o, i) {
        var key = STORY.choiceKey(ch.id, o.id);
        var v = counts[key];
        var isMe = !!(last && last.choices && last.choices[ch.id] === o.id);
        var p = pct(v, s.sum);
        return '<div class="stat-row' + (isMe ? ' is-me' : '') + '">' +
          '<span class="letter letter-sm letter-static">' + LETTERS[i] + '</span>' +
          '<div class="stat-info">' +
            '<div class="stat-row-top">' +
              '<span class="stat-name">' + esc(o.short) + '</span>' +
              '<span class="stance mini">' + esc(o.stance) + '</span>' +
              (isMe ? '<span class="me-chip">你的選擇</span>' : '') +
              '<span class="stat-val">' + (v == null ? '…' : fmtNum(v) + ' 票') + ' <b>' + (v == null ? '' : p + '%') + '</b></span>' +
            '</div>' +
            '<div class="bar"><span style="width:' + barW(v, s.sum) + '%"></span></div>' +
          '</div>' +
        '</div>';
      }).join('');
      return '<div class="stat-block card">' +
        '<div class="stat-block-head">' +
          '<span class="pill pill-red">第 ' + ch.no + ' 章</span>' +
          '<h3>' + esc(ch.title) + '</h3>' +
          '<span class="stat-n">' + (s.known ? (s.sum > 0 ? fmtNum(s.sum) + ' 人次作答' : '尚無資料') : '讀取中…') + '</span>' +
        '</div>' +
        '<div class="stat-rows">' + rows + '</div>' +
      '</div>';
    }).join('');

    // 結局分布
    var endingCards = STORY.endingOrder.map(function (id) {
      var e = STORY.endings[id];
      var v = counts[STORY.endingKey(id)];
      var isMe = !!(last && last.endingId === id);
      var p = pct(v, total);
      return '<div class="ending-stat type-' + e.typeKey + (isMe ? ' is-me' : '') + '">' +
        '<div class="es-top"><span class="es-no">E' + e.no + '</span><span class="es-type">' + esc(e.type) + '</span>' + (isMe ? '<span class="me-chip">你的結局</span>' : '') + '</div>' +
        '<h3>' + esc(e.title) + '</h3>' +
        '<div class="es-num"><strong>' + (v == null ? '…' : p + '%') + '</strong><span>' + (v == null ? '讀取中' : fmtNum(v) + ' 人次') + '</span></div>' +
        '<div class="bar thin"><span style="width:' + barW(v, total) + '%"></span></div>' +
      '</div>';
    }).join('');

    return '<section class="stats-screen">' + heads + banners + summary + meNote +
      '<h2 class="block-title"><span class="block-no">01</span>各章選擇分布</h2>' +
      '<p class="block-sub">百分比以「該章有作答的總次數」為分母。「你的選擇」是你上一輪的選擇。</p>' +
      '<div class="stat-blocks">' + chapterBlocks + '</div>' +
      '<h2 class="block-title"><span class="block-no">02</span>結局分布</h2>' +
      '<p class="block-sub">全體玩家最常走到哪個結局？（含結局名稱，怕劇透請留意）</p>' +
      '<div class="ending-grid">' + endingCards + '</div>' +
      '<p class="stats-note">統計單位為「人次」，同一人重玩會重複計入；完成人次為 11 個結局計數的加總。各章百分比以該章作答總次數為分母。資料存於 Abacus 公開計數器（' + esc(STATS.NS) + '），匿名、不收集個人資料；可能有延遲、重複點擊或快取誤差，僅供娛樂參考。</p>' +
      '<div class="stats-actions">' +
        '<button type="button" class="btn btn-primary" data-action="replay">再玩一次，改變統計 ↻</button>' +
        '<button type="button" class="btn btn-secondary" data-action="go-gallery">' + ICON.gallery + '<span>結局圖鑑 ' + galleryN + '/11</span></button>' +
      '</div>' +
    '</section>';
  }

  /* =========================================================
   * 畫面：圖鑑
   * ========================================================= */
  function renderGallery() {
    var g = getGallery();
    var cards = STORY.endingOrder.map(function (id) {
      var e = STORY.endings[id];
      var unlocked = g.indexOf(id) !== -1;
      if (unlocked) {
        return '<article class="gallery-card unlocked type-' + e.typeKey + '">' +
          '<div class="g-card-top"><span class="g-no">E' + e.no + '</span><span class="g-grade grade-' + e.typeKey + '">' + e.grade + '</span></div>' +
          '<h3>' + esc(e.title) + '</h3>' +
          '<p class="g-sub">' + esc(e.subtitle) + '</p>' +
          '<div class="g-meta"><span class="type-pill type-' + e.typeKey + '">' + esc(e.type) + '</span><span class="g-route">' + esc(e.route) + '</span></div>' +
          '<p class="g-tip">' + esc(e.tip) + '</p>' +
        '</article>';
      }
      return '<article class="gallery-card locked">' +
        '<div class="g-card-top"><span class="g-no">E' + e.no + '</span><span class="g-lock">未解鎖</span></div>' +
        '<h3>？？？</h3>' +
        '<p class="g-clue"><span>提示</span>' + esc(e.clue) + '</p>' +
      '</article>';
    }).join('');
    var n = g.length;
    return '<section class="gallery-screen">' +
      '<div class="page-head">' +
        '<span class="kicker">收集進度</span>' +
        '<h1 class="page-title">結局圖鑑</h1>' +
        '<p class="page-lead">已解鎖 <strong class="accent-num">' + n + '</strong> / ' + STORY.meta.totalEndings + '。沒解鎖的卡片附一句提示；每一輪約 5–8 分鐘。</p>' +
      '</div>' +
      '<div class="gallery-bar" aria-hidden="true"><span style="width:' + Math.round(n / STORY.meta.totalEndings * 100) + '%"></span></div>' +
      '<div class="gallery-grid">' + cards + '</div>' +
      '<div class="center-actions">' +
        '<button type="button" class="btn btn-primary" data-action="replay">再玩一次 ↻</button>' +
        '<button type="button" class="btn btn-secondary" data-action="go-stats">' + ICON.stats + '<span>看全體統計</span></button>' +
      '</div>' +
      '<p class="fineprint center">圖鑑只存在你這台裝置的瀏覽器裡（localStorage），不會上傳。</p>' +
    '</section>';
  }

  /* =========================================================
   * 主渲染
   * ========================================================= */
  function topbarHTML() {
    return '<div class="topbar-inner">' +
      '<button type="button" class="brand-btn" data-action="go-home" aria-label="回到首頁">' +
        '<span class="brand-mark" aria-hidden="true">麥</span>' +
        '<span class="brand-text"><b>麥當當激戰</b><small>' + esc(STORY.meta.subtitle) + '</small></span>' +
      '</button>' +
      '<nav class="topnav" aria-label="主要導覽">' +
        '<button type="button" class="nav-btn' + (screen === 'stats' ? ' active' : '') + '" data-action="go-stats" aria-label="全體玩家統計">' + ICON.stats + '<span>統計</span></button>' +
        '<button type="button" class="nav-btn' + (screen === 'gallery' ? ' active' : '') + '" data-action="go-gallery" aria-label="結局圖鑑">' + ICON.gallery + '<span>圖鑑</span></button>' +
        '<button type="button" class="nav-btn nav-info" data-action="open-about" aria-label="關於本作">' + ICON.info + '</button>' +
      '</nav>' +
    '</div>';
  }

  function titleForScreen() {
    switch (screen) {
      case 'intro': return '序章｜麥當當激戰';
      case 'play':
        if (run && run.step === 'result') return '後果｜' + STORY.chapters[run.index].tag + '｜麥當當激戰';
        if (run) return STORY.chapters[run.index].tag + '：' + STORY.chapters[run.index].title + '｜麥當當激戰';
        return '麥當當激戰';
      case 'ending':
        if (run && run.endingId) {
          var e = STORY.endings[run.endingId];
          return '結局 E' + e.no + '「' + e.title + '」｜麥當當激戰';
        }
        return '結局｜麥當當激戰';
      case 'stats': return '全體玩家統計｜麥當當激戰';
      case 'gallery': return '結局圖鑑｜麥當當激戰';
      default: return '麥當當激戰：那一杯檸檬紅茶｜互動選擇遊戲';
    }
  }

  function render() {
    document.body.setAttribute('data-screen', screen);
    document.title = titleForScreen();

    if (screen === 'title') {
      topbarEl.hidden = true;
      topbarEl.innerHTML = '';
    } else {
      topbarEl.hidden = false;
      topbarEl.innerHTML = topbarHTML();
    }

    var html = '';
    switch (screen) {
      case 'intro': html = renderIntro(); break;
      case 'play': html = renderPlay(); break;
      case 'ending': html = renderEnding(); break;
      case 'stats': html = renderStats(); break;
      case 'gallery': html = renderGallery(); break;
      default: html = renderTitle(); break;
    }
    screenEl.innerHTML = html;

    // 統計頁：首次進入或資料過期時自動載入
    if (screen === 'stats' && !view.stats && !view.statsLoading && !view.statsError) {
      view.statsLoading = true; // 先標記，避免重複觸發
      view.statsLoading = false;
      setTimeout(function () {
        if (screen === 'stats' && !view.stats && !view.statsLoading && !view.statsError) ensureStats(false);
      }, 0);
    }
  }

  /* =========================================================
   * 事件
   * ========================================================= */
  document.addEventListener('click', function (e) {
    var target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!target) return;
    var action = target.getAttribute('data-action');

    switch (action) {
      case 'start': beginIntro(); break;
      case 'start-new': beginIntro(); break;
      case 'begin-run': beginRunFromIntro(); break;
      case 'resume': navigate('play'); break;
      case 'choose': chooseOption(target.getAttribute('data-opt')); break;
      case 'next': nextStep(); break;
      case 'replay': replay(); break;
      case 'go-stats': navigate('stats'); break;
      case 'go-gallery': navigate('gallery'); break;
      case 'go-home': navigate('title'); break;
      case 'refresh-stats': ensureStats(true); break;
      case 'share': shareResult(); break;
      case 'open-about': openAbout(); break;
      case 'close-about': closeAbout(); break;
      default: break;
    }
  });

  if (aboutDialog) {
    aboutDialog.addEventListener('click', function (e) {
      if (e.target === aboutDialog) closeAbout();
    });
  }

  // 鍵盤：按鈕以 Enter/Space 原生支援；About 對話框 Esc 由原生處理
  // 若在 About 開啟時按 Esc 關閉失敗（舊瀏覽器），點擊關閉按鈕即可。

  /* =========================================================
   * 啟動
   * ========================================================= */
  function boot() {
    run = loadRun();
    var target = parseHash();
    var resolved = resolveScreen(target);
    screen = resolved;
    if (location.hash !== '#/' + resolved) {
      history.replaceState(null, '', '#/' + resolved);
    }
    render();
    // 補送先前失敗的匿名計數（延後一點；若一開場就在統計頁，等統計讀完再補送，避免搶限流額度）
    if (screen !== 'stats' && STATS.pendingCount() > 0) {
      setTimeout(function () { STATS.flushPending(); }, 2500);
    }
  }

  // 提供除錯／測試用入口（不影響一般遊玩）
  window.MCDD = {
    getState: function () { return { screen: screen, run: run, view: view }; },
    replay: replay,
    ensureStats: ensureStats,
    newRun: newRun
  };

  boot();
})();
