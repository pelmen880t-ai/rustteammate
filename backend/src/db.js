'use strict';
/**
 * Единая серверная база данных SQLite (на базе встроенного node:sqlite в режиме WAL).
 *
 * Все настройки, токены, спаренные серверы Rust+, устройства Smart Home, пресеты,
 * избранное, Web Push подписки и 30-дневные сессии хранятся строго в SQLite
 * в папке DATA_DIR с привязкой к steam_id пользователя.
 *
 * Каждый блок настроек (Telegram, Discord, Rust+, Preferences) сохраняется в свою
 * таблицу через атомарный UPSERT (INSERT ... ON CONFLICT(steam_id) DO UPDATE),
 * поэтому сохранение одного блока никогда не затирает данные других блоков.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_PRESETS = [
  { id: 'oil', command: 'oil', name: 'Большая нефтевышка — Locked Crate', minutes: 15, enabled: true },
  { id: 'smalloil', command: 'smalloil', name: 'Малая нефтевышка — Locked Crate', minutes: 15, enabled: true },
  { id: 'crate', command: 'crate', name: 'Locked Crate (взлом)', minutes: 15, enabled: true },
  { id: 'lab', command: 'lab', name: 'Подводная лаборатория — респаун', minutes: 30, enabled: true },
  { id: 'cargo', command: 'cargo', name: 'Cargo Ship — отплытие', minutes: 50, enabled: true },
  { id: 'bradley', command: 'brad', name: 'Bradley APC — респаун', minutes: 60, enabled: true },
  { id: 'heli', command: 'heli', name: 'Патрульный вертолёт — ящики остынут', minutes: 5, enabled: true },
  { id: 'furnace', command: 'smelt', name: 'Переплавка', minutes: 10, enabled: true },
];

const DEFAULT_CHAT_SETTINGS = {
  prefix: '!',
  replyInChat: true,
  announceTimerEnd: true,
  announceEvents: false,
};

const DEFAULT_NOTIFICATION_SETTINGS = {
  cargo: true,
  heli: true,
  chinook: true,
  crate: true,
  airdrop: true,
  explosion: true,
  vendor: true,
  alarmPush: true,
  eventPush: false,
};

/**
 * Возвращает канонический ключ владельца данных:
 *  - для пользователей Steam — реальный steam_id (SteamID64);
 *  - для локальных аккаунтов до привязки Steam — "local:<userId>"
 *    (при последующем входе/привязке Steam все записи автоматически мигрируют на steam_id).
 */
function resolveAccountSteamId(userOrRow) {
  if (!userOrRow) return null;
  if (typeof userOrRow === 'string') return userOrRow.trim() || null;
  const sid = String(userOrRow.steamId || userOrRow.steam_id || '').trim();
  if (sid) return sid;
  if (userOrRow.id != null) return `local:${userOrRow.id}`;
  return null;
}

class AppDatabase {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir || process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data'));
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.dbPath = path.join(this.dataDir, 'app.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this._initSchema();
    this._migrateLegacyTables();
    this._migrateLegacyJsonFile();
  }

  _initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE,
        email TEXT UNIQUE,
        password_hash TEXT,
        steam_id TEXT UNIQUE,
        display_name TEXT NOT NULL,
        avatar_url TEXT,
        auth_provider TEXT NOT NULL DEFAULT 'local',
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        jti TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        steam_id TEXT,
        user_agent TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      -- 1. Настройки Telegram-бота пользователя (привязка к steam_id)
      CREATE TABLE IF NOT EXISTS telegram_settings (
        steam_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        bot_token TEXT NOT NULL DEFAULT '',
        chat_id TEXT NOT NULL DEFAULT '',
        notify_alarms INTEGER NOT NULL DEFAULT 1,
        notify_events INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      -- 2. Настройки Discord-вебхуков и бота пользователя (привязка к steam_id)
      CREATE TABLE IF NOT EXISTS discord_settings (
        steam_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        webhook_url TEXT NOT NULL DEFAULT '',
        bot_token TEXT NOT NULL DEFAULT '',
        channel_id TEXT NOT NULL DEFAULT '',
        incoming_secret TEXT NOT NULL DEFAULT '',
        rust_prefix TEXT NOT NULL DEFAULT '[DC]',
        relay_rust_to_discord INTEGER NOT NULL DEFAULT 1,
        relay_discord_to_rust INTEGER NOT NULL DEFAULT 1,
        relay_alarms INTEGER NOT NULL DEFAULT 1,
        relay_events INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      -- 3. Активное подключение Rust+, FCM-токены и выбранный сервер карты (привязка к steam_id)
      CREATE TABLE IF NOT EXISTS rustplus_settings (
        steam_id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT '',
        port TEXT NOT NULL DEFAULT '',
        player_id TEXT NOT NULL DEFAULT '',
        player_token TEXT NOT NULL DEFAULT '',
        use_facepunch_proxy INTEGER NOT NULL DEFAULT 0,
        auto_connect INTEGER NOT NULL DEFAULT 0,
        fcm_credentials_json TEXT,
        selected_server_json TEXT,
        updated_at INTEGER NOT NULL
      );

      -- 4. Все спаренные серверы Rust+ пользователя (привязка к steam_id)
      CREATE TABLE IF NOT EXISTS paired_servers (
        steam_id TEXT NOT NULL,
        server_key TEXT NOT NULL,
        name TEXT NOT NULL,
        ip TEXT NOT NULL,
        port TEXT NOT NULL,
        player_id TEXT NOT NULL,
        player_token TEXT NOT NULL,
        use_facepunch_proxy INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 0,
        meta_json TEXT,
        paired_at INTEGER NOT NULL,
        PRIMARY KEY (steam_id, server_key)
      );

      -- 5. Умные устройства Smart Home (Smart Switches, Smart Alarms, Storage Monitors)
      CREATE TABLE IF NOT EXISTS smart_devices (
        steam_id TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'switch',
        group_name TEXT NOT NULL DEFAULT 'База',
        value INTEGER NOT NULL DEFAULT 0,
        muted INTEGER NOT NULL DEFAULT 0,
        last_triggered INTEGER,
        payload_json TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (steam_id, entity_id)
      );

      -- 6. Персональные предпочтения, тема, пресеты таймеров, активные таймеры и API-ключи
      CREATE TABLE IF NOT EXISTS account_preferences (
        steam_id TEXT PRIMARY KEY,
        theme TEXT NOT NULL DEFAULT 'burgundy',
        custom_theme_json TEXT,
        sound_enabled INTEGER NOT NULL DEFAULT 1,
        chat_json TEXT,
        notifications_json TEXT,
        presets_json TEXT,
        timers_json TEXT,
        event_log_json TEXT,
        api_keys_json TEXT,
        updated_at INTEGER NOT NULL
      );

      -- 7. Избранные серверы из каталога Steam (привязка к steam_id)
      CREATE TABLE IF NOT EXISTS account_favorites (
        steam_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        server_json TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (steam_id, server_id)
      );

      -- 8. Web Push подписки устройств пользователя (ПК / Телефон)
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        steam_id TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        subscription_json TEXT NOT NULL,
        user_agent TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (steam_id, endpoint)
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_paired_servers_steam ON paired_servers(steam_id, paired_at DESC);
      CREATE INDEX IF NOT EXISTS idx_smart_devices_steam ON smart_devices(steam_id);
      CREATE INDEX IF NOT EXISTS idx_push_subs_steam ON push_subscriptions(steam_id);
    `);

    // Добавляем колонку steam_id в sessions, если таблица была создана в предыдущей ревизии схемы
    const sessionCols = this.db.prepare('PRAGMA table_info(sessions)').all();
    if (!sessionCols.some((c) => c.name === 'steam_id')) {
      this.db.exec('ALTER TABLE sessions ADD COLUMN steam_id TEXT');
    }

    // Очистка истёкших сессий
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  }

  /** Безопасный перенос данных из ранних таблиц user_data / user_favorites (по user_id) на steam_id */
  _migrateLegacyTables() {
    if (this.getMeta('migrated_v2_tables') === '1') return;
    try {
      const tables = new Set(
        this.db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((r) => r.name)
      );

      if (tables.has('user_favorites')) {
        const rows = this.db
          .prepare(
            `SELECT uf.user_id, uf.server_id, uf.server_json, uf.created_at, u.steam_id
             FROM user_favorites uf
             JOIN users u ON u.id = uf.user_id`
          )
          .all();
        for (const r of rows) {
          const sid = r.steam_id || `local:${r.user_id}`;
          this.db
            .prepare(
              `INSERT INTO account_favorites (steam_id, server_id, server_json, created_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(steam_id, server_id) DO NOTHING`
            )
            .run(sid, r.server_id, r.server_json, r.created_at || Date.now());
        }
      }

      if (tables.has('user_data')) {
        const rows = this.db
          .prepare(
            `SELECT ud.*, u.steam_id
             FROM user_data ud
             JOIN users u ON u.id = ud.user_id`
          )
          .all();
        for (const r of rows) {
          const sid = r.steam_id || `local:${r.user_id}`;
          if (r.theme || r.custom_theme_json) {
            this.upsertPreferences(sid, {
              theme: r.theme || 'burgundy',
              customTheme: safeJsonParse(r.custom_theme_json, null),
            });
          }
          const sel = safeJsonParse(r.selected_server_json, null);
          if (sel) {
            this.upsertRustPlusSettings(sid, { selectedServer: sel });
          }
        }
      }
      this.setMeta('migrated_v2_tables', '1');
    } catch (_) {}
  }

  /** Однократная миграция существующего db.json (если пользователь уже настраивал ключи/серверы ранее) */
  _migrateLegacyJsonFile() {
    if (this.getMeta('migrated_legacy_db_json') === '1') return;
    const legacyFile = path.join(this.dataDir, 'db.json');
    if (!fs.existsSync(legacyFile)) {
      this.setMeta('migrated_legacy_db_json', '1');
      return;
    }

    try {
      const raw = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
      const settings = raw.settings || {};

      // Переносим VAPID-ключи
      if (raw.vapid && raw.vapid.publicKey && raw.vapid.privateKey && !this.getMeta('vapid_keys')) {
        this.setMeta('vapid_keys', JSON.stringify(raw.vapid));
      }

      // Переносим глобальные API-ключи Steam / RustMaps как дефолт сервера, если не заданы в .env
      if (settings.apiKeys && (settings.apiKeys.steamApiKey || settings.apiKeys.rustMapsApiKey)) {
        if (!this.getMeta('global_api_keys')) {
          this.setMeta(
            'global_api_keys',
            JSON.stringify({
              steamApiKey: settings.apiKeys.steamApiKey || '',
              rustMapsApiKey: settings.apiKeys.rustMapsApiKey || '',
            })
          );
        }
      }

      // Определяем целевой steam_id для переноса настроек из старого db.json
      const firstSteamUser = this.db
        .prepare('SELECT steam_id FROM users WHERE steam_id IS NOT NULL ORDER BY last_login_at DESC LIMIT 1')
        .get();
      const targetSteamId =
        String(settings.server?.steamId || '').trim() ||
        (firstSteamUser && firstSteamUser.steam_id) ||
        null;

      if (targetSteamId) {
        if (settings.telegram && (settings.telegram.botToken || settings.telegram.chatId)) {
          this.upsertTelegramSettings(targetSteamId, settings.telegram);
        }
        if (settings.discord && (settings.discord.webhookUrl || settings.discord.botToken || settings.discord.channelId)) {
          this.upsertDiscordSettings(targetSteamId, settings.discord);
        }
        if (settings.server || raw.selectedServerSnapshot) {
          const srv = settings.server || {};
          this.upsertRustPlusSettings(targetSteamId, {
            name: srv.name || '',
            ip: srv.ip || '',
            port: srv.port || '',
            steamId: srv.steamId || targetSteamId,
            playerToken: srv.playerToken || '',
            useFacepunchProxy: Boolean(srv.useFacepunchProxy),
            autoConnect: Boolean(srv.ip && srv.port && srv.playerToken),
            selectedServer: raw.selectedServerSnapshot || null,
          });
        }
        if (Array.isArray(raw.servers)) {
          for (const ps of raw.servers) {
            if (ps && ps.ip && ps.port && ps.playerToken) {
              this.upsertPairedServer(targetSteamId, ps);
            }
          }
        }
        if (Array.isArray(raw.devices)) {
          for (const dev of raw.devices) {
            if (dev && dev.entityId) {
              this.upsertSmartDevice(targetSteamId, dev);
            }
          }
        }
        this.upsertPreferences(targetSteamId, {
          chat: settings.chat || DEFAULT_CHAT_SETTINGS,
          notifications: settings.notifications || DEFAULT_NOTIFICATION_SETTINGS,
          presets: Array.isArray(raw.presets) && raw.presets.length ? raw.presets : DEFAULT_PRESETS,
          timers: Array.isArray(raw.timers) ? raw.timers : [],
          eventLog: Array.isArray(raw.eventLog) ? raw.eventLog.slice(0, 150) : [],
          apiKeys: settings.apiKeys || { steamApiKey: '', rustMapsApiKey: '' },
        });
        if (Array.isArray(raw.pushSubscriptions)) {
          for (const sub of raw.pushSubscriptions) {
            if (sub && sub.endpoint) {
              this.upsertPushSubscription(targetSteamId, sub, sub.meta?.ua || '');
            }
          }
        }
      }

      this.setMeta('migrated_legacy_db_json', '1');
    } catch (e) {
      console.warn('[sqlite] Предупреждение при миграции старого db.json:', e.message);
    }
  }

  // ---------- Системные метаданные (app_meta) ----------

  getMeta(key) {
    const row = this.db.prepare('SELECT value FROM app_meta WHERE key = ?').get(String(key));
    return row ? row.value : null;
  }

  setMeta(key, value) {
    this.db
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(String(key), String(value));
  }

  getOrCreateSessionSecret(envSecret) {
    const cleanEnv = String(envSecret || '').trim();
    if (cleanEnv.length >= 16) return cleanEnv;

    const existing = this.getMeta('session_secret');
    if (existing) return existing;

    const generated = crypto.randomBytes(48).toString('hex');
    this.setMeta('session_secret', generated);
    return generated;
  }

  getGlobalApiKeys() {
    const saved = safeJsonParse(this.getMeta('global_api_keys'), {}) || {};
    return {
      steamApiKey: String(process.env.STEAM_API_KEY || saved.steamApiKey || '').trim(),
      rustMapsApiKey: String(process.env.RUSTMAPS_API_KEY || saved.rustMapsApiKey || '').trim(),
    };
  }

  setGlobalApiKeys({ steamApiKey, rustMapsApiKey }) {
    const current = safeJsonParse(this.getMeta('global_api_keys'), {}) || {};
    const next = {
      steamApiKey: steamApiKey !== undefined ? String(steamApiKey).trim() : current.steamApiKey || '',
      rustMapsApiKey:
        rustMapsApiKey !== undefined ? String(rustMapsApiKey).trim() : current.rustMapsApiKey || '',
    };
    this.setMeta('global_api_keys', JSON.stringify(next));
    return this.getGlobalApiKeys();
  }

  // ---------- Пользователи ----------

  findUserById(id) {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)) || null;
  }

  findUserByLogin(loginOrEmail) {
    const val = String(loginOrEmail || '').trim().toLowerCase();
    if (!val) return null;
    return (
      this.db
        .prepare('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?')
        .get(val, val) || null
    );
  }

  findUserBySteamId(steamId) {
    const val = String(steamId || '').trim();
    if (!val) return null;
    return this.db.prepare('SELECT * FROM users WHERE steam_id = ?').get(val) || null;
  }

  createLocalUser({ username, email, passwordHash, displayName }) {
    const now = Date.now();
    const cleanUser = username ? String(username).trim() : null;
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    const res = this.db
      .prepare(
        `INSERT INTO users (username, email, password_hash, display_name, auth_provider, created_at, last_login_at)
         VALUES (?, ?, ?, ?, 'local', ?, ?)`
      )
      .run(cleanUser, cleanEmail, passwordHash, displayName || cleanUser || cleanEmail, now, now);

    const userId = Number(res.lastInsertRowid);
    return this.findUserById(userId);
  }

  upsertSteamUser({ steamId, displayName, avatarUrl, linkToUserId = null }) {
    const now = Date.now();
    const cleanSteamId = String(steamId).trim();

    if (linkToUserId) {
      const existingSteamOwner = this.findUserBySteamId(cleanSteamId);
      if (!existingSteamOwner || existingSteamOwner.id === Number(linkToUserId)) {
        const prevRow = this.findUserById(Number(linkToUserId));
        const oldLocalKey = prevRow && !prevRow.steam_id ? `local:${prevRow.id}` : null;

        this.db
          .prepare(
            `UPDATE users
             SET steam_id = ?,
                 display_name = COALESCE(?, display_name),
                 avatar_url = COALESCE(?, avatar_url),
                 last_login_at = ?
             WHERE id = ?`
          )
          .run(cleanSteamId, displayName || null, avatarUrl || null, now, Number(linkToUserId));

        if (oldLocalKey) {
          this.migrateAccountKey(oldLocalKey, cleanSteamId);
        }
        return this.findUserById(Number(linkToUserId));
      }
    }

    const res = this.db
      .prepare(
        `INSERT INTO users (steam_id, display_name, avatar_url, auth_provider, created_at, last_login_at)
         VALUES (?, ?, ?, 'steam', ?, ?)
         ON CONFLICT(steam_id) DO UPDATE SET
           display_name = COALESCE(excluded.display_name, users.display_name),
           avatar_url = COALESCE(excluded.avatar_url, users.avatar_url),
           last_login_at = excluded.last_login_at`
      )
      .run(
        cleanSteamId,
        displayName || `Steam_${cleanSteamId.slice(-6)}`,
        avatarUrl || null,
        now,
        now
      );

    if (res.lastInsertRowid) {
      const inserted = this.findUserById(Number(res.lastInsertRowid));
      if (inserted && inserted.steam_id === cleanSteamId) return inserted;
    }
    return this.findUserBySteamId(cleanSteamId);
  }

  /** Переносит данные с временного ключа local:<id> на реальный steam_id при привязке Steam */
  migrateAccountKey(fromKey, toSteamId) {
    if (!fromKey || !toSteamId || fromKey === toSteamId) return;
    const singleKeyTables = [
      'telegram_settings',
      'discord_settings',
      'rustplus_settings',
      'account_preferences',
    ];
    for (const tbl of singleKeyTables) {
      const targetExists = this.db.prepare(`SELECT 1 FROM ${tbl} WHERE steam_id = ?`).get(toSteamId);
      if (!targetExists) {
        this.db.prepare(`UPDATE ${tbl} SET steam_id = ? WHERE steam_id = ?`).run(toSteamId, fromKey);
      }
    }
    const multiTables = [
      'paired_servers',
      'smart_devices',
      'account_favorites',
      'push_subscriptions',
    ];
    for (const tbl of multiTables) {
      this.db.prepare(`UPDATE OR IGNORE ${tbl} SET steam_id = ? WHERE steam_id = ?`).run(toSteamId, fromKey);
      this.db.prepare(`DELETE FROM ${tbl} WHERE steam_id = ?`).run(fromKey);
    }
    this.db.prepare(`UPDATE sessions SET steam_id = ? WHERE steam_id = ?`).run(toSteamId, fromKey);
  }

  touchUserLogin(userId) {
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), Number(userId));
  }

  // ---------- Сессии в SQLite (30 дней, устойчивы к рестарту сервера на Railway) ----------

  createSession({ jti, userId, steamId = null, userAgent = '', expiresAt }) {
    this.db
      .prepare(
        `INSERT INTO sessions (jti, user_id, steam_id, user_agent, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(jti) DO UPDATE SET
           expires_at = excluded.expires_at,
           steam_id = COALESCE(excluded.steam_id, sessions.steam_id)`
      )
      .run(
        String(jti),
        Number(userId),
        steamId ? String(steamId) : null,
        String(userAgent || '').slice(0, 255),
        Date.now(),
        Number(expiresAt)
      );
  }

  findValidSession(jti) {
    if (!jti) return null;
    const row = this.db.prepare('SELECT * FROM sessions WHERE jti = ?').get(String(jti));
    if (!row) return null;
    if (row.expires_at < Date.now()) {
      this.deleteSession(jti);
      return null;
    }
    return row;
  }

  touchSession(jti, newExpiresAt) {
    if (!jti) return;
    this.db
      .prepare('UPDATE sessions SET expires_at = ? WHERE jti = ?')
      .run(Number(newExpiresAt), String(jti));
  }

  deleteSession(jti) {
    if (!jti) return;
    this.db.prepare('DELETE FROM sessions WHERE jti = ?').run(String(jti));
  }

  deleteAllUserSessions(userId) {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(Number(userId));
  }

  // ---------- 1. TELEGRAM (атомарный UPSERT по steam_id) ----------

  getTelegramSettings(steamId) {
    const sid = String(steamId || '').trim();
    const row = sid
      ? this.db.prepare('SELECT * FROM telegram_settings WHERE steam_id = ?').get(sid)
      : null;
    return {
      enabled: row ? Boolean(row.enabled) : false,
      botToken: row ? row.bot_token || '' : '',
      chatId: row ? row.chat_id || '' : '',
      alarms: row ? Boolean(row.notify_alarms) : true,
      events: row ? Boolean(row.notify_events) : true,
      updatedAt: row ? row.updated_at : null,
    };
  }

  upsertTelegramSettings(steamId, patch = {}) {
    const sid = String(steamId || '').trim();
    if (!sid) throw new Error('Не определён steam_id аккаунта');

    const cur = this.getTelegramSettings(sid);
    const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : cur.enabled ? 1 : 0;
    const botToken =
      patch.botToken !== undefined ? String(patch.botToken).trim() : cur.botToken;
    const chatId = patch.chatId !== undefined ? String(patch.chatId).trim() : cur.chatId;
    const notifyAlarms =
      patch.alarms !== undefined
        ? patch.alarms
          ? 1
          : 0
        : patch.notifyAlarms !== undefined
        ? patch.notifyAlarms
          ? 1
          : 0
        : cur.alarms
        ? 1
        : 0;
    const notifyEvents =
      patch.events !== undefined
        ? patch.events
          ? 1
          : 0
        : patch.notifyEvents !== undefined
        ? patch.notifyEvents
          ? 1
          : 0
        : cur.events
        ? 1
        : 0;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO telegram_settings (steam_id, enabled, bot_token, chat_id, notify_alarms, notify_events, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(steam_id) DO UPDATE SET
           enabled = excluded.enabled,
           bot_token = excluded.bot_token,
           chat_id = excluded.chat_id,
           notify_alarms = excluded.notify_alarms,
           notify_events = excluded.notify_events,
           updated_at = excluded.updated_at`
      )
      .run(sid, enabled, botToken, chatId, notifyAlarms, notifyEvents, now);

    return this.getTelegramSettings(sid);
  }

  // ---------- 2. DISCORD (атомарный UPSERT по steam_id) ----------

  getDiscordSettings(steamId) {
    const sid = String(steamId || '').trim();
    const row = sid
      ? this.db.prepare('SELECT * FROM discord_settings WHERE steam_id = ?').get(sid)
      : null;
    return {
      enabled: row ? Boolean(row.enabled) : false,
      webhookUrl: row ? row.webhook_url || '' : '',
      botToken: row ? row.bot_token || '' : '',
      channelId: row ? row.channel_id || '' : '',
      incomingSecret: row ? row.incoming_secret || '' : '',
      rustPrefix: row ? row.rust_prefix || '[DC]' : '[DC]',
      relayRustToDiscord: row ? Boolean(row.relay_rust_to_discord) : true,
      relayDiscordToRust: row ? Boolean(row.relay_discord_to_rust) : true,
      relayAlarms: row ? Boolean(row.relay_alarms) : true,
      relayEvents: row ? Boolean(row.relay_events) : false,
      updatedAt: row ? row.updated_at : null,
    };
  }

  upsertDiscordSettings(steamId, patch = {}) {
    const sid = String(steamId || '').trim();
    if (!sid) throw new Error('Не определён steam_id аккаунта');

    const cur = this.getDiscordSettings(sid);
    const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : cur.enabled ? 1 : 0;
    const webhookUrl =
      patch.webhookUrl !== undefined ? String(patch.webhookUrl).trim() : cur.webhookUrl;
    const botToken =
      patch.botToken !== undefined ? String(patch.botToken).trim() : cur.botToken;
    const channelId =
      patch.channelId !== undefined ? String(patch.channelId).trim() : cur.channelId;
    const incomingSecret =
      patch.incomingSecret !== undefined ? String(patch.incomingSecret).trim() : cur.incomingSecret;
    const rustPrefix =
      patch.rustPrefix !== undefined
        ? String(patch.rustPrefix || '[DC]').slice(0, 12)
        : cur.rustPrefix;
    const relayRustToDiscord =
      patch.relayRustToDiscord !== undefined
        ? patch.relayRustToDiscord
          ? 1
          : 0
        : cur.relayRustToDiscord
        ? 1
        : 0;
    const relayDiscordToRust =
      patch.relayDiscordToRust !== undefined
        ? patch.relayDiscordToRust
          ? 1
          : 0
        : cur.relayDiscordToRust
        ? 1
        : 0;
    const relayAlarms =
      patch.relayAlarms !== undefined ? (patch.relayAlarms ? 1 : 0) : cur.relayAlarms ? 1 : 0;
    const relayEvents =
      patch.relayEvents !== undefined ? (patch.relayEvents ? 1 : 0) : cur.relayEvents ? 1 : 0;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO discord_settings (
           steam_id, enabled, webhook_url, bot_token, channel_id, incoming_secret,
           rust_prefix, relay_rust_to_discord, relay_discord_to_rust, relay_alarms, relay_events, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(steam_id) DO UPDATE SET
           enabled = excluded.enabled,
           webhook_url = excluded.webhook_url,
           bot_token = excluded.bot_token,
           channel_id = excluded.channel_id,
           incoming_secret = excluded.incoming_secret,
           rust_prefix = excluded.rust_prefix,
           relay_rust_to_discord = excluded.relay_rust_to_discord,
           relay_discord_to_rust = excluded.relay_discord_to_rust,
           relay_alarms = excluded.relay_alarms,
           relay_events = excluded.relay_events,
           updated_at = excluded.updated_at`
      )
      .run(
        sid,
        enabled,
        webhookUrl,
        botToken,
        channelId,
        incomingSecret,
        rustPrefix,
        relayRustToDiscord,
        relayDiscordToRust,
        relayAlarms,
        relayEvents,
        now
      );

    return this.getDiscordSettings(sid);
  }

  // ---------- 3. RUST+ ПОДКЛЮЧЕНИЕ, FCM И ВЫБРАННЫЙ СЕРВЕР (UPSERT по steam_id) ----------

  getRustPlusSettings(steamId) {
    const sid = String(steamId || '').trim();
    const row = sid
      ? this.db.prepare('SELECT * FROM rustplus_settings WHERE steam_id = ?').get(sid)
      : null;
    const defaultPlayerId = /^7656\d{13}$/.test(sid) ? sid : '';
    return {
      name: row ? row.name || '' : '',
      ip: row ? row.ip || '' : '',
      port: row ? row.port || '' : '',
      steamId: row && row.player_id ? row.player_id : defaultPlayerId,
      playerToken: row ? row.player_token || '' : '',
      useFacepunchProxy: row ? Boolean(row.use_facepunch_proxy) : false,
      autoConnect: row ? Boolean(row.auto_connect) : false,
      fcmCredentials: row ? safeJsonParse(row.fcm_credentials_json, null) : null,
      selectedServer: row ? safeJsonParse(row.selected_server_json, null) : null,
      updatedAt: row ? row.updated_at : null,
    };
  }

  upsertRustPlusSettings(steamId, patch = {}) {
    const sid = String(steamId || '').trim();
    if (!sid) throw new Error('Не определён steam_id аккаунта');

    const cur = this.getRustPlusSettings(sid);
    const name = patch.name !== undefined ? String(patch.name).trim() : cur.name;
    const ip = patch.ip !== undefined ? String(patch.ip).trim() : cur.ip;
    const port = patch.port !== undefined ? String(patch.port).trim() : cur.port;
    const playerId =
      patch.steamId !== undefined
        ? String(patch.steamId).trim()
        : patch.playerId !== undefined
        ? String(patch.playerId).trim()
        : cur.steamId;
    const playerToken =
      patch.playerToken !== undefined ? String(patch.playerToken).trim() : cur.playerToken;
    const useFacepunchProxy =
      patch.useFacepunchProxy !== undefined
        ? patch.useFacepunchProxy
          ? 1
          : 0
        : cur.useFacepunchProxy
        ? 1
        : 0;
    const autoConnect =
      patch.autoConnect !== undefined ? (patch.autoConnect ? 1 : 0) : cur.autoConnect ? 1 : 0;
    const fcmJson =
      patch.fcmCredentials !== undefined
        ? patch.fcmCredentials
          ? JSON.stringify(patch.fcmCredentials)
          : null
        : cur.fcmCredentials
        ? JSON.stringify(cur.fcmCredentials)
        : null;
    const selectedServerJson =
      patch.selectedServer !== undefined
        ? patch.selectedServer
          ? JSON.stringify(patch.selectedServer)
          : null
        : cur.selectedServer
        ? JSON.stringify(cur.selectedServer)
        : null;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO rustplus_settings (
           steam_id, name, ip, port, player_id, player_token,
           use_facepunch_proxy, auto_connect, fcm_credentials_json, selected_server_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(steam_id) DO UPDATE SET
           name = excluded.name,
           ip = excluded.ip,
           port = excluded.port,
           player_id = excluded.player_id,
           player_token = excluded.player_token,
           use_facepunch_proxy = excluded.use_facepunch_proxy,
           auto_connect = excluded.auto_connect,
           fcm_credentials_json = excluded.fcm_credentials_json,
           selected_server_json = excluded.selected_server_json,
           updated_at = excluded.updated_at`
      )
      .run(
        sid,
        name,
        ip,
        port,
        playerId,
        playerToken,
        useFacepunchProxy,
        autoConnect,
        fcmJson,
        selectedServerJson,
        now
      );

    // Если сохранены полные данные активного сервера — автоматически сохраняем/обновляем его в списке спаренных серверов
    if (ip && port && playerId && playerToken) {
      this.upsertPairedServer(sid, {
        name: name || `${ip}:${port}`,
        ip,
        port,
        steamId: playerId,
        playerToken,
        useFacepunchProxy: Boolean(useFacepunchProxy),
        isActive: true,
      });
    }

    return this.getRustPlusSettings(sid);
  }

  // ---------- 4. СПАРЕННЫЕ СЕРВЕРЫ RUST+ (UPSERT по steam_id + server_key) ----------

  listPairedServers(steamId) {
    const sid = String(steamId || '').trim();
    if (!sid) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM paired_servers
         WHERE steam_id = ?
         ORDER BY is_active DESC, paired_at DESC`
      )
      .all(sid);
    return rows.map((r) => ({
      serverKey: r.server_key,
      name: r.name,
      ip: r.ip,
      port: r.port,
      steamId: r.player_id,
      playerId: r.player_id,
      playerToken: r.player_token,
      useFacepunchProxy: Boolean(r.use_facepunch_proxy),
      isActive: Boolean(r.is_active),
      meta: safeJsonParse(r.meta_json, null),
      pairedAt: r.paired_at,
    }));
  }

  upsertPairedServer(steamId, srv) {
    const sid = String(steamId || '').trim();
    if (!sid) throw new Error('Не определён steam_id аккаунта');

    const ip = String(srv.ip || '').trim();
    const port = String(srv.port || '').trim();
    const playerId = String(srv.playerId || srv.steamId || (/^7656\d{13}$/.test(sid) ? sid : '')).trim();
    const playerToken = String(srv.playerToken || '').trim();
    if (!ip || !port || !playerId || !playerToken) {
      throw new Error('Для сохранения сопряжения нужны IP, порт, SteamID64 и playerToken');
    }

    const serverKey = `${ip}:${port}:${playerId}`;
    const name = String(srv.name || `${ip}:${port}`).trim();
    const proxy = srv.useFacepunchProxy ? 1 : 0;
    const isActive = srv.isActive ? 1 : 0;
    const metaJson = srv.img || srv.url || srv.desc
      ? JSON.stringify({ img: srv.img, url: srv.url, desc: srv.desc })
      : null;
    const now = Number(srv.pairedAt) || Date.now();

    if (isActive) {
      this.db.prepare('UPDATE paired_servers SET is_active = 0 WHERE steam_id = ?').run(sid);
    }

    this.db
      .prepare(
        `INSERT INTO paired_servers (
           steam_id, server_key, name, ip, port, player_id, player_token,
           use_facepunch_proxy, is_active, meta_json, paired_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(steam_id, server_key) DO UPDATE SET
           name = excluded.name,
           player_token = excluded.player_token,
           use_facepunch_proxy = excluded.use_facepunch_proxy,
           is_active = CASE WHEN excluded.is_active = 1 THEN 1 ELSE paired_servers.is_active END,
           meta_json = COALESCE(excluded.meta_json, paired_servers.meta_json),
           paired_at = excluded.paired_at`
      )
      .run(sid, serverKey, name, ip, port, playerId, playerToken, proxy, isActive, metaJson, now);

    return this.listPairedServers(sid).find((x) => x.serverKey === serverKey);
  }

  activatePairedServer(steamId, keyOrIdx) {
    const sid = String(steamId || '').trim();
    const list = this.listPairedServers(sid);
    const target =
      list.find((x) => x.serverKey === String(keyOrIdx)) ||
      (Number.isInteger(Number(keyOrIdx)) ? list[Number(keyOrIdx)] : null);
    if (!target) throw new Error('Сопряжённый сервер не найден');

    this.db.prepare('UPDATE paired_servers SET is_active = 0 WHERE steam_id = ?').run(sid);
    this.db
      .prepare('UPDATE paired_servers SET is_active = 1 WHERE steam_id = ? AND server_key = ?')
      .run(sid, target.serverKey);

    this.upsertRustPlusSettings(sid, {
      name: target.name,
      ip: target.ip,
      port: target.port,
      steamId: target.steamId,
      playerToken: target.playerToken,
      useFacepunchProxy: target.useFacepunchProxy,
      autoConnect: true,
    });
    return target;
  }

  removePairedServer(steamId, keyOrIdx) {
    const sid = String(steamId || '').trim();
    const list = this.listPairedServers(sid);
    const target =
      list.find((x) => x.serverKey === String(keyOrIdx)) ||
      (Number.isInteger(Number(keyOrIdx)) ? list[Number(keyOrIdx)] : null);
    if (!target) return this.listPairedServers(sid);
    this.db
      .prepare('DELETE FROM paired_servers WHERE steam_id = ? AND server_key = ?')
      .run(sid, target.serverKey);
    return this.listPairedServers(sid);
  }

  // ---------- 5. УМНЫЕ УСТРОЙСТВА SMART HOME (UPSERT по steam_id + entity_id) ----------

  listSmartDevices(steamId) {
    const sid = String(steamId || '').trim();
    if (!sid) return [];
    const rows = this.db
      .prepare('SELECT * FROM smart_devices WHERE steam_id = ? ORDER BY entity_id ASC')
      .all(sid);
    return rows.map((r) => ({
      entityId: r.entity_id,
      name: r.name,
      type: r.type,
      group: r.group_name,
      value: Boolean(r.value),
      muted: Boolean(r.muted),
      lastTriggered: r.last_triggered || null,
      payload: safeJsonParse(r.payload_json, undefined),
      updatedAt: r.updated_at,
    }));
  }

  upsertSmartDevice(steamId, dev) {
    const sid = String(steamId || '').trim();
    const entityId = Number(dev.entityId);
    if (!sid || !Number.isFinite(entityId) || entityId <= 0) {
      throw new Error('Некорректный Entity ID устройства');
    }

    const existing = this.listSmartDevices(sid).find((d) => d.entityId === entityId);
    const name = dev.name !== undefined ? String(dev.name).trim() || `Устройство #${entityId}` : existing?.name || `Устройство #${entityId}`;
    const type = dev.type !== undefined ? String(dev.type) : existing?.type || 'switch';
    const groupName = dev.group !== undefined ? String(dev.group).trim() || 'База' : existing?.group || 'База';
    const value = dev.value !== undefined ? (dev.value ? 1 : 0) : existing?.value ? 1 : 0;
    const muted = dev.muted !== undefined ? (dev.muted ? 1 : 0) : existing?.muted ? 1 : 0;
    const lastTriggered =
      dev.lastTriggered !== undefined ? dev.lastTriggered : existing?.lastTriggered || null;
    const payloadJson =
      dev.payload !== undefined
        ? dev.payload
          ? JSON.stringify(dev.payload)
          : null
        : existing?.payload
        ? JSON.stringify(existing.payload)
        : null;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO smart_devices (
           steam_id, entity_id, name, type, group_name, value, muted, last_triggered, payload_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(steam_id, entity_id) DO UPDATE SET
           name = excluded.name,
           type = excluded.type,
           group_name = excluded.group_name,
           value = excluded.value,
           muted = excluded.muted,
           last_triggered = excluded.last_triggered,
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .run(sid, entityId, name, type, groupName, value, muted, lastTriggered, payloadJson, now);

    return this.listSmartDevices(sid).find((d) => d.entityId === entityId);
  }

  removeSmartDevice(steamId, entityId) {
    const sid = String(steamId || '').trim();
    this.db
      .prepare('DELETE FROM smart_devices WHERE steam_id = ? AND entity_id = ?')
      .run(sid, Number(entityId));
    return this.listSmartDevices(sid);
  }

  // ---------- 6. ПРЕДПОЧТЕНИЯ, ТЕМА, ПРЕСЕТЫ, ТАЙМЕРЫ, API-КЛЮЧИ (UPSERT по steam_id) ----------

  getPreferences(steamId) {
    const sid = String(steamId || '').trim();
    const row = sid
      ? this.db.prepare('SELECT * FROM account_preferences WHERE steam_id = ?').get(sid)
      : null;
    return {
      theme: row?.theme || 'burgundy',
      customTheme: safeJsonParse(row?.custom_theme_json, null),
      soundEnabled: row ? Boolean(row.sound_enabled) : true,
      chat: { ...DEFAULT_CHAT_SETTINGS, ...(safeJsonParse(row?.chat_json, {}) || {}) },
      notifications: {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        ...(safeJsonParse(row?.notifications_json, {}) || {}),
      },
      presets: safeJsonParse(row?.presets_json, null) || structuredClone(DEFAULT_PRESETS),
      timers: safeJsonParse(row?.timers_json, []) || [],
      eventLog: safeJsonParse(row?.event_log_json, []) || [],
      apiKeys: {
        steamApiKey: '',
        rustMapsApiKey: '',
        ...(safeJsonParse(row?.api_keys_json, {}) || {}),
      },
      updatedAt: row?.updated_at || null,
    };
  }

  upsertPreferences(steamId, patch = {}) {
    const sid = String(steamId || '').trim();
    if (!sid) throw new Error('Не определён steam_id аккаунта');

    const cur = this.getPreferences(sid);
    const theme = patch.theme !== undefined ? String(patch.theme) : cur.theme;
    const customThemeJson =
      patch.customTheme !== undefined
        ? patch.customTheme
          ? JSON.stringify(patch.customTheme)
          : null
        : cur.customTheme
        ? JSON.stringify(cur.customTheme)
        : null;
    const soundEnabled =
      patch.soundEnabled !== undefined ? (patch.soundEnabled ? 1 : 0) : cur.soundEnabled ? 1 : 0;
    const chatJson = JSON.stringify(
      patch.chat !== undefined ? { ...cur.chat, ...patch.chat } : cur.chat
    );
    const notificationsJson = JSON.stringify(
      patch.notifications !== undefined
        ? { ...cur.notifications, ...patch.notifications }
        : cur.notifications
    );
    const presetsJson = JSON.stringify(
      patch.presets !== undefined ? patch.presets : cur.presets
    );
    const timersJson = JSON.stringify(
      patch.timers !== undefined ? patch.timers : cur.timers
    );
    const eventLogJson = JSON.stringify(
      patch.eventLog !== undefined ? patch.eventLog : cur.eventLog
    );
    const apiKeysJson = JSON.stringify(
      patch.apiKeys !== undefined ? { ...cur.apiKeys, ...patch.apiKeys } : cur.apiKeys
    );
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO account_preferences (
           steam_id, theme, custom_theme_json, sound_enabled,
           chat_json, notifications_json, presets_json, timers_json, event_log_json, api_keys_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(steam_id) DO UPDATE SET
           theme = excluded.theme,
           custom_theme_json = excluded.custom_theme_json,
           sound_enabled = excluded.sound_enabled,
           chat_json = excluded.chat_json,
           notifications_json = excluded.notifications_json,
           presets_json = excluded.presets_json,
           timers_json = excluded.timers_json,
           event_log_json = excluded.event_log_json,
           api_keys_json = excluded.api_keys_json,
           updated_at = excluded.updated_at`
      )
      .run(
        sid,
        theme,
        customThemeJson,
        soundEnabled,
        chatJson,
        notificationsJson,
        presetsJson,
        timersJson,
        eventLogJson,
        apiKeysJson,
        now
      );

    return this.getPreferences(sid);
  }

  /** Сводный объект всех настроек пользователя из SQLite */
  getFullAccountSettings(steamId) {
    const sid = String(steamId || '').trim();
    const telegram = this.getTelegramSettings(sid);
    const discord = this.getDiscordSettings(sid);
    const rustplus = this.getRustPlusSettings(sid);
    const prefs = this.getPreferences(sid);
    const globalKeys = this.getGlobalApiKeys();

    return {
      steamId: sid,
      apiKeys: {
        steamApiKey: prefs.apiKeys.steamApiKey || globalKeys.steamApiKey || '',
        rustMapsApiKey: prefs.apiKeys.rustMapsApiKey || globalKeys.rustMapsApiKey || '',
        userSteamApiKey: prefs.apiKeys.steamApiKey || '',
        userRustMapsApiKey: prefs.apiKeys.rustMapsApiKey || '',
      },
      server: {
        name: rustplus.name,
        ip: rustplus.ip,
        port: rustplus.port,
        steamId: rustplus.steamId,
        playerToken: rustplus.playerToken,
        useFacepunchProxy: rustplus.useFacepunchProxy,
        autoConnect: rustplus.autoConnect,
        updatedAt: rustplus.updatedAt,
      },
      telegram,
      discord,
      chat: prefs.chat,
      notifications: prefs.notifications,
      theme: prefs.theme,
      customTheme: prefs.customTheme,
      soundEnabled: prefs.soundEnabled,
    };
  }

  // ---------- 7. ИЗБРАННЫЕ СЕРВЕРЫ КАТАЛОГА ----------

  getUserFavorites(steamId) {
    const sid = String(steamId || '').trim();
    if (!sid) return [];
    const rows = this.db
      .prepare(
        'SELECT server_id, server_json, created_at FROM account_favorites WHERE steam_id = ? ORDER BY created_at DESC'
      )
      .all(sid);
    return rows.map((r) => ({
      serverId: r.server_id,
      server: safeJsonParse(r.server_json, null),
      createdAt: r.created_at,
    }));
  }

  addUserFavorite(steamId, serverId, serverObj = null) {
    const sid = String(steamId || '').trim();
    const id = String(serverId || '').trim();
    if (!sid || !id) throw new Error('Не указан steam_id или ID сервера');
    this.db
      .prepare(
        `INSERT INTO account_favorites (steam_id, server_id, server_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(steam_id, server_id) DO UPDATE SET
           server_json = COALESCE(excluded.server_json, account_favorites.server_json),
           created_at = excluded.created_at`
      )
      .run(sid, id, serverObj ? JSON.stringify(serverObj) : null, Date.now());
    return this.getUserFavorites(sid);
  }

  removeUserFavorite(steamId, serverId) {
    const sid = String(steamId || '').trim();
    this.db
      .prepare('DELETE FROM account_favorites WHERE steam_id = ? AND server_id = ?')
      .run(sid, String(serverId || '').trim());
    return this.getUserFavorites(sid);
  }

  getUserProfileData(steamId) {
    const sid = String(steamId || '').trim();
    const prefs = this.getPreferences(sid);
    const rp = this.getRustPlusSettings(sid);
    const favs = this.getUserFavorites(sid);
    return {
      steamId: sid,
      theme: prefs.theme,
      customTheme: prefs.customTheme,
      soundEnabled: prefs.soundEnabled,
      selectedServer: rp.selectedServer,
      preferences: { chat: prefs.chat, notifications: prefs.notifications },
      favorites: favs.map((f) => f.serverId),
      favoriteItems: favs,
    };
  }

  updateUserProfileData(steamId, patch = {}) {
    const sid = String(steamId || '').trim();
    const prefPatch = {};
    if (patch.theme !== undefined) prefPatch.theme = patch.theme;
    if (patch.customTheme !== undefined) prefPatch.customTheme = patch.customTheme;
    if (patch.soundEnabled !== undefined) prefPatch.soundEnabled = patch.soundEnabled;
    if (patch.preferences?.chat) prefPatch.chat = patch.preferences.chat;
    if (patch.preferences?.notifications) prefPatch.notifications = patch.preferences.notifications;
    if (Object.keys(prefPatch).length > 0) {
      this.upsertPreferences(sid, prefPatch);
    }
    if (patch.selectedServer !== undefined) {
      this.upsertRustPlusSettings(sid, { selectedServer: patch.selectedServer });
    }
    return this.getUserProfileData(sid);
  }

  // ---------- 8. WEB PUSH ПОДПИСКИ ПО STEAM_ID ----------

  listPushSubscriptions(steamId) {
    const sid = String(steamId || '').trim();
    if (!sid) return [];
    return this.db
      .prepare('SELECT * FROM push_subscriptions WHERE steam_id = ?')
      .all(sid)
      .map((r) => ({
        endpoint: r.endpoint,
        subscription: safeJsonParse(r.subscription_json, null),
        userAgent: r.user_agent,
        createdAt: r.created_at,
      }))
      .filter((x) => x.subscription && x.subscription.endpoint);
  }

  upsertPushSubscription(steamId, sub, userAgent = '') {
    const sid = String(steamId || '').trim();
    if (!sid || !sub || !sub.endpoint) throw new Error('Некорректная Web Push подписка');
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (steam_id, endpoint, subscription_json, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(steam_id, endpoint) DO UPDATE SET
           subscription_json = excluded.subscription_json,
           user_agent = excluded.user_agent,
           created_at = excluded.created_at`
      )
      .run(sid, String(sub.endpoint), JSON.stringify(sub), String(userAgent || '').slice(0, 255), Date.now());
    return this.listPushSubscriptions(sid).length;
  }

  removePushSubscription(steamId, endpoint) {
    if (steamId) {
      this.db
        .prepare('DELETE FROM push_subscriptions WHERE steam_id = ? AND endpoint = ?')
        .run(String(steamId).trim(), String(endpoint || ''));
    } else {
      this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(String(endpoint || ''));
    }
  }

  // ---------- 9. СПИСОК АККАУНТОВ ДЛЯ АВТОВОССТАНОВЛЕНИЯ ПРИ СТАРТЕ СЕРВЕРА ----------

  listSteamIdsForAutoRestore() {
    const ids = new Set();

    // 1) Активные Rust+ подключения или сохранённые FCM-токены
    const rpRows = this.db
      .prepare(
        `SELECT steam_id FROM rustplus_settings
         WHERE (auto_connect = 1 AND ip != '' AND port != '' AND player_token != '')
            OR (fcm_credentials_json IS NOT NULL AND fcm_credentials_json != '')`
      )
      .all();
    for (const r of rpRows) ids.add(r.steam_id);

    // 2) Включённые Discord-мосты (боты / вебхуки)
    const dcRows = this.db
      .prepare(
        `SELECT steam_id FROM discord_settings
         WHERE enabled = 1 AND ((bot_token != '' AND channel_id != '') OR webhook_url != '')`
      )
      .all();
    for (const r of dcRows) ids.add(r.steam_id);

    // 3) Аккаунты с незавершёнными таймерами
    const prefRows = this.db
      .prepare(`SELECT steam_id, timers_json FROM account_preferences WHERE timers_json IS NOT NULL`)
      .all();
    const now = Date.now();
    for (const r of prefRows) {
      const timers = safeJsonParse(r.timers_json, []);
      if (Array.isArray(timers) && timers.some((t) => t && t.endsAt > now)) {
        ids.add(r.steam_id);
      }
    }

    return [...ids].filter(Boolean);
  }

  findSteamIdByDiscordSecret(secret) {
    const clean = String(secret || '').trim();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT steam_id FROM discord_settings WHERE enabled = 1 AND incoming_secret = ? LIMIT 1')
      .get(clean);
    return row ? row.steam_id : null;
  }
}

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function serializeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username || null,
    email: row.email || null,
    steamId: row.steam_id || null,
    accountKey: resolveAccountSteamId(row),
    displayName: row.display_name,
    avatarUrl: row.avatar_url || null,
    authProvider: row.auth_provider,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

module.exports = {
  AppDatabase,
  serializeUser,
  resolveAccountSteamId,
  DEFAULT_PRESETS,
  DEFAULT_CHAT_SETTINGS,
  DEFAULT_NOTIFICATION_SETTINGS,
};
