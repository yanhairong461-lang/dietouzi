(function () {
  const $ = (id) => document.getElementById(id);

  const BREATH_REQUIRED_SEC = 1.5;
  const TILT_LIMIT_DEG = 45;
  const TILT_HOLD_FAIL_SEC = 0.5;
  const SETTLE_LIN_VEL = 0.055;
  const SETTLE_ANG_VEL = 0.09;
  const TURN_TIME_MS = 15000;
  const BEST_KEY = 'lyj_stack_best_layers';
  const BEST_SCORE_KEY = 'lyj_stack_best_score';
  const BEST_CLASSIC_KEY = 'lyj_stack_best_layers_classic';
  const BEST_SCORE_CLASSIC_KEY = 'lyj_stack_best_score_classic';
  const PLAYER_ID_KEY = 'lyj_stack_player_id';
  const RECORD_META_KEY = 'lyj_stack_record_meta_v1';
  const AVATARS = ['😎', '🦊', '🐱', '🐼', '🦁', '🐸', '🦄', '🦉'];
  const QUICK_CHATS = ['手别抖！', '歪了歪了', '稳如泰山', '快松手～', '要倒啦！', '牛啊！', '别慌！', '拍桌干扰'];

  const PIP_SVG_COORDS = {
    1: [[50, 50]],
    2: [[27, 27], [73, 73]],
    3: [[27, 27], [50, 50], [73, 73]],
    4: [[27, 27], [73, 27], [27, 73], [73, 73]],
    5: [[27, 27], [73, 27], [50, 50], [27, 73], [73, 73]],
    6: [[27, 23], [73, 23], [27, 50], [73, 50], [27, 77], [73, 77]]
  };

  function getOrCreateToken() {
    let token = localStorage.getItem(PLAYER_ID_KEY) || localStorage.getItem('tth_player_token');
    if (!token) {
      token = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : `p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    localStorage.setItem(PLAYER_ID_KEY, token);
    localStorage.setItem('tth_player_token', token);
    return token;
  }

  function getOrCreateName(token) {
    const saved = (localStorage.getItem('lyj_wx_nick') || localStorage.getItem('tth_player_name') || '').trim();
    if (saved) return saved.slice(0, 16);
    const name = `玩家${String(token).slice(-3).toUpperCase()}`;
    localStorage.setItem('tth_player_name', name);
    return name;
  }

  function getOrCreateAvatar() {
    let av = localStorage.getItem('tth_player_avatar');
    if (!av) {
      av = AVATARS[Math.floor(Math.random() * AVATARS.length)];
      localStorage.setItem('tth_player_avatar', av);
    }
    return av;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function dieSvgMarkup(face) {
    const coords = PIP_SVG_COORDS[face] || PIP_SVG_COORDS[1];
    const isOne = face === 1;
    const r = isOne ? 13 : 9.2;
    const fill = isOne ? '#ff4d1c' : '#081b45';
    const pips = coords.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" />`).join('');
    return `
      <svg class="mini-die-svg" viewBox="0 0 100 100" aria-hidden="true">
        <rect x="4" y="4" width="92" height="92" rx="22" fill="#faf2e4" stroke="#e2d5be" stroke-width="4" />
        ${pips}
      </svg>
    `;
  }

  let _toastClearTimer = null;
  function showToast(msg) {
    const host = $('toast-host');
    if (!host || !msg) return;
    if (_toastClearTimer) {
      clearTimeout(_toastClearTimer);
      _toastClearTimer = null;
    }
    const text = String(msg);
    const isDanger = /⛈️|💥|💣|倒塌|碎裂|裂纹|炸|超时|失败|警告|落雷|飞碟|撞偏|跌破|失衡/.test(text);
    const isPositive = !isDanger && /✨|🎉|💚|🏆|神之一手|赏金|突破|达成|稳住|吸雷|击落|连击|救场/.test(text);
    host.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'dice-toast' + (isDanger ? ' toast-danger' : (isPositive ? ' toast-positive' : ''));
    el.textContent = text;
    host.appendChild(el);
    _toastClearTimer = setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => {
        if (el.parentNode) el.remove();
      }, 220);
      _toastClearTimer = null;
    }, 2100);
  }

  function showSpeechBubble(text, senderName = '', senderAvatar = '') {
    const layer = $('speech-bubble-layer');
    if (!layer) return;
    const el = document.createElement('div');
    el.className = 'speech-bubble';
    if (senderName) {
      el.innerHTML = `<span class="sb-name">${escapeHtml(senderAvatar)} ${escapeHtml(senderName)}</span>${escapeHtml(text)}`;
    } else {
      el.textContent = text;
    }
    layer.appendChild(el);
    setTimeout(() => el.remove(), 2450);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    return ok;
  }

  function setProgress(pct) {
    const fill = $('splash-progress-fill');
    if (fill) fill.style.width = `${Math.min(100, Math.max(8, pct))}%`;
  }

  function showError(msg) {
    const el = $('error-banner');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function loadBest(mode = 'wild') {
    const key = mode === 'classic' ? BEST_CLASSIC_KEY : BEST_KEY;
    try {
      return Math.max(0, parseInt(localStorage.getItem(key) || '0', 10) || 0);
    } catch (_) {
      return 0;
    }
  }

  function saveBest(val, mode = state.gameMode) {
    const key = mode === 'classic' ? BEST_CLASSIC_KEY : BEST_KEY;
    try {
      localStorage.setItem(key, String(Math.max(0, val | 0)));
    } catch (_) {}
  }

  function loadBestScore(mode = 'wild') {
    const key = mode === 'classic' ? BEST_SCORE_CLASSIC_KEY : BEST_SCORE_KEY;
    try {
      return Math.max(0, parseInt(localStorage.getItem(key) || '0', 10) || 0);
    } catch (_) {
      return 0;
    }
  }

  function saveBestScore(val, mode = state.gameMode) {
    const key = mode === 'classic' ? BEST_SCORE_CLASSIC_KEY : BEST_SCORE_KEY;
    try {
      localStorage.setItem(key, String(Math.max(0, val | 0)));
    } catch (_) {}
    updateLocalRecordMeta(mode, { bestScore: Math.max(0, val | 0) });
  }

  function loadRecordMeta() {
    const fallback = {
      wild: { bestScore: loadBestScore('wild'), bestLayer: loadBest('wild'), achievedAt: 0 },
      classic: { bestScore: loadBestScore('classic'), bestLayer: loadBest('classic'), achievedAt: 0 }
    };
    try {
      const raw = localStorage.getItem(RECORD_META_KEY);
      if (!raw) return fallback;
      const p = JSON.parse(raw);
      return {
        wild: {
          bestScore: Math.max(fallback.wild.bestScore, Number(p && p.wild && p.wild.bestScore) || 0),
          bestLayer: Math.max(fallback.wild.bestLayer, Number(p && p.wild && p.wild.bestLayer) || 0),
          achievedAt: Number(p && p.wild && p.wild.achievedAt) || 0
        },
        classic: {
          bestScore: Math.max(fallback.classic.bestScore, Number(p && p.classic && p.classic.bestScore) || 0),
          bestLayer: Math.max(fallback.classic.bestLayer, Number(p && p.classic && p.classic.bestLayer) || 0),
          achievedAt: Number(p && p.classic && p.classic.achievedAt) || 0
        }
      };
    } catch (_) {
      return fallback;
    }
  }

  function updateLocalRecordMeta(mode, patch = {}) {
    const m = mode === 'classic' ? 'classic' : 'wild';
    const meta = loadRecordMeta();
    const cur = meta[m];
    const nextScore = patch.bestScore != null ? Math.max(cur.bestScore, patch.bestScore) : cur.bestScore;
    const nextLayer = patch.bestLayer != null ? Math.max(cur.bestLayer, patch.bestLayer) : cur.bestLayer;
    const improved = nextScore > cur.bestScore || nextLayer > cur.bestLayer;
    meta[m] = {
      bestScore: nextScore,
      bestLayer: nextLayer,
      achievedAt: improved ? Date.now() : (cur.achievedAt || Date.now())
    };
    try {
      localStorage.setItem(RECORD_META_KEY, JSON.stringify(meta));
    } catch (_) {}
    return meta[m];
  }

  function toApiLbMode(mode) {
    return mode === 'classic' ? 'classic' : 'chaos';
  }

  function submitLeaderboardRecord(mode = state.gameMode) {
    const m = mode === 'classic' ? 'classic' : 'wild';
    const bestScore = loadBestScore(m);
    const bestLayer = loadBest(m);
    if (bestScore <= 0 && bestLayer <= 0) return Promise.resolve(null);
    const meta = updateLocalRecordMeta(m, { bestScore, bestLayer });
    return fetch('/api/leaderboard/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: state.token,
        name: state.name,
        avatar: state.avatar,
        mode: toApiLbMode(m),
        bestScore: meta.bestScore,
        bestLayer: meta.bestLayer,
        achievedAt: meta.achievedAt || Date.now()
      })
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }

  function syncLeaderboardProfile() {
    return fetch('/api/leaderboard/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerId: state.token,
        name: state.name,
        avatar: state.avatar
      })
    }).catch(() => {});
  }

  // 启动静默自愈同步：若本地有最高纪录但服务端缺失或偏低（如 Render 重启清空文件），自动静默补传
  function syncLeaderboardOnBoot() {
    ['wild', 'classic'].forEach((m) => {
      const localScore = loadBestScore(m);
      const localLayer = loadBest(m);
      if (localScore <= 0 && localLayer <= 0) return;
      const apiMode = toApiLbMode(m);
      fetch(`/api/leaderboard?mode=${apiMode}&playerId=${encodeURIComponent(state.token)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data || !data.ok) return;
          const me = data.me;
          if (!me || me.bestScore < localScore || me.bestLayer < localLayer) {
            submitLeaderboardRecord(m);
          }
        })
        .catch(() => {});
    });
  }

  let _lbActiveTab = 'chaos';
  function openLeaderboardModal(initialMode) {
    _lbActiveTab = toApiLbMode(initialMode || state.gameMode);
    const modal = $('leaderboard-modal');
    if (modal) modal.classList.remove('hidden');
    renderLeaderboardTab(_lbActiveTab);
  }

  function renderLeaderboardTab(apiMode) {
    _lbActiveTab = apiMode === 'classic' ? 'classic' : 'chaos';
    const bChaos = $('btn-lb-chaos');
    const bClassic = $('btn-lb-classic');
    if (bChaos) {
      bChaos.classList.toggle('is-active', _lbActiveTab === 'chaos');
      bChaos.setAttribute('aria-selected', _lbActiveTab === 'chaos' ? 'true' : 'false');
    }
    if (bClassic) {
      bClassic.classList.toggle('is-active', _lbActiveTab === 'classic');
      bClassic.setAttribute('aria-selected', _lbActiveTab === 'classic' ? 'true' : 'false');
    }

    const listEl = $('lb-list');
    if (listEl) listEl.innerHTML = '<div class="lb-empty">正在加载榜单…</div>';

    const localMode = _lbActiveTab === 'classic' ? 'classic' : 'wild';
    const localScore = loadBestScore(localMode);
    const localLayer = loadBest(localMode);
    updateMyLbBar(null, localScore, localLayer);

    fetch(`/api/leaderboard?mode=${_lbActiveTab}&playerId=${encodeURIComponent(state.token)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data || !data.ok || !listEl) return;
        const rows = Array.isArray(data.list) ? data.list : [];
        if (rows.length === 0) {
          listEl.innerHTML = '<div class="lb-empty">暂无上榜纪录，快去叠一局抢占榜首吧！</div>';
        } else {
          listEl.innerHTML = rows.map((item) => {
            const isMe = item.playerId === state.token;
            const rankCls = item.rank <= 3 ? ` r-${item.rank}` : '';
            return `
              <div class="lb-row${isMe ? ' is-me' : ''}">
                <span class="lb-rank${rankCls}">${item.rank}</span>
                <span class="lb-av">${escapeHtml(item.avatar || '🎲')}</span>
                <div class="lb-name-wrap">
                  <span class="lb-name">${escapeHtml(item.name)}${isMe ? '（我）' : ''}</span>
                  <span class="lb-layer-sub">最高 ${item.bestLayer} 层</span>
                </div>
                <span class="lb-score">${formatScore(item.bestScore)}</span>
              </div>
            `;
          }).join('');
        }
        updateMyLbBar(data.me, localScore, localLayer);
        if ((localScore > 0 || localLayer > 0) && (!data.me || data.me.bestScore < localScore || data.me.bestLayer < localLayer)) {
          submitLeaderboardRecord(localMode).then((sub) => {
            if (sub && sub.ok && sub.me) updateMyLbBar(sub.me, localScore, localLayer);
          });
        }
      })
      .catch(() => {
        if (listEl) listEl.innerHTML = '<div class="lb-empty">榜单加载失败，请稍后重试</div>';
      });
  }

  function updateMyLbBar(meEntry, localScore, localLayer) {
    const rankEl = $('lb-me-rank');
    const avEl = $('lb-me-av');
    const nameEl = $('lb-me-name');
    const subEl = $('lb-me-sub');
    const scoreEl = $('lb-me-score');
    const bestS = Math.max(localScore || 0, (meEntry && meEntry.bestScore) || 0);
    const bestL = Math.max(localLayer || 0, (meEntry && meEntry.bestLayer) || 0);
    if (rankEl) rankEl.textContent = meEntry && meEntry.rank ? `第 ${meEntry.rank} 名` : '未上榜';
    if (avEl) avEl.textContent = state.avatar || '😎';
    if (nameEl) nameEl.textContent = state.name || '我';
    if (subEl) subEl.textContent = `我的最高纪录 · ${bestL} 层`;
    if (scoreEl) scoreEl.textContent = formatScore(bestS);
  }

  function syncModeBestRecords() {
    state.bestLayers = loadBest(state.gameMode);
    state.bestScore = loadBestScore(state.gameMode);
    state.sessionBestBaseline = state.bestLayers;
    state.sessionBestScoreBaseline = state.bestScore;
    state.lastBestLineVal = -1;
    updateScoreComboUI();
  }

  function formatScore(n) {
    return Math.max(0, Math.round(Number(n) || 0)).toLocaleString('en-US');
  }

  function getRankForScore(score) {
    const s = Math.max(0, Number(score) || 0);
    if (s >= 3500) return { label: '👑 危楼之神', cls: 'rank-4' };
    if (s >= 2200) return { label: '🍎 牛顿克星', cls: 'rank-3' };
    if (s >= 1200) return { label: '🏗️ 结构大师', cls: 'rank-2' };
    if (s >= 500) return { label: '🧱 搬砖学徒', cls: 'rank-1' };
    return { label: '🌱 手抖萌新', cls: 'rank-0' };
  }

  function startGoldConfetti() {
    const canvas = $('victory-fx-canvas');
    if (!canvas) return () => {};
    const ctx = canvas.getContext('2d');
    const w = canvas.width = window.innerWidth;
    const h = canvas.height = window.innerHeight;
    const colors = ['#f2dca6', '#e6be68', '#fff4d2', '#eb643d'];
    const parts = Array.from({ length: 48 }, () => ({
      x: Math.random() * w,
      y: -20 - Math.random() * h * 0.4,
      vx: (Math.random() - 0.5) * 2.2,
      vy: 1.8 + Math.random() * 2.8,
      size: 4 + Math.random() * 6,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.16,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));
    let active = true;
    const tick = () => {
      if (!active) return;
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.y > h + 20) {
          p.y = -20;
          p.x = Math.random() * w;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.35, p.size, p.size * 0.7);
        ctx.restore();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return () => {
      active = false;
      ctx.clearRect(0, 0, w, h);
    };
  }

  const myToken = getOrCreateToken();
  const initialRoomCode = (new URLSearchParams(window.location.search).get('room') || '').trim().toUpperCase();

  const state = {
    token: myToken,
    name: getOrCreateName(myToken),
    avatar: getOrCreateAvatar(),
    mode: 'solo', // 'solo' | 'online'
    phase: 'LOADING', // LOADING | WAITING_ROOM | AIMING | DROPPING | BREATH_CHECK | COLLAPSING | GAMEOVER
    isAuthority: true, // 单机恒为 true；联机仅当前操作玩家为 true
    stackedValues: [],
    bestLayers: loadBest(),
    sessionBestBaseline: loadBest(),
    score: 0,
    displayScore: 0,
    bestScore: loadBestScore(),
    sessionBestScoreBaseline: loadBestScore(),
    brokenScoreRecord: false,
    perfectCombo: 0,
    maxCombo: 0,
    scorePopTimer: null,
    recordCelebrated: false,
    roundPeakTilt: 0,
    roundAligned: false,
    lastBestLineVal: -1,
    recordBannerTimer: null,
    stopRecordConfetti: null,
    brokenRecord: false,
    currentDropEntry: null,
    prevDieTopY: 0,
    dropElapsed: 0,
    breathElapsed: 0,
    breathTotalElapsed: 0,
    lastBreathPulse: 0,
    collapseElapsed: 0,
    failReason: '',
    hintUsed: false,
    stopConfetti: null,
    // 联机状态
    socket: null,
    socketAuthed: false,
    roomCodeFromUrl: initialRoomCode,
    currentRoom: null,
    match: null,
    copyAfterCreate: false,
    serverTimeOffsetMs: 0,
    turnDeadlineLocal: 0,
    lastUrgentSec: -1,
    lastAimEmitTs: 0,
    lastPhysEmitTs: 0,
    currentHoverSpec: null,
    pendingResult: null,
    interactHandlers: new Set(),
    isOverview: false,
    gameMode: 'wild',
    currentDieConfig: null,
    wildHistory: [],
    bonusScore: 0,
    lastBombBeepAt: 0,
    lastZeroGLayer: -99,
    bulletTime: null,
    lastBulletTimeLayer: -99,
    pendingSuperBounceBonus: false,
    devilModalOpen: false,
    devilContract: null, // { active, done, total }
    lastDevilContractLayer: 0,
    ufoCooldown: 18,
    ufoEvent: null, // { phase: 'warn'|'fly'|'crash', elapsed, fromLeft, x, y, z, dirX, dirZ, vy, hit }
    lightningCooldown: 24,
    lightningEvent: null, // { phase: 'charge'|'survive_check', elapsed }
    lastAltStage: 0,
    pendingWildWind: null,
    pendingForceHeavyIron: false,
    windDelayTimer: null,
    tableSlapLeft: 1,
    slapSurviveTimer: null,
    motionBound: false,
    motionPermRequested: false,
    lastShakeTs: 0,
    prevAccG: null,
    isPausedBackground: false,
    tableSpinTurnsLeft: 0,
    lastTableSpinLayer: -99,
    microGravityNotified: false,
    lastFeverActive: false
  };

  let scene3d = null;
  let physics = null;
  let voiceCtrl = null;
  let lastFrameTs = performance.now();
  let rafId = null;

  function syncAppHeight() {
    const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
    if (scene3d) scene3d.resize();
  }

  function launchSideConfetti(durationMs = 2500) {
    if (state.stopRecordConfetti) {
      state.stopRecordConfetti();
      state.stopRecordConfetti = null;
    }
    const canvas = $('record-fx-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width = window.innerWidth;
    const h = canvas.height = window.innerHeight;
    const colors = ['#f7d778', '#ffe9a8', '#ff6b6b', '#4ade80', '#60a5fa', '#f472b6'];
    const parts = [];
    const total = 46;
    for (let i = 0; i < total; i++) {
      const fromLeft = i % 2 === 0;
      const angle = fromLeft
        ? (-0.35 - Math.random() * 0.85)
        : (-Math.PI + 0.35 + Math.random() * 0.85);
      const speed = 7 + Math.random() * 7.5;
      parts.push({
        x: fromLeft ? -6 : w + 6,
        y: h * (0.48 + Math.random() * 0.24),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2.5,
        w: 5 + Math.random() * 6,
        h: 3 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.26,
        color: colors[Math.floor(Math.random() * colors.length)]
      });
    }
    let active = true;
    const t0 = performance.now();
    const stop = () => {
      active = false;
      ctx.clearRect(0, 0, w, h);
    };
    state.stopRecordConfetti = stop;

    const tick = (now) => {
      if (!active) return;
      const elapsed = now - t0;
      if (elapsed >= durationMs) {
        stop();
        if (state.stopRecordConfetti === stop) state.stopRecordConfetti = null;
        return;
      }
      ctx.clearRect(0, 0, w, h);
      const fade = elapsed > durationMs * 0.72
        ? Math.max(0, 1 - (elapsed - durationMs * 0.72) / (durationMs * 0.28))
        : 1;
      ctx.globalAlpha = fade;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.vx *= 0.985;
        p.vy = p.vy * 0.985 + 0.24;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function showRecordBanner() {
    const el = $('record-banner');
    if (!el) return;
    if (state.recordBannerTimer) {
      clearTimeout(state.recordBannerTimer);
      state.recordBannerTimer = null;
    }
    el.classList.add('hidden');
    void el.offsetWidth;
    el.classList.remove('hidden');
    state.recordBannerTimer = setTimeout(() => {
      state.recordBannerTimer = null;
      el.classList.add('hidden');
    }, 2050);
  }

  function spawnPraiseFloat(label, tier = 'normal') {
    const layer = $('praise-float-layer');
    if (!layer || !label) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    let x = w * 0.62;
    let y = h * 0.36;
    if (scene3d) {
      const anc = scene3d.getTowerRightScreenAnchor();
      if (anc && anc.visible) {
        x = Math.min(w - 72, Math.max(72, anc.x + 16));
        y = Math.min(h - 190, Math.max(118, anc.y - 46));
      }
    }
    const el = document.createElement('div');
    el.className = `praise-float tier-${tier}`;
    el.textContent = label;
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    layer.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 1200);
  }

  function triggerRecordCelebration(pos) {
    if (state.recordCelebrated) return;
    state.recordCelebrated = true;
    launchSideConfetti(2500);
    showRecordBanner();
    if (scene3d) {
      scene3d.flashBestLine();
      if (pos) scene3d.spawnRecordRing(pos);
    }
    spawnPraiseFloat('破纪录啦!', 'record');
    window.DiceAudio.speakPraise('new_record', { tier: 'record' });
  }

  function addScore(points, pos = null) {
    const pts = Math.max(0, Math.round(Number(points) || 0));
    if (pts <= 0) return;
    state.score += pts;
    const pill = $('score-hud-pill');
    if (pill) {
      pill.classList.remove('is-pop');
      void pill.offsetWidth;
      pill.classList.add('is-pop');
      if (state.scorePopTimer) clearTimeout(state.scorePopTimer);
      state.scorePopTimer = setTimeout(() => {
        state.scorePopTimer = null;
        pill.classList.remove('is-pop');
      }, 220);
    }
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      state.brokenScoreRecord = true;
      saveBestScore(state.score);
      submitLeaderboardRecord(state.gameMode);
      const bestEl = $('hud-best-score-num');
      if (bestEl) bestEl.textContent = formatScore(state.bestScore);
      if (state.sessionBestScoreBaseline > 0 && !state.recordCelebrated) {
        triggerRecordCelebration(pos);
      }
    }
  }

  function updateScoreComboUI() {
    const bestEl = $('hud-best-score-num');
    if (bestEl) bestEl.textContent = formatScore(state.bestScore);
    const badge = $('combo-badge');
    if (badge) {
      if (state.perfectCombo >= 1 && state.phase !== 'WAITING_ROOM' && state.phase !== 'GAMEOVER') {
        const mult = Math.min(5, state.perfectCombo);
        badge.textContent = `🔥 x${mult} 连击`;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
  }

  function evaluatePerfectPlacement(settledEntry) {
    if (!settledEntry || !settledEntry.body || !physics) return false;
    const p = settledEntry.body.translation();
    const entries = physics.diceEntries;
    let refX = 0;
    let refZ = 0;
    let refSize = window.DiceConfigRegistry ? window.DiceConfigRegistry.DIE_SIZE : 0.96;
    if (entries.length >= 2) {
      const below = entries[entries.length - 2];
      if (below && below.body && below !== settledEntry) {
        const bp = below.body.translation();
        refX = bp.x;
        refZ = bp.z;
        refSize = refSize * (below.scale || 1.0);
      }
    }
    const dist = Math.hypot(p.x - refX, p.z - refZ);
    const threshold = refSize * 0.12;
    if (dist <= threshold) {
      state.perfectCombo += 1;
      if (state.perfectCombo > state.maxCombo) state.maxCombo = state.perfectCombo;
      const mult = Math.min(5, state.perfectCombo);
      const bonus = mult * 50;
      const pos = { x: p.x, y: p.y, z: p.z };
      addScore(bonus, pos);
      if (scene3d) scene3d.spawnPerfectRing(pos, mult);
      window.DiceAudio.perfectComboChime(mult);
      spawnPraiseFloat(`PERFECT! +${bonus} (x${mult})`, 'milestone');
      updateScoreComboUI();
      return true;
    }
    state.perfectCombo = 0;
    updateScoreComboUI();
    return false;
  }

  function celebrateStackLayer(layers, pos, opts = {}) {
    const isFirstRecord = state.sessionBestBaseline > 0 && layers > state.sessionBestBaseline && !state.recordCelebrated;
    if (isFirstRecord) {
      triggerRecordCelebration(pos);
      return;
    }

    if (state.recordCelebrated && scene3d && pos) {
      scene3d.spawnRecordSparkles(pos);
    }

    // 里程碑（5 层超棒的 / 10 层越来越高 / 15 层及以上叠塔大神）
    if (layers >= 5 && layers % 5 === 0) {
      const item = layers === 5
        ? { key: 'awesome', label: '超棒的!' }
        : (layers === 10 ? { key: 'amazing', label: '越来越高!' } : { key: 'legend', label: '叠塔大神!' });
      spawnPraiseFloat(item.label, 'milestone');
      window.DiceAudio.speakPraise(item.key, { tier: 'milestone' });
      return;
    }

    // 惊险救回（本回合塔身剧烈晃动 >= 16° 但最终没倒 -> +100 赏金）
    if (opts.peakTilt >= 16) {
      addScore(100, pos);
      spawnPraiseFloat('险中求稳 +100!', 'close');
      window.DiceAudio.speakPraise('so_close', { tier: 'close' });
      return;
    }

    // 精准对齐或连续稳叠节奏播报（隔颗/精准触发，不啰嗦）
    if (layers >= 2 && (opts.aligned || layers % 2 === 1)) {
      const pool = [
        { key: 'nice', label: '好稳哦!' },
        { key: 'great', label: '太厉害啦!' },
        { key: 'smooth', label: '手太稳了!' }
      ];
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (!opts.perfectTriggered) {
        spawnPraiseFloat(pick.label, 'normal');
      }
      window.DiceAudio.speakPraise(pick.key, { tier: 'normal' });
      return;
    }

    if (!opts.perfectTriggered) {
      window.DiceAudio.revealChime();
    }
  }

  function updateTowerOverlayTags() {
    if (!scene3d) return;
    const isOnline = state.mode === 'online' && state.currentRoom;
    const layers = state.stackedValues.length;
    const layerTag = $('tower-layer-tag');
    if (layerTag) {
      const showLayer = layers > 0 && state.phase !== 'WAITING_ROOM' && state.phase !== 'LOADING';
      if (!showLayer) {
        layerTag.classList.add('hidden');
      } else {
        const anc = scene3d.getTowerRightScreenAnchor();
        if (anc && anc.visible) {
          const w = window.innerWidth;
          const h = window.innerHeight;
          const lx = Math.min(w - 64, Math.max(12, anc.x + 8));
          const ly = Math.min(h - 148, Math.max(98, anc.y));
          layerTag.textContent = `第 ${layers} 层`;
          layerTag.classList.toggle('is-record', !!state.recordCelebrated);
          layerTag.style.transform = `translate3d(${Math.round(lx)}px, ${Math.round(ly)}px, 0) translateY(-50%)`;
          layerTag.classList.remove('hidden');
        } else {
          layerTag.classList.add('hidden');
        }
      }
    }

    const bestShow = isOnline
      ? Math.max(state.sessionBestBaseline || 0, (state.currentRoom && state.currentRoom.bestLayers) || 0)
      : Math.max(state.sessionBestBaseline || 0, state.bestLayers || 0);
    // 3D BEST 线固定在本局起始的历史纪录高度（破纪录前清晰可见目标线，破纪录时闪烁）
    const lineBest = state.sessionBestBaseline > 0 ? state.sessionBestBaseline : bestShow;
    if (lineBest !== state.lastBestLineVal) {
      state.lastBestLineVal = lineBest;
      scene3d.setBestLineHeight(lineBest);
    }

    const bestTag = $('best-line-tag');
    if (bestTag) {
      if (lineBest <= 0 || state.phase === 'WAITING_ROOM' || state.phase === 'LOADING') {
        bestTag.classList.add('hidden');
      } else {
        const bAnc = scene3d.getBestLineRightScreenAnchor();
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (bAnc && bAnc.visible && bAnc.y > 96 && bAnc.y < h - 148) {
          const bx = Math.min(w - 10, Math.max(82, bAnc.x));
          bestTag.textContent = `BEST ${lineBest}层`;
          bestTag.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(bAnc.y)}px, 0) translate(-100%, -50%)`;
          bestTag.classList.remove('hidden');
        } else {
          bestTag.classList.add('hidden');
        }
      }
    }

    // 定时拆弹骰顶部 5s 倒计时浮标 + 节奏加快的“滴滴”声与红灯快闪
    const bombTag = $('bomb-countdown-tag');
    if (bombTag && physics) {
      const bomb = physics.getActiveBomb();
      const showBomb = bomb && (state.phase === 'AIMING' || state.phase === 'DROPPING' || state.phase === 'BREATH_CHECK');
      if (!showBomb) {
        bombTag.classList.add('hidden');
      } else {
        const rem = Math.max(0, bomb.bombRemain);
        scene3d.setBombVisualState(bomb.id, 'armed', rem);
        const now = performance.now();
        const beepInterval = rem <= 1.5 ? 200 : (rem <= 3.0 ? 380 : 650);
        if (now - state.lastBombBeepAt >= beepInterval) {
          state.lastBombBeepAt = now;
          window.DiceAudio.bombBeep(rem <= 2.0);
        }
        const bPos = scene3d.getDieTopScreenAnchor(bomb.id);
        if (bPos && bPos.visible) {
          const w = window.innerWidth;
          const h = window.innerHeight;
          const bx = Math.min(w - 46, Math.max(46, bPos.x));
          const by = Math.min(h - 160, Math.max(96, bPos.y));
          bombTag.textContent = `💣 ${rem.toFixed(1)}s`;
          bombTag.classList.toggle('is-urgent', rem <= 2.0);
          bombTag.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(by)}px, 0) translate(-50%, -100%)`;
          bombTag.classList.remove('hidden');
        } else {
          bombTag.classList.add('hidden');
        }
      }
    }

    // 平滑滚动增长总分数字
    if (state.displayScore !== state.score) {
      const diff = state.score - state.displayScore;
      const step = diff > 0 ? Math.max(5, Math.ceil(diff * 0.22)) : Math.min(-5, Math.floor(diff * 0.22));
      if (Math.abs(diff) <= Math.abs(step)) state.displayScore = state.score;
      else state.displayScore += step;
      const scoreEl = $('hud-score-num');
      if (scoreEl) scoreEl.textContent = formatScore(state.displayScore);
    }

    // 高空失重顶部倒计时霓虹提示条
    const zgPill = $('zerog-pill');
    if (zgPill && physics) {
      const zg = physics.zeroG;
      if (!zg || state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER') {
        zgPill.classList.add('hidden');
        zgPill.classList.remove('is-recover');
      } else if (zg.phase === 'warning') {
        zgPill.textContent = '🌌 即将进入高空失重！';
        zgPill.classList.remove('hidden', 'is-recover');
      } else if (zg.phase === 'active') {
        const rem = Math.max(0, zg.activeDur - zg.phaseElapsed);
        if (rem <= 0.8) {
          zgPill.textContent = `⚠️ 重力即将恢复！${rem.toFixed(1)}s`;
          zgPill.classList.add('is-recover');
        } else {
          zgPill.textContent = `🌌 高空失重中 · ${rem.toFixed(1)}s`;
          zgPill.classList.remove('is-recover');
        }
        zgPill.classList.remove('hidden');
      } else {
        zgPill.classList.add('hidden');
        zgPill.classList.remove('is-recover');
      }
    }
  }

  function isOverlayOpen() {
    return !$('room-sheet').classList.contains('hidden') ||
      !$('menu-drawer').classList.contains('hidden') ||
      !$('gameover-modal').classList.contains('hidden') ||
      !$('poster-modal').classList.contains('hidden') ||
      !$('quick-chat-popover').classList.contains('hidden') ||
      !$('devil-contract-modal').classList.contains('hidden') ||
      ($('leaderboard-modal') && !$('leaderboard-modal').classList.contains('hidden'));
  }

  function updateAltitudeStage(layers) {
    if (scene3d) scene3d.setAltitudeLayers(layers);
    const stage = layers >= 22 ? 3 : (layers >= 14 ? 2 : (layers >= 7 ? 1 : 0));
    if (stage > state.lastAltStage) {
      state.lastAltStage = stage;
      if (stage === 1) {
        showToast('🏙️ 穿透屋顶 · 鸟瞰都市');
      } else if (stage === 2) {
        showToast('☁️ 冲上云霄 · 云海晚霞');
        window.DiceAudio.windSound(1400);
      } else if (stage === 3) {
        showToast('🌌 冲出大气层 · 步入太空');
        window.DiceAudio.spaceRumbleSound();
      }
    }
  }

  function updateDevilPillUI() {
    const pill = $('devil-pill');
    if (!pill) return;
    if (state.devilContract && state.devilContract.active && state.phase !== 'GAMEOVER' && state.phase !== 'WAITING_ROOM') {
      pill.textContent = `😈 契约中 ${state.devilContract.done}/${state.devilContract.total}`;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  }

  function openDevilContractModal(layers) {
    state.lastDevilContractLayer = layers;
    state.devilModalOpen = true;
    const numEl = $('devil-layer-num');
    if (numEl) numEl.textContent = String(layers);
    const modal = $('devil-contract-modal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeDevilContractModal(accepted) {
    state.devilModalOpen = false;
    const modal = $('devil-contract-modal');
    if (modal) modal.classList.add('hidden');
    if (accepted) {
      state.devilContract = { active: true, done: 0, total: 3 };
      showToast('🔥 恶魔契约已签！接下来 3 颗必出高难骰，全稳奖励 +1000 分！');
      updateDevilPillUI();
    } else {
      showToast('🛡️ 选择稳健继续');
    }
    if (state.mode === 'solo' && state.phase !== 'COLLAPSING' && state.phase !== 'GAMEOVER') {
      prepareSoloAim();
    }
  }

  function triggerSaveFlash() {
    const el = $('save-flash-overlay');
    if (!el) return;
    el.classList.add('hidden');
    void el.offsetWidth;
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 680);
  }

  function cancelBulletTime() {
    state.bulletTime = null;
    const vig = $('bullet-time-vignette');
    if (vig) vig.classList.add('hidden');
    const bp = $('bullet-time-pill');
    if (bp) bp.classList.add('hidden');
  }

  function clearLightningEvent() {
    state.lightningEvent = null;
    if (scene3d) {
      scene3d.setStormDarkVisual(false);
      scene3d.setLightningLockRing(false);
    }
  }

  function updateLightningEvent(dt) {
    if (state.gameMode !== 'wild' || !state.isAuthority || state.devilModalOpen) {
      if (state.lightningEvent) clearLightningEvent();
      return;
    }
    if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER' || state.phase === 'WAITING_ROOM') {
      if (state.lightningEvent) clearLightningEvent();
      return;
    }
    const layers = state.stackedValues.length;
    if (layers < 12) return;

    // 严禁与失重、子弹时间同时触发
    if (!state.lightningEvent) {
      if ((physics && physics.zeroG) || state.bulletTime) return;
      state.lightningCooldown -= dt;
      if (state.lightningCooldown <= 0) {
        state.lightningCooldown = 20 + Math.random() * 10;
        state.lightningEvent = { phase: 'charge', elapsed: 0 };
        if (scene3d) scene3d.setStormDarkVisual(true);
        window.DiceAudio.thunderChargeSound();
        showToast('⛈️ 3秒后落雷！放金属骰避雷！');
      }
      return;
    }

    const ev = state.lightningEvent;
    ev.elapsed += dt;

    // 找到当前塔顶最高骰子
    let topEntry = null;
    let maxY = -1;
    if (physics && physics.diceEntries.length > 0) {
      for (let i = 0; i < physics.diceEntries.length; i++) {
        const e = physics.diceEntries[i];
        const y = e.body.translation().y + (e.half || 0.48);
        if (y > maxY) { maxY = y; topEntry = e; }
      }
    }
    const topPos = topEntry
      ? { x: topEntry.body.translation().x, y: maxY, z: topEntry.body.translation().z }
      : { x: 0, y: 1, z: 0 };

    if (ev.phase === 'charge') {
      if (scene3d) scene3d.setLightningLockRing(true, topPos);
      if (ev.elapsed >= 3.0) {
        const topId = topEntry && topEntry.config ? topEntry.config.id : 'normal';
        const isMetal = topId === 'heavy_iron' || topId === 'magnet' || topId === 'gyro';
        if (scene3d) {
          scene3d.triggerLightningStrike(topPos, isMetal);
          scene3d.setStormDarkVisual(false);
        }
        window.DiceAudio.thunderStrikeSound(isMetal);
        if (isMetal) {
          clearLightningEvent();
          triggerSaveFlash();
          addScore(500, topPos);
          spawnPraiseFloat('渡劫成功 +500!', 'record');
          window.DiceAudio.victoryChord();
          showToast('⚡ 金属骰完美吸雷！渡劫成功 +500 分！');
          updateHudUI();
        } else {
          if (physics) physics.applyLightningJolt();
          ev.phase = 'survive_check';
          ev.elapsed = 0;
        }
      }
    } else if (ev.phase === 'survive_check') {
      if (ev.elapsed >= 1.5) {
        clearLightningEvent();
        addScore(150, topPos);
        spawnPraiseFloat('扛住天雷 +150!', 'milestone');
        showToast('⚡ 扛住天雷！赏金 +150 分！');
        updateHudUI();
      }
    }
  }

  /* ====== 「拍桌玄学救塔（摇一摇）」每局 1 次 · 第 3 层解锁 ====== */
  function clearSlapSurviveTimer() {
    if (state.slapSurviveTimer) {
      clearTimeout(state.slapSurviveTimer);
      state.slapSurviveTimer = null;
    }
  }

  function updateTableSlapUI() {
    const btn = $('btn-table-slap');
    const badge = $('slap-badge');
    if (!btn) return;
    const hide = state.phase === 'WAITING_ROOM' || state.phase === 'GAMEOVER';
    btn.classList.toggle('hidden', hide);
    const used = state.tableSlapLeft <= 0;
    const unlocked = state.stackedValues.length >= 3 && state.isAuthority && !state.isOverview;
    btn.classList.toggle('is-used', used);
    btn.classList.toggle('is-locked', !used && !unlocked);
    if (badge) badge.textContent = String(Math.max(0, state.tableSlapLeft));
  }

  function triggerMysticTableSlap(source = 'button') {
    if (state.devilModalOpen || state.isOverview) return;
    if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER' || state.phase === 'WAITING_ROOM') return;
    if (!state.isAuthority) {
      if (source === 'button') showToast('仅当前回合玩家可拍桌救塔');
      return;
    }
    if (state.tableSlapLeft <= 0) {
      if (source === 'button') showToast('本局「玄学拍桌」次数已用完');
      return;
    }
    if (state.stackedValues.length < 3 || !physics || physics.diceEntries.length < 3) {
      if (source === 'button') showToast('叠满 3 层后解锁「玄学拍桌」');
      return;
    }

    state.tableSlapLeft = 0;
    updateTableSlapUI();

    physics.applyMysticTableSlap();
    if (scene3d) scene3d.triggerCameraShake(0.14);
    window.DiceAudio.tableSlapSound();
    if (navigator.vibrate) {
      try { navigator.vibrate(60); } catch (_) {}
    }
    showToast('🖐️ 玄学拍桌！');

    clearSlapSurviveTimer();
    const layersAtSlap = state.stackedValues.length;
    state.slapSurviveTimer = setTimeout(() => {
      state.slapSurviveTimer = null;
      if (
        state.phase !== 'COLLAPSING' &&
        state.phase !== 'GAMEOVER' &&
        state.phase !== 'WAITING_ROOM' &&
        state.stackedValues.length >= layersAtSlap
      ) {
        showToast('✨ 拍稳了！神之一手！');
        spawnPraiseFloat('神之一手!', 'milestone');
        window.DiceAudio.revealChime();
      }
    }, 2000);
  }

  function bindDeviceMotion() {
    if (state.motionBound || typeof window.DeviceMotionEvent === 'undefined') return;
    state.motionBound = true;
    window.addEventListener('devicemotion', (e) => {
      if (state.tableSlapLeft <= 0 || state.stackedValues.length < 3) return;
      if (!state.isAuthority || state.isOverview || state.devilModalOpen) return;
      if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER' || state.phase === 'WAITING_ROOM') return;

      const now = performance.now();
      if (now - state.lastShakeTs < 1200) return;

      let mag = 0;
      const acc = e.acceleration;
      if (acc && (acc.x != null || acc.y != null || acc.z != null)) {
        mag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0);
        if (mag > 21.5) {
          state.lastShakeTs = now;
          triggerMysticTableSlap('shake');
        }
        return;
      }

      const accG = e.accelerationIncludingGravity;
      if (accG && (accG.x != null || accG.y != null || accG.z != null)) {
        const cur = { x: accG.x || 0, y: accG.y || 0, z: accG.z || 0 };
        if (state.prevAccG) {
          const d = Math.hypot(cur.x - state.prevAccG.x, cur.y - state.prevAccG.y, cur.z - state.prevAccG.z);
          if (d > 22.5) {
            state.lastShakeTs = now;
            state.prevAccG = cur;
            triggerMysticTableSlap('shake');
            return;
          }
        }
        state.prevAccG = cur;
      }
    }, { passive: true });
  }

  function requestMotionPermissionSilently() {
    if (state.motionPermRequested) return;
    state.motionPermRequested = true;
    if (typeof window.DeviceMotionEvent === 'undefined') return;
    if (typeof window.DeviceMotionEvent.requestPermission === 'function') {
      try {
        window.DeviceMotionEvent.requestPermission()
          .then((res) => {
            if (res === 'granted') bindDeviceMotion();
          })
          .catch(() => {});
      } catch (_) {}
    } else {
      bindDeviceMotion();
    }
  }

  function clearUfoEvent() {
    state.ufoEvent = null;
    const arrow = $('ufo-warn-arrow');
    if (arrow) arrow.classList.add('hidden');
    if (scene3d) scene3d.setUfoTransform(false);
  }

  function updateUfoEvent(dt) {
    if (state.gameMode !== 'wild' || !state.isAuthority || state.devilModalOpen) {
      if (state.ufoEvent) clearUfoEvent();
      return;
    }
    if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER' || state.phase === 'WAITING_ROOM') {
      if (state.ufoEvent) clearUfoEvent();
      return;
    }
    const layers = state.stackedValues.length;
    if (layers < 12) return;

    if (!state.ufoEvent) {
      state.ufoCooldown -= dt;
      if (state.ufoCooldown <= 0) {
        state.ufoCooldown = 15 + Math.random() * 10;
        const fromLeft = Math.random() < 0.5;
        const yaw = scene3d ? scene3d.orbitYaw : 0.32;
        const rightX = Math.cos(yaw);
        const rightZ = -Math.sin(yaw);
        const sign = fromLeft ? 1 : -1;
        const topY = physics ? physics.getTowerTopY() : 11.5;
        const tc = physics ? physics.getTowerCenterXZ() : { x: 0, z: 0 };
        state.ufoEvent = {
          phase: 'warn',
          elapsed: 0,
          fromLeft,
          anchorX: tc.x,
          anchorZ: tc.z,
          y: topY + 0.48,
          dirX: rightX * sign,
          dirZ: rightZ * sign,
          travel: -4.2,
          speed: 2.45,
          x: tc.x - rightX * sign * 4.2,
          z: tc.z - rightZ * sign * 4.2,
          vy: 0,
          hit: false
        };
        const arrow = $('ufo-warn-arrow');
        if (arrow) {
          arrow.textContent = fromLeft ? '▶ 🛸 飞碟来袭！' : '🛸 飞碟来袭！ ◀';
          arrow.classList.toggle('from-left', fromLeft);
          arrow.classList.toggle('from-right', !fromLeft);
          arrow.classList.remove('hidden');
        }
        window.DiceAudio.ufoAlertSound();
      }
      return;
    }

    const u = state.ufoEvent;
    u.elapsed += dt;
    if (u.phase === 'warn') {
      if (u.elapsed >= 1.5) {
        u.phase = 'fly';
        u.elapsed = 0;
        const arrow = $('ufo-warn-arrow');
        if (arrow) arrow.classList.add('hidden');
      }
      return;
    }

    if (u.phase === 'fly') {
      u.travel += u.speed * dt;
      u.x = u.anchorX + u.dirX * u.travel;
      u.z = u.anchorZ + u.dirZ * u.travel;
      const bobY = u.y + Math.sin(u.elapsed * 7.5) * 0.06;
      if (scene3d) scene3d.setUfoTransform(true, { x: u.x, y: bobY, z: u.z }, 0);

      if (!u.hit && state.currentDropEntry && state.currentDropEntry.body && (state.phase === 'DROPPING' || state.phase === 'BREATH_CHECK')) {
        const dp = state.currentDropEntry.body.translation();
        const dxz = Math.hypot(dp.x - u.x, dp.z - u.z);
        const dy = Math.abs(dp.y - bobY);
        if (dxz < 0.88 && dy < 0.56) {
          u.hit = true;
          const isIron = state.currentDropEntry.config && state.currentDropEntry.config.id === 'heavy_iron';
          if (isIron) {
            u.phase = 'crash';
            u.elapsed = 0;
            u.vy = -1.8;
            if (scene3d) scene3d.triggerUfoCrashFx({ x: u.x, y: bobY, z: u.z });
            window.DiceAudio.bombExplodeSound();
            window.DiceAudio.victoryChord();
            addScore(400, { x: u.x, y: bobY, z: u.z });
            spawnPraiseFloat('击落UFO +400!', 'record');
            showToast('🛸💥 重铁击落飞碟！赏金 +400 分！');
            updateHudUI();
          } else {
            const b = state.currentDropEntry.body;
            const m = b.mass();
            b.wakeUp();
            b.applyImpulse({ x: u.dirX * 1.45 * m, y: 0.32 * m, z: u.dirZ * 1.45 * m }, true);
            b.applyTorqueImpulse({ x: (Math.random() - 0.5) * 0.4, y: 0.3, z: (Math.random() - 0.5) * 0.4 }, true);
            window.DiceAudio.electricZapSound();
            showToast('🛸 哎呀！骰子被飞碟撞偏了！');
          }
        }
      }

      if (u.travel > 4.4) {
        clearUfoEvent();
      }
      return;
    }

    if (u.phase === 'crash') {
      u.vy -= 9.5 * dt;
      u.x += u.dirX * 1.4 * dt;
      u.z += u.dirZ * 1.4 * dt;
      u.y += u.vy * dt;
      if (scene3d) scene3d.setUfoTransform(true, { x: u.x, y: u.y, z: u.z }, u.elapsed * 9.0);
      if (u.elapsed >= 0.85 || u.y < -1.0) {
        clearUfoEvent();
      }
    }
  }

  function maybeTriggerBulletTime() {
    if (state.gameMode !== 'wild' || !state.isAuthority || state.bulletTime || state.devilModalOpen) return;
    if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER' || state.phase === 'WAITING_ROOM') return;
    if (!physics || physics.zeroG) return;
    const layers = state.stackedValues.length;
    if (layers < 4 || (layers - state.lastBulletTimeLayer) < 6) return;

    const entries = physics.diceEntries;
    let dangerTilt = 0;
    for (let i = 1; i < entries.length; i++) {
      const e = entries[i];
      if (!e.hasCollided) continue;
      const tilt = physics.getTiltAngleDeg(e);
      if (tilt > dangerTilt) dangerTilt = tilt;
    }
    if (dangerTilt >= 20 && dangerTilt < 43) {
      state.lastBulletTimeLayer = layers;
      state.bulletTime = {
        phase: 'slow',
        elapsed: 0,
        slowDur: 1.5,
        recoverDur: 0.3,
        saveDur: 2.0,
        timeScale: 0.25,
        lastBeatAt: 0
      };
      const vig = $('bullet-time-vignette');
      if (vig) vig.classList.remove('hidden');
      const bp = $('bullet-time-pill');
      if (bp) bp.classList.remove('hidden');
      window.DiceAudio.heartbeatSound();
    }
  }

  function updateBulletTime(realDt) {
    const bt = state.bulletTime;
    if (!bt) return 1.0;
    if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER') {
      cancelBulletTime();
      return 1.0;
    }
    bt.elapsed += realDt;
    if (bt.phase === 'slow') {
      const now = performance.now();
      if (now - bt.lastBeatAt >= 520) {
        bt.lastBeatAt = now;
        window.DiceAudio.heartbeatSound();
      }
      bt.timeScale += (0.25 - bt.timeScale) * Math.min(1, realDt * 14);
      if (bt.elapsed >= bt.slowDur) {
        bt.phase = 'recover';
        bt.elapsed = 0;
        const vig = $('bullet-time-vignette');
        if (vig) vig.classList.add('hidden');
        const bp = $('bullet-time-pill');
        if (bp) bp.classList.add('hidden');
      }
      return bt.timeScale;
    }
    if (bt.phase === 'recover') {
      const k = Math.min(1, bt.elapsed / bt.recoverDur);
      bt.timeScale = 0.25 + 0.75 * k;
      if (k >= 1) {
        bt.phase = 'save_check';
        bt.elapsed = 0;
        bt.timeScale = 1.0;
      }
      return bt.timeScale;
    }
    if (bt.phase === 'save_check') {
      if (bt.elapsed >= bt.saveDur) {
        cancelBulletTime();
        triggerSaveFlash();
        addScore(500);
        spawnPraiseFloat('神级救场 +500!', 'record');
        window.DiceAudio.victoryChord();
        window.DiceAudio.playVoice('legend');
        showToast('⚡ 神级救场！极限配重稳住危楼 +500 分！');
        updateHudUI();
      }
      return 1.0;
    }
    return 1.0;
  }

  const MATERIAL_BRIEF = {
    normal: '普通骰-标准手感',
    ice: '冰块骰-慢滑可找平',
    heavy_iron: '重铁骰-超重压重心',
    jelly: '果冻骰-Q弹轻回弹',
    glue: '胶水骰-高摩救场',
    sponge: '海绵骰-超轻吸震救场',
    magnet: '磁吸骰-近距微磁',
    spring: '弹簧骰-落地轻弹一次',
    chameleon: '变色预警骰-实时测倾角',
    eccentric: '偏心骰-半铁半木配重心',
    jumbo: '巨无霸-大平台建新基',
    mini: '迷你骰-袖珍双倍高分',
    gyro: '陀螺骰-抗歪稳塔',
    lava: '熔岩骰-稳住2秒石化防滑',
    bomb: '拆弹骰-5秒内快盖住！',
    mystery: '盲盒骰 · 落地揭晓',
    hourglass: '沙漏骰-不压住会缩水',
    motor: '马达骰-抗震2.5秒加分',
    glass: '玻璃骰-怕重砸小心轻放'
  };
  const CULPRIT_TEXT = {
    normal: '被普通骰压塌',
    ice: '被冰块骰滑塌',
    heavy_iron: '被重铁骰压塌',
    jelly: '被果冻骰弹塌',
    glue: '被胶水骰拖塌',
    sponge: '被海绵骰带歪',
    magnet: '被磁吸骰吸塌',
    spring: '被弹簧骰弹塌',
    chameleon: '被变色预警骰压塌',
    eccentric: '被偏心骰压偏',
    jumbo: '被巨无霸压塌',
    mini: '被迷你骰失衡滑塌',
    gyro: '被陀螺骰带塌',
    lava: '被熔岩骰滑塌',
    bomb: '拆弹超时炸毁骰塔',
    mystery: '被盲盒骰变身带塌',
    hourglass: '被沙漏骰缩水滑塌',
    motor: '被马达骰震塌',
    glass: '脆弱玻璃骰碎裂塌方'
  };

  function updateMaterialPill(cfg) {
    const pill = $('material-pill');
    if (!pill) return;
    if (!cfg || state.phase === 'WAITING_ROOM') {
      pill.className = 'material-pill hidden';
      return;
    }
    const id = cfg.id || 'normal';
    const icon = cfg.icon || '🎲';
    const raw = MATERIAL_BRIEF[id] || (cfg.shortName || cfg.name || '普通骰');
    const text = raw.replace(/\s*-\s*/g, ' · ');
    pill.className = 'material-pill mat-' + id;
    pill.textContent = icon + ' ' + text;
  }

  function updateModeSegUI() {
    const isClassic = state.gameMode === 'classic';
    const bWild = $('btn-mode-wild');
    const bClassic = $('btn-mode-classic');
    if (bWild) {
      bWild.classList.toggle('is-active', !isClassic);
      bWild.setAttribute('aria-selected', isClassic ? 'false' : 'true');
    }
    if (bClassic) {
      bClassic.classList.toggle('is-active', isClassic);
      bClassic.setAttribute('aria-selected', isClassic ? 'true' : 'false');
    }
  }

  function switchGameMode(nextMode) {
    const target = nextMode === 'classic' ? 'classic' : 'wild';
    if (target === state.gameMode) return;
    if (state.mode === 'online' && state.currentRoom && state.socket) {
      if (state.currentRoom.hostToken !== state.token) {
        showToast('仅房主可切换联机模式');
        return;
      }
      state.socket.emit('set_game_mode', { mode: target });
      return;
    }
    state.gameMode = target;
    syncModeBestRecords();
    updateModeSegUI();
    window.DiceAudio.tick();
    resetSoloGame();
    showToast(target === 'classic'
      ? '已切换至「经典模式」· 纯正物理叠高'
      : '已切换至「百变危楼」· 19种特殊骰 + 奇遇事件');
  }

  function scheduleWildWind(windEvent) {
    if (state.windDelayTimer) {
      clearTimeout(state.windDelayTimer);
      state.windDelayTimer = null;
    }
    if (!windEvent || physics.diceEntries.length === 0) return;
    state.windDelayTimer = setTimeout(() => {
      state.windDelayTimer = null;
      if (state.phase !== 'AIMING' || !state.isAuthority || physics.diceEntries.length === 0) return;
      const dir = windEvent.dir || { x: 1, y: 0, z: 0 };
      const str = windEvent.strength || 0.2;
      const dur = windEvent.durationMs || 1500;
      physics.applyWind(dir, str, dur);
      if (scene3d) scene3d.triggerWindEffect(dir, dur);
      window.DiceAudio.windSound(dur);
      showToast('🌬️ 1点彩蛋！侧风来袭');
    }, 450);
  }

  function setOverviewMode(enabled) {
    const next = !!enabled;
    if (state.isOverview === next) return;
    state.isOverview = next;
    if (state.overviewHintTimer) { clearTimeout(state.overviewHintTimer); state.overviewHintTimer = null; }
    state.overviewHintFaded = false;
    if (next) {
      state.overviewHintTimer = setTimeout(() => {
        state.overviewHintTimer = null;
        state.overviewHintFaded = true;
        const h = $('aim-hint-pill');
        if (h && state.isOverview) h.classList.add('is-faded');
      }, 2500);
    }
    if (scene3d) {
      scene3d.setOverviewMode(next, physics ? physics.getTowerTopY() : 0);
    }
    const btn = $('btn-overview-toggle');
    if (btn) {
      btn.classList.toggle('is-active', next);
      btn.setAttribute('aria-pressed', next ? 'true' : 'false');
      btn.title = next ? '返回正常游戏视角 (快捷键 V)' : '全景预览视角 (快捷键 V)';
    }
    updateHudUI();
  }

  /* ====== UI 更新 ====== */
  function updateHudUI() {
    const isOnline = state.mode === 'online' && state.currentRoom;
    const roomPill = $('btn-room-pill');
    if (roomPill) {
      roomPill.classList.toggle('is-online', !!isOnline);
      roomPill.title = isOnline ? `联机房间 #${state.currentRoom.code} (${state.currentRoom.players.length}人)` : '创建或加入多人联机房';
    }

    $('btn-chat-quick').classList.toggle('hidden', !isOnline);
    $('voice-ctrl-wrap').classList.toggle('hidden', !isOnline);
    $('btn-reset').classList.toggle('hidden', isOnline); // 联机用结算弹窗或房主重开

    const bestShow = isOnline ? (state.currentRoom.bestLayers || 0) : state.bestLayers;
    const hudBestEl = $('hud-best-num');
    if (hudBestEl) hudBestEl.textContent = String(bestShow);
    $('drawer-best-val').textContent = `${state.bestLayers} 层`;

    const muted = window.DiceAudio.muted;
    const soundBtn = $('btn-sound-toggle');
    if (soundBtn) {
      soundBtn.textContent = muted ? '🔇' : '🔊';
      soundBtn.classList.toggle('is-muted', muted);
    }
    const drawerSoundVal = $('drawer-sound-val');
    if (drawerSoundVal) {
      drawerSoundVal.textContent = muted ? '关' : '开';
      drawerSoundVal.classList.toggle('is-on', !muted);
    }

    const dropBtn = $('btn-drop');
    if (state.isOverview) {
      dropBtn.disabled = true;
      dropBtn.textContent = '全景预览中';
    } else if (state.phase === 'WAITING_ROOM') {
      const isHost = isOnline && state.currentRoom.hostToken === state.token;
      dropBtn.disabled = !isHost || state.currentRoom.players.length < 2;
      dropBtn.textContent = isHost ? (state.currentRoom.players.length < 2 ? '等待好友加入…' : '开始对局') : '等待房主开局…';
    } else if (state.phase === 'AIMING') {
      if (state.isAuthority) {
        dropBtn.disabled = false;
        dropBtn.textContent = '松手放置';
      } else {
        dropBtn.disabled = true;
        const name = (state.match && state.match.activeName) || '对手';
        dropBtn.textContent = `等待 ${name}`;
      }
    } else if (state.phase === 'DROPPING' || state.phase === 'BREATH_CHECK') {
      dropBtn.disabled = true;
      dropBtn.textContent = '屏息判定中…';
    } else if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER') {
      dropBtn.disabled = true;
      dropBtn.textContent = '已倒塌';
    }

    const hint = $('aim-hint-pill');
    if (hint) {
      if (state.isOverview) {
        hint.textContent = '🔭 全景预览：左键/单指 360° 旋转 · 滚轮/双指缩放';
        hint.classList.toggle('is-faded', !!state.overviewHintFaded);
      } else if (isOnline && state.phase === 'WAITING_ROOM') {
        hint.textContent = '点击左上角房间号或右上 📤 分享邀请好友';
        hint.classList.remove('is-faded');
      } else if (isOnline && !state.isAuthority) {
        hint.textContent = '观战模式：左键/单指自由旋转 3D 视角围观';
        hint.classList.remove('is-faded');
      } else if (!state.hintUsed) {
        hint.textContent = '左键/单指瞄准 · 右键/双指转视角 · 空格松手';
        hint.classList.remove('is-faded');
      } else {
        hint.classList.add('is-faded');
      }
    }

    // 联机回合头像栏
    const turnBar = $('online-turn-bar');
    if (isOnline && state.match && state.phase !== 'WAITING_ROOM') {
      turnBar.classList.remove('hidden');
      const myTurn = state.match.activeToken === state.token;
      turnBar.classList.toggle('is-my-turn', myTurn && state.phase === 'AIMING');
      const seatsStrip = $('online-seats-strip');
      seatsStrip.innerHTML = (state.match.turnOrder || []).map((tk) => {
        const p = state.currentRoom.players.find((x) => x.token === tk) || { name: '?', avatar: '🎲', online: false };
        const cls = ['turn-seat-chip'];
        if (tk === state.match.activeToken) cls.push('is-active');
        if (!p.online) cls.push('is-offline');
        return `<span class="${cls.join(' ')}">${escapeHtml(p.avatar)} ${escapeHtml(p.name)}</span>`;
      }).join('');
      const turnText = $('online-turn-text');
      if (state.phase === 'GAMEOVER' || state.phase === 'COLLAPSING') {
        turnText.textContent = '💥 骰塔倒塌！';
      } else if (myTurn) {
        turnText.textContent = state.phase === 'AIMING' ? '🟢 轮到你放置' : '屏息结算中…';
      } else {
        turnText.textContent = `当前回合：${state.match.activeName} 正在放置…`;
      }
      $('turn-timer-badge').classList.toggle('hidden', state.phase !== 'AIMING');
    } else {
      turnBar.classList.add('hidden');
    }

    const strip = $('dice-result-strip');
    const row = $('mini-dice-row');
    const badge = $('pattern-badge');
    if (strip && row && badge) {
      const placedCount = state.stackedValues.length;
      if (placedCount > 0) {
        strip.classList.remove('is-hidden');
        row.innerHTML = state.stackedValues.map((v) => dieSvgMarkup(v)).join('');
        row.scrollLeft = row.scrollWidth;
        badge.textContent = `${placedCount} 层`;
      } else {
        strip.classList.add('is-hidden');
        row.innerHTML = '';
      }
    }

    updateScoreComboUI();
    updateDevilPillUI();
    updateTableSlapUI();
    updateModeSegUI();

    const diagTremor = $('diag-tremor');
    if (scene3d && diagTremor) {
      diagTremor.textContent = scene3d.getCurrentTremorAmplitude().toFixed(3);
    }
    const cfg = state.currentDieConfig || window.DiceConfigRegistry.getDiceConfig();
    const diagType = $('diag-dice-type');
    if (diagType) diagType.textContent = cfg.name;
    updateMaterialPill(cfg);
  }

  function updateTurnTimerUI() {
    if (state.devilModalOpen || state.isPausedBackground || document.hidden) return;
    if (state.mode !== 'online' || state.phase !== 'AIMING' || !state.turnDeadlineLocal) return;
    const remainMs = Math.max(0, state.turnDeadlineLocal - Date.now());
    const sec = Math.ceil(remainMs / 1000);
    const badge = $('turn-timer-badge');
    if (badge) {
      badge.textContent = `${sec}s`;
      badge.classList.toggle('is-urgent', sec <= 5);
    }
    if (state.isAuthority) {
      if (sec <= 5 && sec > 0 && sec !== state.lastUrgentSec) {
        state.lastUrgentSec = sec;
        window.DiceAudio.tick();
      }
      if (remainMs <= 0) {
        releaseCurrentDie(true);
      }
    }
  }

  function setBreathUI(visible, progress = 0, wobbling = false) {
    const pill = $('breath-pill');
    if (!visible) {
      pill.classList.add('hidden');
      return;
    }
    pill.classList.remove('hidden');
    pill.classList.toggle('is-wobble', wobbling);
    const remain = Math.max(0, BREATH_REQUIRED_SEC - progress * BREATH_REQUIRED_SEC);
    $('breath-label').textContent = wobbling ? '仍在晃动' : '屏息稳住';
    $('breath-timer').textContent = `${remain.toFixed(1)}s`;
    $('breath-fill').style.width = `${Math.min(100, Math.max(0, progress * 100))}%`;
  }

  /* ====== 单机 & 联机通用流程 ====== */
  function prepareSoloAim() {
    const nextLevel = state.stackedValues.length + 1;
    const surfaceY = physics.getTowerTopY();
    const towerCenter = physics.getTowerCenterXZ();
    let cfgId = 'normal';
    if (state.gameMode === 'wild') {
      const last1 = state.wildHistory.length ? state.wildHistory[state.wildHistory.length - 1] : null;
      const forbidIron = last1 === 'bomb' || last1 === 'glass' || last1 === 'mini' || last1 === 'hourglass';
      if (state.devilContract && state.devilContract.active) {
        // 恶魔契约进行中：必出高难骰（冰块/迷你/重铁随机，迷你后避开重铁防无解）
        const devilPool = last1 === 'mini' ? ['ice', 'mini'] : ['ice', 'mini', 'heavy_iron'];
        cfgId = devilPool[Math.floor(Math.random() * devilPool.length)];
        state.pendingForceHeavyIron = false;
      } else if (state.pendingForceHeavyIron && !forbidIron) {
        cfgId = 'heavy_iron';
        state.pendingForceHeavyIron = false;
      } else {
        state.pendingForceHeavyIron = false;
        cfgId = window.DiceConfigRegistry.pickWildDiceType(state.wildHistory, nextLevel);
      }
      state.wildHistory.push(cfgId);
    } else {
      state.pendingForceHeavyIron = false;
      state.pendingWildWind = null;
    }
    const cfg = window.DiceConfigRegistry.getDiceConfig(cfgId);
    state.currentDieConfig = cfg;

    const offR = nextLevel === 1 ? 0 : Math.min(0.16, 0.05 + (nextLevel - 2) * 0.014);
    const offA = Math.random() * Math.PI * 2;
    state.prevDieTopY = surfaceY;
    state.currentHoverSpec = null;
    state.isAuthority = true;
    scene3d.prepareHoverDie({
      config: cfg,
      level: nextLevel,
      surfaceY,
      startX: towerCenter.x + Math.cos(offA) * offR,
      startZ: towerCenter.z + Math.sin(offA) * offR,
      anchorX: towerCenter.x,
      anchorZ: towerCenter.z,
      isRemote: false
    });
    scene3d.setTowerFocusHeight(surfaceY);
    state.phase = 'AIMING';
    state.currentDropEntry = null;
    state.dropElapsed = 0;
    state.breathElapsed = 0;
    state.breathTotalElapsed = 0;
    state.lastBreathPulse = 0;
    setBreathUI(false);
    updateHudUI();

    if (state.gameMode === 'wild' && state.pendingWildWind) {
      const we = state.pendingWildWind;
      state.pendingWildWind = null;
      scheduleWildWind(we);
    }
  }

  function applyOnlineMatchTurn(matchPayload, toastText = '') {
    if (!matchPayload) return;
    if (state.stopConfetti) {
      state.stopConfetti();
      state.stopConfetti = null;
    }
    $('gameover-modal').classList.add('hidden');
    state.match = matchPayload;
    state.stackedValues = Array.isArray(matchPayload.stackedValues) ? matchPayload.stackedValues.slice() : [];
    if (state.stackedValues.length === 0) {
      state.sessionBestBaseline = (state.currentRoom && state.currentRoom.bestLayers) || 0;
      state.sessionBestScoreBaseline = state.bestScore;
      state.score = 0;
      state.displayScore = 0;
      state.brokenScoreRecord = false;
      state.perfectCombo = 0;
      state.maxCombo = 0;
      state.lastAltStage = 0;
      if (scene3d) scene3d.setAltitudeLayers(0);
      const scEl = $('hud-score-num');
      if (scEl) scEl.textContent = '0';
      state.recordCelebrated = false;
      state.lastBestLineVal = -1;
      state.tableSlapLeft = 1;
      clearSlapSurviveTimer();
    } else {
      updateAltitudeStage(state.stackedValues.length);
    }
    state.pendingResult = null;
    state.serverTimeOffsetMs = (matchPayload.serverNow || Date.now()) - Date.now();
    state.turnDeadlineLocal = matchPayload.turnDeadline
      ? (matchPayload.turnDeadline - state.serverTimeOffsetMs)
      : (Date.now() + TURN_TIME_MS);
    state.lastUrgentSec = -1;

    // 关键防漂移：先用权威静止快照强制校准本地物理刚体位姿与速度=0，再重建 3D 网格
    physics.loadSettledSnapshot(matchPayload.towerSnapshot || []);
    scene3d.rebuildFromSettledSnapshot(physics.diceEntries);
    state.prevDieTopY = physics.getTowerTopY();

    state.isAuthority = matchPayload.activeToken === state.token;
    state.currentHoverSpec = matchPayload.hoverSpec || null;

    state.gameMode = matchPayload.gameMode === 'classic' ? 'classic' : 'wild';
    const isWildOnline = state.gameMode === 'wild';
    if (physics) {
      const onlineLayers = state.stackedValues.length;
      const microOn = isWildOnline && onlineLayers >= 15;
      physics.setMicroGravity(microOn);
      if (microOn && !state.microGravityNotified) {
        state.microGravityNotified = true;
        showToast('进入微重力太空区 · 轻柔落骰');
      } else if (!microOn) {
        state.microGravityNotified = false;
      }
      const ts = matchPayload.tableSpin;
      const spinActive = !!(isWildOnline && ts && ts.active);
      const wasSpin = physics.tableSpin && physics.tableSpin.active;
      physics.setTableSpin(spinActive, ts && ts.dir ? ts.dir : 1);
      if (spinActive && !wasSpin) {
        showToast('圆桌缓转 · 算好提前量');
      }
    }
    if (matchPayload.turnPhase === 'aiming' && matchPayload.hoverSpec) {
      const hs = matchPayload.hoverSpec;
      const cfg = window.DiceConfigRegistry.getDiceConfig(hs.configId || 'normal');
      state.currentDieConfig = cfg;
      const tc = physics.getTowerCenterXZ();
      scene3d.prepareHoverDie({
        config: cfg,
        face: hs.face,
        yaw: hs.yaw,
        level: hs.level || state.stackedValues.length + 1,
        surfaceY: state.prevDieTopY,
        startX: hs.startX || 0,
        startZ: hs.startZ || 0,
        anchorX: tc.x,
        anchorZ: tc.z,
        isRemote: !state.isAuthority
      });
      scene3d.setTowerFocusHeight(state.prevDieTopY);
      state.phase = 'AIMING';
      if (state.gameMode === 'wild' && matchPayload.windEvent) {
        if (state.isAuthority) {
          scheduleWildWind(matchPayload.windEvent);
        } else {
          const wDir = matchPayload.windEvent.dir || { x: 1, y: 0, z: 0 };
          const wDur = matchPayload.windEvent.durationMs || 1500;
          if (scene3d) scene3d.triggerWindEffect(wDir, wDur);
          window.DiceAudio.windSound(wDur);
          showToast('🌬️ 1点彩蛋！侧风来袭');
        }
      }
    } else if (matchPayload.turnPhase === 'simulating') {
      state.phase = 'BREATH_CHECK';
    } else if (matchPayload.turnPhase === 'collapsed' && matchPayload.lastResult) {
      openOnlineGameOverModal(matchPayload.lastResult);
    }

    state.currentDropEntry = null;
    state.dropElapsed = 0;
    state.breathElapsed = 0;
    state.breathTotalElapsed = 0;
    state.lastBreathPulse = 0;
    setBreathUI(false);
    updateHudUI();
    if (toastText) showToast(toastText);
  }

  function releaseCurrentDie(forceTimeout = false) {
    if (state.isOverview && !forceTimeout) return;
    if (state.isOverview && forceTimeout) {
      setOverviewMode(false);
    }
    if (state.phase === 'WAITING_ROOM') {
      if (state.socket && state.currentRoom && state.currentRoom.hostToken === state.token) {
        state.socket.emit('start_game');
      }
      return;
    }
    if (state.phase !== 'AIMING' || !state.isAuthority) return;
    window.DiceAudio.unlock();
    window.DiceAudio.tick();

    state.hintUsed = true;
    const pose = scene3d.hideHoverAndGetReleasePose();
    // 失重期间投放：新骰子以极慢速度向下飘落
    if (physics.zeroG && physics.zeroG.phase === 'active') {
      pose.linearVelocity = {
        x: (pose.linearVelocity ? pose.linearVelocity.x : 0) * 0.35,
        y: -0.55,
        z: (pose.linearVelocity ? pose.linearVelocity.z : 0) * 0.35
      };
    }
    const tcBefore = physics.getTowerCenterXZ();
    state.roundPeakTilt = 0;
    state.roundAligned = physics.diceEntries.length === 0
      ? Math.hypot(pose.position.x, pose.position.z) <= 0.16
      : Math.hypot(pose.position.x - tcBefore.x, pose.position.z - tcBefore.z) <= 0.16;
    const specId = state.currentHoverSpec ? state.currentHoverSpec.id : undefined;
    const entry = physics.spawnDroppedDie({ ...pose, id: specId });
    scene3d.addDynamicDieMesh(entry);

    if (state.mode === 'online' && state.socket && state.match) {
      const p = entry.body.translation();
      const q = entry.body.rotation();
      state.socket.emit('die_released', {
        turnSeq: state.match.turnSeq,
        id: entry.id,
        configId: (entry.config && entry.config.id) || 'normal',
        p: [p.x, p.y, p.z],
        q: [q.x, q.y, q.z, q.w]
      });
    }

    state.currentDropEntry = entry;
    state.dropElapsed = 0;
    state.breathElapsed = 0;
    state.breathTotalElapsed = 0;
    state.lastBreathPulse = 0;
    state.phase = 'DROPPING';
    updateHudUI();
  }

  function pickCulpritId() {
    const cur = state.currentDropEntry;
    if (cur && cur.config) return cur.config.id || 'normal';
    let best = null;
    let bestTilt = -1;
    for (const e of physics.diceEntries) {
      const t = physics.getTiltAngleDeg(e);
      if (t > bestTilt) { bestTilt = t; best = e; }
    }
    return (best && best.config && best.config.id) || 'normal';
  }

  function fillResultCard(modeKey, culpritId) {
    const modeEl = $('sum-mode');
    if (modeEl) modeEl.textContent = modeKey === 'classic' ? '经典模式' : '百变危楼';
    const cEl = $('gameover-culprit');
    if (cEl) cEl.textContent = '翻车元凶：' + (CULPRIT_TEXT[culpritId] || CULPRIT_TEXT.normal);

    const scoreEl = $('sum-score');
    if (scoreEl) scoreEl.textContent = formatScore(state.score);
    const bestScoreEl = $('sum-best-score');
    if (bestScoreEl) bestScoreEl.textContent = formatScore(state.bestScore);
    const comboEl = $('sum-max-combo');
    if (comboEl) comboEl.textContent = `x${state.maxCombo}`;
    const newBadge = $('score-new-badge');
    if (newBadge) newBadge.classList.toggle('hidden', !state.brokenScoreRecord);

    const rank = getRankForScore(state.score);
    const rankEl = $('gameover-rank-badge');
    if (rankEl) {
      rankEl.textContent = rank.label;
      rankEl.className = `rank-badge ${rank.cls}`;
    }
  }

  function triggerCollapse(reason, culpritEntry = null) {
    if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER') return;
    const wasAiming = state.phase === 'AIMING';
    state.culpritId = (culpritEntry && culpritEntry.config && culpritEntry.config.id) || pickCulpritId();
    state.phase = 'COLLAPSING';
    cancelBulletTime();
    clearUfoEvent();
    clearLightningEvent();
    clearSlapSurviveTimer();
    state.devilModalOpen = false;
    state.devilContract = null;
    state.pendingSuperBounceBonus = false;
    const dModal = $('devil-contract-modal');
    if (dModal) dModal.classList.add('hidden');
    if (physics) {
      physics.cancelZeroGravity();
      physics.cancelCrystalFever();
      physics.setTableSpin(false);
    }
    if (scene3d) {
      scene3d.setZeroGVisual(false);
      scene3d.setCrystalFeverVisual(false);
    }
    const feverEl = $('fever-pill');
    if (feverEl) feverEl.classList.add('hidden');
    state.lastFeverActive = false;
    const stageEl = $('stage-wrap');
    if (stageEl) stageEl.classList.remove('is-zerog');
    if (wasAiming && scene3d) scene3d.hideHoverAndGetReleasePose();
    state.failReason = reason || '重心失衡 · 骰塔倒塌';
    state.collapseElapsed = 0;
    setBreathUI(false);
    const timbre = (state.currentDropEntry && state.currentDropEntry.config && state.currentDropEntry.config.audioTimbre)
      || (state.currentDieConfig && state.currentDieConfig.audioTimbre)
      || 'normal';
    window.DiceAudio.collapseSound(timbre);
    if (navigator.vibrate) {
      try { navigator.vibrate([40, 30, 80]); } catch (_) {}
    }

    if (state.mode === 'online' && state.isAuthority && state.socket && state.match) {
      state.socket.emit('tower_collapsed', {
        turnSeq: state.match.turnSeq,
        reason: state.failReason,
        culpritId: state.culpritId
      });
    } else {
      showToast(state.failReason);
    }
    updateHudUI();
  }

  function openSoloGameOverModal() {
    state.phase = 'GAMEOVER';
    const layers = state.stackedValues.length;
    $('gameover-title').textContent = state.brokenRecord ? '新纪录！' : '骰塔倒塌';
    $('gameover-sub').textContent = layers > 0 ? `本次稳住 ${layers} 层` : '第 1 颗尚未站稳';
    $('gameover-reason').textContent = state.failReason;
    $('sum-layers').textContent = String(layers);
    $('sum-best').textContent = String(state.bestLayers);
    fillResultCard(state.gameMode, state.culpritId);

    const listEl = $('gameover-dice-list');
    if (layers > 0) {
      listEl.classList.remove('hidden');
      listEl.innerHTML = state.stackedValues.map((v) => dieSvgMarkup(v)).join('');
    } else {
      listEl.classList.add('hidden');
      listEl.innerHTML = '';
    }
    $('gameover-modal').classList.remove('hidden');
    if (layers > 0 || state.score > 0) {
      submitLeaderboardRecord(state.gameMode);
    }
    if (state.brokenRecord) {
      window.DiceAudio.victoryChord();
      state.stopConfetti = startGoldConfetti();
    } else {
      window.DiceAudio.playVoice('game_over');
    }
  }

  function openOnlineGameOverModal(result) {
    if (!result) return;
    state.phase = 'GAMEOVER';
    const iLost = result.loserToken === state.token;
    const isDuelWin = result.playerCount === 2 && !iLost && result.winnerToken === state.token;

    if (isDuelWin) {
      $('gameover-title').textContent = '你赢了！';
      $('gameover-sub').textContent = `${result.loserAvatar} ${result.loserName} 弄倒了骰塔`;
    } else if (iLost) {
      $('gameover-title').textContent = '你弄倒了骰塔';
      $('gameover-sub').textContent = `本局共稳住 ${result.layers} 层`;
    } else {
      $('gameover-title').textContent = '骰塔倒塌';
      $('gameover-sub').textContent = `${result.loserAvatar} ${result.loserName} 弄倒了骰塔`;
    }

    $('gameover-reason').textContent = result.reason || '重心失衡';
    $('sum-layers').textContent = String(result.layers || 0);
    $('sum-best').textContent = String(result.bestLayers || 0);
    fillResultCard(result.gameMode || state.gameMode, result.culpritId);

    const listEl = $('gameover-dice-list');
    const vals = Array.isArray(result.stackedValues) ? result.stackedValues : [];
    if (vals.length > 0) {
      listEl.classList.remove('hidden');
      listEl.innerHTML = vals.map((v) => dieSvgMarkup(v)).join('');
    } else {
      listEl.classList.add('hidden');
      listEl.innerHTML = '';
    }
    $('gameover-modal').classList.remove('hidden');
    if (isDuelWin) {
      window.DiceAudio.victoryChord();
      state.stopConfetti = startGoldConfetti();
    } else {
      window.DiceAudio.playVoice('game_over');
    }
  }

  function resetSoloGame() {
    if (state.stopConfetti) {
      state.stopConfetti();
      state.stopConfetti = null;
    }
    if (state.windDelayTimer) {
      clearTimeout(state.windDelayTimer);
      state.windDelayTimer = null;
    }
    $('gameover-modal').classList.add('hidden');
    state.stackedValues = [];
    state.wildHistory = [];
    state.bonusScore = 0;
    state.score = 0;
    state.displayScore = 0;
    state.brokenScoreRecord = false;
    state.perfectCombo = 0;
    state.maxCombo = 0;
    const scResetEl = $('hud-score-num');
    if (scResetEl) scResetEl.textContent = '0';
    state.lastZeroGLayer = -99;
    state.lastBulletTimeLayer = -99;
    state.lastDevilContractLayer = 0;
    state.devilModalOpen = false;
    state.devilContract = null;
    state.pendingSuperBounceBonus = false;
    state.ufoCooldown = 15 + Math.random() * 10;
    state.lightningCooldown = 20 + Math.random() * 10;
    state.lastAltStage = 0;
    state.tableSpinTurnsLeft = 0;
    state.lastTableSpinLayer = -99;
    state.microGravityNotified = false;
    state.lastFeverActive = false;
    if (scene3d) {
      scene3d.setAltitudeLayers(0);
      scene3d.setCrystalFeverVisual(false);
      scene3d.setTableSpinAngle(0);
    }
    const feverResetEl = $('fever-pill');
    if (feverResetEl) feverResetEl.classList.add('hidden');
    clearUfoEvent();
    clearLightningEvent();
    clearSlapSurviveTimer();
    cancelBulletTime();
    state.tableSlapLeft = 1;
    const dModalReset = $('devil-contract-modal');
    if (dModalReset) dModalReset.classList.add('hidden');
    if (scene3d) scene3d.setZeroGVisual(false);
    const stageReset = $('stage-wrap');
    if (stageReset) stageReset.classList.remove('is-zerog');
    state.sessionBestBaseline = state.bestLayers;
    state.sessionBestScoreBaseline = state.bestScore;
    state.recordCelebrated = false;
    state.roundPeakTilt = 0;
    state.roundAligned = false;
    state.lastBestLineVal = -1;
    state.brokenRecord = false;
    state.failReason = '';
    state.pendingWildWind = null;
    state.pendingForceHeavyIron = false;
    state.bestLayers = loadBest(state.gameMode);
    state.bestScore = loadBestScore(state.gameMode);
    state.sessionBestBaseline = state.bestLayers;
    state.sessionBestScoreBaseline = state.bestScore;
    physics.reset();
    scene3d.clearDynamicDice();
    window.DiceAudio.tick();
    window.DiceAudio.playVoice('start');
    prepareSoloAim();
  }

  const fxLastTs = new Map();
  function playLandingFx(ev, chosen) {
    if (!chosen || chosen.id === 'normal' || ev.relSpeed < 0.8 || !scene3d) return null;
    // 优先使用刚落下的那颗特殊骰作为特效主体
    let entry = ev.entryA && ev.entryA.config === chosen ? ev.entryA : (ev.entryB && ev.entryB.config === chosen ? ev.entryB : ev.entryA);
    if (!entry || !entry.body) return null;
    const now = performance.now();
    if (now - (fxLastTs.get(entry.id) || 0) < 380) return null;
    fxLastTs.set(entry.id, now);
    const p = entry.body.translation();
    const k = Math.min(2, ev.relSpeed / 1.5);
    scene3d.spawnLandingFx(chosen.id, p, k);
    if (chosen.id === 'jelly') scene3d.triggerSquash(entry.id, k);
    return { id: entry.id, cfgId: chosen.id, pos: [p.x, p.y, p.z] };
  }

  function checkFailureConditions(dt) {
    const entries = physics.diceEntries;
    if (entries.length === 0) return false;

    // 1) 全塔级联巡检：任意非底层骰子触碰桌面、跌出桌面边界(r > 4.95 或 y < -0.25)
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const p = e.body.translation();
      if (e.index > 0 && e.touchedTable) {
        triggerCollapse('骰塔崩落 · 触碰桌面', e);
        return true;
      }
      if (Math.hypot(p.x, p.z) > 4.95 || p.y < -0.25) {
        triggerCollapse('骰塔滑落 · 跌出桌沿', e);
        return true;
      }
    }
    if (physics.didNonBaseTouchTable) {
      triggerCollapse('骰塔崩落 · 触碰桌面');
      return true;
    }

    // 2) 当前下落骰子中心跌破下方真实承接顶面 Y（实时计算所有下方骰子当前顶面，兼容不同尺寸）
    const cur = state.currentDropEntry;
    if (cur && cur.index >= 1) {
      let livePrevTopY = 0;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (e === cur || e.index >= cur.index) continue;
        const topY = e.body.translation().y + (e.half || 0.48);
        if (topY > livePrevTopY) livePrevTopY = topY;
      }
      if (livePrevTopY > 0) {
        state.prevDieTopY = livePrevTopY;
      }
      const cy = cur.body.translation().y;
      if (cy < livePrevTopY - 0.04) {
        triggerCollapse('边缘打滑 · 跌破上层顶面', cur);
        return true;
      }
    }

    // 3) 全塔所有已落骰子真实六面体倾角巡检（> 45° 持续 0.5s 判负并锁定真元凶）
    let maxTilt = 0;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.hasCollided) continue;
      const tilt = physics.getTiltAngleDeg(e);
      if (tilt > maxTilt) maxTilt = tilt;
      if (tilt > TILT_LIMIT_DEG) {
        e.tiltOver45Timer += dt;
        if (e.tiltOver45Timer >= TILT_HOLD_FAIL_SEC) {
          triggerCollapse(`重心失衡 · 倾斜 ${Math.round(tilt)}°`, e);
          return true;
        }
      } else {
        e.tiltOver45Timer = 0;
      }
    }
    const tiltEl = $('diag-tilt');
    if (tiltEl) tiltEl.textContent = `${maxTilt.toFixed(1)}°`;
    if (maxTilt > state.roundPeakTilt) state.roundPeakTilt = maxTilt;
    return false;
  }

  function handleRoundPassed() {
    const entry = state.currentDropEntry;
    const faceVal = window.getTopFaceValue(entry.body);
    entry.lastTopValue = faceVal;

    if (state.mode === 'online' && state.isAuthority && state.socket && state.match) {
      const snapshot = physics.exportSettledSnapshot();
      state.isAuthority = false; // 等待服务端广播 turn_passed 切换下一回合
      state.socket.emit('turn_passed', {
        turnSeq: state.match.turnSeq,
        topFaceValue: faceVal,
        towerSnapshot: snapshot
      });
      setBreathUI(false);
      window.DiceAudio.revealChime();
      return;
    }

    const settledPos = entry && entry.body ? entry.body.translation() : null;
    const settledPosObj = settledPos ? { x: settledPos.x, y: settledPos.y, z: settledPos.z } : null;
    const isMiniBonus = !!(entry.config && entry.config.id === 'mini');
    // 1) 基础层数分 +100
    addScore(100, settledPosObj);
    // 2) 完美对齐连击判定（偏差 <= 12% 骰子边长 -> x1 +50 ... x5 +250）
    const perfectTriggered = evaluatePerfectPlacement(entry);
    // 百变危楼：连续 3 次 Perfect 触发 6 秒「水晶焊死（Fever 狂热时刻）」
    if (state.gameMode === 'wild') {
      if (physics.crystalFever) {
        physics.lockEntryInCrystalFever(entry);
      } else if (perfectTriggered && state.perfectCombo >= 3 && state.perfectCombo % 3 === 0) {
        physics.startCrystalFever(6.0);
        state.lastFeverActive = true;
        if (scene3d) scene3d.setCrystalFeverVisual(true);
        window.DiceAudio.victoryChord();
        showToast('💎 水晶焊死 · 趁现在狂叠 6 秒！');
      }
    }
    // 3) 迷你骰赏金 +200 / 超级弹射稳住赏金 +150
    if (isMiniBonus) {
      addScore(200, settledPosObj);
    }
    if (state.pendingSuperBounceBonus) {
      state.pendingSuperBounceBonus = false;
      addScore(150, settledPosObj);
      spawnPraiseFloat('超级弹射 +150!', 'milestone');
      showToast('🍮🌀 超级弹射稳住！赏金 +150 分！');
    }
    // 4) 恶魔契约进度推进（3 颗高难骰全稳住瞬间豪取 +1000 分！）
    if (state.devilContract && state.devilContract.active) {
      state.devilContract.done += 1;
      if (state.devilContract.done >= state.devilContract.total) {
        state.devilContract = null;
        updateDevilPillUI();
        launchSideConfetti(2500);
        addScore(1000, settledPosObj);
        spawnPraiseFloat('契约达成 +1000!', 'record');
        window.DiceAudio.victoryChord();
        window.DiceAudio.playVoice('legend');
        showToast('😈 恶魔契约达成！豪取 +1000 巨额赏金！');
      } else {
        updateDevilPillUI();
      }
    }
    if (entry.config && entry.config.id === 'glue' && settledPosObj) {
      scene3d.spawnGlueSparkles(settledPosObj);
    }
    state.stackedValues.push(faceVal);
    const layers = state.stackedValues.length;
    updateAltitudeStage(layers);
    // 百变危楼 15 层以上：实装微重力太空区（50% 重力，轻飘细腻操控）
    if (state.gameMode === 'wild' && layers >= 15) {
      physics.setMicroGravity(true);
      if (!state.microGravityNotified) {
        state.microGravityNotified = true;
        showToast('进入微重力太空区 · 轻柔落骰');
      }
    } else {
      physics.setMicroGravity(false);
    }
    // 百变危楼 12 层以上：随机触发「优雅旋转圆桌」（持续 2~3 回合，极缓匀速）
    if (state.gameMode === 'wild') {
      if (state.tableSpinTurnsLeft > 0) {
        state.tableSpinTurnsLeft -= 1;
        if (state.tableSpinTurnsLeft <= 0) {
          physics.setTableSpin(false);
        }
      } else if (layers >= 12 && (layers - state.lastTableSpinLayer) >= 4 && Math.random() < 0.28) {
        state.tableSpinTurnsLeft = Math.random() < 0.5 ? 2 : 3;
        state.lastTableSpinLayer = layers;
        physics.setTableSpin(true, Math.random() < 0.5 ? 1 : -1);
        showToast('圆桌缓转 · 算好提前量');
      }
    } else {
      state.tableSpinTurnsLeft = 0;
      physics.setTableSpin(false);
    }
    // 【百变危楼】单机点数 1/6 彩蛋（经典模式纯正叠高不触发彩蛋）
    if (state.gameMode === 'wild') {
      if (faceVal === 1) {
        const ang = Math.random() * Math.PI * 2;
        state.pendingWildWind = {
          dir: { x: Math.cos(ang), y: 0, z: Math.sin(ang) },
          strength: 0.2,
          durationMs: 1500
        };
        showToast(`✓ 第 ${layers} 层稳住（1点）· 下回合将刮起侧风！`);
      } else if (faceVal === 6) {
        state.pendingForceHeavyIron = true;
        showToast(`✓ 第 ${layers} 层稳住（6点）· 下回合强制重铁骰！`);
      } else if (isMiniBonus) {
        showToast(`💎 迷你骰稳住！额外赏金 +200 分！`);
      } else if (layers > state.bestLayers) {
        showToast(`✨ 突破纪录！已稳住 ${layers} 层`);
      } else {
        showToast(`✓ 第 ${layers} 层稳住 · 朝上 ${faceVal} 点`);
      }
    } else if (layers > state.bestLayers) {
      showToast(`✨ 突破纪录！已稳住 ${layers} 层`);
    } else {
      showToast(`✓ 第 ${layers} 层稳住 · 朝上 ${faceVal} 点`);
    }
    if (layers > state.bestLayers) {
      state.bestLayers = layers;
      state.brokenRecord = true;
      saveBest(layers);
    }
    if (isMiniBonus) {
      spawnPraiseFloat('MINI +200!', 'milestone');
      window.DiceAudio.speakPraise('awesome', { tier: 'milestone' });
    } else {
      celebrateStackLayer(
        layers,
        settledPosObj,
        { peakTilt: state.roundPeakTilt, aligned: state.roundAligned, perfectTriggered }
      );
    }
    // 每叠满 10 层（10、20、30…）仅百变危楼弹出「恶魔契约」高空对赌
    if (
      state.gameMode === 'wild' &&
      layers >= 10 &&
      layers % 10 === 0 &&
      state.lastDevilContractLayer !== layers &&
      !(state.devilContract && state.devilContract.active)
    ) {
      updateHudUI();
      openDevilContractModal(layers);
      return;
    }

    prepareSoloAim();
    // 落稳且下颗待投放骰子已生成完毕：激活定时拆弹倒计时 / 沙漏缩水 / 马达 2.5s 抗震测试
    if (entry && entry.config) {
      if (entry.config.isBomb) {
        physics.armBomb(entry.id);
        state.lastBombBeepAt = 0;
        showToast('💣 定时拆弹启动！5 秒内快把下一颗盖上去！');
      } else if (entry.config.isHourglass) {
        physics.startHourglassShrink(entry.id);
      } else if (entry.config.isMotor) {
        physics.startMotorVibration(entry.id, 2500);
        if (scene3d) scene3d.setMotorActive(entry.id, true);
        window.DiceAudio.motorBuzzSound(2500);
        showToast('⚡ 马达骰启动 2.5s 抗震测试！');
      }
    }
    // 第 8 层起仅百变危楼：高空失重奇遇（22% 概率，间隔 >= 5 层，且场上无倒计时拆弹骰）
    if (
      state.gameMode === 'wild' &&
      layers >= 8 &&
      (layers - state.lastZeroGLayer) >= 5 &&
      !physics.getActiveBomb() &&
      !physics.zeroG &&
      Math.random() < 0.22
    ) {
      state.lastZeroGLayer = layers;
      physics.triggerZeroGravity();
    }
  }

  /* ====== 主循环（单机/权威端物理演算，观战端插值纯渲染） ====== */
  function frameLoop(ts) {
    rafId = null;
    if (state.isPausedBackground || document.hidden) {
      return;
    }
    const rawDt = Math.max(0.001, (ts - lastFrameTs) / 1000);
    const dt = Math.min(rawDt, 0.05);
    lastFrameTs = ts;

    updateTurnTimerUI();

    if (state.devilModalOpen) {
      scene3d.update(dt);
      updateTowerOverlayTags();
      rafId = requestAnimationFrame(frameLoop);
      return;
    }

    maybeTriggerBulletTime();
    const btScale = updateBulletTime(dt);
    const physDt = dt * btScale;

    if (state.isAuthority) {
      if (state.mode === 'online' && state.phase === 'AIMING' && state.socket && state.match) {
        // 18Hz 广播悬空手抖位置给观战端
        if (ts - state.lastAimEmitTs >= 55) {
          state.lastAimEmitTs = ts;
          const pkt = scene3d.getCurrentHoverPacket();
          state.socket.emit('aim_sync', { turnSeq: state.match.turnSeq, ...pkt });
        }
      }

      if (state.phase === 'DROPPING' || state.phase === 'BREATH_CHECK' || state.phase === 'COLLAPSING') {
        const keepAwake = state.phase === 'BREATH_CHECK' || state.phase === 'DROPPING';
        physics.step(physDt, { keepAwake });
        scene3d.syncPhysicsMeshes();

        // 25Hz 广播所有刚体快照给观战端
        if (state.mode === 'online' && state.socket && state.match && ts - state.lastPhysEmitTs >= 40) {
          state.lastPhysEmitTs = ts;
          state.socket.emit('physics_snapshot', {
            turnSeq: state.match.turnSeq,
            bodies: physics.exportLiveBodies(),
            breath: state.phase === 'BREATH_CHECK'
              ? {
                  visible: true,
                  progress: Math.min(1, state.breathElapsed / BREATH_REQUIRED_SEC),
                  wobbling: $('breath-pill').classList.contains('is-wobble')
                }
              : { visible: false }
          });
        }
      }

      if (state.phase === 'DROPPING') {
        state.dropElapsed += physDt;
        if (!checkFailureConditions(physDt)) {
          const cur = state.currentDropEntry;
          const maxDropWait = (physics && physics.microGravityCur > 0.25) ? 2.6 : 1.6;
          if (cur && (cur.hasCollided || state.dropElapsed > maxDropWait)) {
            state.phase = 'BREATH_CHECK';
            state.breathElapsed = 0;
            state.breathTotalElapsed = 0;
            setBreathUI(true, 0, true);
          }
        }
      } else if (state.phase === 'BREATH_CHECK') {
        state.breathTotalElapsed += physDt;
        if (!checkFailureConditions(physDt)) {
          const cur = state.currentDropEntry;
          const stats = physics.getAllMotionStats();
          const microMul = (physics && physics.microGravityCur > 0.25) ? 1.25 : 1.0;
          const linOk = stats.maxLin < SETTLE_LIN_VEL * microMul;
          const angOk = stats.maxAng < SETTLE_ANG_VEL * microMul;
          const contacted = !!(cur && cur.hasCollided);
          const stable = contacted && linOk && angOk && stats.maxTiltDeg < TILT_LIMIT_DEG;
          if (stable) {
            state.breathElapsed += dt;
            if (state.breathElapsed - state.lastBreathPulse >= 0.36) {
              state.lastBreathPulse = state.breathElapsed;
              window.DiceAudio.breathTick(state.breathElapsed / BREATH_REQUIRED_SEC);
            }
          } else {
            // 中途仍在滑行或剧烈摇晃时快速回退倒计时，严禁“边滑边判过关”
            state.breathElapsed = Math.max(0, state.breathElapsed - physDt * 1.8);
            state.lastBreathPulse = Math.min(state.lastBreathPulse, state.breathElapsed);
          }
          setBreathUI(true, Math.min(1, state.breathElapsed / BREATH_REQUIRED_SEC), !stable);

          if (state.breathElapsed >= BREATH_REQUIRED_SEC) {
            handleRoundPassed();
          } else if (state.breathTotalElapsed > 5.0) {
            if (stats.maxTiltDeg >= 25 || !contacted) triggerCollapse('持续摇晃失稳', cur);
            else handleRoundPassed();
          }
        }
      } else if (state.phase === 'COLLAPSING') {
        state.collapseElapsed += dt;
        if (state.collapseElapsed >= 1.15) {
          if (state.mode === 'online' && state.pendingResult) {
            openOnlineGameOverModal(state.pendingResult);
            state.pendingResult = null;
          } else if (state.mode === 'solo') {
            openSoloGameOverModal();
          }
        }
      } else if (state.phase === 'AIMING' && physics.diceEntries.length > 0) {
        // 瞄准期塔身依旧是真实动态物理：持续演算，重心越界会真实倾倒（含全景/拆弹/沙漏/马达/高空失重/子弹时间/高空渡劫）
        const activeSpecial = !!(physics.activeShake || physics.activeWind || physics.activeMotor || physics.getActiveBomb() || physics.zeroG || physics.crystalFever || (physics.tableSpin && physics.tableSpin.active) || state.bulletTime || state.lightningEvent);
        physics.step(physDt, { keepAwake: activeSpecial });
        scene3d.syncPhysicsMeshes();
        const aimStats = physics.getAllMotionStats();
        const aimMoving = activeSpecial || aimStats.maxLin > 0.02 || aimStats.maxAng > 0.05;
        if (aimMoving && state.mode === 'online' && state.socket && state.match && ts - state.lastPhysEmitTs >= 40) {
          state.lastPhysEmitTs = ts;
          state.socket.emit('physics_snapshot', {
            turnSeq: state.match.turnSeq,
            bodies: physics.exportLiveBodies(),
            breath: { visible: false }
          });
        }
        checkFailureConditions(physDt);
      }
    } else if (state.phase === 'COLLAPSING') {
      // 观战端同步等待 1.15s 散落画面演完再弹结算卡片
      state.collapseElapsed += dt;
      if (state.collapseElapsed >= 1.15 && state.pendingResult) {
        openOnlineGameOverModal(state.pendingResult);
        state.pendingResult = null;
      }
    }

    // 同步优雅旋转圆桌视觉角度 & 6s 水晶焊死冰蓝倒计时细条
    if (physics && scene3d) {
      scene3d.setTableSpinAngle(physics.tableSpin ? physics.tableSpin.angle : 0);
      const fvPill = $('fever-pill');
      if (physics.crystalFever && physics.crystalFever.remain > 0) {
        state.lastFeverActive = true;
        if (fvPill) {
          fvPill.classList.remove('hidden');
          const tEl = $('fever-timer');
          const fEl = $('fever-fill');
          if (tEl) tEl.textContent = `${Math.max(0, physics.crystalFever.remain).toFixed(1)}s`;
          if (fEl) fEl.style.width = `${Math.min(100, Math.max(0, (physics.crystalFever.remain / physics.crystalFever.duration) * 100))}%`;
        }
      } else if (state.lastFeverActive) {
        state.lastFeverActive = false;
        scene3d.setCrystalFeverVisual(false);
        if (fvPill) fvPill.classList.add('hidden');
      }
    }
    updateUfoEvent(dt);
    updateLightningEvent(dt);
    scene3d.update(dt);
    updateTowerOverlayTags();
    rafId = requestAnimationFrame(frameLoop);
  }

  /* ====== Socket.IO 多人联机模块（复用【大话骰】协议） ====== */
  function renderVoiceButton(vState) {
    const btn = $('btn-voice-main');
    const ptt = $('btn-voice-ptt');
    const hang = $('btn-voice-hangup');
    if (!btn || !hang) return;
    btn.classList.remove('is-connecting', 'is-active', 'is-muted', 'is-ptt', 'is-recording');
    if (ptt) {
      ptt.classList.toggle('is-recording', !!vState.recording);
      ptt.textContent = vState.recording ? '松开发送' : '按住说话';
    }
    if (vState.mode === 'idle') {
      btn.textContent = '🎙️ 连麦';
      hang.classList.add('hidden');
    } else if (vState.mode === 'acquiring' || vState.mode === 'connecting') {
      btn.textContent = '⏳ 连接中';
      hang.classList.remove('hidden');
    } else if (vState.mode === 'ptt') {
      btn.textContent = '🎙️ 对讲';
      hang.classList.remove('hidden');
    } else if (vState.muted) {
      btn.textContent = '🔇 静音';
      hang.classList.remove('hidden');
    } else {
      btn.textContent = '🟢 语音中';
      btn.classList.add('is-active');
      hang.classList.remove('hidden');
    }
  }

  function ensureVoiceController() {
    if (voiceCtrl) return voiceCtrl;
    if (typeof window.LaiYiJuVoice !== 'function') return null;
    voiceCtrl = new window.LaiYiJuVoice({
      getSocket: () => state.socket,
      getMyToken: () => state.token,
      getMyName: () => state.name,
      getHostToken: () => (state.currentRoom ? state.currentRoom.hostToken : ''),
      onStateChange: renderVoiceButton,
      onSpeakingChange: (info) => {
        const badge = $('voice-wave-badge');
        const nameEl = $('voice-wave-name');
        if (!badge || !nameEl) return;
        const names = [];
        if (info.remoteSpeakers) info.remoteSpeakers.forEach((s) => s.name && names.push(s.name));
        if (info.localSpeaking && info.localName) names.push(info.localName);
        if (state.mode === 'online' && names.length > 0) {
          nameEl.textContent = names.join(' · ');
          badge.classList.remove('hidden');
        } else {
          badge.classList.add('hidden');
        }
      },
      onToast: showToast
    });
    if (state.socket) voiceCtrl.bindSocket(state.socket);
    return voiceCtrl;
  }

  function saveProfile(nameRaw, avatarRaw) {
    const cleanName = String(nameRaw || state.name).trim().slice(0, 16) || state.name;
    const cleanAv = avatarRaw || state.avatar;
    state.name = cleanName;
    state.avatar = cleanAv;
    localStorage.setItem('lyj_wx_nick', cleanName);
    localStorage.setItem('tth_player_name', cleanName);
    localStorage.setItem('tth_player_avatar', cleanAv);
    if ($('input-sheet-nick')) $('input-sheet-nick').value = cleanName;
    if ($('input-drawer-nick')) $('input-drawer-nick').value = cleanName;
    if (state.socket && state.socket.connected) {
      state.socket.emit('update_profile', { name: state.name, avatar: state.avatar });
    }
    syncLeaderboardProfile();
    renderAvatarPicker();
  }

  function renderAvatarPicker() {
    const el = $('sheet-avatar-pick');
    if (!el) return;
    el.innerHTML = AVATARS.map((av) =>
      `<button type="button" class="av-chip ${av === state.avatar ? 'active' : ''}" data-av="${av}">${av}</button>`
    ).join('');
    el.querySelectorAll('.av-chip').forEach((btn) => {
      btn.onclick = () => {
        saveProfile($('input-sheet-nick').value || state.name, btn.dataset.av);
        window.DiceAudio.tick();
      };
    });
  }

  function renderRoomSheet() {
    const isOnline = state.mode === 'online' && state.currentRoom;
    $('room-sheet-solo').classList.toggle('hidden', !!isOnline);
    $('room-sheet-online').classList.toggle('hidden', !isOnline);
    $('offline-socket-tip').classList.toggle('hidden', typeof window.io === 'function');

    if (!isOnline) {
      $('room-sheet-title').textContent = '多人联机 · 轮流叠塔';
      $('input-sheet-nick').value = state.name;
      renderAvatarPicker();
      return;
    }
    const room = state.currentRoom;
    const isHost = room.hostToken === state.token;
    $('room-sheet-title').textContent = `联机房间 #${room.code}`;
    $('sheet-room-code').textContent = `#${room.code}`;
    $('sheet-seat-count').textContent = `牌桌成员（${room.players.length}/${room.maxPlayers || 6}）`;
    $('sheet-seats').innerHTML = room.players.map((p) => {
      const tags = [];
      if (p.token === room.hostToken) tags.push('房主');
      if (!p.online) tags.push('离线');
      if (room.status === 'playing' && state.match && state.match.activeToken === p.token) tags.push('操作中');
      return `<div class="seat-row"><span>${escapeHtml(p.avatar)} ${escapeHtml(p.name)}</span><span class="seat-tag">${tags.join(' · ') || '就绪'}</span></div>`;
    }).join('');

    const waiting = room.status === 'waiting';
    const finished = room.status === 'finished';
    $('btn-sheet-start').classList.toggle('hidden', !(isHost && waiting));
    $('btn-sheet-start').disabled = room.players.length < 2;
    $('btn-sheet-rematch').classList.toggle('hidden', !finished);
    $('sheet-wait-hint').classList.toggle('hidden', !(waiting && !isHost));
  }

  function ensureSocket() {
    if (state.socket) return state.socket;
    if (typeof window.io !== 'function') {
      showToast('联机服务未连接，请通过 start_dice_stack.bat 启动');
      return null;
    }
    const socket = window.io({ reconnection: true, reconnectionDelay: 1000 });
    state.socket = socket;
    const vc = ensureVoiceController();
    if (vc) vc.bindSocket(socket);

    socket.on('connect', () => {
      socket.emit('auth', { token: state.token, name: state.name, avatar: state.avatar });
    });

    socket.on('auth_ok', () => {
      state.socketAuthed = true;
      if (state.roomCodeFromUrl && !state.currentRoom) {
        const code = state.roomCodeFromUrl;
        state.roomCodeFromUrl = '';
        socket.emit('join_room', { code });
      }
    });

    socket.on('room_joined', (data) => {
      state.mode = 'online';
      state.currentRoom = data.room;
      state.gameMode = data.room.gameMode === 'classic' ? 'classic' : 'wild';
      syncModeBestRecords();
      window.history.replaceState(null, '', `/?room=${data.room.code}`);
      document.title = `来一局 · 叠骰子 #${data.room.code}`;
      if (data.room.status === 'waiting') {
        state.phase = 'WAITING_ROOM';
        state.isAuthority = false;
        state.match = null;
        state.stackedValues = [];
        physics.reset();
        scene3d.clearDynamicDice();
      }
      renderRoomSheet();
      updateHudUI();
      if (state.copyAfterCreate) {
        state.copyAfterCreate = false;
        const url = `${window.location.origin}/?room=${data.room.code}`;
        copyText(`来一局 · 3D 叠骰子（房间 #${data.room.code}）\n${url}`).then((ok) => {
          showToast(ok ? `已建房 #${data.room.code} 并复制邀请链接` : `已创建房间 #${data.room.code}`);
        });
      } else if (data.reconnected) {
        showToast(`⚡ 已重连房间 #${data.room.code}`);
      }
    });

    socket.on('room_updated', (data) => {
      state.currentRoom = data.room;
      if (data.room && data.room.gameMode) {
        state.gameMode = data.room.gameMode === 'classic' ? 'classic' : 'wild';
      }
      renderRoomSheet();
      updateHudUI();
    });

    socket.on('game_mode_changed', (data) => {
      state.gameMode = data && data.gameMode === 'classic' ? 'classic' : 'wild';
      syncModeBestRecords();
      updateModeSegUI();
      showToast(state.gameMode === 'classic' ? '已切换至「经典模式」' : '已切换至「百变危楼」');
    });

    socket.on('match_started', (m) => {
      $('room-sheet').classList.add('hidden');
      applyOnlineMatchTurn(m, `🚀 对局开始！由 ${m.activeName} 先手`);
      window.DiceAudio.playVoice('start');
    });

    socket.on('match_state', (m) => {
      if (state.currentRoom && state.currentRoom.status !== 'waiting') {
        $('room-sheet').classList.add('hidden');
        applyOnlineMatchTurn(m);
      }
    });

    socket.on('aim_sync', (data) => {
      if (state.isAuthority || !state.match || data.turnSeq !== state.match.turnSeq) return;
      scene3d.setRemoteHoverTarget(data.p, data.q, data.surfaceY);
    });

    socket.on('die_released', (data) => {
      if (state.isAuthority || !state.match || data.turnSeq !== state.match.turnSeq) return;
      state.phase = 'BREATH_CHECK';
      scene3d.spawnRemoteReleasedDie(data.id, data.p, data.q, data.configId);
      setBreathUI(false);
      updateHudUI();
    });

    socket.on('physics_snapshot', (data) => {
      if (state.isAuthority || !state.match || data.turnSeq !== state.match.turnSeq) return;
      scene3d.applyRemotePhysicsSnapshot(data.bodies);
      if (data.breath && data.breath.visible) {
        setBreathUI(true, data.breath.progress, data.breath.wobbling);
      } else {
        setBreathUI(false);
      }
    });

    socket.on('collision_sfx', (data) => {
      if (state.isAuthority || !state.match || data.turnSeq !== state.match.turnSeq) return;
      const opts = {
        pitchMul: data.pitchMul || 1,
        gainMul: data.gainMul || 1,
        timbre: data.timbre || 'normal',
        pairKey: data.pairKey
      };
      if (data.type === 'table') window.DiceAudio.tableImpact(data.relSpeed, opts);
      else window.DiceAudio.diceImpact(data.relSpeed, opts);
      if (data.fxCfg && data.fxPos) {
        scene3d.spawnLandingFx(data.fxCfg, { x: data.fxPos[0], y: data.fxPos[1], z: data.fxPos[2] }, Math.min(2, (data.relSpeed || 1) / 1.5));
        if (data.fxCfg === 'jelly') scene3d.triggerSquash(data.fxId, Math.min(2, (data.relSpeed || 1) / 1.5));
      }
    });

    socket.on('turn_timeout_force_drop', (data) => {
      if (!state.match || data.turnSeq !== state.match.turnSeq) return;
      if (state.isAuthority && state.phase === 'AIMING') {
        showToast('⏰ 回合超时，已自动松手！');
        releaseCurrentDie(true);
      }
    });

    socket.on('lava_cooled', (data) => {
      if (state.isAuthority || !state.match || data.turnSeq !== state.match.turnSeq) return;
      const pos = data.pos ? { x: data.pos[0], y: data.pos[1], z: data.pos[2] } : null;
      if (scene3d) scene3d.triggerLavaCooled(data.id, pos);
      window.DiceAudio.lavaCoolSound();
      showToast('🪨 熔岩骰已冷却石化 · 高摩防滑！');
    });

    socket.on('special_die_event', (data) => {
      if (state.isAuthority || !state.match || data.turnSeq !== state.match.turnSeq) return;
      const pos = data.pos ? { x: data.pos[0], y: data.pos[1], z: data.pos[2] } : null;
      if (data.kind === 'bomb_defused') {
        if (scene3d) scene3d.setBombVisualState(data.id, 'defused', 0);
        window.DiceAudio.bombDefuseSound();
        addScore(300, pos);
        spawnPraiseFloat('拆弹成功 +300!', 'milestone');
      } else if (data.kind === 'bomb_exploded') {
        if (scene3d) scene3d.setBombVisualState(data.id, 'exploded', 0);
        window.DiceAudio.bombExplodeSound();
      } else if (data.kind === 'mystery_revealed' && data.newCfgId) {
        const cfg = window.DiceConfigRegistry.getDiceConfig(data.newCfgId);
        if (scene3d) scene3d.transformDieMesh(data.id, cfg);
        window.DiceAudio.mysteryRevealSound();
        showToast(`🎁 盲盒揭晓：${cfg.icon} ${cfg.shortName}！`);
      } else if (data.kind === 'hourglass_shrink') {
        if (scene3d) scene3d.setDieScale(data.id, data.scale);
        window.DiceAudio.sandTickSound();
      } else if (data.kind === 'motor_start') {
        if (scene3d) scene3d.setMotorActive(data.id, true);
        window.DiceAudio.motorBuzzSound(2500);
      } else if (data.kind === 'motor_done') {
        if (scene3d) scene3d.setMotorActive(data.id, false);
        addScore(150, pos);
        spawnPraiseFloat('抗震成功 +150!', 'normal');
      } else if (data.kind === 'glass_cracked') {
        if (scene3d) scene3d.setGlassCracked(data.id);
        window.DiceAudio.glassCrackSound();
      } else if (data.kind === 'glass_shattered') {
        if (scene3d) scene3d.shatterGlassMesh(data.id, pos);
        window.DiceAudio.glassShatterSound();
      } else if (data.kind === 'zerog_warn') {
        window.DiceAudio.zeroGWarningSound();
        showToast('🌌 即将进入高空失重！');
      } else if (data.kind === 'zerog_active') {
        if (scene3d) scene3d.setZeroGVisual(true);
        const stEl = $('stage-wrap');
        if (stEl) stEl.classList.add('is-zerog');
        window.DiceAudio.zeroGAmbientSound(3500);
      } else if (data.kind === 'zerog_recover_soon') {
        window.DiceAudio.zeroGRecoverWarnSound();
      } else if (data.kind === 'zerog_end') {
        if (scene3d) scene3d.setZeroGVisual(false);
        const stEl = $('stage-wrap');
        if (stEl) stEl.classList.remove('is-zerog');
      } else if (data.kind === 'zerog_survived') {
        addScore(300, pos);
        spawnPraiseFloat('失重存活 +300!', 'milestone');
        window.DiceAudio.victoryChord();
        window.DiceAudio.playVoice('awesome');
      } else if (data.kind === 'react_quench_lock') {
        if (scene3d) scene3d.spawnReactionFx('quench_lock', pos);
        window.DiceAudio.lavaCoolSound();
        addScore(250, pos);
        spawnPraiseFloat('淬火锁定 +250!', 'milestone');
      } else if (data.kind === 'react_super_mag') {
        if (scene3d) scene3d.spawnReactionFx('super_mag', pos);
        window.DiceAudio.electricZapSound();
        addScore(250, pos);
        spawnPraiseFloat('超导吸合 +250!', 'milestone');
      } else if (data.kind === 'react_super_bounce') {
        if (scene3d) scene3d.spawnReactionFx('super_bounce', pos);
        window.DiceAudio.superBoingSound();
      }
    });

    socket.on('turn_passed', (data) => {
      const snapArr = Array.isArray(data.towerSnapshot) ? data.towerSnapshot : [];
      const lastDie = snapArr[snapArr.length - 1];
      const lastPos = lastDie && lastDie.p ? { x: lastDie.p[0], y: lastDie.p[1], z: lastDie.p[2] } : null;
      if (lastDie && lastDie.configId === 'glue' && lastPos) {
        scene3d.spawnGlueSparkles(lastPos);
      }
      const newLayers = Array.isArray(data.stackedValues) ? data.stackedValues.length : snapArr.length;
      const tip = data.activeToken === state.token
        ? `✓ ${data.passedByName} 稳住 ${data.lastTopFaceValue} 点 · 轮到你！`
        : `✓ ${data.passedByName} 稳住 ${data.lastTopFaceValue} 点 · 轮到 ${data.activeName}`;
      applyOnlineMatchTurn(data, tip);
      addScore(100, lastPos);
      const topEntry = physics.diceEntries[physics.diceEntries.length - 1];
      const perfectOnline = evaluatePerfectPlacement(topEntry);
      if (lastDie && lastDie.configId === 'mini') {
        addScore(200, lastPos);
        spawnPraiseFloat('MINI +200!', 'milestone');
        window.DiceAudio.speakPraise('awesome', { tier: 'milestone' });
      } else {
        celebrateStackLayer(newLayers, lastPos, { peakTilt: state.roundPeakTilt, aligned: state.roundAligned, perfectTriggered: perfectOnline });
      }
      // 联机权威端：若上一颗刚落稳的是拆弹/沙漏/马达骰，在新回合悬空骰生成后激活机制
      if (state.isAuthority && lastDie) {
        if (lastDie.configId === 'bomb') {
          physics.armBomb(lastDie.id);
          state.lastBombBeepAt = 0;
          showToast('💣 定时拆弹启动！5 秒内快把下一颗盖上去！');
        } else if (lastDie.configId === 'hourglass') {
          physics.startHourglassShrink(lastDie.id);
        } else if (lastDie.configId === 'motor') {
          physics.startMotorVibration(lastDie.id, 2500);
          if (scene3d) scene3d.setMotorActive(lastDie.id, true);
          window.DiceAudio.motorBuzzSound(2500);
          if (state.socket && state.match) {
            state.socket.emit('special_die_event', { turnSeq: state.match.turnSeq, kind: 'motor_start', id: lastDie.id });
          }
        }
        // 联机第 8 层起仅百变危楼：高空失重奇遇（22% 概率，间隔 >= 5 层，无拆弹骰）
        if (
          state.gameMode === 'wild' &&
          newLayers >= 8 &&
          (newLayers - state.lastZeroGLayer) >= 5 &&
          !physics.getActiveBomb() &&
          !physics.zeroG &&
          Math.random() < 0.22
        ) {
          state.lastZeroGLayer = newLayers;
          physics.triggerZeroGravity();
        }
      }
    });

    socket.on('turn_skipped', (data) => {
      applyOnlineMatchTurn(data, `⏭ ${data.skippedName} 已跳过，由 ${data.activeName} 接管`);
    });

    socket.on('tower_collapsed', (res) => {
      if (state.currentRoom) state.currentRoom.bestLayers = res.bestLayers;
      state.pendingResult = res;
      if (state.phase !== 'COLLAPSING') {
        state.phase = 'COLLAPSING';
        state.collapseElapsed = 0;
        setBreathUI(false);
        const timbre = (state.currentDieConfig && state.currentDieConfig.audioTimbre) || 'normal';
        window.DiceAudio.collapseSound(timbre);
      }
      showToast(`💥 ${res.loserName} 弄倒了骰塔！`);
      updateHudUI();
    });

    socket.on('chat_message', (msg) => {
      if (msg && !msg.system) {
        showSpeechBubble(msg.text, msg.senderName, msg.senderAvatar);
      } else if (msg && msg.system) {
        showToast(msg.text);
      }
    });

    // 预留联机互动事件与干扰技能广播钩子
    socket.on('stack_interact', (ev) => {
      if (!ev) return;
      if (ev.type === 'TABLE_SLAP' && state.isAuthority && physics.diceEntries.length > 0) {
        physics.triggerTableShake(ev.data && ev.data.intensity ? ev.data.intensity : 0.85, 420);
        showSpeechBubble('💥 拍了拍桌子！', ev.fromName, ev.fromAvatar);
      } else if (ev.type === 'WIND_GUST' && physics.diceEntries.length > 0) {
        const wDir = ev.data && ev.data.dir ? ev.data.dir : { x: 1, y: 0, z: 0 };
        if (state.isAuthority) {
          physics.applyWind(wDir, 0.22, 1500);
        }
        if (scene3d) scene3d.triggerWindEffect(wDir, 1500);
        window.DiceAudio.windSound(1500);
        showSpeechBubble('🌬️ 吹了一口风！', ev.fromName, ev.fromAvatar);
      }
      state.interactHandlers.forEach((fn) => {
        try { fn(ev); } catch (_) {}
      });
    });

    socket.on('room_left', () => {
      if (voiceCtrl) voiceCtrl.leave(true);
      state.mode = 'solo';
      state.currentRoom = null;
      state.match = null;
      state.pendingResult = null;
      window.history.replaceState({}, '', window.location.pathname);
      document.title = '来一局 · 3D 叠骰子';
      resetSoloGame();
      renderRoomSheet();
    });

    socket.on('error_msg', (data) => showToast(data.message || '操作失败'));
    return socket;
  }

  async function showInvitePoster() {
    if (!window.LaiYiJuPoster || typeof window.LaiYiJuPoster.generate !== 'function') {
      showToast('海报组件加载中');
      return;
    }
    try {
      const code = state.currentRoom ? state.currentRoom.code : '';
      const url = code ? `${window.location.origin}/?room=${code}` : window.location.href;
      const dataUrl = await window.LaiYiJuPoster.generate(url, code);
      $('poster-img').src = dataUrl;
      const shareBtn = $('btn-poster-share');
      if (shareBtn) shareBtn.classList.toggle('hidden', typeof navigator.share !== 'function');
      $('poster-modal').classList.remove('hidden');
    } catch (_) {
      showToast('海报生成失败');
    }
  }

  /* ====== 输入绑定 ====== */
  function bindInputs() {
    const stage = $('stage-wrap');
    let pointerMode = null; // 'aim' | 'orbit'
    let lastX = 0, lastY = 0;
    const activeTouches = new Map();
    let prevPinchDist = 0;

    stage.addEventListener('contextmenu', (e) => e.preventDefault());

    stage.addEventListener('mousedown', (e) => {
      if (isOverlayOpen()) return;
      if (e.button === 2 || (e.button === 0 && e.altKey)) {
        pointerMode = 'orbit';
      } else if (e.button === 0) {
        // 全景模式或观战端/非操作端：左键直接自由旋转 360° 视角围观！
        pointerMode = (!state.isOverview && state.phase === 'AIMING' && state.isAuthority) ? 'aim' : 'orbit';
      } else {
        return;
      }
      lastX = e.clientX;
      lastY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!pointerMode) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (pointerMode === 'orbit') scene3d.orbitByScreenDelta(dx, dy);
      else if (pointerMode === 'aim' && !state.isOverview && state.phase === 'AIMING' && state.isAuthority) {
        scene3d.nudgeAimByScreenDelta(dx, dy);
      }
    });
    window.addEventListener('mouseup', () => { pointerMode = null; });

    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      scene3d.zoomByDelta(e.deltaY);
    }, { passive: false });

    stage.addEventListener('touchstart', (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
      if (activeTouches.size === 2) {
        const pts = Array.from(activeTouches.values());
        prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    }, { passive: true });

    stage.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (activeTouches.size === 1) {
        const t = e.changedTouches[0];
        const prev = activeTouches.get(t.identifier);
        if (prev) {
          if (!state.isOverview && state.phase === 'AIMING' && state.isAuthority) {
            scene3d.nudgeAimByScreenDelta(t.clientX - prev.x, t.clientY - prev.y);
          } else {
            scene3d.orbitByScreenDelta(t.clientX - prev.x, t.clientY - prev.y);
          }
        }
        activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      } else if (activeTouches.size >= 2) {
        const before = Array.from(activeTouches.values());
        const oldMidX = (before[0].x + before[1].x) * 0.5;
        const oldMidY = (before[0].y + before[1].y) * 0.5;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (activeTouches.has(t.identifier)) activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
        }
        const after = Array.from(activeTouches.values());
        const newMidX = (after[0].x + after[1].x) * 0.5;
        const newMidY = (after[0].y + after[1].y) * 0.5;
        scene3d.orbitByScreenDelta(newMidX - oldMidX, newMidY - oldMidY);
        const newDist = Math.hypot(after[1].x - after[0].x, after[1].y - after[0].y);
        if (prevPinchDist > 0) scene3d.zoomByDelta((prevPinchDist - newDist) * 2.2);
        prevPinchDist = newDist;
      }
    }, { passive: false });

    const endTouch = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) activeTouches.delete(e.changedTouches[i].identifier);
      if (activeTouches.size < 2) prevPinchDist = 0;
    };
    stage.addEventListener('touchend', endTouch, { passive: true });
    stage.addEventListener('touchcancel', endTouch, { passive: true });

    // 主按钮与快捷键
    $('btn-drop').addEventListener('click', () => releaseCurrentDie(false));
    const btnModeWild = $('btn-mode-wild');
    const btnModeClassic = $('btn-mode-classic');
    if (btnModeWild) btnModeWild.addEventListener('click', () => switchGameMode('wild'));
    if (btnModeClassic) btnModeClassic.addEventListener('click', () => switchGameMode('classic'));
    const overviewBtn = $('btn-overview-toggle');
    if (overviewBtn) {
      overviewBtn.addEventListener('click', () => {
        window.DiceAudio.tick();
        setOverviewMode(!state.isOverview);
      });
    }
    $('btn-rotate-90').addEventListener('click', () => {
      window.DiceAudio.tick();
      scene3d.rotateCameraBy90();
    });
    const sideRotBtn = $('btn-side-rotate-90');
    if (sideRotBtn) {
      sideRotBtn.addEventListener('click', () => {
        window.DiceAudio.tick();
        scene3d.rotateCameraBy90();
      });
    }
    const sideResetBtn = $('btn-side-reset-cam');
    if (sideResetBtn) {
      sideResetBtn.addEventListener('click', () => {
        window.DiceAudio.tick();
        if (state.isOverview) {
          state.isOverview = false;
          if (state.overviewHintTimer) {
            clearTimeout(state.overviewHintTimer);
            state.overviewHintTimer = null;
          }
          state.overviewHintFaded = false;
          const ovBtn = $('btn-overview-toggle');
          if (ovBtn) {
            ovBtn.classList.remove('is-active');
            ovBtn.setAttribute('aria-pressed', 'false');
            ovBtn.title = '全景预览视角 (快捷键 V)';
          }
          updateHudUI();
        }
        scene3d.resetCameraToDefault(physics ? physics.getTowerTopY() : 0);
      });
    }
    $('btn-reset').addEventListener('click', resetSoloGame);
    const slapBtn = $('btn-table-slap');
    if (slapBtn) {
      slapBtn.addEventListener('click', () => triggerMysticTableSlap('button'));
    }
    // 首次点击/触摸时静默请求 iOS Safari / 微信 devicemotion 权限（不影响按钮备用触发）
    const gesturePerm = () => {
      requestMotionPermissionSilently();
      window.removeEventListener('touchstart', gesturePerm);
      window.removeEventListener('click', gesturePerm);
    };
    window.addEventListener('touchstart', gesturePerm, { passive: true });
    window.addEventListener('click', gesturePerm, { passive: true });
    if (typeof window.DeviceMotionEvent !== 'undefined' && typeof window.DeviceMotionEvent.requestPermission !== 'function') {
      bindDeviceMotion();
    }
    $('btn-gameover-retry').addEventListener('click', () => {
      if (state.mode === 'online' && state.socket) {
        state.socket.emit('rematch');
      } else {
        resetSoloGame();
      }
    });

    const btnDevilAccept = $('btn-devil-accept');
    const btnDevilDecline = $('btn-devil-decline');
    if (btnDevilAccept) btnDevilAccept.addEventListener('click', () => { window.DiceAudio.tick(); closeDevilContractModal(true); });
    if (btnDevilDecline) btnDevilDecline.addEventListener('click', () => { window.DiceAudio.tick(); closeDevilContractModal(false); });

    // 联机房间抽屉 & 全员排行榜弹窗
    const lbOpenBtn = $('btn-leaderboard-open');
    if (lbOpenBtn) {
      lbOpenBtn.addEventListener('click', () => {
        window.DiceAudio.tick();
        openLeaderboardModal(state.gameMode);
      });
    }
    const lbCloseBtn = $('btn-lb-close');
    if (lbCloseBtn) lbCloseBtn.addEventListener('click', () => $('leaderboard-modal').classList.add('hidden'));
    const lbModal = $('leaderboard-modal');
    if (lbModal) {
      lbModal.addEventListener('click', (e) => {
        if (e.target.id === 'leaderboard-modal') lbModal.classList.add('hidden');
      });
    }
    const lbTabChaos = $('btn-lb-chaos');
    const lbTabClassic = $('btn-lb-classic');
    if (lbTabChaos) lbTabChaos.addEventListener('click', () => { window.DiceAudio.tick(); renderLeaderboardTab('chaos'); });
    if (lbTabClassic) lbTabClassic.addEventListener('click', () => { window.DiceAudio.tick(); renderLeaderboardTab('classic'); });

    $('btn-room-pill').addEventListener('click', () => {
      renderRoomSheet();
      $('room-sheet').classList.remove('hidden');
    });
    $('btn-room-sheet-close').addEventListener('click', () => $('room-sheet').classList.add('hidden'));
    $('room-sheet').addEventListener('click', (e) => {
      if (e.target.id === 'room-sheet') $('room-sheet').classList.add('hidden');
    });

    $('btn-create-room').addEventListener('click', () => {
      saveProfile($('input-sheet-nick').value, state.avatar);
      const sock = ensureSocket();
      if (!sock) return;
      state.copyAfterCreate = true;
      const emitCreate = () => sock.emit('create_room', { gameMode: state.gameMode });
      if (state.socketAuthed) emitCreate();
      else sock.once('auth_ok', emitCreate);
    });

    $('btn-join-room').addEventListener('click', () => {
      const code = ($('input-join-code').value || '').trim().toUpperCase();
      if (code.length < 4) {
        showToast('请输入 4 位房号');
        return;
      }
      saveProfile($('input-sheet-nick').value, state.avatar);
      const sock = ensureSocket();
      if (!sock) return;
      const emitJoin = () => sock.emit('join_room', { code });
      if (state.socketAuthed) emitJoin();
      else sock.once('auth_ok', emitJoin);
    });

    $('btn-copy-link').addEventListener('click', () => {
      if (!state.currentRoom) return;
      const url = `${window.location.origin}/?room=${state.currentRoom.code}`;
      copyText(`来一局 · 3D 叠骰子（房间 #${state.currentRoom.code}）\n${url}`).then((ok) => {
        showToast(ok ? '已复制微信邀请链接' : url);
      });
    });
    $('btn-sheet-poster').addEventListener('click', showInvitePoster);
    const posterOpenBtn = $('btn-poster-open');
    if (posterOpenBtn) posterOpenBtn.addEventListener('click', showInvitePoster);
    $('btn-poster-close').addEventListener('click', () => $('poster-modal').classList.add('hidden'));
    $('poster-modal').addEventListener('click', (e) => {
      if (e.target.id === 'poster-modal') $('poster-modal').classList.add('hidden');
    });
    $('btn-poster-copy').addEventListener('click', () => {
      const code = state.currentRoom ? state.currentRoom.code : '';
      const url = code ? `${window.location.origin}/?room=${code}` : window.location.href;
      copyText(url).then((ok) => showToast(ok ? '已复制邀请链接' : url));
    });
    $('btn-poster-share').addEventListener('click', () => {
      const code = state.currentRoom ? state.currentRoom.code : '';
      const url = code ? `${window.location.origin}/?room=${code}` : window.location.href;
      if (navigator.share) {
        navigator.share({ title: '来一局 · 3D 叠骰子', text: '快来和我轮流叠骰塔，倒了就算输！', url }).catch(() => {});
      }
    });

    $('btn-sheet-start').addEventListener('click', () => {
      if (state.socket) state.socket.emit('start_game');
    });
    $('btn-sheet-rematch').addEventListener('click', () => {
      if (state.socket) state.socket.emit('rematch');
      $('room-sheet').classList.add('hidden');
    });
    $('btn-leave-room').addEventListener('click', () => {
      if (state.socket) state.socket.emit('leave_room');
      $('room-sheet').classList.add('hidden');
    });

    // 快捷喊话与表情气泡
    const chatGrid = $('quick-chat-grid');
    chatGrid.innerHTML = QUICK_CHATS.map((t) =>
      `<button class="quick-chip" type="button" data-text="${escapeHtml(t)}">${escapeHtml(t)}</button>`
    ).join('');
    chatGrid.querySelectorAll('.quick-chip').forEach((btn) => {
      btn.onclick = () => {
        const text = btn.dataset.text;
        if (state.mode === 'online' && state.socket) {
          state.socket.emit('chat_send', { text });
        } else {
          showSpeechBubble(text);
        }
        $('quick-chat-popover').classList.add('hidden');
      };
    });
    $('btn-chat-quick').addEventListener('click', () => $('quick-chat-popover').classList.toggle('hidden'));
    const sendChat = () => {
      const v = ($('input-quick-chat').value || '').trim();
      if (!v) return;
      if (state.socket) state.socket.emit('chat_send', { text: v });
      $('input-quick-chat').value = '';
      $('quick-chat-popover').classList.add('hidden');
    };
    $('btn-send-chat').addEventListener('click', sendChat);
    $('input-quick-chat').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });

    // 语音按钮
    const btnVoice = $('btn-voice-main');
    const btnPtt = $('btn-voice-ptt');
    const btnHang = $('btn-voice-hangup');
    if (btnVoice) {
      btnVoice.addEventListener('click', () => {
        const vc = ensureVoiceController();
        if (!vc) return;
        if (vc.mode === 'idle') vc.join();
        else if (vc.mode === 'active' || vc.mode === 'connecting') vc.toggleMute();
      });
    }
    if (btnPtt) {
      btnPtt.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const vc = ensureVoiceController();
        if (vc) vc.startPTT();
      });
      const stopPtt = () => { if (voiceCtrl && voiceCtrl.recording) voiceCtrl.stopPTT(); };
      btnPtt.addEventListener('pointerup', stopPtt);
      btnPtt.addEventListener('pointercancel', stopPtt);
    }
    if (btnHang) btnHang.addEventListener('click', () => voiceCtrl && voiceCtrl.leave(false));

    // 设置抽屉与音效（点击切换女声/静音并弹出简短提示）
    const toggleMute = () => {
      const muted = window.DiceAudio.toggleMute();
      updateHudUI();
      showToast(muted ? '🔇 已静音' : '🔊 女声语音已开启');
    };
    const soundToggleBtn = $('btn-sound-toggle');
    if (soundToggleBtn) soundToggleBtn.addEventListener('click', toggleMute);
    $('btn-drawer-sound').addEventListener('click', toggleMute);

    const drawer = $('menu-drawer');
    $('btn-menu-drawer').addEventListener('click', () => {
      window.DiceAudio.tick();
      $('input-drawer-nick').value = state.name;
      drawer.classList.remove('hidden');
    });
    $('btn-menu-drawer-close').addEventListener('click', () => drawer.classList.add('hidden'));
    drawer.addEventListener('click', (e) => { if (e.target === drawer) drawer.classList.add('hidden'); });
    $('btn-drawer-nick-save').addEventListener('click', () => {
      saveProfile($('input-drawer-nick').value, state.avatar);
      showToast(`已保存昵称：${state.name}`);
    });
    $('btn-drawer-reset-best').addEventListener('click', () => {
      state.bestLayers = 0;
      state.bestScore = 0;
      state.sessionBestBaseline = 0;
      state.sessionBestScoreBaseline = 0;
      saveBest(0);
      saveBestScore(0);
      updateHudUI();
      showToast('已清空本地最高纪录');
    });
    const testShakeBtn = $('btn-test-shake');
    if (testShakeBtn) {
      testShakeBtn.addEventListener('click', () => {
        drawer.classList.add('hidden');
        if (state.mode === 'online' && state.socket) {
          state.socket.emit('stack_interact', { type: 'TABLE_SLAP', data: { intensity: 0.9 } });
        } else if (physics.diceEntries.length > 0) {
          physics.triggerTableShake(1.0, 480);
          showToast('已触发桌面震动');
        }
      });
    }
    const testWindBtn = $('btn-test-wind');
    if (testWindBtn) {
      testWindBtn.addEventListener('click', () => {
        drawer.classList.add('hidden');
        if (state.mode === 'online' && state.socket) {
          state.socket.emit('stack_interact', { type: 'WIND_GUST', data: { dir: { x: 1, y: 0, z: 0.2 } } });
        } else if (physics.diceEntries.length > 0) {
          const wDir = { x: 1, y: 0, z: 0.25 };
          physics.applyWind(wDir, 0.22, 1500);
          if (scene3d) scene3d.triggerWindEffect(wDir, 1500);
          window.DiceAudio.windSound(1500);
          showToast('已触发侧风');
        }
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (state.isOverview) return;
        if (state.phase === 'AIMING' && state.isAuthority) releaseCurrentDie(false);
        else if (state.phase === 'GAMEOVER') {
          if (state.mode === 'online' && state.socket) state.socket.emit('rematch');
          else resetSoloGame();
        }
      } else if (e.key === 'v' || e.key === 'V') {
        window.DiceAudio.tick();
        setOverviewMode(!state.isOverview);
      } else if (e.key === 'r' || e.key === 'R') {
        window.DiceAudio.tick();
        scene3d.rotateCameraBy90();
      }
    });

    window.addEventListener('resize', syncAppHeight);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', syncAppHeight);
  }

  async function boot() {
    try {
      setProgress(15);
      syncAppHeight();
      if (!window.THREE) throw new Error('Three.js 未加载');
      if (!window.RAPIER) throw new Error('Rapier3D 未加载');
      await window.RAPIER.init();
      setProgress(35);

      const emitSpecial = (kind, payload = {}) => {
        if (state.mode === 'online' && state.isAuthority && state.socket && state.match) {
          state.socket.emit('special_die_event', { turnSeq: state.match.turnSeq, kind, ...payload });
        }
      };

      physics = new window.DiceStackPhysics({
        RAPIER: window.RAPIER,
        onBombDefused: (entry) => {
          const bp = entry && entry.body ? entry.body.translation() : null;
          addScore(300, bp ? { x: bp.x, y: bp.y, z: bp.z } : null);
          if (scene3d) scene3d.setBombVisualState(entry.id, 'defused', 0);
          window.DiceAudio.bombDefuseSound();
          spawnPraiseFloat('拆弹成功 +300!', 'milestone');
          window.DiceAudio.speakPraise('awesome', { tier: 'milestone' });
          showToast('💚 拆弹成功！赏金 +300 分！');
          emitSpecial('bomb_defused', { id: entry.id });
          updateHudUI();
        },
        onBombExploded: (entry, pos) => {
          if (scene3d) scene3d.setBombVisualState(entry.id, 'exploded', 0);
          window.DiceAudio.bombExplodeSound();
          emitSpecial('bomb_exploded', { id: entry.id, pos: pos ? [pos.x, pos.y, pos.z] : null });
          state.culpritId = 'bomb';
          triggerCollapse('💣 拆弹超时 · 定时炸弹引爆！');
        },
        onMysteryRevealed: (entry, newCfg) => {
          if (scene3d) scene3d.transformDieMesh(entry.id, newCfg);
          window.DiceAudio.mysteryRevealSound();
          state.currentDieConfig = newCfg;
          updateMaterialPill(newCfg);
          const revealMap = {
            glue: '盲盒揭晓：胶水骰救场！',
            sponge: '盲盒揭晓：海绵骰吸震稳塔！',
            gyro: '盲盒揭晓：陀螺骰抗歪稳塔！',
            ice: '盲盒揭晓：冰块骰来袭！',
            heavy_iron: '盲盒揭晓：重铁骰压阵！',
            jelly: '盲盒揭晓：果冻骰 Q 弹回弹！',
            spring: '盲盒揭晓：弹簧骰轻弹！'
          };
          showToast(revealMap[newCfg.id] || `盲盒揭晓：${newCfg.shortName}！`);
          emitSpecial('mystery_revealed', { id: entry.id, newCfgId: newCfg.id });
        },
        onHourglassShrink: (entry) => {
          if (scene3d) {
            scene3d.setDieScale(entry.id, entry.scale);
            const newTopY = physics.getTowerTopY();
            state.prevDieTopY = newTopY;
            scene3d.refreshHoverSurfaceHeight(newTopY);
            scene3d.setTowerFocusHeight(newTopY);
          }
          window.DiceAudio.sandTickSound();
          emitSpecial('hourglass_shrink', { id: entry.id, scale: entry.scale });
        },
        onHourglassLocked: () => {
          showToast('⏳ 沙漏骰已压住锁定尺寸！');
        },
        onMotorFinished: (entryId) => {
          if (scene3d) scene3d.setMotorActive(entryId, false);
          if (state.phase !== 'COLLAPSING' && state.phase !== 'GAMEOVER') {
            addScore(150);
            spawnPraiseFloat('抗震成功 +150!', 'normal');
            window.DiceAudio.speakPraise('smooth', { tier: 'normal' });
            showToast('⚡ 抗震成功！赏金 +150 分');
            emitSpecial('motor_done', { id: entryId });
            updateHudUI();
          }
        },
        onGlassCracked: (entry) => {
          if (scene3d) scene3d.setGlassCracked(entry.id);
          window.DiceAudio.glassCrackSound();
          showToast('🪟 咔嚓！脆弱玻璃骰出现裂纹，小心别再重压！');
          emitSpecial('glass_cracked', { id: entry.id });
        },
        onGlassShattered: (entry, pos) => {
          if (scene3d) scene3d.shatterGlassMesh(entry.id, pos);
          window.DiceAudio.glassShatterSound();
          showToast('💥 脆弱玻璃骰碎裂塌方！');
          emitSpecial('glass_shattered', { id: entry.id, pos: pos ? [pos.x, pos.y, pos.z] : null });
        },
        onElementReaction: (ev) => {
          if (!ev || state.gameMode !== 'wild') return;
          const pos = ev.pos;
          if (scene3d) scene3d.spawnReactionFx(ev.kind, pos);
          if (ev.kind === 'quench_lock') {
            if (ev.lower && ev.lower.config && ev.lower.config.id === 'lava' && scene3d) scene3d.triggerLavaCooled(ev.lower.id, pos);
            if (ev.upper && ev.upper.config && ev.upper.config.id === 'lava' && scene3d) scene3d.triggerLavaCooled(ev.upper.id, pos);
            window.DiceAudio.lavaCoolSound();
            addScore(250, pos);
            spawnPraiseFloat('淬火锁定 +250!', 'milestone');
            showToast('🌋🧊 元素反应「淬火锁定」！双骰摩擦飙升 +250 分！');
            emitSpecial('react_quench_lock', { pos: pos ? [pos.x, pos.y, pos.z] : null });
          } else if (ev.kind === 'super_mag') {
            window.DiceAudio.electricZapSound();
            addScore(250, pos);
            spawnPraiseFloat('超导吸合 +250!', 'milestone');
            showToast('🧲⚙️ 元素反应「超导吸合」！自动拉正重心 +250 分！');
            emitSpecial('react_super_mag', { pos: pos ? [pos.x, pos.y, pos.z] : null });
          } else if (ev.kind === 'super_bounce') {
            if (scene3d) {
              if (ev.lower) scene3d.triggerSquash(ev.lower.id, 1.5);
              if (ev.upper) scene3d.triggerSquash(ev.upper.id, 1.6);
            }
            window.DiceAudio.superBoingSound();
            state.pendingSuperBounceBonus = true;
            showToast('🍮🌀 元素反应「超级弹射」！稳住即得 +150 分！');
            emitSpecial('react_super_bounce', { pos: pos ? [pos.x, pos.y, pos.z] : null });
          }
          updateHudUI();
        },
        onZeroGPhase: (phase) => {
          const stEl = $('stage-wrap');
          if (phase === 'warning') {
            window.DiceAudio.zeroGWarningSound();
            emitSpecial('zerog_warn');
          } else if (phase === 'active') {
            if (scene3d) scene3d.setZeroGVisual(true);
            if (stEl) stEl.classList.add('is-zerog');
            window.DiceAudio.zeroGAmbientSound(3500);
            emitSpecial('zerog_active');
          } else if (phase === 'recover_soon') {
            window.DiceAudio.zeroGRecoverWarnSound();
            emitSpecial('zerog_recover_soon');
          } else if (phase === 'recovering') {
            if (scene3d) scene3d.setZeroGVisual(false);
            if (stEl) stEl.classList.remove('is-zerog');
            emitSpecial('zerog_end');
          }
        },
        onZeroGSurvived: () => {
          if (state.phase === 'COLLAPSING' || state.phase === 'GAMEOVER') return;
          addScore(300);
          spawnPraiseFloat('失重存活 +300!', 'milestone');
          window.DiceAudio.victoryChord();
          window.DiceAudio.playVoice('awesome');
          showToast('🌌 高空失重存活！赏金 +300 分！');
          emitSpecial('zerog_survived');
          updateHudUI();
        },
        onLavaCooled: (entry) => {
          const p = entry && entry.body ? entry.body.translation() : null;
          if (scene3d) scene3d.triggerLavaCooled(entry.id, p);
          window.DiceAudio.lavaCoolSound();
          showToast('🪨 熔岩骰已冷却石化 · 高摩防滑！');
          if (state.mode === 'online' && state.isAuthority && state.socket && state.match) {
            state.socket.emit('lava_cooled', {
              turnSeq: state.match.turnSeq,
              id: entry.id,
              pos: p ? [p.x, p.y, p.z] : null
            });
          }
        },
        onCollision: (ev) => {
          const cfg = ev.entryA && ev.entryA.config ? ev.entryA.config : null;
          const cfgB = ev.entryB && ev.entryB.config ? ev.entryB.config : null;
          // 优先突出特殊材质音色（如普通骰撞冰块/重铁/果冻时播放特殊材质音色）
          const chosen = (cfg && cfg.id !== 'normal') ? cfg : ((cfgB && cfgB.id !== 'normal') ? cfgB : cfg);
          const opts = {
            pitchMul: chosen ? chosen.audioPitch : 1.0,
            gainMul: chosen ? chosen.audioGain : 1.0,
            timbre: chosen ? (chosen.audioTimbre || 'normal') : 'normal',
            pairKey: ev.pairKey
          };
          if (ev.type === 'table') window.DiceAudio.tableImpact(ev.relSpeed, opts);
          else window.DiceAudio.diceImpact(ev.relSpeed, opts);
          const fx = playLandingFx(ev, chosen);

          // 权威端同步碰撞音效给观战端
          if (state.mode === 'online' && state.isAuthority && state.socket && state.match) {
            state.socket.emit('collision_sfx', {
              turnSeq: state.match.turnSeq,
              type: ev.type,
              relSpeed: ev.relSpeed,
              pitchMul: opts.pitchMul,
              gainMul: opts.gainMul,
              timbre: opts.timbre,
              pairKey: opts.pairKey,
              fxId: fx ? fx.id : 0,
              fxCfg: fx ? fx.cfgId : '',
              fxPos: fx ? fx.pos : null
            });
          }
        }
      });
      physics.init();

      scene3d = new window.StackScene3D(
        $('stack-stage-3d'),
        (p) => setProgress(35 + p * 0.65, p < 60 ? '物理引擎就绪...' : '正在渲染绒布圆桌...'),
        (err) => showError(err.message)
      );

      // 暴露调试及扩展接口
      window.DiceStackGame = {
        scene: scene3d,
        physics,
        config: window.DiceConfigRegistry,
        getTopFaceValue: window.getTopFaceValue,
        triggerTableShake: (i, d) => physics.triggerTableShake(i, d),
        triggerMysticTableSlap: () => triggerMysticTableSlap('api'),
        applyWind: (dir, s, d) => physics.applyWind(dir, s, d),
        triggerZeroGravity: () => physics.triggerZeroGravity(),
        setAltitudePreview: (lv) => updateAltitudeStage(lv),
        reset: resetSoloGame,
        setOverviewMode,
        isOverview: () => state.isOverview,
        multiplayer: {
          sendQuickEmote: (text) => state.socket && state.socket.emit('chat_send', { text }),
          emitInteractSkill: (type, data) => state.socket && state.socket.emit('stack_interact', { type, data }),
          onInteractSkill: (fn) => { if (typeof fn === 'function') state.interactHandlers.add(fn); }
        }
      };

      scene3d.onCreak = (k) => window.DiceAudio.creak(k);
      bindInputs();
      prepareSoloAim();
      syncLeaderboardOnBoot();
      setProgress(100, '准备就绪，祝你好运');

      // 若 URL 带有 ?room=XXXX，自动连接 Socket.IO 并进房
      if (state.roomCodeFromUrl && typeof window.io === 'function') {
        ensureSocket();
      }

      setTimeout(() => {
        const splash = $('splash-screen');
        if (splash) splash.classList.add('is-done');
      }, 220);

      lastFrameTs = performance.now();
      const onAppBg = () => {
        state.isPausedBackground = true;
        if (rafId != null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (window.DiceAudio) window.DiceAudio.enterBackground();
      };
      const onAppFg = () => {
        if (document.hidden) return;
        state.isPausedBackground = false;
        lastFrameTs = performance.now();
        if (window.DiceAudio) window.DiceAudio.enterForeground();
        if (rafId == null) rafId = requestAnimationFrame(frameLoop);
      };
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) onAppBg();
        else onAppFg();
      });
      window.addEventListener('pagehide', onAppBg);
      window.addEventListener('blur', () => {
        if (document.hidden) onAppBg();
      });
      window.addEventListener('pageshow', onAppFg);
      window.addEventListener('focus', onAppFg);
      const onTouchWake = () => {
        if (!document.hidden && (state.isPausedBackground || rafId == null)) onAppFg();
      };
      window.addEventListener('touchstart', onTouchWake, { passive: true, capture: true });
      window.addEventListener('pointerdown', onTouchWake, { passive: true, capture: true });

      rafId = requestAnimationFrame(frameLoop);
    } catch (err) {
      console.error(err);
      showError(`初始化失败：${err && err.message ? err.message : String(err)}`);
    }
  }

  boot();
})();
