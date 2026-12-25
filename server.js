const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const express = require('express');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 3080;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 6;
const TURN_TIME_MS = 15000;
const FORCE_DROP_GRACE_MS = 2500;
const DISCONNECT_SKIP_MS = 5000;
const SIM_WATCHDOG_MS = 12000;
const ROOM_IDLE_EXPIRE_MS = 20 * 60 * 1000;

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm'
};

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 10000,
  pingTimeout: 15000
});

const compressedCache = new Map();

function pickEncoding(req) {
  const ae = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (ae.includes('br')) return 'br';
  if (ae.includes('gzip')) return 'gzip';
  return '';
}

function getCompressed(key, buf, enc) {
  const fullKey = `${key}:${enc}`;
  if (compressedCache.has(fullKey)) return compressedCache.get(fullKey);
  const packed = enc === 'br'
    ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })
    : zlib.gzipSync(buf, { level: 6 });
  if (compressedCache.size > 64) compressedCache.clear();
  compressedCache.set(fullKey, packed);
  return packed;
}

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let urlPath = req.path || '/';
  if (urlPath.startsWith('/socket.io/') || urlPath.startsWith('/api/') || urlPath === '/health') {
    return next();
  }
  if (urlPath === '/' || urlPath === '/stack') urlPath = '/index.html';

  let rel;
  try {
    rel = decodeURIComponent(urlPath).replace(/^\/+/, '');
  } catch (_) {
    return next();
  }
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) return next();

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext];
  if (!mime) return next();

  const compressible = ext === '.html' || ext === '.js' || ext === '.css' || ext === '.svg' || ext === '.json' || ext === '.wasm';
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return next();
    const isStaticLib = urlPath.startsWith('/libs/') || urlPath.startsWith('/assets/');
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', isStaticLib ? 'public, max-age=604800' : 'no-cache');
    res.setHeader('Vary', 'Accept-Encoding');

    const enc = compressible ? pickEncoding(req) : '';
    if (!enc) return next();

    fs.readFile(filePath, (readErr, buf) => {
      if (readErr) return next();
      const packed = getCompressed(`${filePath}:${stat.mtimeMs}`, buf, enc);
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Content-Length', packed.length);
      return req.method === 'HEAD' ? res.end() : res.end(packed);
    });
  });
});

app.use(express.static(PUBLIC_DIR, { maxAge: '1h' }));

app.get('/stack', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// 复用【大话骰】WebRTC ICE 配置接口
app.get('/api/ice-config', (_req, res) => {
  const iceServers = [
    { urls: 'stun:stun.qq.com:3478' },
    { urls: 'stun:stun.miwifi.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ];
  if (process.env.ICE_SERVERS_JSON) {
    try {
      const extra = JSON.parse(process.env.ICE_SERVERS_JSON);
      if (Array.isArray(extra)) iceServers.push(...extra);
    } catch (_) {}
  } else if (process.env.TURN_URL) {
    const turn = { urls: process.env.TURN_URL };
    if (process.env.TURN_USERNAME) turn.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) turn.credential = process.env.TURN_CREDENTIAL;
    iceServers.push(turn);
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.json({ iceServers });
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    uptime: Math.floor(process.uptime()),
    activeRooms: rooms.size
  });
});

/* ====== 全员最高纪录存档与排行榜（JSON 持久化 + 防刷校验 + 双模式分榜） ====== */
const DATA_DIR = path.join(__dirname, 'data');
const LEADERBOARD_FILE = path.join(DATA_DIR, 'leaderboard.json');

function loadLeaderboardStore() {
  const empty = { chaos: {}, classic: {} };
  try {
    if (!fs.existsSync(LEADERBOARD_FILE)) return empty;
    const raw = fs.readFileSync(LEADERBOARD_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      chaos: parsed.chaos && typeof parsed.chaos === 'object' ? parsed.chaos : {},
      classic: parsed.classic && typeof parsed.classic === 'object' ? parsed.classic : {}
    };
  } catch (_) {
    return empty;
  }
}

const leaderboardStore = loadLeaderboardStore();

function saveLeaderboardStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${LEADERBOARD_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(leaderboardStore, null, 2), 'utf8');
    fs.renameSync(tmp, LEADERBOARD_FILE);
  } catch (_) {}
}

function normalizeLbMode(raw) {
  const m = String(raw || '').toLowerCase().trim();
  return m === 'classic' ? 'classic' : 'chaos';
}

function sanitizeLbStr(val, maxLen) {
  return String(val == null ? '' : val).replace(/[\r\n\t<>]/g, ' ').trim().slice(0, maxLen);
}

function buildRankedList(mode) {
  const bucket = leaderboardStore[mode] || {};
  const arr = Object.values(bucket).filter((e) => e && (e.bestScore > 0 || e.bestLayer > 0));
  arr.sort((a, b) => {
    if (b.bestScore !== a.bestScore) return b.bestScore - a.bestScore;
    if (b.bestLayer !== a.bestLayer) return b.bestLayer - a.bestLayer;
    return (a.achievedAt || 0) - (b.achievedAt || 0);
  });
  return arr.map((e, idx) => ({
    rank: idx + 1,
    playerId: e.playerId,
    name: e.name,
    avatar: e.avatar || '🎲',
    bestScore: e.bestScore,
    bestLayer: e.bestLayer,
    achievedAt: e.achievedAt || 0
  }));
}

app.get('/api/leaderboard', (req, res) => {
  const mode = normalizeLbMode(req.query.mode);
  const playerId = sanitizeLbStr(req.query.playerId, 64);
  const ranked = buildRankedList(mode);
  const me = playerId ? (ranked.find((r) => r.playerId === playerId) || null) : null;
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    mode,
    total: ranked.length,
    list: ranked.slice(0, 50),
    me
  });
});

app.post('/api/leaderboard/submit', (req, res) => {
  const body = req.body || {};
  const mode = normalizeLbMode(body.mode);
  const playerId = sanitizeLbStr(body.playerId, 64);
  const name = sanitizeLbStr(body.name, 16);
  const avatar = sanitizeLbStr(body.avatar, 8) || '🎲';
  const bestScore = Math.floor(Number(body.bestScore) || 0);
  const bestLayer = Math.floor(Number(body.bestLayer) || 0);
  const achievedAt = Number(body.achievedAt) > 0 ? Math.floor(Number(body.achievedAt)) : Date.now();

  if (!playerId || playerId.length < 4) {
    return res.status(400).json({ ok: false, error: 'invalid_player_id' });
  }
  if (!name) {
    return res.status(400).json({ ok: false, error: 'empty_name' });
  }
  // 基础防刷校验：过滤负值、超大异常值、0 层却高分或单层得分明显异常
  if (bestScore < 0 || bestLayer < 0 || bestLayer > 500 || bestScore > 300000) {
    return res.status(400).json({ ok: false, error: 'out_of_range' });
  }
  if (bestScore > 0 && bestLayer <= 0) {
    return res.status(400).json({ ok: false, error: 'invalid_layer_score_pair' });
  }
  if (bestLayer > 0 && bestScore > Math.max(2500, bestLayer * 1800)) {
    return res.status(400).json({ ok: false, error: 'suspicious_score' });
  }

  const bucket = leaderboardStore[mode];
  const prev = bucket[playerId];
  let changed = false;
  if (!prev) {
    if (bestScore > 0 || bestLayer > 0) {
      bucket[playerId] = { playerId, name, avatar, bestScore, bestLayer, achievedAt };
      changed = true;
    }
  } else {
    const nextScore = Math.max(prev.bestScore || 0, bestScore);
    const nextLayer = Math.max(prev.bestLayer || 0, bestLayer);
    const improved = nextScore > (prev.bestScore || 0) || nextLayer > (prev.bestLayer || 0);
    if (improved || prev.name !== name || prev.avatar !== avatar) {
      bucket[playerId] = {
        playerId,
        name,
        avatar,
        bestScore: nextScore,
        bestLayer: nextLayer,
        achievedAt: improved ? achievedAt : (prev.achievedAt || achievedAt)
      };
      changed = true;
    }
  }

  if (changed) saveLeaderboardStore();
  const ranked = buildRankedList(mode);
  const me = ranked.find((r) => r.playerId === playerId) || null;
  res.json({ ok: true, mode, total: ranked.length, me });
});

app.post('/api/leaderboard/profile', (req, res) => {
  const body = req.body || {};
  const playerId = sanitizeLbStr(body.playerId, 64);
  const name = sanitizeLbStr(body.name, 16);
  const avatar = sanitizeLbStr(body.avatar, 8) || '🎲';
  if (!playerId || !name) {
    return res.status(400).json({ ok: false, error: 'invalid_profile' });
  }
  let changed = false;
  ['chaos', 'classic'].forEach((m) => {
    const cur = leaderboardStore[m][playerId];
    if (cur && (cur.name !== name || cur.avatar !== avatar)) {
      cur.name = name;
      cur.avatar = avatar;
      changed = true;
    }
  });
  if (changed) saveLeaderboardStore();
  res.json({ ok: true });
});

/* ====== 房间与身份状态存储（复用【大话骰】协议） ====== */
const rooms = new Map();        // code -> room
const tokenToRoom = new Map();  // playerToken -> roomCode
const socketToUser = new Map(); // socketId -> { token, name, avatar }

function sanitizeText(str, maxLen = 60) {
  return String(str || '').trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 60; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function getRoomPublicInfo(room) {
  return {
    code: room.code,
    gameId: 'dicestack',
    gameMode: room.gameMode || 'classic',
    hostToken: room.hostToken,
    status: room.status,
    bestLayers: room.bestLayers || 0,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    players: room.players.map((p) => ({
      token: p.token,
      name: p.name,
      avatar: p.avatar,
      online: p.online
    }))
  };
}

function getSeat(room, token) {
  return room ? room.players.find((p) => p.token === token) || null : null;
}

function broadcastRoomUpdate(room) {
  io.to(room.code).emit('room_updated', { room: getRoomPublicInfo(room) });
}

function pushChat(room, { senderToken = '', senderName = '系统', senderAvatar = '🔔', text, system = false }) {
  const msg = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    senderToken,
    senderName,
    senderAvatar,
    text,
    system,
    ts: Date.now()
  };
  room.chat.push(msg);
  if (room.chat.length > 60) room.chat.shift();
  io.to(room.code).emit('chat_message', msg);
}

function clearMatchTimers(room) {
  if (!room) return;
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  if (room.forceDropTimer) {
    clearTimeout(room.forceDropTimer);
    room.forceDropTimer = null;
  }
  if (room.simWatchdogTimer) {
    clearTimeout(room.simWatchdogTimer);
    room.simWatchdogTimer = null;
  }
}

function clearAllRoomTimers(room) {
  clearMatchTimers(room);
  for (const p of room.players) {
    if (p.disconnectTimer) {
      clearTimeout(p.disconnectTimer);
      p.disconnectTimer = null;
    }
  }
}

function transferHostIfNeeded(room) {
  const curHost = getSeat(room, room.hostToken);
  if (curHost && curHost.online) return;
  const nextOnline = room.players.find((p) => p.online);
  if (nextOnline && nextOnline.token !== room.hostToken) {
    room.hostToken = nextOnline.token;
    pushChat(room, { text: `👑 房主已自动移交给 ${nextOnline.name}`, system: true });
  }
}

function computeTowerTopCenter(snapshot) {
  if (!Array.isArray(snapshot) || snapshot.length === 0) {
    return { x: 0, z: 0 };
  }
  const top = snapshot[snapshot.length - 1];
  if (top && Array.isArray(top.p)) {
    return { x: Number(top.p[0]) || 0, z: Number(top.p[2]) || 0 };
  }
  return { x: 0, z: 0 };
}

// 【百变危楼】权重：普通骰 50%，8 种特殊骰各 6.25%
// 【百变危楼】19 种骰子分层解锁与防连坑：
// 第 1~3 层：基础温和池；第 4 层起：普通 30%｜救场 25%｜经典博弈 25%｜高能刺激 20%
const WILD_RESCUE_IDS = ['glue', 'sponge', 'gyro', 'jumbo', 'lava'];
const WILD_CHALLENGE_IDS = ['ice', 'heavy_iron', 'jelly', 'magnet', 'spring', 'eccentric', 'mini'];
const WILD_CLASSIC_PLAY_IDS = ['ice', 'heavy_iron', 'jelly', 'magnet', 'spring', 'eccentric', 'mini', 'chameleon'];
const WILD_THRILL_IDS = ['bomb', 'mystery', 'hourglass', 'motor', 'glass'];

const WILD_WEIGHTS_EARLY = [
  { id: 'normal', weight: 0.35 },
  ...WILD_RESCUE_IDS.map((id) => ({ id, weight: 0.30 / WILD_RESCUE_IDS.length })),
  ...WILD_CHALLENGE_IDS.map((id) => ({ id, weight: 0.30 / WILD_CHALLENGE_IDS.length })),
  { id: 'chameleon', weight: 0.05 }
];

const WILD_WEIGHTS = [
  { id: 'normal', weight: 0.30 },
  ...WILD_RESCUE_IDS.map((id) => ({ id, weight: 0.25 / WILD_RESCUE_IDS.length })),
  ...WILD_CLASSIC_PLAY_IDS.map((id) => ({ id, weight: 0.25 / WILD_CLASSIC_PLAY_IDS.length })),
  ...WILD_THRILL_IDS.map((id) => ({ id, weight: 0.20 / WILD_THRILL_IDS.length }))
];

function pickWildDiceConfigId(history = [], nextLayer = 4) {
  const hist = Array.isArray(history) ? history : [];
  const layer = Math.max(1, Number(nextLayer) || (hist.length + 1));
  const pool = layer <= 3 ? WILD_WEIGHTS_EARLY : WILD_WEIGHTS;

  const last1 = hist.length >= 1 ? hist[hist.length - 1] : null;
  const last2 = hist.length >= 2 ? hist[hist.length - 2] : null;

  const blockThrillStreak = last1 && WILD_THRILL_IDS.includes(last1);
  const blockAfterBomb = last1 === 'bomb';
  const blockHeavyAfterFragileOrSmall = last1 === 'glass' || last1 === 'mini' || last1 === 'hourglass';
  const blockChallengeStreak = last1 && last2 && WILD_CHALLENGE_IDS.includes(last1) && WILD_CHALLENGE_IDS.includes(last2);

  const candidates = pool.filter((item) => {
    if (blockThrillStreak && WILD_THRILL_IDS.includes(item.id)) return false;
    if (blockAfterBomb && (item.id === 'ice' || item.id === 'heavy_iron')) return false;
    if (blockHeavyAfterFragileOrSmall && (item.id === 'heavy_iron' || item.id === 'jumbo')) return false;
    if (blockChallengeStreak && WILD_CHALLENGE_IDS.includes(item.id)) return false;
    return true;
  });
  const total = candidates.reduce((s, it) => s + it.weight, 0);
  if (total <= 0) return 'normal';
  let r = Math.random() * total;
  for (let i = 0; i < candidates.length; i++) {
    r -= candidates[i].weight;
    if (r <= 0) return candidates[i].id;
  }
  return candidates[candidates.length - 1].id;
}
function createHoverSpec(match, gameMode = 'wild') {
  const level = match.stackedValues.length + 1;
  const center = computeTowerTopCenter(match.towerSnapshot);
  const offR = level === 1 ? 0 : Math.min(0.16, 0.05 + (level - 2) * 0.014);
  const offA = Math.random() * Math.PI * 2;
  const startX = Math.max(-2.4, Math.min(2.4, center.x + Math.cos(offA) * offR));
  const startZ = Math.max(-2.4, Math.min(2.4, center.z + Math.sin(offA) * offR));

  let configId = 'normal';
  if (gameMode === 'wild') {
    if (!Array.isArray(match.wildHistory)) match.wildHistory = [];
    const last1 = match.wildHistory.length ? match.wildHistory[match.wildHistory.length - 1] : null;
    const forbidForcedIron = last1 === 'bomb' || last1 === 'glass' || last1 === 'mini' || last1 === 'hourglass';
    if (match.forceNextConfigId && !(forbidForcedIron && (match.forceNextConfigId === 'heavy_iron' || match.forceNextConfigId === 'jumbo'))) {
      configId = match.forceNextConfigId;
      match.forceNextConfigId = '';
    } else {
      match.forceNextConfigId = '';
      configId = pickWildDiceConfigId(match.wildHistory, level);
    }
    match.wildHistory.push(configId);
  } else {
    match.forceNextConfigId = '';
  }

  return {
    id: match.nextDieId++,
    face: 1 + Math.floor(Math.random() * 6),
    yaw: Math.random() * Math.PI * 2,
    configId,
    level,
    startX: Number(startX.toFixed(4)),
    startZ: Number(startZ.toFixed(4))
  };
}

function getMatchPublicPayload(room) {
  if (!room.match) return null;
  const m = room.match;
  const activeSeat = getSeat(room, m.activeToken);
  return {
    roundId: m.roundId,
    gameMode: room.gameMode || 'classic',
    turnSeq: m.turnSeq,
    turnOrder: m.turnOrder.slice(),
    turnIndex: m.turnIndex,
    activeToken: m.activeToken,
    activeName: activeSeat ? activeSeat.name : '玩家',
    activeAvatar: activeSeat ? activeSeat.avatar : '🎲',
    turnPhase: m.turnPhase,
    towerSnapshot: m.towerSnapshot,
    stackedValues: m.stackedValues.slice(),
    hoverSpec: m.hoverSpec,
    windEvent: m.pendingWindEvent || null,
    tableSpin: {
      active: (m.tableSpinTurnsLeft || 0) > 0,
      turnsLeft: m.tableSpinTurnsLeft || 0,
      dir: m.tableSpinDir || 1
    },
    turnDeadline: m.turnDeadline,
    turnTimeMs: TURN_TIME_MS,
    serverNow: Date.now(),
    bestLayers: room.bestLayers || 0,
    lastResult: m.lastResult || null
  };
}

function scheduleTurnTimers(room) {
  clearMatchTimers(room);
  const m = room.match;
  if (!m || room.status !== 'playing') return;

  if (m.turnPhase === 'aiming') {
    const waitMs = Math.max(0, m.turnDeadline - Date.now());
    const expectedSeq = m.turnSeq;
    const expectedToken = m.activeToken;

    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      if (!rooms.has(room.code) || !room.match || room.status !== 'playing') return;
      if (room.match.turnSeq !== expectedSeq || room.match.turnPhase !== 'aiming') return;

      // 15秒超时：全房广播强制松手下落
      io.to(room.code).emit('turn_timeout_force_drop', {
        turnSeq: expectedSeq,
        activeToken: expectedToken,
        serverNow: Date.now()
      });

      // 兜底：若操作端因彻底卡死/切后台 2.5s 内仍未响应 die_released，则自动跳过该玩家防止卡房
      room.forceDropTimer = setTimeout(() => {
        room.forceDropTimer = null;
        if (!rooms.has(room.code) || !room.match || room.status !== 'playing') return;
        if (room.match.turnSeq !== expectedSeq || room.match.turnPhase !== 'aiming') return;
        skipCurrentTurn(room, expectedToken, '操作超时未响应');
      }, FORCE_DROP_GRACE_MS);
    }, waitMs + 250);
  } else if (m.turnPhase === 'simulating') {
    const expectedSeq = m.turnSeq;
    const expectedToken = m.activeToken;
    room.simWatchdogTimer = setTimeout(() => {
      room.simWatchdogTimer = null;
      if (!rooms.has(room.code) || !room.match || room.status !== 'playing') return;
      if (room.match.turnSeq !== expectedSeq || room.match.turnPhase !== 'simulating') return;
      skipCurrentTurn(room, expectedToken, '结算超时，已恢复上一稳定状态');
    }, SIM_WATCHDOG_MS);
  }
}

function findNextOnlineTurnIndex(room, fromIndex, excludeToken = '') {
  const m = room.match;
  if (!m || !m.turnOrder.length) return -1;
  const n = m.turnOrder.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIndex + step) % n;
    const tk = m.turnOrder[idx];
    if (tk === excludeToken) continue;
    const seat = getSeat(room, tk);
    if (seat && seat.online) {
      return idx;
    }
  }
  // 若全房只剩 excludeToken 之外无人，再尝试任意在线座位
  for (let i = 0; i < n; i++) {
    const seat = getSeat(room, m.turnOrder[i]);
    if (seat && seat.online) return i;
  }
  return -1;
}

function skipCurrentTurn(room, skippedToken, reasonText) {
  const m = room.match;
  if (!m || room.status !== 'playing') return;
  clearMatchTimers(room);

  const skippedSeat = getSeat(room, skippedToken);
  const nextIdx = findNextOnlineTurnIndex(room, m.turnIndex, skippedToken);
  if (nextIdx === -1) {
    // 无任何在线玩家
    room.status = 'waiting';
    room.match = null;
    broadcastRoomUpdate(room);
    return;
  }

  m.turnIndex = nextIdx;
  m.activeToken = m.turnOrder[nextIdx];
  m.turnSeq += 1;
  m.turnPhase = 'aiming';
  m.pendingWindEvent = null;
  m.hoverSpec = createHoverSpec(m, room.gameMode || 'classic');
  m.turnDeadline = Date.now() + TURN_TIME_MS;
  room.lastActivity = Date.now();

  const nextSeat = getSeat(room, m.activeToken);
  const payload = getMatchPublicPayload(room);
  payload.skippedToken = skippedToken;
  payload.skippedName = skippedSeat ? skippedSeat.name : '玩家';
  payload.skipReason = reasonText || '掉线跳过';

  pushChat(room, {
    text: `⏭ ${payload.skippedName}（${payload.skipReason}），已由 ${nextSeat ? nextSeat.name : '下一位'} 接管`,
    system: true
  });
  io.to(room.code).emit('turn_skipped', payload);
  scheduleTurnTimers(room);
}

function startNewMatch(room, isRematch = false) {
  clearMatchTimers(room);
  const onlineOrder = room.players.filter((p) => p.online).map((p) => p.token);
  const order = onlineOrder.length >= 1 ? onlineOrder : room.players.map((p) => p.token);
  const prevRoundId = room.match ? room.match.roundId : 0;
  const roundId = prevRoundId + 1;
  const firstIdx = isRematch ? ((roundId - 1) % order.length) : 0;

  room.status = 'playing';
  room.lastActivity = Date.now();
  room.match = {
    roundId,
    turnSeq: 1,
    nextDieId: 1,
    turnOrder: order,
    turnIndex: firstIdx,
    activeToken: order[firstIdx],
    turnPhase: 'aiming',
    towerSnapshot: [],
    stackedValues: [],
    hoverSpec: null,
    forceNextConfigId: '',
    pendingWindEvent: null,
    turnDeadline: Date.now() + TURN_TIME_MS,
    lastResult: null
  };
  room.match.hoverSpec = createHoverSpec(room.match, room.gameMode || 'classic');

  const starter = getSeat(room, room.match.activeToken);
  pushChat(room, {
    text: isRematch
      ? `🔄 新一局开始！本局由 ${starter ? starter.name : '房主'} 先手`
      : `🚀 对局开始！共 ${order.length} 人轮流叠塔，由 ${starter ? starter.name : '房主'} 先手`,
    system: true
  });

  broadcastRoomUpdate(room);
  io.to(room.code).emit('match_started', getMatchPublicPayload(room));
  scheduleTurnTimers(room);
}

function destroyRoom(code) {
  const room = rooms.get(code);
  if (!room) return;
  clearAllRoomTimers(room);
  for (const p of room.players) {
    if (tokenToRoom.get(p.token) === code) {
      tokenToRoom.delete(p.token);
    }
  }
  rooms.delete(code);
}

/* ====== Socket.IO 事件处理器 ====== */
io.on('connection', (socket) => {
  socket.on('auth', (payload = {}) => {
    const token = sanitizeText(payload.token, 64);
    if (!token) {
      socket.emit('error_msg', { message: '客户端身份令牌缺失，请刷新页面' });
      return;
    }
    const name = sanitizeText(payload.name, 16) || `玩家${token.slice(-4).toUpperCase()}`;
    const avatar = sanitizeText(payload.avatar, 4) || '😎';
    socketToUser.set(socket.id, { token, name, avatar });
    socket.emit('auth_ok', { token, name, avatar });

    // 检查是否断线重连回到已有房间
    const existingCode = tokenToRoom.get(token);
    const existingRoom = existingCode ? rooms.get(existingCode) : null;
    if (existingRoom) {
      const seat = getSeat(existingRoom, token);
      if (seat) {
        if (seat.disconnectTimer) {
          clearTimeout(seat.disconnectTimer);
          seat.disconnectTimer = null;
        }
        seat.socketId = socket.id;
        seat.online = true;
        seat.name = name;
        seat.avatar = avatar;
        existingRoom.lastActivity = Date.now();
        socket.join(existingRoom.code);

        socket.emit('room_joined', {
          room: getRoomPublicInfo(existingRoom),
          chat: existingRoom.chat,
          reconnected: true
        });
        broadcastRoomUpdate(existingRoom);
        pushChat(existingRoom, { text: `⚡ ${name} 已重连归队`, system: true });

        if (existingRoom.match && (existingRoom.status === 'playing' || existingRoom.status === 'finished')) {
          socket.emit('match_state', getMatchPublicPayload(existingRoom));
        }
        return;
      }
      tokenToRoom.delete(token);
    }
  });

  socket.on('update_profile', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    user.name = sanitizeText(payload.name, 16) || user.name;
    user.avatar = sanitizeText(payload.avatar, 4) || user.avatar;

    const code = tokenToRoom.get(user.token);
    const room = code ? rooms.get(code) : null;
    if (!room) return;
    const seat = getSeat(room, user.token);
    if (seat) {
      seat.name = user.name;
      seat.avatar = user.avatar;
      broadcastRoomUpdate(room);
      if (room.match) {
        io.to(room.code).emit('match_state', getMatchPublicPayload(room));
      }
    }
  });

  socket.on('create_room', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;

    if (tokenToRoom.has(user.token)) {
      handleLeaveRoom(socket, user, true);
    }

    const reqCode = sanitizeText(payload.code, 4).toUpperCase();
    const code = (/^[A-Z0-9]{4}$/.test(reqCode) && !rooms.has(reqCode))
      ? reqCode
      : generateRoomCode();

    const room = {
      code,
      gameId: 'dicestack',
      gameMode: payload.gameMode === 'classic' ? 'classic' : 'wild',
      hostToken: user.token,
      status: 'waiting',
      bestLayers: 0,
      players: [{
        token: user.token,
        socketId: socket.id,
        name: user.name,
        avatar: user.avatar,
        online: true,
        disconnectTimer: null
      }],
      match: null,
      chat: [],
      voicePeers: new Map(),
      createdAt: Date.now(),
      lastActivity: Date.now(),
      turnTimer: null,
      forceDropTimer: null,
      simWatchdogTimer: null
    };

    rooms.set(code, room);
    tokenToRoom.set(user.token, code);
    socket.join(code);

    pushChat(room, { text: `🎉 ${user.name} 创建了叠骰子房间 #${code}`, system: true });
    socket.emit('room_joined', {
      room: getRoomPublicInfo(room),
      chat: room.chat,
      reconnected: false
    });
  });

  socket.on('join_room', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const code = sanitizeText(payload.code, 8).toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      socket.emit('error_msg', { message: `找不到房间 #${code || '(空)'}` });
      return;
    }

    const existingSeat = getSeat(room, user.token);
    if (existingSeat) {
      if (existingSeat.disconnectTimer) {
        clearTimeout(existingSeat.disconnectTimer);
        existingSeat.disconnectTimer = null;
      }
      existingSeat.socketId = socket.id;
      existingSeat.online = true;
      existingSeat.name = user.name;
      existingSeat.avatar = user.avatar;
      socket.join(room.code);
      socket.emit('room_joined', {
        room: getRoomPublicInfo(room),
        chat: room.chat,
        reconnected: true
      });
      broadcastRoomUpdate(room);
      if (room.match && (room.status === 'playing' || room.status === 'finished')) {
        socket.emit('match_state', getMatchPublicPayload(room));
      }
      return;
    }

    if (room.status !== 'waiting') {
      socket.emit('error_msg', { message: '该房间对局已开始，请等待本局结束' });
      return;
    }
    if (room.players.length >= MAX_PLAYERS) {
      socket.emit('error_msg', { message: `房间已满（最多 ${MAX_PLAYERS} 人）` });
      return;
    }

    if (tokenToRoom.has(user.token)) {
      handleLeaveRoom(socket, user, true);
    }

    room.players.push({
      token: user.token,
      socketId: socket.id,
      name: user.name,
      avatar: user.avatar,
      online: true,
      disconnectTimer: null
    });
    room.lastActivity = Date.now();
    tokenToRoom.set(user.token, code);
    socket.join(code);

    pushChat(room, { text: `👋 ${user.name} 加入了牌桌`, system: true });
    socket.emit('room_joined', {
      room: getRoomPublicInfo(room),
      chat: room.chat,
      reconnected: false
    });
    broadcastRoomUpdate(room);
  });

  socket.on('start_game', () => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const code = tokenToRoom.get(user.token);
    const room = code ? rooms.get(code) : null;
    if (!room) return;
    if (room.hostToken !== user.token) {
      socket.emit('error_msg', { message: '只有房主可以开始对局' });
      return;
    }
    if (room.players.length < MIN_PLAYERS) {
      socket.emit('error_msg', { message: `至少需要 ${MIN_PLAYERS} 名玩家才能开局` });
      return;
    }
    startNewMatch(room, false);
  });

  socket.on('rematch', () => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const code = tokenToRoom.get(user.token);
    const room = code ? rooms.get(code) : null;
    if (!room || room.status === 'playing') return;
    const onlineCount = room.players.filter((p) => p.online).length;
    if (onlineCount < 1) return;
    startNewMatch(room, true);
  });

  /* ====== 当前操作端权威（Active-Player Authority）同步通道 ====== */
  socket.on('aim_sync', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match || room.status !== 'playing') return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq || m.turnPhase !== 'aiming') return;

    socket.to(room.code).emit('aim_sync', {
      turnSeq: m.turnSeq,
      p: payload.p,
      q: payload.q,
      surfaceY: payload.surfaceY
    });
  });

  socket.on('die_released', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match || room.status !== 'playing') return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq || m.turnPhase !== 'aiming') return;

    m.turnPhase = 'simulating';
    room.lastActivity = Date.now();
    scheduleTurnTimers(room);

    socket.to(room.code).emit('die_released', {
      turnSeq: m.turnSeq,
      id: payload.id,
      configId: payload.configId || 'normal',
      p: payload.p,
      q: payload.q
    });
  });

  socket.on('physics_snapshot', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match) return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq) return;
    if (m.turnPhase !== 'aiming' && m.turnPhase !== 'simulating' && m.turnPhase !== 'collapsed') return;

    socket.to(room.code).emit('physics_snapshot', {
      turnSeq: m.turnSeq,
      bodies: payload.bodies,
      breath: payload.breath || null
    });
  });

  socket.on('collision_sfx', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match) return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq) return;

    socket.to(room.code).emit('collision_sfx', {
      turnSeq: m.turnSeq,
      type: payload.type === 'table' ? 'table' : 'dice',
      relSpeed: Number(payload.relSpeed) || 0,
      pitchMul: Number(payload.pitchMul) || 1,
      gainMul: Number(payload.gainMul) || 1,
      timbre: sanitizeText(payload.timbre || 'normal', 20),
      pairKey: sanitizeText(payload.pairKey, 32),
      fxId: Number(payload.fxId) || 0,
      fxCfg: sanitizeText(payload.fxCfg || '', 20),
      fxPos: Array.isArray(payload.fxPos) ? payload.fxPos.slice(0, 3).map((v) => Number(v) || 0) : null
    });
  });

  socket.on('lava_cooled', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match) return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq) return;
    socket.to(room.code).emit('lava_cooled', {
      turnSeq: m.turnSeq,
      id: Number(payload.id) || 0,
      pos: Array.isArray(payload.pos) ? payload.pos.slice(0, 3).map((v) => Number(v) || 0) : null
    });
  });

  socket.on('special_die_event', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match) return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq) return;
    socket.to(room.code).emit('special_die_event', {
      turnSeq: m.turnSeq,
      kind: sanitizeText(payload.kind || '', 24),
      id: Number(payload.id) || 0,
      newCfgId: sanitizeText(payload.newCfgId || '', 20),
      scale: Number(payload.scale) || 1,
      pos: Array.isArray(payload.pos) ? payload.pos.slice(0, 3).map((v) => Number(v) || 0) : null
    });
  });

  socket.on('turn_passed', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match || room.status !== 'playing') return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq || m.turnPhase !== 'simulating') return;

    clearMatchTimers(room);
    const faceVal = Math.max(1, Math.min(6, Number(payload.topFaceValue) || 1));
    const snapshot = Array.isArray(payload.towerSnapshot) ? payload.towerSnapshot : [];

    m.towerSnapshot = snapshot;
    m.stackedValues.push(faceVal);
    if (m.stackedValues.length > (room.bestLayers || 0)) {
      room.bestLayers = m.stackedValues.length;
    }

    const prevSeat = getSeat(room, user.token);
    const nextIdx = findNextOnlineTurnIndex(room, m.turnIndex, '');
    if (nextIdx === -1) return;

    // 【百变危楼】点数 1/6 彩蛋 + 12 层以上优雅旋转圆桌机关（持续 2~3 回合，全端统一同步）
    m.pendingWindEvent = null;
    if ((room.gameMode || 'classic') === 'wild') {
      const curLayers = m.stackedValues.length;
      if ((m.tableSpinTurnsLeft || 0) > 0) {
        m.tableSpinTurnsLeft -= 1;
      } else if (curLayers >= 12 && (curLayers - (m.lastTableSpinLayer || -99)) >= 4 && Math.random() < 0.28) {
        m.tableSpinTurnsLeft = Math.random() < 0.5 ? 2 : 3;
        m.tableSpinDir = Math.random() < 0.5 ? 1 : -1;
        m.lastTableSpinLayer = curLayers;
      }
      if (faceVal === 1) {
        const ang = Math.random() * Math.PI * 2;
        m.pendingWindEvent = {
          dir: { x: Number(Math.cos(ang).toFixed(3)), y: 0, z: Number(Math.sin(ang).toFixed(3)) },
          strength: 0.2,
          durationMs: 1500
        };
      } else if (faceVal === 6) {
        m.forceNextConfigId = 'heavy_iron';
      }
    }

    m.turnIndex = nextIdx;
    m.activeToken = m.turnOrder[nextIdx];
    m.turnSeq += 1;
    m.turnPhase = 'aiming';
    m.hoverSpec = createHoverSpec(m, room.gameMode || 'classic');
    m.turnDeadline = Date.now() + TURN_TIME_MS;
    room.lastActivity = Date.now();

    const out = getMatchPublicPayload(room);
    out.passedByToken = user.token;
    out.passedByName = prevSeat ? prevSeat.name : '玩家';
    out.lastTopFaceValue = faceVal;
    m.pendingWindEvent = null;

    io.to(room.code).emit('turn_passed', out);
    scheduleTurnTimers(room);
  });

  socket.on('tower_collapsed', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !room.match || room.status !== 'playing') return;
    const m = room.match;
    if (m.activeToken !== user.token || m.turnSeq !== payload.turnSeq) return;

    clearMatchTimers(room);
    m.turnPhase = 'collapsed';
    room.status = 'finished';
    room.lastActivity = Date.now();

    const loserSeat = getSeat(room, user.token);
    const winnerSeat = m.turnOrder.length === 2
      ? getSeat(room, m.turnOrder.find((tk) => tk !== user.token))
      : null;

    const reason = sanitizeText(payload.reason, 48) || '重心失衡 · 骰塔倒塌';
    const result = {
      turnSeq: m.turnSeq,
      loserToken: user.token,
      loserName: loserSeat ? loserSeat.name : '玩家',
      loserAvatar: loserSeat ? loserSeat.avatar : '🎲',
      winnerToken: winnerSeat ? winnerSeat.token : '',
      winnerName: winnerSeat ? winnerSeat.name : '',
      reason,
      gameMode: room.gameMode || 'wild',
      culpritId: sanitizeText(payload.culpritId || 'normal', 20),
      layers: m.stackedValues.length,
      bestLayers: room.bestLayers || 0,
      stackedValues: m.stackedValues.slice(),
      playerCount: m.turnOrder.length
    };
    m.lastResult = result;

    pushChat(room, {
      text: `💥 ${result.loserName} 弄倒了骰塔（稳住 ${result.layers} 层）`,
      system: true
    });
    io.to(room.code).emit('tower_collapsed', result);
    broadcastRoomUpdate(room);
  });

  /* ====== 快捷聊天 / 预留互动与技能广播 ====== */
  socket.on('set_game_mode', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room) return;
    if (room.hostToken !== user.token) {
      socket.emit('error_msg', { message: '只有房主可以切换游戏模式' });
      return;
    }
    const nextMode = payload.mode === 'classic' ? 'classic' : 'wild';
    room.gameMode = nextMode;
    room.lastActivity = Date.now();
    const label = nextMode === 'classic' ? '经典模式' : '百变危楼';
    pushChat(room, { text: `🎲 房主已切换至「${label}」`, system: true });
    io.to(room.code).emit('game_mode_changed', { gameMode: nextMode });
    broadcastRoomUpdate(room);
    if (room.status === 'playing' || room.status === 'finished') {
      startNewMatch(room, false);
    }
  });

  socket.on('chat_send', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room) return;
    const text = sanitizeText(payload.text, 80);
    if (!text) return;
    room.lastActivity = Date.now();
    pushChat(room, {
      senderToken: user.token,
      senderName: user.name,
      senderAvatar: user.avatar,
      text,
      system: false
    });
  });

  socket.on('stack_interact', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room) return;
    const now = Date.now();
    if (socket._lastInteractTs && now - socket._lastInteractTs < 800) return;
    socket._lastInteractTs = now;

    const type = sanitizeText(payload.type, 32);
    if (!type) return;
    io.to(room.code).emit('stack_interact', {
      fromToken: user.token,
      fromName: user.name,
      fromAvatar: user.avatar,
      type,
      data: payload.data || {},
      ts: now
    });
  });

  /* ====== 复用【大话骰】内置实时语音 WebRTC 信令与 PTT 语音条 ====== */
  socket.on('voice-join', () => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room) return;
    if (!room.voicePeers) room.voicePeers = new Map();
    const existing = [];
    for (const [tk, info] of room.voicePeers.entries()) {
      if (tk !== user.token) existing.push({ token: tk, name: info.name, muted: !!info.muted });
    }
    room.voicePeers.set(user.token, { name: user.name, muted: false });
    socket.emit('voice-peers', { peers: existing, hostToken: room.hostToken });
    socket.to(room.code).emit('voice-join', {
      fromToken: user.token,
      fromName: user.name,
      hostToken: room.hostToken
    });
  });

  socket.on('voice-leave', () => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room) return;
    if (room.voicePeers) room.voicePeers.delete(user.token);
    socket.to(room.code).emit('voice-leave', { fromToken: user.token, fromName: user.name });
  });

  const relayVoice = (eventName, payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !payload.targetToken) return;
    const target = room.players.find((p) => p.token === payload.targetToken && p.socketId);
    if (!target) return;
    io.to(target.socketId).emit(eventName, {
      fromToken: user.token,
      fromName: user.name,
      sdp: payload.sdp,
      candidate: payload.candidate
    });
  };
  socket.on('voice-offer', (p) => relayVoice('voice-offer', p));
  socket.on('voice-answer', (p) => relayVoice('voice-answer', p));
  socket.on('voice-ice', (p) => relayVoice('voice-ice', p));

  socket.on('voice-mute-state', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room) return;
    if (room.voicePeers && room.voicePeers.has(user.token)) {
      room.voicePeers.get(user.token).muted = !!payload.muted;
    }
    socket.to(room.code).emit('voice-mute-state', {
      fromToken: user.token,
      fromName: user.name,
      muted: !!payload.muted
    });
  });

  socket.on('voice-clip', (payload = {}) => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(tokenToRoom.get(user.token));
    if (!room || !payload.audio) return;
    const durationMs = Number(payload.durationMs) || 0;
    const byteLen = Buffer.isBuffer(payload.audio) ? payload.audio.length : (payload.audio.byteLength || 0);
    if (durationMs > 15500 || byteLen === 0 || byteLen > 300 * 1024) return;
    socket.to(room.code).emit('voice-clip', {
      fromToken: user.token,
      fromName: user.name,
      mimeType: sanitizeText(payload.mimeType || 'audio/webm', 40),
      durationMs,
      audio: payload.audio
    });
  });

  socket.on('leave_room', () => {
    const user = socketToUser.get(socket.id);
    if (!user) return;
    handleLeaveRoom(socket, user, false);
  });

  socket.on('disconnect', () => {
    const user = socketToUser.get(socket.id);
    socketToUser.delete(socket.id);
    if (!user) return;
    const code = tokenToRoom.get(user.token);
    const room = code ? rooms.get(code) : null;
    if (!room) return;
    const seat = getSeat(room, user.token);
    if (!seat || seat.socketId !== socket.id) return;

    seat.online = false;
    seat.socketId = null;
    if (room.voicePeers && room.voicePeers.delete(user.token)) {
      socket.to(room.code).emit('voice-leave', { fromToken: user.token, fromName: user.name });
    }
    broadcastRoomUpdate(room);

    if (room.status === 'playing') {
      pushChat(room, { text: `⚠️ ${seat.name} 掉线（5秒内未重连将自动跳过）`, system: true });
      if (seat.disconnectTimer) clearTimeout(seat.disconnectTimer);
      seat.disconnectTimer = setTimeout(() => {
        seat.disconnectTimer = null;
        if (!rooms.has(room.code) || seat.online) return;
        transferHostIfNeeded(room);
        broadcastRoomUpdate(room);
        if (room.match && room.match.activeToken === seat.token && room.status === 'playing') {
          skipCurrentTurn(room, seat.token, '断线超过5秒');
        }
      }, DISCONNECT_SKIP_MS);
    } else {
      pushChat(room, { text: `⚠️ ${seat.name} 已离线`, system: true });
    }
  });
});

function handleLeaveRoom(socket, user, silent = false) {
  const code = tokenToRoom.get(user.token);
  const room = code ? rooms.get(code) : null;
  tokenToRoom.delete(user.token);
  if (!silent) socket.emit('room_left', {});
  if (!room) return;

  if (room.voicePeers && room.voicePeers.delete(user.token)) {
    socket.to(room.code).emit('voice-leave', { fromToken: user.token, fromName: user.name });
  }
  socket.leave(code);

  const idx = room.players.findIndex((p) => p.token === user.token);
  if (idx !== -1) {
    const [removed] = room.players.splice(idx, 1);
    if (removed.disconnectTimer) clearTimeout(removed.disconnectTimer);
    if (room.match) {
      room.match.turnOrder = room.match.turnOrder.filter((tk) => tk !== user.token);
    }
    pushChat(room, { text: `🚪 ${removed.name} 离开了房间`, system: true });
  }

  if (room.players.length === 0) {
    destroyRoom(code);
    return;
  }

  transferHostIfNeeded(room);
  if (room.status === 'playing' && room.match && room.match.activeToken === user.token) {
    skipCurrentTurn(room, user.token, '已退出房间');
  } else if (room.status === 'waiting') {
    broadcastRoomUpdate(room);
  } else {
    broadcastRoomUpdate(room);
  }
}

// 定期清理长时间无活动且全员离线的房间
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const anyOnline = room.players.some((p) => p.online);
    if (!anyOnline && now - room.lastActivity > ROOM_IDLE_EXPIRE_MS) {
      destroyRoom(code);
    }
  }
}, 60 * 1000).unref();

server.listen(PORT, () => {
  console.log(`3D 叠骰子（来一局 · 单机/联机）服务已启动: http://localhost:${PORT}`);
});
