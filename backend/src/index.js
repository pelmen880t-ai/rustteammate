'use strict';
/**
 * Rust+ Companion — Backend Entrypoint.
 *
 * Архитектура:
 *  - Единая SQLite база данных (DATA_DIR/app.sqlite в режиме WAL) со строгой привязкой всех
 *    настроек (Telegram, Discord, Rust+ серверы, FCM, Smart Home, пресеты, таймеры, избранное) к steam_id.
 *  - Постоянные 30-дневные сессии в SQLite + HttpOnly cookie (secure + SameSite=None для HTTPS / Railway / Telegram Mini App).
 *  - Автоматическое восстановление всех активных Rust+ соединений, FCM, таймеров и Discord-мостов при старте сервера.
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
const { Notifier, escapeHtml } = require('./services/notifier');
const { CoreManager } = require('./services/core');
const { FcmListener } = require('./services/fcmListener');
const { Logger } = require('./services/logger');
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

// Единая папка хранения SQLite БД, логов и временных карт (для Railway Volume задайте DATA_DIR=/data)
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

const ROOT = path.join(__dirname, '..');
const DIST = path.resolve(ROOT, '..', 'frontend', 'dist');
const MASK = '••••••••';

const logger = new Logger(DATA_DIR);
const db = new AppDatabase(DATA_DIR);
loadExternal(DATA_DIR);

const notifier = new Notifier(db, {
  vapidSubject: process.env.VAPID_SUBJECT,
  logger,
});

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

const fcmFile = path.resolve(
  process.env.FCM_CONFIG_FILE || path.join(DATA_DIR, 'rustplus.config.json')
);
const globalFcm = new FcmListener(fcmFile);
globalFcm.start();

const coreManager = new CoreManager({
  db,
  notifier,
  io,
  dataDir: DATA_DIR,
  globalFcm,
  logger,
});

const authService = new AuthService({
  db,
  sessionSecret: process.env.SESSION_SECRET,
  getSteamApiKey: () => db.getGlobalApiKeys().steamApiKey,
  getBaseUrl,
  logger,
});

app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    logger.warn('api', `${req.method} ${req.originalUrl}: ${e.message || e}`);
    res.status(e.status || 400).json({ ok: false, error: e.message || String(e) });
  });

/**
 * Формирует безопасный объект настроек пользователя из SQLite для отправки на фронтенд
 * (секретные токены маскируются символами ••••••••, но выставляются точные флаги *Set).
 */
function publicSettingsFor(steamId) {
  const full = db.getFullAccountSettings(steamId);
  const rp = db.getRustPlusSettings(steamId);

  return {
    steamId: full.steamId,
    theme: full.theme,
    customTheme: full.customTheme,
    soundEnabled: full.soundEnabled,
    apiKeys: {
      steamApiKey: full.apiKeys.userSteamApiKey ? MASK : '',
      steamApiKeySet: Boolean(full.apiKeys.steamApiKey),
      rustMapsApiKey: full.apiKeys.userRustMapsApiKey ? MASK : '',
      rustMapsApiKeySet: Boolean(full.apiKeys.rustMapsApiKey),
    },
    server: {
      name: full.server.name || '',
      ip: full.server.ip || '',
      port: full.server.port || '',
      steamId: full.server.steamId || '',
      playerToken: full.server.playerToken ? MASK : '',
      playerTokenSet: Boolean(full.server.playerToken),
      useFacepunchProxy: Boolean(full.server.useFacepunchProxy),
      autoConnect: Boolean(full.server.autoConnect),
      fcmConfigured: Boolean(rp.fcmCredentials),
      updatedAt: full.server.updatedAt || null,
    },
    telegram: {
      enabled: Boolean(full.telegram.enabled),
      botToken: full.telegram.botToken ? MASK : '',
      botTokenSet: Boolean(full.telegram.botToken),
      chatId: full.telegram.chatId || '',
      alarms: Boolean(full.telegram.alarms),
      events: Boolean(full.telegram.events),
      updatedAt: full.telegram.updatedAt || null,
    },
    discord: {
      enabled: Boolean(full.discord.enabled),
      webhookUrl: full.discord.webhookUrl ? MASK : '',
      webhookUrlSet: Boolean(full.discord.webhookUrl),
      botToken: full.discord.botToken ? MASK : '',
      botTokenSet: Boolean(full.discord.botToken),
      channelId: full.discord.channelId || '',
      incomingSecret: full.discord.incomingSecret ? MASK : '',
      incomingSecretSet: Boolean(full.discord.incomingSecret),
      rustPrefix: full.discord.rustPrefix || '[DC]',
      relayRustToDiscord: Boolean(full.discord.relayRustToDiscord),
      relayDiscordToRust: Boolean(full.discord.relayDiscordToRust),
      relayAlarms: Boolean(full.discord.relayAlarms),
      relayEvents: Boolean(full.discord.relayEvents),
      updatedAt: full.discord.updatedAt || null,
    },
    chat: full.chat,
    notifications: full.notifications,
  };
}

function stripMaskedField(val) {
  if (val === undefined || val === MASK) return undefined;
  return val;
}

// ---------- Публичные эндпоинты диагностики ----------

app.get('/api/health', (req, res) => {
  const bundle = checkBundleReadiness(DIST);
  res.json({
    ok: true,
    port: activePort,
    baseUrl: getBaseUrl(req),
    dataDir: DATA_DIR,
    sqlitePath: db.dbPath,
    bundleReady: bundle.ready,
    activeAccountRuntimes: coreManager.cores.size,
    version: '2.2.0',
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

// ---------- Система аккаунтов (Steam OpenID, Регистрация/Вход, 30-дн. SQLite сессия, Выход) ----------

app.post(
  '/api/auth/register',
  wrap(async (req, res) => {
    const user = await authService.register(req.body || {});
    const session = authService.issueSession(user.id, req.get('user-agent'));
    authService.setSessionCookie(res, session.token, req);
    await coreManager.ensureInitialized(session.steamId);
    res.json({
      ok: true,
      user,
      steamId: session.steamId,
      token: session.token,
      profileData: db.getUserProfileData(session.steamId),
      settings: publicSettingsFor(session.steamId),
    });
  })
);

app.post(
  '/api/auth/login',
  wrap(async (req, res) => {
    const user = await authService.login(req.body || {});
    const session = authService.issueSession(user.id, req.get('user-agent'));
    authService.setSessionCookie(res, session.token, req);
    await coreManager.ensureInitialized(session.steamId);
    res.json({
      ok: true,
      user,
      steamId: session.steamId,
      token: session.token,
      profileData: db.getUserProfileData(session.steamId),
      settings: publicSettingsFor(session.steamId),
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

    let { user, steamId, jti } = verified;
    const globalKeys = db.getGlobalApiKeys();

    if (user.steamId && !user.avatarUrl && globalKeys.steamApiKey) {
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

    const rawToken = authService.extractTokenFromRequest(req);
    if (rawToken) authService.renewSession(jti, res, rawToken, req);

    await coreManager.ensureInitialized(steamId);

    res.json({
      authenticated: true,
      user,
      steamId,
      profileData: db.getUserProfileData(steamId),
      settings: publicSettingsFor(steamId),
    });
  })
);

app.post('/api/auth/logout', (req, res) => {
  authService.logout(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/steam', (req, res) => {
  const url = authService.buildSteamAuthUrl(req);
  res.redirect(url);
});

app.get('/api/auth/steam/callback', async (req, res) => {
  try {
    const user = await authService.handleSteamCallback(req);
    const session = authService.issueSession(user.id, req.get('user-agent'));
    authService.setSessionCookie(res, session.token, req);

    // Если у аккаунта ещё не заполнен SteamID64 в настройках Rust+ — записываем его в SQLite через UPSERT
    const rp = db.getRustPlusSettings(session.steamId);
    if (user.steamId && !rp.steamId) {
      db.upsertRustPlusSettings(session.steamId, { steamId: user.steamId });
    }

    await coreManager.ensureInitialized(session.steamId);

    // Передаём токен также в hash-фрагменте для 100% работы внутри iOS WKWebView / Telegram Mini App
    res.redirect(`/?steamLogin=ok#rc_session=${encodeURIComponent(session.token)}`);
  } catch (e) {
    logger.error('steam-auth', `Ошибка входа через Steam: ${e.message}`, e);
    res.redirect(`/?authError=${encodeURIComponent(e.message || 'Ошибка входа через Steam')}`);
  }
});

// ---------- Middleware авторизации для защищённых API и WebSockets ----------

app.use('/api', async (req, res, next) => {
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
  req.steamId = verified.steamId;
  req.sessionJti = verified.jti;
  try {
    req.accountCore = await coreManager.ensureInitialized(verified.steamId);
    next();
  } catch (e) {
    next(e);
  }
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
  socket.steamId = verified.steamId;
  next();
});

// ---------- Профиль пользователя и избранные серверы (в SQLite по steam_id) ----------

app.get('/api/user/profile', (req, res) => {
  res.json({
    user: req.user,
    steamId: req.steamId,
    profileData: db.getUserProfileData(req.steamId),
  });
});

app.put(
  '/api/user/profile',
  wrap(async (req, res) => {
    const profileData = db.updateUserProfileData(req.steamId, req.body || {});
    req.accountCore.broadcast('settings', publicSettingsFor(req.steamId));
    res.json({ ok: true, savedAt: Date.now(), profileData });
  })
);

app.post(
  '/api/user/favorites',
  wrap(async (req, res) => {
    const { serverId, server: srv } = req.body || {};
    const list = db.addUserFavorite(req.steamId, serverId || (srv && srv.id), srv || null);
    const favorites = list.map((f) => f.serverId);
    req.accountCore.broadcast('favorites', favorites);
    res.json({
      ok: true,
      favorites,
      favoriteItems: list,
    });
  })
);

app.delete(
  '/api/user/favorites/:serverId',
  wrap(async (req, res) => {
    const list = db.removeUserFavorite(req.steamId, req.params.serverId);
    const favorites = list.map((f) => f.serverId);
    req.accountCore.broadcast('favorites', favorites);
    res.json({
      ok: true,
      favorites,
      favoriteItems: list,
    });
  })
);

// ---------- Состояние аккаунта и логи ----------

app.get('/api/state', (req, res) => res.json(req.accountCore.snapshot()));
app.get('/api/items', (req, res) => res.json(allItems()));
app.get('/api/events', (req, res) => res.json(db.getPreferences(req.steamId).eventLog || []));
app.delete('/api/events', (req, res) => {
  req.accountCore.clearEvents();
  res.json({ ok: true });
});
app.get('/api/logs', (req, res) => {
  res.json(logger.list({ limit: req.query.limit, level: req.query.level }));
});
app.delete('/api/logs', (req, res) => {
  logger.clear();
  res.json({ ok: true });
});

// ---------- Настройки аккаунта в SQLite (изолированные UPSERT по блокам) ----------

app.get('/api/settings', (req, res) => {
  res.json(publicSettingsFor(req.steamId));
});

/** Атомарный UPSERT только настроек Telegram-бота (не затрагивает Discord и Rust+) */
app.put(
  '/api/settings/telegram',
  wrap(async (req, res) => {
    const body = req.body || {};
    db.upsertTelegramSettings(req.steamId, {
      enabled: body.enabled,
      botToken: stripMaskedField(body.botToken),
      chatId: body.chatId,
      alarms: body.alarms,
      events: body.events,
    });
    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('settings', pub);
    res.json({ ok: true, savedAt: Date.now(), settings: pub });
  })
);

/** Атомарный UPSERT только настроек Discord (не затрагивает Telegram и Rust+) */
app.put(
  '/api/settings/discord',
  wrap(async (req, res) => {
    const body = req.body || {};
    db.upsertDiscordSettings(req.steamId, {
      enabled: body.enabled,
      webhookUrl: stripMaskedField(body.webhookUrl),
      botToken: stripMaskedField(body.botToken),
      channelId: body.channelId,
      incomingSecret: stripMaskedField(body.incomingSecret),
      rustPrefix: body.rustPrefix,
      relayRustToDiscord: body.relayRustToDiscord,
      relayDiscordToRust: body.relayDiscordToRust,
      relayAlarms: body.relayAlarms,
      relayEvents: body.relayEvents,
    });
    req.accountCore.discord
      .restart()
      .catch((e) => logger.error('discord', `[${req.steamId}] Ошибка перезапуска Discord`, e));
    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('settings', pub);
    req.accountCore.broadcastState();
    res.json({ ok: true, savedAt: Date.now(), settings: pub });
  })
);

/** Атомарный UPSERT только настроек Rust+ и FCM (не затрагивает Telegram и Discord) */
app.put(
  '/api/settings/rustplus',
  wrap(async (req, res) => {
    const body = req.body || {};
    db.upsertRustPlusSettings(req.steamId, {
      name: body.name,
      ip: body.ip,
      port: body.port,
      steamId: body.steamId,
      playerToken: stripMaskedField(body.playerToken),
      useFacepunchProxy: body.useFacepunchProxy,
    });
    if (body.fcmCredentials !== undefined) {
      const parsedFcm =
        typeof body.fcmCredentials === 'string' && body.fcmCredentials.trim()
          ? JSON.parse(body.fcmCredentials)
          : body.fcmCredentials || null;
      req.accountCore.updateFcmCredentials(parsedFcm);
    }
    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('settings', pub);
    req.accountCore.broadcast('servers', req.accountCore.snapshot().servers);
    res.json({ ok: true, savedAt: Date.now(), settings: pub });
  })
);

/** Комплексное обновление настроек (вызывает UPSERT только для переданных секций) */
app.put(
  '/api/settings',
  wrap(async (req, res) => {
    const patch = req.body || {};

    if (patch.telegram && typeof patch.telegram === 'object') {
      db.upsertTelegramSettings(req.steamId, {
        enabled: patch.telegram.enabled,
        botToken: stripMaskedField(patch.telegram.botToken),
        chatId: patch.telegram.chatId,
        alarms: patch.telegram.alarms,
        events: patch.telegram.events,
      });
    }

    if (patch.discord && typeof patch.discord === 'object') {
      db.upsertDiscordSettings(req.steamId, {
        enabled: patch.discord.enabled,
        webhookUrl: stripMaskedField(patch.discord.webhookUrl),
        botToken: stripMaskedField(patch.discord.botToken),
        channelId: patch.discord.channelId,
        incomingSecret: stripMaskedField(patch.discord.incomingSecret),
        rustPrefix: patch.discord.rustPrefix,
        relayRustToDiscord: patch.discord.relayRustToDiscord,
        relayDiscordToRust: patch.discord.relayDiscordToRust,
        relayAlarms: patch.discord.relayAlarms,
        relayEvents: patch.discord.relayEvents,
      });
      req.accountCore.discord
        .restart()
        .catch((e) => logger.error('discord', `[${req.steamId}] Ошибка перезапуска Discord`, e));
    }

    if (patch.server && typeof patch.server === 'object') {
      db.upsertRustPlusSettings(req.steamId, {
        name: patch.server.name,
        ip: patch.server.ip,
        port: patch.server.port,
        steamId: patch.server.steamId,
        playerToken: stripMaskedField(patch.server.playerToken),
        useFacepunchProxy: patch.server.useFacepunchProxy,
      });
    }

    const prefPatch = {};
    if (patch.chat && typeof patch.chat === 'object') {
      prefPatch.chat = {
        ...patch.chat,
        prefix: patch.chat.prefix ? String(patch.chat.prefix).slice(0, 3) : '!',
      };
    }
    if (patch.notifications && typeof patch.notifications === 'object') {
      prefPatch.notifications = patch.notifications;
    }
    if (patch.apiKeys && typeof patch.apiKeys === 'object') {
      const nextApiKeys = {};
      const stKey = stripMaskedField(patch.apiKeys.steamApiKey);
      const rmKey = stripMaskedField(patch.apiKeys.rustMapsApiKey);
      if (stKey !== undefined) nextApiKeys.steamApiKey = String(stKey).trim();
      if (rmKey !== undefined) nextApiKeys.rustMapsApiKey = String(rmKey).trim();
      if (Object.keys(nextApiKeys).length > 0) {
        prefPatch.apiKeys = nextApiKeys;
        db.setGlobalApiKeys(nextApiKeys);
        clearServerListCache();
        clearRustMapsCache();
      }
    }
    if (Object.keys(prefPatch).length > 0) {
      db.upsertPreferences(req.steamId, prefPatch);
    }

    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('settings', pub);
    req.accountCore.broadcastState();
    res.json(pub);
  })
);

app.post(
  '/api/api-keys',
  wrap(async (req, res) => {
    const { steamApiKey, rustMapsApiKey } = req.body || {};
    const nextKeys = {};
    if (typeof steamApiKey === 'string' && steamApiKey !== MASK) {
      nextKeys.steamApiKey = steamApiKey.trim();
    }
    if (typeof rustMapsApiKey === 'string' && rustMapsApiKey !== MASK) {
      nextKeys.rustMapsApiKey = rustMapsApiKey.trim();
    }
    if (Object.keys(nextKeys).length > 0) {
      db.upsertPreferences(req.steamId, { apiKeys: nextKeys });
      db.setGlobalApiKeys(nextKeys);
      clearServerListCache();
      clearRustMapsCache();
    }
    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('settings', pub);
    req.accountCore.broadcastState();
    res.json({ ok: true, apiKeysStatus: req.accountCore.apiKeysStatus(), settings: pub });
  })
);

// ---------- Подключение к серверу по протоколу Rust+ и спаренные серверы (в SQLite) ----------

app.post(
  '/api/connect',
  wrap(async (req, res) => {
    const body = req.body || {};
    if (body.server && typeof body.server === 'object') {
      db.upsertRustPlusSettings(req.steamId, {
        name: body.server.name,
        ip: body.server.ip,
        port: body.server.port,
        steamId: body.server.steamId,
        playerToken: stripMaskedField(body.server.playerToken),
        useFacepunchProxy: body.server.useFacepunchProxy,
        autoConnect: true,
      });
    }
    await req.accountCore.connectRustPlus();
    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('settings', pub);
    res.json({
      ok: true,
      status: req.accountCore.state.status,
      error: req.accountCore.state.lastError,
      settings: pub,
    });
  })
);

app.post(
  '/api/disconnect',
  wrap(async (req, res) => {
    await req.accountCore.disconnect();
    res.json({ ok: true });
  })
);

app.get('/api/servers', (req, res) => {
  res.json(req.accountCore.snapshot().servers);
});

app.post(
  '/api/servers',
  wrap(async (req, res) => {
    const s = req.body || {};
    const src = typeof s.raw === 'string' ? parsePairingJson(s.raw) : s;
    const saved = db.upsertPairedServer(req.steamId, {
      name: src.name || `${src.ip}:${src.port}`,
      ip: src.ip,
      port: String(src.port),
      steamId: String(src.playerId || src.steamId || (/^7656\d{13}$/.test(req.steamId) ? req.steamId : '')),
      playerToken: String(src.playerToken || ''),
      useFacepunchProxy: Boolean(src.useFacepunchProxy),
      isActive: true,
    });

    db.upsertRustPlusSettings(req.steamId, {
      name: saved.name,
      ip: saved.ip,
      port: saved.port,
      steamId: saved.steamId,
      playerToken: saved.playerToken,
      useFacepunchProxy: saved.useFacepunchProxy,
    });

    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('servers', req.accountCore.snapshot().servers);
    req.accountCore.broadcast('settings', pub);
    res.json({
      ok: true,
      server: { ...saved, playerToken: MASK, playerTokenSet: true },
      settings: pub,
    });
  })
);

app.post(
  '/api/servers/:keyOrIdx/use',
  wrap(async (req, res) => {
    const active = db.activatePairedServer(req.steamId, req.params.keyOrIdx);
    await req.accountCore.connectRustPlus();
    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('servers', req.accountCore.snapshot().servers);
    req.accountCore.broadcast('settings', pub);
    res.json({ ok: true, server: { ...active, playerToken: MASK }, settings: pub });
  })
);

app.delete('/api/servers/:keyOrIdx', (req, res) => {
  db.removePairedServer(req.steamId, req.params.keyOrIdx);
  const list = req.accountCore.snapshot().servers;
  req.accountCore.broadcast('servers', list);
  res.json({ ok: true, servers: list });
});

function parsePairingJson(raw) {
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    const m = raw.match(/\{\s*"(?:img|ip|name|desc|playerToken)"[\s\S]*?\}/);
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

// ---------- Каталог живых серверов (Steam Web API + UDP A2S_RULES + RustMaps API v4) ----------

async function handleServerList(req, res) {
  const category = ['official', 'modded', 'community'].includes(req.query.category)
    ? req.query.category
    : 'all';
  const search = String(req.query.q || req.query.search || '').trim();
  const sort = req.query.sort === 'wipe' ? 'wipe' : 'players';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(40, Math.max(12, Number(req.query.pageSize) || 24));
  const { steamApiKey, rustMapsApiKey } = req.accountCore.getApiKeys();

  if (!steamApiKey) {
    return res.json({
      items: [],
      counts: { all: 0, official: 0, modded: 0, community: 0 },
      page: 1,
      pageSize,
      totalFiltered: 0,
      hasMore: false,
      requiresSteamKey: true,
      apiKeysStatus: req.accountCore.apiKeysStatus(),
      activeServerId: req.accountCore.state.selectedServer?.id || null,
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
    apiKeysStatus: req.accountCore.apiKeysStatus(),
    activeServerId:
      (req.accountCore.state.selectedServer && req.accountCore.state.selectedServer.id) ||
      (req.accountCore.state.info && req.accountCore.state.info.id) ||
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
    const selected = await req.accountCore.selectCatalogServer(target);
    res.json({ ok: true, server: selected });
  })
);

// ---------- Карта (Rust+ JPEG и CORS-прокси для RustMaps HD/5K) ----------

app.get('/api/map/image', (req, res) => {
  const img =
    req.accountCore.bridge && req.accountCore.bridge.getMapImage
      ? req.accountCore.bridge.getMapImage()
      : null;
  if (!img) {
    return res.status(404).json({ error: 'Живая карта Rust+ не загружена' });
  }
  res.set('Cache-Control', 'no-cache');
  res.type(img.mime).sendFile(img.file);
});

app.post(
  '/api/map/refresh',
  wrap(async (req, res) => {
    const core = req.accountCore;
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
      db.upsertRustPlusSettings(req.steamId, { selectedServer: srv });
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
        'User-Agent': 'RustCompanionApp/2.2',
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
    logger.warn('map-proxy', `Не удалось загрузить изображение карты (${rawUrl}): ${e.message}`);
    res.status(502).end();
  } finally {
    clearTimeout(timer);
  }
});

// ---------- Чат ----------

app.get('/api/chat', (req, res) => res.json(req.accountCore.state.chat));
app.post(
  '/api/chat',
  wrap(async (req, res) => {
    const msg = String((req.body && req.body.message) || '').trim();
    if (!msg) throw new Error('Пустое сообщение');
    await req.accountCore.sendChat(msg);
    res.json({ ok: true });
  })
);

// ---------- Таймеры и пресеты (в SQLite) ----------

app.get('/api/timers', (req, res) => res.json(req.accountCore.timers.list()));
app.post(
  '/api/timers',
  wrap(async (req, res) => {
    const { name, minutes, seconds, presetId, announce } = req.body || {};
    let durationMs = (Number(minutes) || 0) * 60_000 + (Number(seconds) || 0) * 1000;
    let tName = name;
    if (presetId) {
      const presets = db.getPreferences(req.steamId).presets || [];
      const p = presets.find((x) => x.id === presetId);
      if (!p) throw new Error('Пресет не найден');
      durationMs = p.minutes * 60_000;
      tName = p.name;
    }
    const creator = (req.user && req.user.displayName) || 'Приложение';
    const t = req.accountCore.timers.create({
      name: tName,
      durationMs,
      createdBy: creator,
      source: 'ui',
      presetId,
    });
    if (announce && req.accountCore.bridge && req.accountCore.state.status === 'connected') {
      req.accountCore.bridge
        .sendTeamMessage(`⏱ Таймер "${t.name}" запущен на ${Math.round(durationMs / 60000)} мин`)
        .catch(() => {});
    }
    res.json(t);
  })
);
app.delete('/api/timers/:id', (req, res) => {
  const t = req.accountCore.timers.cancel(req.params.id);
  res.json({ ok: !!t });
});

app.get('/api/presets', (req, res) => res.json(db.getPreferences(req.steamId).presets));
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
    db.upsertPreferences(req.steamId, { presets: clean });
    req.accountCore.broadcast('presets', clean);
    res.json(clean);
  })
);

// ---------- Умные устройства Smart Home (в SQLite) ----------

app.get('/api/devices', (req, res) => res.json(req.accountCore.getDevices()));
app.post(
  '/api/devices',
  wrap(async (req, res) => res.json(await req.accountCore.addDevice(req.body || {})))
);
app.patch(
  '/api/devices/:id',
  wrap(async (req, res) => res.json(req.accountCore.updateDevice(req.params.id, req.body || {})))
);
app.delete('/api/devices/:id', (req, res) => {
  req.accountCore.removeDevice(req.params.id);
  res.json({ ok: true });
});
app.post(
  '/api/devices/:id/switch',
  wrap(async (req, res) => {
    await req.accountCore.setSwitch(Number(req.params.id), !!(req.body && req.body.value));
    res.json({ ok: true });
  })
);
app.post(
  '/api/devices/:id/refresh',
  wrap(async (req, res) => res.json(await req.accountCore.refreshDevice(Number(req.params.id))))
);
app.post(
  '/api/devices/group/switch',
  wrap(async (req, res) => {
    const { group, value } = req.body || {};
    const list = req.accountCore
      .getDevices()
      .filter((d) => d.type === 'switch' && (!group || d.group === group));
    for (const d of list) await req.accountCore.setSwitch(d.entityId, !!value);
    res.json({ ok: true, count: list.length });
  })
);

// ---------- Тревоги Smart Alarm ----------

app.post(
  '/api/alarm/test',
  wrap(async (req, res) => {
    const out = await req.accountCore.testAlarm();
    res.json(out);
  })
);
app.post('/api/alarm/ack', (req, res) => {
  req.accountCore.ackAlarm();
  res.json({ ok: true });
});

// ---------- Web Push & Telegram (с сохранением в SQLite и полной диагностикой ошибок) ----------

app.get('/api/push/key', (req, res) =>
  res.json({
    publicKey: notifier.publicKey,
    subscriptions: notifier.subscriptionCount(req.steamId),
  })
);
app.post(
  '/api/push/subscribe',
  wrap(async (req, res) => {
    const count = notifier.addSubscription(
      req.steamId,
      req.body && req.body.subscription,
      req.get('user-agent')
    );
    res.json({ ok: true, subscriptions: count });
  })
);
app.post(
  '/api/push/unsubscribe',
  wrap(async (req, res) => {
    notifier.removeSubscription(req.steamId, req.body && req.body.endpoint);
    res.json({ ok: true });
  })
);
app.post(
  '/api/push/test',
  wrap(async (req, res) => {
    const r = await notifier.pushToSteamId(req.steamId, {
      title: '🔔 Rust+ Companion',
      body: 'Проверка Web Push уведомлений успешна!',
      tag: 'test',
      url: '/',
    });
    res.json(r);
  })
);

/**
 * Проверка Telegram-бота (отправка тестового сообщения о рейде Smart Alarm):
 *  1) Сначала сохраняет переданные актуальные bot_token, chat_id и чекбоксы в SQLite за текущим steam_id (UPSERT).
 *  2) Читает сохранённые настройки напрямую из SQLite.
 *  3) Отправляет реальное тестовое рейд-уведомление в https://api.telegram.org/bot<TOKEN>/sendMessage.
 *  4) Возвращает понятную ошибку (401 Unauthorized, 400 chat not found и т.д.), если Telegram отклонил запрос.
 */
app.post(
  '/api/telegram/test',
  wrap(async (req, res) => {
    const body = (req.body && req.body.telegram) || req.body || {};

    // Шаг 1: атомарный UPSERT актуальных полей Telegram в SQLite для текущего steam_id
    db.upsertTelegramSettings(req.steamId, {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
      botToken: stripMaskedField(body.botToken),
      chatId: body.chatId !== undefined ? String(body.chatId).trim() : undefined,
      alarms: body.alarms,
      events: body.events,
    });

    const pub = publicSettingsFor(req.steamId);
    req.accountCore.broadcast('settings', pub);

    // Шаг 2: отправляем реальный тестовый рейд-алерт, используя свежие данные из SQLite
    const srvName = req.accountCore.state.info?.name || req.accountCore.state.selectedServer?.name || '';
    const testRaidMessage =
      `🚨 <b>ТЕСТ ТРЕВОГИ (Smart Alarm): Уведомления Rust+ успешно подключены!</b>\n` +
      `👤 Аккаунт SteamID: <code>${escapeHtml(req.steamId)}</code>` +
      (srvName ? `\n🖥 Активный сервер: <b>${escapeHtml(srvName)}</b>` : '');

    const r = await notifier.sendTelegram(req.steamId, testRaidMessage, {
      force: true,
      kind: 'test',
    });

    if (!r.ok) {
      const err = new Error(r.error || 'Не удалось отправить сообщение через Telegram API');
      err.status = 400;
      throw err;
    }

    res.json({
      ok: true,
      chatTitle: r.chatTitle,
      messageId: r.messageId,
      savedAt: Date.now(),
      settings: pub,
    });
  })
);

// ---------- Discord-бот и Webhooks (в SQLite) ----------

app.get('/api/discord/status', (req, res) => res.json(req.accountCore.discord.status()));

app.post(
  '/api/discord/test',
  wrap(async (req, res) => {
    const body = (req.body && req.body.discord) || req.body || {};

    // Сохраняем актуальные поля Discord в SQLite через UPSERT перед тестом
    if (Object.keys(body).length > 0) {
      db.upsertDiscordSettings(req.steamId, {
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
        webhookUrl: stripMaskedField(body.webhookUrl),
        botToken: stripMaskedField(body.botToken),
        channelId: body.channelId,
        incomingSecret: stripMaskedField(body.incomingSecret),
        rustPrefix: body.rustPrefix,
        relayRustToDiscord: body.relayRustToDiscord,
        relayDiscordToRust: body.relayDiscordToRust,
        relayAlarms: body.relayAlarms,
        relayEvents: body.relayEvents,
      });
      const pub = publicSettingsFor(req.steamId);
      req.accountCore.broadcast('settings', pub);
    }

    const result = await req.accountCore.discord.test();
    res.json({
      ...result,
      savedAt: Date.now(),
      settings: publicSettingsFor(req.steamId),
    });
  })
);

app.post(
  '/api/discord/incoming',
  wrap(async (req, res) => {
    const providedSecret =
      req.get('x-discord-secret') || (req.body && req.body.secret) || req.query.secret || '';
    const targetSteamId =
      (req.body && req.body.steamId) ||
      req.query.steamId ||
      db.findSteamIdByDiscordSecret(providedSecret);

    if (!targetSteamId) {
      const err = new Error('Не найден профиль с указанным секретом или steamId входящего Discord-вебхука');
      err.status = 401;
      throw err;
    }

    const cfg = db.getDiscordSettings(targetSteamId);
    if (cfg.incomingSecret && providedSecret !== cfg.incomingSecret) {
      const err = new Error('Неверный секрет входящего Discord-вебхука');
      err.status = 401;
      throw err;
    }

    const core = await coreManager.ensureInitialized(targetSteamId);
    const { author, username, text, content } = req.body || {};
    core.discord.receiveExternal({
      author: author || username || 'Discord',
      text: text || content || '',
    });
    res.json({ ok: true });
  })
);

// ---------- Фронтенд (проверка готовности бандла + Fallback-страница) ----------

app.get('/fallback', (req, res) => {
  const bundle = checkBundleReadiness(DIST);
  const verified = authService.verifyRequest(req);
  const core = verified ? coreManager.getForSteamId(verified.steamId) : null;
  res
    .status(200)
    .set('Cache-Control', 'no-store')
    .type('text/html')
    .send(
      renderFallbackPage({
        bundle,
        state: core ? core.snapshot() : null,
        discordStatus: core ? core.discord.status() : null,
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
          state: null,
          discordStatus: null,
          logs: logger.list({ limit: 30 }),
          port: activePort,
        })
      );
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(DIST, 'index.html'));
});

// ---------- Socket.io (изоляция и мультиустройственная синхронизация по комнате steam:<steam_id>) ----------

io.on('connection', async (socket) => {
  const sid = socket.steamId;
  const room = `steam:${sid}`;
  socket.join(room);

  try {
    const core = await coreManager.ensureInitialized(sid);
    socket.emit('state', core.snapshot());
    socket.emit('settings', publicSettingsFor(sid));
    socket.emit('discordStatus', core.discord.status());
    socket.emit('favorites', db.getUserFavorites(sid).map((f) => f.serverId));
  } catch (e) {
    logger.error('socket', `Ошибка инициализации сокета для ${sid}: ${e.message}`, e);
  }
});

// ---------- Запуск сервера и автовосстановление соединений из SQLite ----------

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
    const globalKeys = db.getGlobalApiKeys();
    console.log(`\n🦀 Rust+ Companion Backend запущен: ${getBaseUrl()}`);
    if (portInfo.changed) {
      console.log(`   ⚠️ Порт ${PREFERRED_PORT} был занят — выбран свободный порт ${activePort}`);
    }
    console.log(`   Папка данных (DATA_DIR): ${DATA_DIR}`);
    console.log(`   Единая БД SQLite (WAL):  ${db.dbPath}`);
    console.log(`   Steam OpenID Callback:   ${getBaseUrl()}/api/auth/steam/callback`);
    console.log(
      `   Глобальные ключи: STEAM_API_KEY=${globalKeys.steamApiKey ? 'ДА' : 'НЕ ЗАДАН'} | RUSTMAPS_API_KEY=${
        globalKeys.rustMapsApiKey ? 'ДА' : 'НЕ ЗАДАН'
      }`
    );

    // Автоматически восстанавливаем активные привязки Rust+, Discord-мосты, FCM и таймеры всех пользователей из SQLite
    coreManager
      .restoreAllFromDatabase()
      .then((count) => {
        console.log(`   Автовосстановлено активных профилей из SQLite: ${count}`);
      })
      .catch((e) => logger.error('boot-restore', 'Ошибка автовосстановления профилей', e));
  });
}

boot().catch((e) => {
  logger.error('boot', `Критическая ошибка запуска: ${e.message}`, e);
  process.exit(1);
});

function shutdown() {
  console.log('\nЗавершение работы сервера...');
  globalFcm.stop();
  coreManager.stopAll().finally(() => {
    try {
      db.db.close();
    } catch (_) {}
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (e) =>
  logger.error('process', `UnhandledRejection: ${e && e.message ? e.message : e}`, e)
);
process.on('uncaughtException', (e) =>
  logger.error('process', `UncaughtException: ${e && e.message ? e.message : e}`, e)
);
