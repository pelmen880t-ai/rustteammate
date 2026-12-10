'use strict';
/**
 * Сервис аутентификации и постоянных серверных сессий в SQLite:
 *  1) Вход через Steam OpenID 2.0 + загрузка ника и аватара через ISteamUser/GetPlayerSummaries/v0002
 *  2) Обычная регистрация и вход (логин / email + пароль, bcryptjs 12 раундов) с возможностью привязки Steam
 *  3) Постоянная 30-дневная сессия в SQLite (sessions) + HttpOnly cookie:
 *     - для HTTPS (Railway / продакшен / Telegram Mini App WebView): secure: true, sameSite: 'none', httpOnly: true
 *     - для локального HTTP (localhost): secure: false, sameSite: 'lax', httpOnly: true
 *  4) Полный выход (удаление сессии из SQLite + очистка HttpOnly cookie)
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { serializeUser, resolveAccountSteamId } = require('../db');

const COOKIE_NAME = 'rc_session';
const SESSION_DAYS = 30;
const SESSION_MAX_AGE_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const BCRYPT_ROUNDS = 12;

const STEAM_OPENID_ENDPOINT = 'https://steamcommunity.com/openid/login';
const STEAM_SUMMARIES_ENDPOINT = 'https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/';

class AuthService {
  constructor({ db, sessionSecret, getSteamApiKey, getBaseUrl, logger = null }) {
    this.db = db;
    this.secret = db.getOrCreateSessionSecret(sessionSecret);
    this.getSteamApiKey = getSteamApiKey;
    this.getBaseUrl = getBaseUrl;
    this.logger = logger;
  }

  // ---------- Регистрация и вход (Логин / Email + Пароль) ----------

  async register({ username, email, login, password }) {
    const rawPassword = String(password || '');
    if (rawPassword.length < 6) {
      throw new Error('Пароль должен содержать минимум 6 символов');
    }
    if (rawPassword.length > 128) {
      throw new Error('Пароль слишком длинный');
    }

    let cleanUsername = String(username || '').trim();
    let cleanEmail = String(email || '').trim().toLowerCase();

    if (!cleanUsername && !cleanEmail && login) {
      const rawLogin = String(login).trim();
      if (rawLogin.includes('@')) cleanEmail = rawLogin.toLowerCase();
      else cleanUsername = rawLogin;
    }

    if (!cleanUsername && !cleanEmail) {
      throw new Error('Укажите логин или email');
    }

    if (cleanUsername) {
      if (cleanUsername.length < 3 || cleanUsername.length > 32) {
        throw new Error('Логин должен быть от 3 до 32 символов');
      }
      if (!/^[a-zA-Z0-9_.-]+$/.test(cleanUsername)) {
        throw new Error('Логин может содержать только латинские буквы, цифры, точку, дефис и _');
      }
      if (this.db.findUserByLogin(cleanUsername)) {
        throw new Error('Этот логин уже занят');
      }
    }

    if (cleanEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Некорректный формат email');
      }
      if (this.db.findUserByLogin(cleanEmail)) {
        throw new Error('Аккаунт с таким email уже существует');
      }
    }

    const passwordHash = await bcrypt.hash(rawPassword, BCRYPT_ROUNDS);
    const displayName = cleanUsername || cleanEmail.split('@')[0];

    const userRow = this.db.createLocalUser({
      username: cleanUsername || null,
      email: cleanEmail || null,
      passwordHash,
      displayName,
    });

    return serializeUser(userRow);
  }

  async login({ login, password }) {
    const loginStr = String(login || '').trim();
    const rawPassword = String(password || '');
    if (!loginStr || !rawPassword) {
      throw new Error('Введите логин/email и пароль');
    }

    const userRow = this.db.findUserByLogin(loginStr);
    if (!userRow || !userRow.password_hash) {
      throw new Error('Неверный логин/email или пароль');
    }

    const match = await bcrypt.compare(rawPassword, userRow.password_hash);
    if (!match) {
      throw new Error('Неверный логин/email или пароль');
    }

    this.db.touchUserLogin(userRow.id);
    return serializeUser(this.db.findUserById(userRow.id));
  }

  // ---------- Управление 30-дневной постоянной сессией в SQLite ----------

  isHttpsContext(req = null) {
    const baseUrl = String(this.getBaseUrl(req) || '').trim().toLowerCase();
    if (baseUrl.startsWith('https://')) return true;
    if (req && req.secure) return true;
    const forwardedProto = req && req.get && String(req.get('x-forwarded-proto') || '');
    if (forwardedProto && forwardedProto.split(',')[0].trim().toLowerCase() === 'https') {
      return true;
    }
    return false;
  }

  getCookieOptions(req = null) {
    const isHttps = this.isHttpsContext(req);
    return {
      httpOnly: true,
      // Для HTTPS (Railway / домен / Telegram Mini App WebView): SameSite=None + Secure=true
      // Для локального HTTP (localhost:3003): SameSite=Lax + Secure=false
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      maxAge: SESSION_MAX_AGE_MS,
      path: '/',
    };
  }

  issueSession(userOrId, userAgent = '') {
    const userId = typeof userOrId === 'object' ? Number(userOrId.id) : Number(userOrId);
    const userRow = this.db.findUserById(userId);
    const steamId = resolveAccountSteamId(userRow);

    const jti = crypto.randomUUID();
    const expiresAt = Date.now() + SESSION_MAX_AGE_MS;

    this.db.createSession({
      jti,
      userId,
      steamId,
      userAgent,
      expiresAt,
    });

    const token = jwt.sign(
      {
        sub: userId,
        sid: steamId,
        jti,
      },
      this.secret,
      { expiresIn: `${SESSION_DAYS}d` }
    );

    return { token, jti, expiresAt, steamId };
  }

  setSessionCookie(res, token, req = null) {
    res.cookie(COOKIE_NAME, token, this.getCookieOptions(req));
  }

  clearSessionCookie(res, req = null) {
    const opts = this.getCookieOptions(req);
    delete opts.maxAge;
    res.clearCookie(COOKIE_NAME, opts);
  }

  extractTokenFromRequest(req) {
    if (req && req.cookies && req.cookies[COOKIE_NAME]) {
      return req.cookies[COOKIE_NAME];
    }
    const authHeader = req && req.get && req.get('authorization');
    if (authHeader && /^Bearer\s+/i.test(authHeader)) {
      return authHeader.replace(/^Bearer\s+/i, '').trim();
    }
    // Ручной разбор заголовка Cookie (для WebSocket handshake)
    const rawCookie = (req && req.headers && req.headers.cookie) || '';
    if (rawCookie) {
      for (const part of rawCookie.split(';')) {
        const [k, ...rest] = part.trim().split('=');
        if (k === COOKIE_NAME) return decodeURIComponent(rest.join('='));
      }
    }
    return null;
  }

  verifyToken(token) {
    if (!token) return null;
    try {
      const decoded = jwt.verify(token, this.secret);
      if (!decoded || !decoded.sub || !decoded.jti) return null;

      const session = this.db.findValidSession(decoded.jti);
      if (!session) return null;

      const userRow = this.db.findUserById(decoded.sub);
      if (!userRow) return null;

      const user = serializeUser(userRow);
      const steamId = resolveAccountSteamId(userRow);

      return {
        user,
        steamId,
        jti: decoded.jti,
        expiresAt: session.expires_at,
      };
    } catch {
      return null;
    }
  }

  verifyRequest(req) {
    const token = this.extractTokenFromRequest(req);
    return this.verifyToken(token);
  }

  renewSession(jti, res, token, req = null) {
    if (!jti || !token) return;
    this.db.touchSession(jti, Date.now() + SESSION_MAX_AGE_MS);
    if (res) this.setSessionCookie(res, token, req);
  }

  logout(req, res) {
    const token = this.extractTokenFromRequest(req);
    if (token) {
      try {
        const decoded = jwt.decode(token);
        if (decoded && decoded.jti) this.db.deleteSession(decoded.jti);
      } catch (_) {}
    }
    if (res) this.clearSessionCookie(res, req);
  }

  // ---------- Steam OpenID 2.0 ----------

  buildSteamAuthUrl(req) {
    const baseUrl = this.getBaseUrl(req);
    const returnTo = `${baseUrl}/api/auth/steam/callback`;
    const params = new URLSearchParams({
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'checkid_setup',
      'openid.return_to': returnTo,
      'openid.realm': baseUrl,
      'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
      'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
    });
    return `${STEAM_OPENID_ENDPOINT}?${params.toString()}`;
  }

  async handleSteamCallback(req) {
    const query = req.query || {};
    if (query['openid.mode'] !== 'id_res') {
      throw new Error('Авторизация через Steam была отменена');
    }

    const baseUrl = this.getBaseUrl(req);
    const returnTo = String(query['openid.return_to'] || '');
    if (!returnTo.startsWith(`${baseUrl}/api/auth/steam/callback`)) {
      throw new Error(
        `Несовпадение адреса возврата Steam OpenID (ожидался ${baseUrl}). Проверьте BASE_URL в переменных окружения.`
      );
    }

    const claimedId = String(query['openid.claimed_id'] || '');
    const idMatch = claimedId.match(/^https?:\/\/steamcommunity\.com\/openid\/id\/(7656\d{13})\/?$/);
    if (!idMatch) {
      throw new Error('Некорректный Steam Claimed ID');
    }
    const steamId = idMatch[1];

    // Серверная криптографическая проверка подписи у Steam OpenID (check_authentication)
    const verifyParams = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (k.startsWith('openid.')) {
        verifyParams.set(k, String(v));
      }
    }
    verifyParams.set('openid.mode', 'check_authentication');

    const verifyRes = await fetch(STEAM_OPENID_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: verifyParams.toString(),
    });
    const verifyText = await verifyRes.text();
    if (!/is_valid\s*:\s*true/i.test(verifyText)) {
      throw new Error('Steam OpenID не подтвердил подлинность входа');
    }

    const profile = await this.fetchSteamSummary(steamId);
    const currentSession = this.verifyRequest(req);
    const userRow = this.db.upsertSteamUser({
      steamId,
      displayName: profile.personaName || `Steam_${steamId.slice(-6)}`,
      avatarUrl: profile.avatarUrl || null,
      linkToUserId: currentSession?.user?.id || null,
    });

    return serializeUser(userRow);
  }

  async fetchSteamSummary(steamId) {
    const apiKey = typeof this.getSteamApiKey === 'function' ? this.getSteamApiKey() : '';
    if (!apiKey) {
      if (this.logger) {
        this.logger.warn(
          'steam-auth',
          `Вход по SteamID ${steamId} выполнен, но STEAM_API_KEY не задан — никнейм и аватар подтянутся после указания STEAM_API_KEY.`
        );
      }
      return { steamId, personaName: null, avatarUrl: null };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const url = `${STEAM_SUMMARIES_ENDPOINT}?key=${encodeURIComponent(apiKey)}&steamids=${encodeURIComponent(
        steamId
      )}`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return { steamId, personaName: null, avatarUrl: null };
      const json = await res.json();
      const player = json?.response?.players?.[0];
      if (!player) return { steamId, personaName: null, avatarUrl: null };
      return {
        steamId,
        personaName: player.personaname || null,
        avatarUrl: player.avatarfull || player.avatarmedium || player.avatar || null,
      };
    } catch (e) {
      if (this.logger) this.logger.warn('steam-auth', `GetPlayerSummaries: ${e.message}`);
      return { steamId, personaName: null, avatarUrl: null };
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { AuthService, COOKIE_NAME, SESSION_MAX_AGE_MS };
