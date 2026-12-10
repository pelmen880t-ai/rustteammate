'use strict';
/**
 * Мост к реальному серверу Rust через rustplus.js (Rust+ Companion API).
 * Нормализует данные и генерирует единые события для ядра приложения.
 *
 * События: status, info, time, map, markers, team, chat, entity, error
 */
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const RustPlus = require('@liamcottle/rustplus.js');
const { markerTypeName } = require('./markers');

const ENTITY_TYPES = { 1: 'switch', 2: 'alarm', 3: 'storage' };

const POLL = {
  markers: 5_000,
  team: 10_000,
  info: 30_000,
  time: 60_000,
};

function str(v) {
  if (v == null) return v;
  return typeof v === 'object' && typeof v.toString === 'function' ? v.toString() : String(v);
}

class LiveBridge extends EventEmitter {
  constructor({ ip, port, steamId, playerToken, useFacepunchProxy = false }, { dataDir, accountKey = '' }) {
    super();
    if (!ip || !port || !steamId || !playerToken) throw new Error('Не заданы IP, порт, SteamID или playerToken');
    this.cfg = { ip: String(ip).trim(), port: Number(port), steamId: String(steamId).trim(), playerToken: Number(playerToken), useFacepunchProxy: !!useFacepunchProxy };
    this.dataDir = dataDir;
    const safeKey = String(accountKey || this.cfg.steamId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    this.mapFile = path.join(this.dataDir, `map_${safeKey}.jpg`);
    this.mode = 'live';
    this.client = null;
    this.timers = [];
    this.stopped = false;
    this.retry = 0;
    this.status = 'idle';
    this.mapMeta = null;
  }

  start() {
    this.stopped = false;
    this._connect();
  }

  stop() {
    this.stopped = true;
    this._clearPolls();
    clearTimeout(this._reconnectTimer);
    if (this.client) {
      this.client.removeAllListeners();
      try { this.client.disconnect(); } catch (_) {}
    }
    this.client = null;
    this._setStatus('disconnected');
  }

  _setStatus(s, detail) {
    this.status = s;
    this.emit('status', { status: s, detail });
  }

  _connect() {
    const { ip, port, steamId, playerToken, useFacepunchProxy } = this.cfg;
    this._setStatus('connecting', `${ip}:${port}`);
    const client = new RustPlus(ip, port, steamId, playerToken, useFacepunchProxy);
    this.client = client;

    client.on('connected', async () => {
      this.retry = 0;
      this._setStatus('connected', `${ip}:${port}`);
      try {
        await this._initialLoad();
      } catch (e) {
        this._reportError('Начальная загрузка', e);
      }
      this._startPolls();
    });

    client.on('message', (msg) => this._onMessage(msg));

    client.on('error', (e) => {
      this._reportError('WebSocket', e);
    });

    client.on('disconnected', () => {
      this._clearPolls();
      if (this.stopped) return;
      this._setStatus('reconnecting');
      const delay = Math.min(60_000, 2_000 * 2 ** this.retry++);
      this._reconnectTimer = setTimeout(() => !this.stopped && this._connect(), delay);
    });

    client.connect();
  }

  _reportError(where, e) {
    const message = (e && (e.message || e.error)) || String(e);
    console.warn(`[rust+] ${where}:`, message);
    this.emit('error', { where, message });
  }

  async request(data, timeout = 10_000) {
    if (!this.client || !this.client.websocket || !this.client.isConnected()) throw new Error('Нет подключения к серверу Rust+');
    try {
      return await this.client.sendRequestAsync(data, timeout);
    } catch (e) {
      // AppError приходит объектом { error: 'not_found' | 'access_denied' | 'rate_limit' ... }
      if (e && e.error) throw new Error(`Rust+ ошибка: ${e.error}`);
      throw e;
    }
  }

  async _initialLoad() {
    await this.refreshInfo();
    await this.refreshTime().catch(() => {});
    await this.refreshMap().catch((e) => this._reportError('Карта', e));
    await this.refreshTeam().catch(() => {});
    await this.refreshTeamChat().catch(() => {});
    await this.refreshMarkers().catch(() => {});
  }

  _startPolls() {
    this._clearPolls();
    const loop = (fn, ms) => this.timers.push(setInterval(() => fn.call(this).catch((e) => this._reportError(fn.name, e)), ms));
    loop(this.refreshMarkers, POLL.markers);
    loop(this.refreshTeam, POLL.team);
    loop(this.refreshInfo, POLL.info);
    loop(this.refreshTime, POLL.time);
  }

  _clearPolls() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  async refreshInfo() {
    const res = await this.request({ getInfo: {} });
    const i = res.info;
    this.info = {
      name: i.name,
      headerImage: i.headerImage,
      url: i.url,
      map: i.map,
      mapSize: i.mapSize,
      wipeTime: i.wipeTime ? Number(i.wipeTime) * 1000 : null,
      players: i.players,
      maxPlayers: i.maxPlayers,
      queuedPlayers: i.queuedPlayers,
      seed: i.seed,
      salt: i.salt,
    };
    this.emit('info', this.info);
    return this.info;
  }

  async refreshTime() {
    const res = await this.request({ getTime: {} });
    const t = res.time;
    this.emit('time', { dayLengthMinutes: t.dayLengthMinutes, timeScale: t.timeScale, sunrise: t.sunrise, sunset: t.sunset, time: t.time });
  }

  async refreshMap() {
    const res = await this.request({ getMap: {} }, 30_000);
    const m = res.map;
    if (m.jpgImage && m.jpgImage.length) fs.writeFileSync(this.mapFile, m.jpgImage);
    this.mapMeta = {
      width: m.width,
      height: m.height,
      oceanMargin: m.oceanMargin,
      background: m.background,
      monuments: (m.monuments || []).map((x) => ({ token: x.token, x: x.x, y: x.y })),
      mapSize: this.info ? this.info.mapSize : null,
      image: '/api/map/image',
      mime: 'image/jpeg',
      updatedAt: Date.now(),
    };
    this.emit('map', this.mapMeta);
  }

  getMapImage() {
    if (!fs.existsSync(this.mapFile)) return null;
    return { file: this.mapFile, mime: 'image/jpeg' };
  }

  async refreshTeam() {
    const res = await this.request({ getTeamInfo: {} });
    const t = res.teamInfo;
    this.emit('team', {
      leaderSteamId: str(t.leaderSteamId),
      members: (t.members || []).map((m) => ({
        steamId: str(m.steamId),
        name: m.name,
        x: m.x,
        y: m.y,
        isOnline: m.isOnline,
        isAlive: m.isAlive,
        spawnTime: m.spawnTime,
        deathTime: m.deathTime,
      })),
      mapNotes: (t.mapNotes || []).map((n) => ({ type: n.type, x: n.x, y: n.y })),
    });
  }

  async refreshTeamChat() {
    const res = await this.request({ getTeamChat: {} });
    const raw = (res.teamChat && res.teamChat.messages) || [];
    const list = raw.map((m) => this._parseTeamMessage(m));
    if (list.length) this.emit('chatHistory', list);
    return list;
  }

  _parseTeamMessage(m) {
    const rawTime = m && m.time ? Number(m.time) : 0;
    const time = rawTime > 1e12 ? rawTime : rawTime > 0 ? rawTime * 1000 : Date.now();
    return {
      steamId: str(m.steamId),
      name: String(m.name || 'Player'),
      message: String(m.message || ''),
      color: m.color || '#e2a03f',
      time,
      source: 'rust',
    };
  }

  async refreshMarkers() {
    const res = await this.request({ getMapMarkers: {} });
    const markers = (res.mapMarkers.markers || []).map((m) => ({
      id: m.id,
      type: m.type,
      typeName: markerTypeName(m.type),
      x: m.x,
      y: m.y,
      steamId: m.steamId ? str(m.steamId) : undefined,
      rotation: m.rotation,
      radius: m.radius,
      name: m.name,
      outOfStock: m.outOfStock,
      sellOrders: (m.sellOrders || []).map((o) => ({
        itemId: o.itemId,
        quantity: o.quantity,
        currencyId: o.currencyId,
        costPerItem: o.costPerItem,
        amountInStock: o.amountInStock,
        itemIsBlueprint: o.itemIsBlueprint,
        currencyIsBlueprint: o.currencyIsBlueprint,
        itemCondition: o.itemCondition,
        itemConditionMax: o.itemConditionMax,
      })),
    }));
    this.emit('markers', markers);
  }

  _onMessage(msg) {
    const b = msg && msg.broadcast;
    if (!b) return;
    if (b.teamMessage && b.teamMessage.message) {
      this.emit('chat', this._parseTeamMessage(b.teamMessage.message));
    }
    if (b.entityChanged) {
      const e = b.entityChanged;
      this.emit('entity', { entityId: Number(e.entityId), value: !!(e.payload && e.payload.value), payload: normPayload(e.payload) });
    }
    if (b.teamChanged) {
      // состав команды изменился — обновим
      this.refreshTeam().catch(() => {});
    }
  }

  async sendTeamMessage(text) {
    await this.request({ sendTeamMessage: { message: String(text).slice(0, 128) } });
  }

  async getEntityInfo(entityId) {
    // Важно: запрос getEntityInfo также подписывает нас на broadcast entityChanged
    const res = await this.request({ entityId: Number(entityId), getEntityInfo: {} });
    const info = res.entityInfo;
    return {
      entityId: Number(entityId),
      type: ENTITY_TYPES[info.type] || 'unknown',
      value: !!(info.payload && info.payload.value),
      payload: normPayload(info.payload),
    };
  }

  async setEntityValue(entityId, value) {
    await this.request({ entityId: Number(entityId), setEntityValue: { value: !!value } });
  }
}

function normPayload(p) {
  if (!p) return {};
  return {
    value: !!p.value,
    capacity: p.capacity,
    hasProtection: p.hasProtection,
    protectionExpiry: p.protectionExpiry,
    items: (p.items || []).map((i) => ({ itemId: i.itemId, quantity: i.quantity, itemIsBlueprint: i.itemIsBlueprint })),
  };
}

module.exports = { LiveBridge, ENTITY_TYPES };
