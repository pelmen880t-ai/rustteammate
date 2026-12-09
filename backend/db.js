'use strict';
/**
 * Встроенная SQLite база данных (на базе нативного модуля node:sqlite).
 * Хранит:
 *  - users: аккаунты (обычная регистрация с bcrypt-хешем пароля и аккаунты Steam OpenID)
 *  - sessions: постоянные 30-дневные сессии (для поддержки отзыва при выходе)
 *  - user_favorites: избранные серверы каждого пользователя
 *  - user_data: пользовательские настройки (тема оформления, выбранный сервер, настройки)
 *  - app_meta: системные метаданные (постоянный резервный SESSION_SECRET, если не задан в .env)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

class AppDatabase {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.dbPath = path.join(this.dataDir, 'app.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this._initSchema();
  }

  _initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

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
        user_agent TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_favorites (
        user_id INTEGER NOT NULL,
        server_id TEXT NOT NULL,
        server_json TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, server_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_data (
        user_id INTEGER PRIMARY KEY,
        theme TEXT NOT NULL DEFAULT 'burgundy',
        custom_theme_json TEXT,
        selected_server_json TEXT,
        preferences_json TEXT,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);
    `);

    // Очистка просроченных сессий при старте
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  }

  /** Возвращает SESSION_SECRET из .env или стабильный сгенерированный секрет из SQLite */
  getOrCreateSessionSecret(envSecret) {
    const cleanEnv = String(envSecret || '').trim();
    if (cleanEnv.length >= 16) return cleanEnv;

    const row = this.db.prepare('SELECT value FROM app_meta WHERE key = ?').get('session_secret');
    if (row && row.value) return row.value;

    const generated = crypto.randomBytes(48).toString('hex');
    this.db
      .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
      .run('session_secret', generated);
    return generated;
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
    this._ensureUserDataRow(userId);
    return this.findUserById(userId);
  }

  upsertSteamUser({ steamId, displayName, avatarUrl, linkToUserId = null }) {
    const now = Date.now();
    const cleanSteamId = String(steamId).trim();

    if (linkToUserId) {
      const existingSteamOwner = this.findUserBySteamId(cleanSteamId);
      if (!existingSteamOwner || existingSteamOwner.id === Number(linkToUserId)) {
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
        this._ensureUserDataRow(Number(linkToUserId));
        return this.findUserById(Number(linkToUserId));
      }
    }

    const existing = this.findUserBySteamId(cleanSteamId);
    if (existing) {
      this.db
        .prepare(
          `UPDATE users
           SET display_name = ?,
               avatar_url = COALESCE(?, avatar_url),
               last_login_at = ?
           WHERE id = ?`
        )
        .run(displayName || existing.display_name, avatarUrl || existing.avatar_url, now, existing.id);
      this._ensureUserDataRow(existing.id);
      return this.findUserById(existing.id);
    }

    const res = this.db
      .prepare(
        `INSERT INTO users (steam_id, display_name, avatar_url, auth_provider, created_at, last_login_at)
         VALUES (?, ?, ?, 'steam', ?, ?)`
      )
      .run(cleanSteamId, displayName || `Steam_${cleanSteamId.slice(-6)}`, avatarUrl || null, now, now);

    const userId = Number(res.lastInsertRowid);
    this._ensureUserDataRow(userId);
    return this.findUserById(userId);
  }

  touchUserLogin(userId) {
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), Number(userId));
  }

  // ---------- Сессии (30 дней) ----------

  createSession({ jti, userId, userAgent, expiresAt }) {
    this.db
      .prepare(
        `INSERT INTO sessions (jti, user_id, user_agent, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(jti, Number(userId), String(userAgent || '').slice(0, 255), Date.now(), Number(expiresAt));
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

  deleteSession(jti) {
    if (!jti) return;
    this.db.prepare('DELETE FROM sessions WHERE jti = ?').run(String(jti));
  }

  deleteAllUserSessions(userId) {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(Number(userId));
  }

  // ---------- Данные пользователя (избранные серверы, тема, настройки) ----------

  _ensureUserDataRow(userId) {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO user_data (user_id, theme, updated_at)
         VALUES (?, 'burgundy', ?)`
      )
      .run(Number(userId), Date.now());
  }

  getUserFavorites(userId) {
    const rows = this.db
      .prepare('SELECT server_id, server_json, created_at FROM user_favorites WHERE user_id = ? ORDER BY created_at DESC')
      .all(Number(userId));
    return rows.map((r) => ({
      serverId: r.server_id,
      server: safeJsonParse(r.server_json, null),
      createdAt: r.created_at,
    }));
  }

  addUserFavorite(userId, serverId, serverObj = null) {
    const id = String(serverId || '').trim();
    if (!id) throw new Error('Не указан ID сервера');
    this.db
      .prepare(
        `INSERT OR REPLACE INTO user_favorites (user_id, server_id, server_json, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(Number(userId), id, serverObj ? JSON.stringify(serverObj) : null, Date.now());
    return this.getUserFavorites(userId);
  }

  removeUserFavorite(userId, serverId) {
    this.db
      .prepare('DELETE FROM user_favorites WHERE user_id = ? AND server_id = ?')
      .run(Number(userId), String(serverId || '').trim());
    return this.getUserFavorites(userId);
  }

  getUserProfileData(userId) {
    this._ensureUserDataRow(userId);
    const row = this.db.prepare('SELECT * FROM user_data WHERE user_id = ?').get(Number(userId));
    return {
      theme: row?.theme || 'burgundy',
      customTheme: safeJsonParse(row?.custom_theme_json, null),
      selectedServer: safeJsonParse(row?.selected_server_json, null),
      preferences: safeJsonParse(row?.preferences_json, {}),
      favorites: this.getUserFavorites(userId).map((f) => f.serverId),
      favoriteItems: this.getUserFavorites(userId),
    };
  }

  updateUserProfileData(userId, patch = {}) {
    this._ensureUserDataRow(userId);
    const current = this.db.prepare('SELECT * FROM user_data WHERE user_id = ?').get(Number(userId));

    const nextTheme = patch.theme !== undefined ? String(patch.theme) : current.theme;
    const nextCustomTheme =
      patch.customTheme !== undefined
        ? JSON.stringify(patch.customTheme)
        : current.custom_theme_json;
    const nextSelectedServer =
      patch.selectedServer !== undefined
        ? JSON.stringify(patch.selectedServer)
        : current.selected_server_json;
    const nextPrefs =
      patch.preferences !== undefined
        ? JSON.stringify({
            ...safeJsonParse(current.preferences_json, {}),
            ...patch.preferences,
          })
        : current.preferences_json;

    this.db
      .prepare(
        `UPDATE user_data
         SET theme = ?,
             custom_theme_json = ?,
             selected_server_json = ?,
             preferences_json = ?,
             updated_at = ?
         WHERE user_id = ?`
      )
      .run(nextTheme, nextCustomTheme, nextSelectedServer, nextPrefs, Date.now(), Number(userId));

    return this.getUserProfileData(userId);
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
    displayName: row.display_name,
    avatarUrl: row.avatar_url || null,
    authProvider: row.auth_provider,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

module.exports = { AppDatabase, serializeUser };
