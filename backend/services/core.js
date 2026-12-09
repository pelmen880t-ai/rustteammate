'use strict';
/**
 * Ядро приложения: связывает реальные данные серверов из бесплатного Steam Web API + A2S_RULES + RustMaps API v4,
 * прямое подключение к серверу по протоколу Rust+ (LiveBridge / rustplus.js),
 * двусторонний мост чата Discord, таймеры, умные устройства и уведомления.
 *
 * Никаких платных подписок, никаких mock-данных и никаких фейковых URL.
 */
const { EventEmitter } = require('events');
const { LiveBridge } = require('./liveBridge');
const { fetchRustServers, fetchRustServerDetails } = require('../data/serverCatalog');
const { lookupRustMap } = require('./rustMapsApi');
const { MarkerTracker, EVENT_META, toGrid, dist } = require('./markers');
const { TimerManager, ChatCommandParser, fmtLeft } = require('./timers');
const { escapeHtml } = require('./notifier');
const { getItem } = require('../data/items');
const { chunkText, RUST_MSG_LIMIT } = require('./discordBridge');

const CHAT_HISTORY = 200;
const EVENT_LOG = 300;

const EVENT_LABELS = {
  CargoShip: 'Cargo Ship',
  PatrolHelicopter: 'Patrol Heli',
  CH47: 'Chinook',
  Crate: 'Locked Crate',
  Explosion: 'Взрыв',
  TravellingVendor: 'Торговец',
  Airdrop: 'Airdrop',
};

function cleanRustText(s) {
  return String(s == null ? '' : s)
    .replace(/<\/?(color|b|i|size|material|quad|sprite)(=[^>]*)?>/gi, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();
}

class Core extends EventEmitter {
  constructor({ store, notifier, io, dataDir, fcm, discord = null, logger = null }) {
    super();
    this.store = store;
    this.notifier = notifier;
    this.io = io;
    this.dataDir = dataDir;
    this.fcm = fcm;
    this.discord = discord;
    this.logger = logger;

    this.bridge = null;
    this.bmPollTimer = null;
    this.tracker = new MarkerTracker();
    this.state = this._emptyState();
    this.lastAlarm = new Map();
    this.outbox = [];

    this.timers = new TimerManager(store);
    this.parser = new ChatCommandParser({ store, timers: this.timers, getState: () => this.state });

    this.timers.on('changed', (list) => this.broadcast('timers', list));
    this.timers.on('finished', (t) => this._onTimerFinished(t));

    if (fcm) this._wireFcm(fcm);
    if (discord) this._wireDiscord(discord);
  }

  _emptyState() {
    return {
      status: 'disconnected', // статус Rust+ WebSocket: disconnected | connecting | connected | reconnecting | error
      statusDetail: '',
      lastError: null,
      selectedServer: null,   // выбранный реальный сервер из Steam Web API
      info: null,             // информация о текущем сервере (из Steam/A2S или Rust+)
      time: null,
      map: null,
      markers: [],
      vending: [],
      team: null,
      chat: [],
      activeEvents: [],
      alarm: null,
    };
  }

  getApiKeys() {
    const k = this.store.get('settings').apiKeys || {};
    return {
      steamApiKey: String(k.steamApiKey || process.env.STEAM_API_KEY || '').trim(),
      rustMapsApiKey: String(k.rustMapsApiKey || process.env.RUSTMAPS_API_KEY || '').trim(),
    };
  }

  apiKeysStatus() {
    const keys = this.getApiKeys();
    return {
      steamKeyConfigured: Boolean(keys.steamApiKey),
      rustMapsKeyConfigured: Boolean(keys.rustMapsApiKey),
      steamFromEnv: Boolean((process.env.STEAM_API_KEY || '').trim()),
      rustMapsFromEnv: Boolean((process.env.RUSTMAPS_API_KEY || '').trim()),
    };
  }

  // ---------- Инициализация при запуске ----------

  async init() {
    const { steamApiKey, rustMapsApiKey } = this.getApiKeys();
    const savedSnap = this.store.get('selectedServerSnapshot');
    const savedAddr = this.store.get('selectedServerAddr');

    if (steamApiKey) {
      try {
        if (savedAddr || savedSnap) {
          const srv = await fetchRustServerDetails(savedSnap || savedAddr, {
            steamApiKey,
            rustMapsApiKey,
          });
          this.store.set('selectedServerSnapshot', srv);
          this._applySelectedServer(srv);
        } else {
          const list = await fetchRustServers({
            steamApiKey,
            rustMapsApiKey,
            page: 1,
            pageSize: 12,
          });
          if (list.items && list.items.length > 0) {
            const firstFull = await fetchRustServerDetails(list.items[0], {
              steamApiKey,
              rustMapsApiKey,
            });
            this._applySelectedServer(firstFull);
          }
        }
      } catch (e) {
        if (this.logger) {
          this.logger.warn('servers', `Начальная загрузка списка серверов Steam: ${e.message}`);
        }
      }
    }

    this._startServerPoll();

    // Если сохранены реальные данные сопряжения Rust+ — подключаемся автоматически
    const srvCfg = this.store.get('settings').server || {};
    if (srvCfg.ip && srvCfg.port && srvCfg.steamId && srvCfg.playerToken) {
      await this.connectRustPlus().catch((e) => {
        if (this.logger) this.logger.warn('rustplus', `Автоподключение Rust+: ${e.message}`);
      });
    } else {
      this.broadcastState();
    }
  }

  // ---------- Выбор и обновление сервера из Steam Web API + A2S + RustMaps ----------

  async selectCatalogServer(idOrServer) {
    const { steamApiKey, rustMapsApiKey } = this.getApiKeys();
    const srv = await fetchRustServerDetails(idOrServer, { steamApiKey, rustMapsApiKey });
    this.store.set('selectedServerAddr', srv.addr || srv.id);
    this.store.set('selectedServerSnapshot', srv);
    this._applySelectedServer(srv);
    this.broadcastState();
    return srv;
  }

  _applySelectedServer(srv) {
    if (!srv) return;
    this.state.selectedServer = srv;

    if (!this.bridge || this.state.status !== 'connected') {
      this.state.info = {
        id: srv.id,
        addr: srv.addr,
        source: 'steam',
        name: srv.name,
        category: srv.category,
        rustType: srv.rustType,
        wipeCycle: srv.wipeCycle,
        headerImage: srv.headerImage,
        url: srv.serverUrl,
        map: srv.mapName,
        mapSize: srv.rustMaps?.size ?? srv.mapSize ?? null,
        seed: srv.rustMaps?.seed ?? srv.seed ?? null,
        wipeTime: srv.wipeTime,
        players: srv.players,
        maxPlayers: srv.maxPlayers,
        queuedPlayers: srv.queuedPlayers,
        ip: srv.ip,
        gamePort: srv.gamePort,
        portQuery: srv.portQuery,
        rustMaps: srv.rustMaps,
      };
      this.state.map = {
        source: 'steam',
        rustMaps: srv.rustMaps,
        mapSize: srv.rustMaps?.size ?? srv.mapSize ?? null,
        seed: srv.rustMaps?.seed ?? srv.seed ?? null,
        hasLiveJpg: false,
        monuments: [],
        updatedAt: Date.now(),
      };
    } else if (this.state.info) {
      this.state.info = {
        ...this.state.info,
        rustMaps: srv.rustMaps,
      };
    }
  }

  _startServerPoll() {
    clearInterval(this.bmPollTimer);
    this.bmPollTimer = setInterval(async () => {
      const target = this.state.selectedServer?.addr || this.state.selectedServer?.id;
      const { steamApiKey, rustMapsApiKey } = this.getApiKeys();
      if (!target || !steamApiKey) return;
      try {
        const fresh = await fetchRustServerDetails(target, { steamApiKey, rustMapsApiKey });
        this._applySelectedServer(fresh);
        this.broadcast('selectedServer', fresh);
        if (this.state.info?.source === 'steam') {
          this.broadcast('info', this.state.info);
          this.broadcast('map', this.state.map);
        }
      } catch (_) {}
    }, 60_000);
  }

  // ---------- Прямое подключение к серверу по протоколу Rust+ ----------

  async connectRustPlus() {
    await this.stopBridge();
    const settings = this.store.get('settings');
    this.tracker.reset();

    try {
      this.bridge = new LiveBridge(settings.server, { dataDir: this.dataDir });
    } catch (e) {
      this.state.status = 'error';
      this.state.lastError = e.message;
      this.broadcastState();
      throw e;
    }

    this._wireBridge(this.bridge);
    this.bridge.start();
    this.broadcastState();
  }

  async stopBridge() {
    if (this.bridge) {
      this.bridge.removeAllListeners();
      this.bridge.stop();
      this.bridge = null;
    }
  }

  async stopAll() {
    clearInterval(this.bmPollTimer);
    await this.stopBridge();
  }

  async disconnect() {
    await this.stopBridge();
    this.state.status = 'disconnected';
    this.state.markers = [];
    this.state.vending = [];
    this.state.team = null;
    this.state.activeEvents = [];
    if (this.state.selectedServer) {
      this._applySelectedServer(this.state.selectedServer);
    }
    this.broadcastState();
  }

  _statusPayload() {
    return {
      status: this.state.status,
      detail: this.state.statusDetail,
      lastError: this.state.lastError,
    };
  }

  _wireDiscord(discord) {
    discord.on('incoming', (m) => {
      this.handleDiscordMessage(m).catch((e) => {
        if (this.logger) this.logger.warn('discord', `Discord → Rust: ${e.message}`);
      });
    });
    discord.on('status', (st) => this.broadcast('discordStatus', st));
  }

  _wireBridge(b) {
    b.on('status', ({ status, detail }) => {
      this.state.status = status;
      this.state.statusDetail = detail || '';
      if (status === 'connected') {
        this.state.lastError = null;
        this._subscribeDevices().catch(() => {});
      }
      this.broadcast('status', this._statusPayload());
    });
    b.on('error', ({ where, message }) => {
      this.state.lastError = `${where}: ${message}`;
      this.broadcast('status', this._statusPayload());
    });
    b.on('info', (info) => {
      this.state.info = {
        ...info,
        source: 'rustplus',
        rustMaps: this.state.selectedServer?.rustMaps || null,
      };
      this.tracker.setMapInfo({ mapSize: info.mapSize });
      if (this.state.map && !this.state.map.mapSize) this.state.map.mapSize = info.mapSize;
      this.broadcast('info', this.state.info);

      const { rustMapsApiKey } = this.getApiKeys();
      if (info.mapSize && info.seed != null && rustMapsApiKey) {
        lookupRustMap(info.mapSize, info.seed, rustMapsApiKey)
          .then((rm) => {
            if (!rm || !rm.available) return;
            if (this.state.info) {
              this.state.info = { ...this.state.info, rustMaps: rm };
              this.broadcast('info', this.state.info);
            }
            if (this.state.map) {
              this.state.map = { ...this.state.map, rustMaps: rm };
              this.broadcast('map', this.state.map);
            }
          })
          .catch(() => {});
      }
    });
    b.on('time', (time) => {
      this.state.time = time;
      this.broadcast('time', time);
    });
    b.on('map', (map) => {
      this.state.map = {
        ...map,
        source: 'rustplus',
        hasLiveJpg: true,
        rustMaps: this.state.selectedServer?.rustMaps || null,
        mapSize: map.mapSize || (this.state.info && this.state.info.mapSize),
      };
      this.tracker.setMapInfo({ mapSize: this.state.map.mapSize, monuments: map.monuments });
      this.broadcast('map', this.state.map);
    });
    b.on('team', (team) => {
      this.state.team = team;
      this.broadcast('team', team);
    });
    b.on('markers', (markers) => this._onMarkers(markers));
    b.on('chat', (msg) => this._onChat(msg));
    b.on('chatHistory', (list) => this._onChatHistory(list));
    b.on('entity', (e) => this._onEntity(e));
  }

  _wireFcm(fcm) {
    fcm.on('server-paired', (srv) => {
      this.store.update('servers', (list) => {
        const rest = (list || []).filter(
          (s) => !(s.ip === srv.ip && String(s.port) === String(srv.port) && s.steamId === srv.steamId)
        );
        return [{ ...srv, pairedAt: Date.now() }, ...rest].slice(0, 20);
      });
      this.logEvent({
        type: 'Pairing',
        key: 'pairing',
        title: 'Сопряжение сервера',
        message: `Получено сопряжение: ${srv.name} (${srv.ip}:${srv.port})`,
        severity: 'info',
      });
      this.broadcast('servers', this.store.get('servers'));
    });
    fcm.on('entity-paired', (ent) => {
      const type = { 1: 'switch', 2: 'alarm', 3: 'storage' }[ent.entityType] || 'switch';
      const exists = (this.store.get('devices') || []).some((d) => d.entityId === ent.entityId);
      if (!exists) {
        this.store.update('devices', (list) => [
          ...(list || []),
          { entityId: ent.entityId, name: ent.name, type, group: 'Сопряжённые', value: false },
        ]);
      }
      this.logEvent({
        type: 'Pairing',
        key: 'pairing',
        title: 'Новое устройство',
        message: `Сопряжено устройство: ${ent.name} (#${ent.entityId})`,
        severity: 'info',
      });
      this._refreshDevice(ent.entityId).catch(() => {});
      this.broadcast('devices', this.getDevices());
    });
    fcm.on('alarm', ({ title, message }) => {
      this.raiseAlarm({ title, message, source: 'fcm' });
    });
  }

  // ---------- Маркеры и события карты (Rust+ Live) ----------

  _onMarkers(markers) {
    const events = this.tracker.diff(markers);
    const mapSize = (this.state.info && this.state.info.mapSize) || (this.state.map && this.state.map.mapSize);
    this.state.markers = markers.map(({ sellOrders, ...m }) => ({
      ...m,
      grid: toGrid(m.x, m.y, mapSize),
      hasOrders: !!(sellOrders && sellOrders.length),
    }));
    this.broadcast('markers', this.state.markers);

    const vending = markers
      .filter((m) => m.typeName === 'VendingMachine')
      .map((m) => ({
        id: m.id,
        name: m.name || 'Торговый автомат',
        x: m.x,
        y: m.y,
        grid: toGrid(m.x, m.y, mapSize),
        outOfStock: !!m.outOfStock,
        orders: (m.sellOrders || []).map((o) => ({
          ...o,
          itemName: getItem(o.itemId).name,
          itemShort: getItem(o.itemId).shortname,
          itemCategory: getItem(o.itemId).category,
          currencyName: getItem(o.currencyId).name,
          currencyShort: getItem(o.currencyId).shortname,
        })),
      }));
    const sig = JSON.stringify(vending);
    if (sig !== this._vendingSig) {
      this._vendingSig = sig;
      this.state.vending = vending;
      this.broadcast('vending', vending);
    }

    this.state.activeEvents = this.state.markers
      .filter((m) => EVENT_META[m.typeName])
      .map((m) => ({
        id: m.id,
        type: m.typeName,
        label: EVENT_LABELS[m.typeName] || m.typeName,
        grid: m.grid,
        x: m.x,
        y: m.y,
      }));
    this.broadcast('activeEvents', this.state.activeEvents);

    for (const ev of events) this._onMapEvent(ev);
  }

  _onMapEvent(ev) {
    const settings = this.store.get('settings');
    const enabled = settings.notifications[ev.key] !== false;
    this.logEvent(ev, { silent: !enabled });
    if (!enabled || ev.phase === 'active') return;
    if (settings.notifications.eventPush) {
      this.notifier
        .push({
          title: `Rust: ${EVENT_LABELS[ev.type] || ev.type}`,
          body: ev.message,
          tag: `event-${ev.type}`,
          url: '/map',
        })
        .catch(() => {});
    }
    if (settings.telegram.enabled && settings.telegram.events) {
      this.notifier
        .telegram(`🗺 <b>${escapeHtml(EVENT_LABELS[ev.type] || ev.type)}</b>\n${escapeHtml(ev.message)}`)
        .catch(() => {});
    }
    if (settings.chat.announceEvents && ev.phase === 'spawn' && this.bridge) {
      this._sendTeam(`[Компаньон] ${ev.message}`, 'companion').catch(() => {});
    }
    if (this.discord) {
      this.discord.notify(`🗺 **${EVENT_LABELS[ev.type] || ev.type}** — ${ev.message}`, { kind: 'event' });
    }
  }

  logEvent(ev, { silent = false } = {}) {
    const entry = {
      id: ev.id || `${ev.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: Date.now(),
      ...ev,
      silent,
    };
    this.store.update('eventLog', (log) => [entry, ...(log || [])].slice(0, EVENT_LOG));
    this.broadcast('event', entry);
    return entry;
  }

  // ---------- Чат (Rust+ Team Chat <-> Discord) ----------

  _normalizeChat(msg) {
    const message = cleanRustText(msg.message);
    const steamId = msg.steamId != null ? String(msg.steamId) : '';
    const time = Number(msg.time) || Date.now();
    let source = msg.source || 'rust';
    let relayed = false;

    const now = Date.now();
    this.outbox = this.outbox.filter((o) => now - o.at < 20_000);
    const idx = this.outbox.findIndex((o) => o.text === message);
    if (idx !== -1) {
      source = this.outbox[idx].source;
      relayed = this.outbox[idx].source === 'discord';
      this.outbox.splice(idx, 1);
    }
    const prefix = (this.store.get('settings').discord || {}).rustPrefix || '[DC]';
    if (message.startsWith(prefix)) {
      source = 'discord';
      relayed = true;
    }

    return {
      id: `${time}-${steamId}-${Math.random().toString(36).slice(2, 6)}`,
      steamId,
      name: cleanRustText(msg.name) || 'Unknown',
      message,
      color: msg.color,
      time,
      source,
      relayed,
      isMe: Boolean(steamId && steamId === String(this.snapshotMe())),
    };
  }

  snapshotMe() {
    return this.store.get('settings').server.steamId || '';
  }

  _onChatHistory(list) {
    const seen = new Set(this.state.chat.map((m) => `${m.steamId}|${m.time}|${m.message}`));
    const normalized = (list || [])
      .map((m) => ({ ...this._normalizeChat(m), history: true }))
      .filter((m) => !seen.has(`${m.steamId}|${m.time}|${m.message}`));
    if (!normalized.length) return;
    this.state.chat = [...normalized, ...this.state.chat].sort((a, b) => a.time - b.time).slice(-CHAT_HISTORY);
    this.broadcast('chatReset', this.state.chat);
  }

  _onChat(rawMsg) {
    const msg = this._normalizeChat(rawMsg);
    if (!msg.message) return;
    this.state.chat = [...this.state.chat, msg].slice(-CHAT_HISTORY);
    this.broadcast('chat', msg);

    if (this.discord && !msg.relayed && msg.source !== 'discord') {
      this.discord.relayRustMessage(msg);
    }

    if (msg.source === 'companion' || msg.source === 'discord') return;

    const prefix = this.store.get('settings').chat.prefix || '!';
    const text = String(msg.message || '').trim().toLowerCase();
    if (text === `${prefix}drop` || text === `${prefix}airdrop`) {
      const member = this.state.team && this.state.team.members.find((m) => m.steamId === msg.steamId);
      const mapSize = this.state.info && this.state.info.mapSize;
      const grid = member ? toGrid(member.x, member.y, mapSize) : '';
      this._onMapEvent({
        id: `Airdrop-${Date.now()}`,
        type: 'Airdrop',
        key: 'airdrop',
        phase: 'spawn',
        title: 'Airdrop отмечен',
        message: `Airdrop отмечен игроком ${msg.name}${grid ? ' [' + grid + ']' : ''}`,
        grid,
        x: member && member.x,
        y: member && member.y,
        severity: 'info',
        time: Date.now(),
      });
      this._reply(`📦 Airdrop отмечен${grid ? ' в ' + grid : ''}`);
      return;
    }

    let res;
    try {
      res = this.parser.handle(msg);
    } catch (e) {
      res = { handled: true, reply: `Ошибка: ${e.message}` };
    }
    if (res.handled && res.reply) this._reply(res.reply);
  }

  _reply(text) {
    const s = this.store.get('settings').chat;
    if (!s.replyInChat || !this.bridge || this.state.status !== 'connected') return;
    this._sendTeam(text, 'companion').catch((e) => {
      if (this.logger) this.logger.warn('chat', `Не удалось отправить ответ: ${e.message}`);
    });
  }

  async _sendTeam(text, source = 'app') {
    if (!this.bridge || this.state.status !== 'connected') {
      throw new Error('Нет активного Rust+ подключения к серверу');
    }
    const parts = chunkText(String(text), RUST_MSG_LIMIT).slice(0, 4);
    for (const part of parts) {
      this.outbox.push({ text: cleanRustText(part), source, at: Date.now() });
      await this.bridge.sendTeamMessage(part);
    }
  }

  async sendChat(text) {
    await this._sendTeam(text, 'app');
  }

  async handleDiscordMessage({ author, text, source = 'discord-bot' }) {
    const settings = this.store.get('settings');
    const cmdPrefix = settings.chat.prefix || '!';
    const dcPrefix = (settings.discord || {}).rustPrefix || '[DC]';
    const clean = String(text || '').trim();
    if (!clean) return;

    const uiEntry = {
      id: `dc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      steamId: '',
      name: author,
      message: clean,
      time: Date.now(),
      source: 'discord',
      relayed: true,
      viaDiscord: source,
    };

    if (clean.startsWith(cmdPrefix)) {
      this.state.chat = [...this.state.chat, uiEntry].slice(-CHAT_HISTORY);
      this.broadcast('chat', uiEntry);
      const res = this.parser.handle({ name: `${author} (Discord)`, message: clean, steamId: '' });
      if (res.handled && res.reply) {
        this._reply(res.reply);
        if (this.discord) this.discord.notify(res.reply, { kind: 'system' });
      }
      return;
    }

    if (this.state.status !== 'connected' || !this.bridge) {
      const undelivered = { ...uiEntry, undelivered: true };
      this.state.chat = [...this.state.chat, undelivered].slice(-CHAT_HISTORY);
      this.broadcast('chat', undelivered);
      throw new Error('Rust+ не подключён — сообщение показано в приложении, но не отправлено в игру');
    }
    await this._sendTeam(`${dcPrefix} ${author}: ${clean}`, 'discord');
  }

  // ---------- Таймеры ----------

  _onTimerFinished(t) {
    const settings = this.store.get('settings');
    const message = `⏰ Таймер "${t.name}" завершён (${fmtLeft(t.durationMs)})`;
    this.logEvent({ type: 'Timer', key: 'timer', title: 'Таймер', message, severity: 'warning' });
    this.broadcast('timerFinished', t);
    if (settings.chat.announceTimerEnd && this.bridge && this.state.status === 'connected') {
      this._sendTeam(message, 'companion').catch(() => {});
    }
    if (this.discord) this.discord.notify(message, { kind: 'system' });
    this.notifier
      .push({ title: 'Таймер завершён', body: t.name, tag: `timer-${t.id}`, url: '/timers' })
      .catch(() => {});
  }

  // ---------- Умные устройства (Rust+ Smart Switches / Alarms / Storage) ----------

  getDevices() {
    return this.store.get('devices') || [];
  }

  _patchDevice(entityId, patch) {
    let updated = null;
    this.store.update('devices', (list) =>
      (list || []).map((d) => {
        if (d.entityId !== Number(entityId)) return d;
        updated = { ...d, ...patch };
        return updated;
      })
    );
    return updated;
  }

  async _subscribeDevices() {
    for (const d of this.getDevices()) {
      await this._refreshDevice(d.entityId).catch((e) =>
        this._patchDevice(d.entityId, { reachable: false, error: e.message })
      );
    }
    this.broadcast('devices', this.getDevices());
  }

  async _refreshDevice(entityId) {
    if (!this.bridge || this.state.status !== 'connected') throw new Error('Нет подключения Rust+');
    const info = await this.bridge.getEntityInfo(entityId);
    const prev = this.getDevices().find((d) => d.entityId === Number(entityId));
    return this._patchDevice(entityId, {
      type: info.type !== 'unknown' ? info.type : (prev && prev.type) || 'switch',
      value: info.value,
      payload: summarizePayload(info.payload),
      reachable: true,
      error: null,
      updatedAt: Date.now(),
    });
  }

  async addDevice({ entityId, name, type, group }) {
    const id = Number(entityId);
    if (!Number.isFinite(id) || id <= 0) throw new Error('Некорректный Entity ID');
    if (this.getDevices().some((d) => d.entityId === id)) throw new Error('Устройство уже добавлено');
    const dev = {
      entityId: id,
      name: name || `Устройство #${id}`,
      type: type || 'switch',
      group: group || 'Основные',
      value: false,
    };
    this.store.update('devices', (list) => [...(list || []), dev]);
    if (this.bridge && this.state.status === 'connected') {
      await this._refreshDevice(id).catch((e) =>
        this._patchDevice(id, { reachable: false, error: e.message })
      );
    }
    this.broadcast('devices', this.getDevices());
    return this.getDevices().find((d) => d.entityId === id);
  }

  updateDevice(entityId, patch) {
    const allowed = {};
    for (const k of ['name', 'group', 'type', 'muted']) if (k in patch) allowed[k] = patch[k];
    const d = this._patchDevice(entityId, allowed);
    this.broadcast('devices', this.getDevices());
    return d;
  }

  removeDevice(entityId) {
    this.store.update('devices', (list) => (list || []).filter((d) => d.entityId !== Number(entityId)));
    this.broadcast('devices', this.getDevices());
  }

  async setSwitch(entityId, value) {
    if (!this.bridge || this.state.status !== 'connected') {
      throw new Error('Нет активного Rust+ подключения к серверу');
    }
    await this.bridge.setEntityValue(entityId, value);
    this._patchDevice(entityId, { value: !!value, updatedAt: Date.now() });
    this.broadcast('devices', this.getDevices());
  }

  async refreshDevice(entityId) {
    const d = await this._refreshDevice(entityId);
    this.broadcast('devices', this.getDevices());
    return d;
  }

  _onEntity({ entityId, value, payload }) {
    const dev = this.getDevices().find((d) => d.entityId === Number(entityId));
    if (!dev) return;
    const patch = { value, updatedAt: Date.now(), reachable: true };
    if (payload && (payload.items || []).length) patch.payload = summarizePayload(payload);
    if (dev.type === 'alarm' && value && !dev.value) patch.lastTriggered = Date.now();
    this._patchDevice(entityId, patch);
    this.broadcast('devices', this.getDevices());
    if (dev.type === 'alarm' && value && !dev.muted) {
      this.raiseAlarm({
        title: dev.name,
        message: `Сработала ${dev.name}!`,
        entityId: dev.entityId,
        source: 'entity',
      });
    }
  }

  // ---------- Тревоги ----------

  raiseAlarm({ title, message, entityId = null, source = 'manual', test = false }) {
    const key = entityId || title;
    const last = this.lastAlarm.get(key) || 0;
    if (Date.now() - last < 10_000) return null;
    this.lastAlarm.set(key, Date.now());

    const settings = this.store.get('settings');
    const alarm = {
      id: `alarm-${Date.now()}`,
      title: title || 'Smart Alarm',
      message: message || 'Тревога!',
      entityId,
      source,
      test,
      time: Date.now(),
      server: this.state.info ? this.state.info.name : '',
    };
    this.state.alarm = alarm;
    this.logEvent({
      type: 'Alarm',
      key: 'alarm',
      title: alarm.title,
      message: alarm.message,
      severity: 'critical',
    });
    this.broadcast('alarm', alarm);

    if (settings.notifications.alarmPush !== false) {
      this.notifier
        .push({
          title: `🚨 ${alarm.title}`,
          body: alarm.message + (alarm.server ? ` — ${alarm.server}` : ''),
          tag: 'raid-alarm',
          urgent: true,
          requireInteraction: true,
          url: '/devices',
        })
        .catch(() => {});
    }
    if (settings.telegram.enabled && settings.telegram.alarms !== false) {
      this.notifier
        .telegram(
          `🚨🚨 <b>РЕЙД! ${escapeHtml(alarm.title)}</b>\n${escapeHtml(alarm.message)}${
            alarm.server ? `\n🖥 ${escapeHtml(alarm.server)}` : ''
          }${test ? '\n<i>(проверка канала связи)</i>' : ''}`
        )
        .catch(() => {});
    }
    if (this.discord) {
      this.discord.notify(
        `🚨🚨 **РЕЙД-ТРЕВОГА: ${alarm.title}**\n${alarm.message}${
          alarm.server ? ` (${alarm.server})` : ''
        }${test ? ' *(проверка канала связи)*' : ''}`,
        { kind: 'alarm' }
      );
    }
    return alarm;
  }

  ackAlarm() {
    this.state.alarm = null;
    this.broadcast('alarmAck', {});
  }

  testAlarm() {
    this.lastAlarm.delete('Проверка оповещений');
    const a = this.raiseAlarm({
      title: 'Проверка оповещений',
      message: 'Тест звукового сигнала, Web Push, Telegram и Discord',
      source: 'test',
      test: true,
    });
    return { ok: !!a };
  }

  // ---------- Снапшот и рассылка ----------

  snapshot() {
    return {
      ...this.state,
      rustplusConnected: Boolean(this.bridge && this.state.status === 'connected'),
      timers: this.timers.list(),
      presets: this.store.get('presets'),
      devices: this.getDevices(),
      events: (this.store.get('eventLog') || []).slice(0, 100),
      servers: this.store.get('servers') || [],
      fcmStatus: this.fcm ? this.fcm.status : 'disabled',
      discordStatus: this.discord ? this.discord.status() : null,
      apiKeysStatus: this.apiKeysStatus(),
      me: this.snapshotMe(),
    };
  }

  broadcast(event, payload) {
    if (this.io) this.io.emit(event, payload);
  }

  broadcastState() {
    this.broadcast('state', this.snapshot());
  }

  distanceFromMe(x, y) {
    const me = this.state.team && this.state.team.members.find((m) => m.steamId === this.snapshotMe());
    if (!me) return null;
    return dist(me, { x, y });
  }
}

function summarizePayload(p) {
  if (!p) return undefined;
  const out = {};
  if (p.capacity != null) out.capacity = p.capacity;
  if (p.hasProtection != null) out.hasProtection = p.hasProtection;
  if (p.protectionExpiry) out.protectionExpiry = Number(p.protectionExpiry) * 1000;
  if (p.items && p.items.length) {
    out.items = p.items.map((i) => ({ ...i, name: getItem(i.itemId).name }));
  }
  return out;
}

module.exports = { Core };
