'use strict';
/**
 * Rust Companion — backend entrypoint.
 * Express REST API + Socket.io + SQLite система аккаунтов (bcrypt + Steam OpenID 2.0 + 30-дн. HttpOnly JWT сессии)
 * + прокси к бесплатному Steam Web API / UDP A2S_RULES / RustMaps API v4 + мост Discord.
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const http = require('http');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');

const { AppDatabase } = require('./db');
const { AuthService } = require('./services/authService');
const { Store, deepMerge } = require('./store');
const { Notifier } = require('./services/notifier');
const { Core } = require('./services/core');
const { FcmListener } = require('./services/fcmListener');
const { Logger } = require('./services/logger');
const { DiscordBridge } = require('./services/discordBridge');
const { checkBundleReadiness } = require('./services/bundleChecker');
const { renderFallbackPage } = require('./services/fallbackPage');
const { resolveAvailablePort } = require('./services/portCheck');
const {
  fetchRustServers,
  fetchRustServerDetails,
  clearServerListCache,
} = require('./data/serverCatalog');
const { clearRustMapsCache } = require('./services/rustMapsApi');
const { allItems, loadExternal } = require('./data/items');

const PREFERRED_PORT = Number(process.env.PORT) || 3003;
const STRICT_PORT = /^(1|true|yes)$/i.test(process.env.STRICT_PORT || '');
let activePort = PREFERRED_PORT;

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || './data');
const DIST = path.resolve(ROOT, '..', 'frontend', 'dist');
const MASK = '••••••••';

const logger = new Logger(DATA_DIR);
const db = new AppDatabase(DATA_DIR);
const store = new Store(DATA_DIR);
loadExternal(DATA_DIR);

const notifier = new Notifier(store, { vapidSubject: process.env.VAPID_SUBJECT });

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true },
});

function getBaseUrl(req = null) {
  const envUrl = String(process.env.BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      if (
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
        Number(parsed.port || 80) !== activePort
      ) {
        parsed.port = String(activePort);
        return parsed.toString().replace(/\/+$/, '');
      }
    } catch (_) {}
    return envUrl;
  }
  if (req && req.get && req.get('host')) {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
    return `${proto}://${req.get('host')}`;
  }
  return `http://localhost:${activePort}`;
}

logger.on('entry', (entry) => {
  if (entry.level === 'error' || entry.level === 'client' || entry.level === 'warn') {
    io.emit('logEntry', entry);
  }
});

const fcmFile = path.resolve(ROOT, process.env.FCM_CONFIG_FILE || './data/rustplus.config.json');
const fcm = new FcmListener(fcmFile);
fcm.start();

const discord = new DiscordBridge({ store, logger });
const core = new Core({ store, notifier, io, dataDir: DATA_DIR, fcm, discord, logger });

const authService = new AuthService({
  db,
  sessionSecret: process.env.SESSION_SECRET,
  getSteamApiKey: () => core.getApiKeys().steamApiKey,
  getBaseUrl,
  logger,
});

app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    logger.warn('api', `${req.method} ${req.originalUrl}: ${e.message || e}`);
    res.status(e.status || 400).json({ error: e.message || String(e) });
  });

// ---------- Публичные эндпоинты диагностики ----------
app.get('/api/health', (req, res) => {
  const bundle = checkBundleReadiness(DIST);
  res.json({
    ok: true,
    port: activePort,
    baseUrl: getBaseUrl(req),
    bundleReady: bundle.ready,
    version: '2.0.0',
  });
});
app.get('/api/bundle-status', (req, res) => res.json(checkBundleReadiness(DIST)));
app.post('/api/logs/client', (req, res) => {
  const body = req.body || {};
  logger.clientError({
    ...body,
    ua: body.ua || req.get('user-agent'),
  });
  res.json({ ok: true });
});

// ---------- Система аккаунтов (Регистрация, Вход, Steam OpenID, Сессия 30 дней, Выход) ----------

app.post(
  '/api/auth/register',
  wrap(async (req, res) => {
    const user = await authService.register(req.body || {});
    const session = authService.issueSession(user.id, req.get('user-agent'));
    authService.setSessionCookie(res, session.token, req);
    res.json({
      ok: true,
      user,
      token: session.token,
      profileData: db.getUserProfileData(user.id),
    });
  })
);

app.post(
  '/api/auth/login',
  wrap(async (req, res) => {
    const user = await authService.login(req.body || {});
    const session = authService.issueSession(user.id, req.get('user-agent'));
    authService.setSessionCookie(res, session.token, req);
    res.json({
      ok: true,
      user,
      token: session.token,
      profileData: db.getUserProfileData(user.id),
    });
  })
);

app.get(
  '/api/auth/me',
  wrap(async (req, res) => {
    const verified = authService.verifyRequest(req);
    if (!verified) {
      return res.status(401).json({ authenticated: false });
    }

    let { user } = verified;
    // Если Steam-пользователь заходил до настройки STEAM_API_KEY — подтягиваем его ник и аватар автоматически
    if (user.steamId && !user.avatarUrl && core.getApiKeys().steamApiKey) {
      const summary = await authService.fetchSteamSummary(user.steamId);
      if (summary.personaName || summary.avatarUrl) {
        const updatedRow = db.upsertSteamUser({
          steamId: user.steamId,
          displayName: summary.personaName,
          avatarUrl: summary.avatarUrl,
        });
        user = {
          ...user,
          displayName: updatedRow.display_name,
          avatarUrl: updatedRow.avatar_url,
        };
      }
    }

    // Продлеваем cookie при визите (скользящее окно 30 дней)
    const rawToken = authService.extractTokenFromRequest(req);
    if (rawToken) authService.setSessionCookie(res, rawToken, req);

    res.json({
      authenticated: true,
      user,
      profileData: db.getUserProfileData(user.id),
    });
  })
);

app.post('/api/auth/logout', (req, res) => {
  authService.logout(req, res);
  res.json({ ok: true });
});

// Редирект на официальную страницу входа Steam OpenID 2.0
app.get('/api/auth/steam', (req, res) => {
  const url = authService.buildSteamAuthUrl(req);
  res.redirect(url);
});

// Обработка возврата со страницы Steam OpenID
app.get('/api/auth/steam/callback', async (req, res) => {
  try {
    const user = await authService.handleSteamCallback(req);
    const session = authService.issueSession(user.id, req.get('user-agent'));
    authService.setSessionCookie(res, session.token, req);

    // Если в настройках Rust+ ещё не указан SteamID64 — удобно заполняем его реальным SteamID игрока
    if (user.steamId && !store.get('settings').server?.steamId) {
      store.update('settings', (s) => ({
        ...s,
        server: { ...s.server, steamId: user.steamId },
      }));
    }

    res.redirect('/?steamLogin=ok');
  } catch (e) {
    logger.error('steam-auth', `Ошибка входа через Steam: ${e.message}`, e);
    res.redirect(`/?authError=${encodeURIComponent(e.message || 'Ошибка входа через Steam')}`);
  }
});

// ---------- Middleware проверки авторизации для защищённых API и WebSockets ----------
app.use('/api', (req, res, next) => {
  if (
    req.path === '/health' ||
    req.path === '/bundle-status' ||
    req.path === '/logs/client' ||
    req.path === '/discord/incoming' ||
    req.path.startsWith('/auth/')
  ) {
    return next();
  }
  const verified = authService.verifyRequest(req);
  if (!verified) {
    return res.status(401).json({ error: 'Требуется вход в аккаунт', authRequired: true });
  }
  req.user = verified.user;
  req.sessionJti = verified.jti;
  next();
});

io.use((socket, next) => {
  const tokenFromHandshake =
    (socket.handshake.auth && socket.handshake.auth.token) ||
    authService.extractTokenFromRequest(socket.request);
  const verified = authService.verifyToken(tokenFromHandshake);
  if (!verified) {
    return next(new Error('unauthorized'));
  }
  socket.user = verified.user;
  next();
});

// ---------- Данные профиля пользователя в SQLite (Избранные серверы, тема, настройки) ----------
app.get('/api/user/profile', (req, res) => {
  res.json({
    user: req.user,
    profileData: db.getUserProfileData(req.user.id),
  });
});

app.put(
  '/api/user/profile',
  wrap(async (req, res) => {
    const profileData = db.updateUserProfileData(req.user.id, req.body || {});
    res.json({ ok: true, profileData });
  })
);

app.post(
  '/api/user/favorites',
  wrap(async (req, res) => {
    const { serverId, server: srv } = req.body || {};
    const list = db.addUserFavorite(req.user.id, serverId || (srv && srv.id), srv || null);
    res.json({
      ok: true,
      favorites: list.map((f) => f.serverId),
      favoriteItems: list,
    });
  })
);

app.delete(
  '/api/user/favorites/:serverId',
  wrap(async (req, res) => {
    const list = db.removeUserFavorite(req.user.id, req.params.serverId);
    res.json({
      ok: true,
      favorites: list.map((f) => f.serverId),
      favoriteItems: list,
    });
  })
);

// ---------- Состояние приложения и логи ----------
app.get('/api/state', (req, res) => res.json(core.snapshot()));
app.get('/api/items', (req, res) => res.json(allItems()));
app.get('/api/events', (req, res) => res.json(store.get('eventLog') || []));
app.delete('/api/events', (req, res) => {
  store.set('eventLog', []);
  core.broadcastState();
  res.json({ ok: true });
});
app.get('/api/logs', (req, res) => {
  res.json(logger.list({ limit: req.query.limit, level: req.query.level }));
});
app.delete('/api/logs', (req, res) => {
  logger.clear();
  res.json({ ok: true });
});

// ---------- Настройки сервера и интеграций ----------
function publicSettings() {
  const s = structuredClone(store.get('settings'));
  if (!s.apiKeys) s.apiKeys = { steamApiKey: '', rustMapsApiKey: '' };
  s.apiKeys.steamApiKeySet = Boolean(s.apiKeys.steamApiKey || process.env.STEAM_API_KEY);
  if (s.apiKeys.steamApiKey) s.apiKeys.steamApiKey = MASK;
  s.apiKeys.rustMapsApiKeySet = Boolean(s.apiKeys.rustMapsApiKey || process.env.RUSTMAPS_API_KEY);
  if (s.apiKeys.rustMapsApiKey) s.apiKeys.rustMapsApiKey = MASK;
  s.server.playerTokenSet = !!s.server.playerToken;
  if (s.server.playerToken) s.server.playerToken = MASK;
  s.telegram.botTokenSet = !!s.telegram.botToken;
  if (s.telegram.botToken) s.telegram.botToken = MASK;
  if (s.discord) {
    s.discord.botTokenSet = !!s.discord.botToken;
    if (s.discord.botToken) s.discord.botToken = MASK;
    s.discord.webhookUrlSet = !!s.discord.webhookUrl;
    if (s.discord.webhookUrl) s.discord.webhookUrl = MASK;
    s.discord.incomingSecretSet = !!s.discord.incomingSecret;
    if (s.discord.incomingSecret) s.discord.incomingSecret = MASK;
  }
  return s;
}

app.get('/api/settings', (req, res) => res.json(publicSettings()));
app.put(
  '/api/settings',
  wrap(async (req, res) => {
    const patch = req.body || {};
    const prev = store.get('settings');
    if (patch.apiKeys) {
      if (patch.apiKeys.steamApiKey === MASK) patch.apiKeys.steamApiKey = prev.apiKeys?.steamApiKey || '';
      if (patch.apiKeys.rustMapsApiKey === MASK) patch.apiKeys.rustMapsApiKey = prev.apiKeys?.rustMapsApiKey || '';
      delete patch.apiKeys.steamApiKeySet;
      delete patch.apiKeys.rustMapsApiKeySet;
      clearServerListCache();
      clearRustMapsCache();
    }
    if (patch.server && patch.server.playerToken === MASK) patch.server.playerToken = prev.server.playerToken;
    if (patch.telegram && patch.telegram.botToken === MASK) patch.telegram.botToken = prev.telegram.botToken;
    if (patch.discord) {
      if (patch.discord.botToken === MASK) patch.discord.botToken = prev.discord?.botToken || '';
      if (patch.discord.webhookUrl === MASK) patch.discord.webhookUrl = prev.discord?.webhookUrl || '';
      if (patch.discord.incomingSecret === MASK) patch.discord.incomingSecret = prev.discord?.incomingSecret || '';
      delete patch.discord.botTokenSet;
      delete patch.discord.webhookUrlSet;
      delete patch.discord.incomingSecretSet;
    }
    if (patch.server) delete patch.server.playerTokenSet;
    if (patch.telegram) delete patch.telegram.botTokenSet;
    const next = deepMerge(structuredClone(prev), patch);
    if (next.chat.prefix) next.chat.prefix = String(next.chat.prefix).slice(0, 3);
    store.set('settings', next);

    // Сохраняем копию пользовательских предпочтений чата/уведомлений в SQLite аккаунта
    if (req.user) {
      db.updateUserProfileData(req.user.id, {
        preferences: { chat: next.chat, notifications: next.notifications },
      });
    }

    if (patch.discord) {
      discord.restart().catch((e) => logger.error('discord', 'Ошибка перезапуска Discord-моста', e));
    }
    io.emit('settings', publicSettings());
    core.broadcastState();
    res.json(publicSettings());
  })
);

app.post(
  '/api/api-keys',
  wrap(async (req, res) => {
    const { steamApiKey, rustMapsApiKey } = req.body || {};
    store.update('settings', (s) => {
      const nextKeys = { ...(s.apiKeys || {}) };
      if (typeof steamApiKey === 'string' && steamApiKey !== MASK) {
        nextKeys.steamApiKey = steamApiKey.trim();
      }
      if (typeof rustMapsApiKey === 'string' && rustMapsApiKey !== MASK) {
        nextKeys.rustMapsApiKey = rustMapsApiKey.trim();
      }
      return { ...s, apiKeys: nextKeys };
    });
    clearServerListCache();
    clearRustMapsCache();
    io.emit('settings', publicSettings());
    core.broadcastState();
    res.json({ ok: true, apiKeysStatus: core.apiKeysStatus() });
  })
);

// ---------- Прямое подключение к серверу по протоколу Rust+ ----------
app.post(
  '/api/connect',
  wrap(async (req, res) => {
    const body = req.body || {};
    if (body.server) {
      const srv = { ...body.server };
      if (srv.playerToken === MASK) delete srv.playerToken;
      store.update('settings', (s) => ({ ...s, server: { ...s.server, ...srv } }));
    }
    await core.connectRustPlus();
    res.json({ ok: true, status: core.state.status, error: core.state.lastError });
  })
);
app.post(
  '/api/disconnect',
  wrap(async (req, res) => {
    await core.disconnect();
    res.json({ ok: true });
  })
);

// Сохранённые сопряжения Rust+
app.get('/api/servers', (req, res) => res.json(store.get('servers') || []));
app.post(
  '/api/servers',
  wrap(async (req, res) => {
    const s = req.body || {};
    const src = typeof s.raw === 'string' ? parsePairingJson(s.raw) : s;
    const srv = {
      name: src.name || `${src.ip}:${src.port}`,
      ip: src.ip,
      port: String(src.port),
      steamId: String(src.playerId || src.steamId || ''),
      playerToken: String(src.playerToken || ''),
      pairedAt: Date.now(),
    };
    if (!srv.ip || !srv.port || !srv.steamId || !srv.playerToken) {
      throw new Error('Нужны ip, port, playerId/steamId и playerToken');
    }
    store.update('servers', (list) => [
      srv,
      ...(list || []).filter((x) => !(x.ip === srv.ip && x.port === srv.port && x.steamId === srv.steamId)),
    ]);
    io.emit('servers', store.get('servers'));
    res.json(srv);
  })
);
app.post(
  '/api/servers/:idx/use',
  wrap(async (req, res) => {
    const srv = (store.get('servers') || [])[Number(req.params.idx)];
    if (!srv) throw new Error('Сервер не найден');
    store.update('settings', (s) => ({
      ...s,
      server: {
        ...s.server,
        name: srv.name,
        ip: srv.ip,
        port: srv.port,
        steamId: srv.steamId,
        playerToken: srv.playerToken,
      },
    }));
    await core.connectRustPlus();
    res.json({ ok: true });
  })
);
app.delete('/api/servers/:idx', (req, res) => {
  store.update('servers', (list) => (list || []).filter((_, i) => i !== Number(req.params.idx)));
  io.emit('servers', store.get('servers'));
  res.json({ ok: true });
});

function parsePairingJson(raw) {
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch (_) {
    const m = raw.match(/\{\s*"(?:img|ip|name|desc)"[\s\S]*?\}/);
    if (!m) throw new Error('Не удалось распознать JSON сопряжения');
    obj = JSON.parse(m[0]);
  }
  if (obj.appData) {
    const body = (obj.appData.find((x) => x.key === 'body') || {}).value;
    if (body) obj = JSON.parse(body);
  }
  if (typeof obj.body === 'string') obj = JSON.parse(obj.body);
  return obj;
}

// ---------- Прокси бесплатного списка серверов (Steam Web API + UDP A2S_RULES + RustMaps API v4) ----------
async function handleServerList(req, res) {
  const category = ['official', 'modded', 'community'].includes(req.query.category)
    ? req.query.category
    : 'all';
  const search = String(req.query.q || req.query.search || '').trim();
  const sort = req.query.sort === 'wipe' ? 'wipe' : 'players';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(40, Math.max(12, Number(req.query.pageSize) || 24));
  const { steamApiKey, rustMapsApiKey } = core.getApiKeys();

  if (!steamApiKey) {
    return res.json({
      items: [],
      counts: { all: 0, official: 0, modded: 0, community: 0 },
      page: 1,
      pageSize,
      totalFiltered: 0,
      hasMore: false,
      requiresSteamKey: true,
      apiKeysStatus: core.apiKeysStatus(),
      activeServerId: core.state.selectedServer?.id || null,
    });
  }

  const out = await fetchRustServers({
    steamApiKey,
    rustMapsApiKey,
    search,
    category,
    page,
    pageSize,
    sort,
    limit: search ? 5000 : 8000,
  });

  res.json({
    ...out,
    requiresSteamKey: false,
    apiKeysStatus: core.apiKeysStatus(),
    activeServerId:
      (core.state.selectedServer && core.state.selectedServer.id) ||
      (core.state.info && core.state.info.id) ||
      null,
  });
}

app.get('/api/catalog', wrap(handleServerList));
app.get('/api/servers/list', wrap(handleServerList));

app.post(
  '/api/catalog/select',
  wrap(async (req, res) => {
    const body = req.body || {};
    const target = body.server || body.serverId;
    if (!target) throw new Error('Не указан сервер для выбора');
    const selected = await core.selectCatalogServer(target);
    if (req.user) {
      db.updateUserProfileData(req.user.id, { selectedServer: selected });
    }
    res.json({ ok: true, server: selected });
  })
);

// ---------- Карта (Rust+ JPEG и CORS-прокси для RustMaps thumbnailUrl) ----------
app.get('/api/map/image', (req, res) => {
  const img = core.bridge && core.bridge.getMapImage ? core.bridge.getMapImage() : null;
  if (!img) {
    return res.status(404).json({ error: 'Живая карта Rust+ не загружена' });
  }
  res.set('Cache-Control', 'no-cache');
  res.type(img.mime).sendFile(img.file);
});

app.post(
  '/api/map/refresh',
  wrap(async (req, res) => {
    if (core.bridge && core.state.status === 'connected') {
      await core.bridge.refreshMap();
      return res.json({ ok: true, source: 'rustplus' });
    }
    if (core.state.selectedServer) {
      const { steamApiKey, rustMapsApiKey } = core.getApiKeys();
      const srv = await fetchRustServerDetails(core.state.selectedServer, {
        steamApiKey,
        rustMapsApiKey,
      });
      core._applySelectedServer(srv);
      core.broadcastState();
      return res.json({ ok: true, source: 'steam', server: srv });
    }
    throw new Error('Сервер не выбран');
  })
);

function isSafeExternalUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '0.0.0.0' ||
      h.endsWith('.local') ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

app.get('/api/map/proxy-image', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
    return res.status(400).json({ error: 'Некорректный URL изображения карты' });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const upstream = await fetch(rawUrl, {
      signal: controller.signal,
      headers: {
        Accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8',
        'User-Agent': 'RustCompanionApp/2.1',
      },
    });
    if (!upstream.ok) {
      return res.status(upstream.status === 404 ? 404 : 502).end();
    }
    const contentType = upstream.headers.get('content-type') || 'image/png';
    if (!contentType.startsWith('image/')) {
      return res.status(502).json({ error: 'Ответ источника не является изображением' });
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'public, max-age=3600');
    res.type(contentType).send(buf);
  } catch (e) {
    logger.warn('map-proxy', `Не удалось загрузить thumbnail карты (${rawUrl}): ${e.message}`);
    res.status(502).end();
  } finally {
    clearTimeout(timer);
  }
});

// ---------- Чат ----------
app.get('/api/chat', (req, res) => res.json(core.state.chat));
app.post(
  '/api/chat',
  wrap(async (req, res) => {
    const msg = String((req.body && req.body.message) || '').trim();
    if (!msg) throw new Error('Пустое сообщение');
    await core.sendChat(msg);
    res.json({ ok: true });
  })
);

// ---------- Таймеры и пресеты ----------
app.get('/api/timers', (req, res) => res.json(core.timers.list()));
app.post(
  '/api/timers',
  wrap(async (req, res) => {
    const { name, minutes, seconds, presetId, announce } = req.body || {};
    let durationMs = (Number(minutes) || 0) * 60_000 + (Number(seconds) || 0) * 1000;
    let tName = name;
    if (presetId) {
      const p = (store.get('presets') || []).find((x) => x.id === presetId);
      if (!p) throw new Error('Пресет не найден');
      durationMs = p.minutes * 60_000;
      tName = p.name;
    }
    const creator = (req.user && req.user.displayName) || 'Приложение';
    const t = core.timers.create({ name: tName, durationMs, createdBy: creator, source: 'ui', presetId });
    if (announce && core.bridge && core.state.status === 'connected') {
      core.bridge
        .sendTeamMessage(`⏱ Таймер "${t.name}" запущен на ${Math.round(durationMs / 60000)} мин`)
        .catch(() => {});
    }
    res.json(t);
  })
);
app.delete('/api/timers/:id', (req, res) => {
  const t = core.timers.cancel(req.params.id);
  res.json({ ok: !!t });
});
app.get('/api/presets', (req, res) => res.json(store.get('presets')));
app.put(
  '/api/presets',
  wrap(async (req, res) => {
    const list = Array.isArray(req.body) ? req.body : [];
    const reserved = [
      'timer',
      't',
      'timers',
      'cancel',
      'stop',
      'pop',
      'online',
      'time',
      'events',
      'help',
      'drop',
      'airdrop',
    ];
    const seen = new Set();
    const clean = list.map((p, i) => {
      const command = String(p.command || '')
        .replace(/^[!/.]/, '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '');
      if (!command) throw new Error(`Пресет #${i + 1}: пустая команда`);
      if (reserved.includes(command)) throw new Error(`Команда "${command}" зарезервирована`);
      if (seen.has(command)) throw new Error(`Команда "${command}" повторяется`);
      seen.add(command);
      const minutes = Number(p.minutes);
      if (!(minutes > 0 && minutes <= 10080)) throw new Error(`Пресет "${command}": некорректные минуты`);
      return {
        id: p.id || command,
        command,
        name: String(p.name || command).slice(0, 64),
        minutes,
        enabled: p.enabled !== false,
      };
    });
    store.set('presets', clean);
    io.emit('presets', clean);
    res.json(clean);
  })
);

// ---------- Умные устройства ----------
app.get('/api/devices', (req, res) => res.json(core.getDevices()));
app.post('/api/devices', wrap(async (req, res) => res.json(await core.addDevice(req.body || {}))));
app.patch('/api/devices/:id', wrap(async (req, res) => res.json(core.updateDevice(req.params.id, req.body || {}))));
app.delete('/api/devices/:id', (req, res) => {
  core.removeDevice(req.params.id);
  res.json({ ok: true });
});
app.post(
  '/api/devices/:id/switch',
  wrap(async (req, res) => {
    await core.setSwitch(Number(req.params.id), !!(req.body && req.body.value));
    res.json({ ok: true });
  })
);
app.post(
  '/api/devices/:id/refresh',
  wrap(async (req, res) => res.json(await core.refreshDevice(Number(req.params.id))))
);
app.post(
  '/api/devices/group/switch',
  wrap(async (req, res) => {
    const { group, value } = req.body || {};
    const list = core.getDevices().filter((d) => d.type === 'switch' && (!group || d.group === group));
    for (const d of list) await core.setSwitch(d.entityId, !!value);
    res.json({ ok: true, count: list.length });
  })
);

// ---------- Тревоги ----------
app.post('/api/alarm/test', (req, res) => res.json(core.testAlarm()));
app.post('/api/alarm/ack', (req, res) => {
  core.ackAlarm();
  res.json({ ok: true });
});

// ---------- Push / Telegram ----------
app.get('/api/push/key', (req, res) =>
  res.json({ publicKey: notifier.publicKey, subscriptions: notifier.subscriptionCount() })
);
app.post(
  '/api/push/subscribe',
  wrap(async (req, res) => {
    notifier.addSubscription(req.body && req.body.subscription, {
      ua: req.get('user-agent'),
      userId: req.user?.id,
    });
    res.json({ ok: true, subscriptions: notifier.subscriptionCount() });
  })
);
app.post(
  '/api/push/unsubscribe',
  wrap(async (req, res) => {
    notifier.removeSubscription(req.body && req.body.endpoint);
    res.json({ ok: true });
  })
);
app.post(
  '/api/push/test',
  wrap(async (req, res) => {
    const r = await notifier.push({
      title: '🔔 Rust Companion',
      body: 'Проверка Web Push уведомлений успешна!',
      tag: 'test',
      url: '/',
    });
    res.json(r);
  })
);
app.post(
  '/api/telegram/test',
  wrap(async (req, res) => {
    const { botToken, chatId } = req.body || {};
    const r = await notifier.telegram('✅ <b>Rust Companion</b>: Telegram-уведомления настроены!', {
      force: true,
      botToken: botToken && botToken !== MASK ? botToken : undefined,
      chatId: chatId || undefined,
    });
    if (!r.ok) throw new Error(r.error || 'Ошибка Telegram');
    res.json(r);
  })
);

// ---------- Discord-бот и Webhooks ----------
app.get('/api/discord/status', (req, res) => res.json(discord.status()));

app.post(
  '/api/discord/test',
  wrap(async (req, res) => {
    const body = req.body || {};
    if (body.webhookUrl && body.webhookUrl !== MASK) {
      const r = await fetch(String(body.webhookUrl).trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'Rust+ Companion',
          content: '✅ Проверка Discord Webhook успешна! Сообщения из чата Rust будут приходить сюда.',
        }),
      });
      if (!r.ok) throw new Error(`Discord Webhook HTTP ${r.status}`);
      return res.json({ ok: true, via: 'webhook' });
    }
    res.json(await discord.test());
  })
);

app.post(
  '/api/discord/incoming',
  wrap(async (req, res) => {
    const cfg = store.get('settings').discord || {};
    if (cfg.incomingSecret) {
      const provided = req.get('x-discord-secret') || (req.body && req.body.secret) || req.query.secret;
      if (provided !== cfg.incomingSecret) {
        const err = new Error('Неверный секрет входящего Discord-вебхука');
        err.status = 401;
        throw err;
      }
    }
    const { author, username, text, content } = req.body || {};
    discord.receiveExternal({
      author: author || username || 'Discord',
      text: text || content || '',
    });
    res.json({ ok: true });
  })
);

// ---------- Фронтенд (проверка готовности бандла + Fallback-страница) ----------
app.get('/fallback', (req, res) => {
  const bundle = checkBundleReadiness(DIST);
  res
    .status(200)
    .set('Cache-Control', 'no-store')
    .type('text/html')
    .send(
      renderFallbackPage({
        bundle,
        state: core.snapshot(),
        discordStatus: discord.status(),
        logs: logger.list({ limit: 30 }),
        port: activePort,
      })
    );
});

app.use('/assets', (req, res) => {
  const assetsDir = path.join(DIST, 'assets');
  if (!fs.existsSync(assetsDir)) return res.status(404).type('text/plain').send('Assets bundle not built');
  express.static(assetsDir, {
    immutable: true,
    maxAge: '7d',
    fallthrough: false,
  })(req, res, (err) => {
    logger.warn('bundle', `Запрошен отсутствующий чанк /assets${req.path}`);
    res.status(err?.status || 404).type('text/plain').send('Asset chunk not found');
  });
});

app.use(
  express.static(DIST, {
    index: false,
    setHeaders: (res, file) => {
      if (file.endsWith('sw.js') || file.endsWith('index.html') || file.endsWith('manifest.webmanifest')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
    },
  })
);

app.get(/^\/(?!api|socket\.io).*/, (req, res) => {
  if (/\.(js|mjs|css|map|png|jpg|jpeg|svg|ico|woff2?)$/i.test(req.path)) {
    return res.status(404).type('text/plain').send('Static file not found');
  }
  const bundle = checkBundleReadiness(DIST);
  if (!bundle.ready) {
    logger.warn('bundle', `Бандл не готов (${bundle.reason}) — отдаю Fallback-страницу`);
    return res
      .status(503)
      .set('Cache-Control', 'no-store')
      .type('text/html')
      .send(
        renderFallbackPage({
          bundle,
          state: core.snapshot(),
          discordStatus: discord.status(),
          logs: logger.list({ limit: 30 }),
          port: activePort,
        })
      );
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(DIST, 'index.html'));
});

// ---------- Socket.io ----------
io.on('connection', (socket) => {
  socket.emit('state', core.snapshot());
  socket.emit('settings', publicSettings());
  socket.emit('discordStatus', discord.status());
});

// ---------- Проверка доступности порта и запуск сервера ----------
async function boot() {
  const initBundle = checkBundleReadiness(DIST);
  if (initBundle.ready) {
    logger.info('bundle', `Фронтенд-бандл проверен (${initBundle.assets.length} ассетов готовы)`);
  } else {
    logger.warn('bundle', `Фронтенд-бандл не готов: ${initBundle.reason}. Будет показана Fallback-страница.`);
  }

  const portInfo = await resolveAvailablePort(PREFERRED_PORT, {
    strict: STRICT_PORT,
    dataDir: DATA_DIR,
    logger,
  });
  activePort = portInfo.port;

  server.on('error', (err) => {
    logger.error('http', `Ошибка HTTP-сервера на порту ${activePort}: ${err.message}`, err);
  });

  server.listen(activePort, () => {
    console.log(`\n🦀 Rust Companion backend: ${getBaseUrl()}`);
    if (portInfo.changed) {
      console.log(`   ⚠️ Порт ${PREFERRED_PORT} был занят — сервер автоматически запущен на порту ${activePort}`);
    }
    console.log(`   БД аккаунтов: SQLite (${db.dbPath}) | Сессии: 30 дней (HttpOnly JWT Cookie)`);
    console.log(`   Steam OpenID Callback: ${getBaseUrl()}/api/auth/steam/callback`);
    console.log(
      `   Ключи: STEAM_API_KEY=${core.apiKeysStatus().steamKeyConfigured ? 'ДА' : 'НЕ ЗАДАН'} | RUSTMAPS_API_KEY=${
        core.apiKeysStatus().rustMapsKeyConfigured ? 'ДА' : 'НЕ ЗАДАН'
      }`
    );
    core.init().catch((e) => logger.error('core', 'Ошибка инициализации ядра', e));
    discord.restart().catch((e) => logger.error('discord', 'Ошибка запуска Discord-моста', e));
  });
}

boot().catch((e) => {
  logger.error('boot', `Критическая ошибка запуска: ${e.message}`, e);
  process.exit(1);
});

function shutdown() {
  console.log('\nЗавершение...');
  store.flush();
  Promise.allSettled([core.stopAll(), discord.stop()]).finally(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (e) =>
  logger.error('process', `UnhandledRejection: ${e && e.message ? e.message : e}`, e)
);
process.on('uncaughtException', (e) =>
  logger.error('process', `UncaughtException: ${e && e.message ? e.message : e}`, e)
);
