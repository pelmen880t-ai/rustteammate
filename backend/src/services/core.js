'use strict';
/**
 * Мультипользовательское ядро приложения (AccountCore + CoreManager).
 *
 * Каждый авторизованный пользователь (по своему steam_id) получает изолированный экземпляр AccountCore:
 *  - все настройки (Telegram, Discord, Rust+, спаренные серверы, устройства Smart Home, пресеты, таймеры)
 *    читаются и сохраняются напрямую в SQLite (AppDatabase) строго за этим steam_id;
 *  - Socket.io события отправляются только в комнату `steam:<steam_id>`, синхронизируя
 *    ПК, смартфон и Telegram Mini App этого пользователя в реальном времени;
 *  - при старте сервера CoreManager.restoreAllFromDatabase() автоматически поднимает из SQLite
 *    все активные Rust+ подключения, FCM-слушатели, Discord-мосты и незавершённые таймеры.
 */
const { EventEmitter } = require('events');
const { LiveBridge } = require('./liveBridge');
const { FcmListener } = require('./fcmListener');
const { DiscordBridge, chunkText, RUST_MSG_LIMIT } = require('./discordBridge');
const { fetchRustServers, fetchRustServerDetails } = require('../data/serverCatalog');
const { lookupRustMap } = require('./rustMapsApi');
const { MarkerTracker, EVENT_META, toGrid, dist } = require('./markers');
const { TimerManager, ChatCommandParser, fmtLeft } = require('./timers');
const { escapeHtml } = require('./notifier');
const { getItem } = require('../data/items');

const CHAT_HISTORY = 200;
const EVENT_LOG = 250;

const EVENT_LABELS = {
  CargoShip: 'Cargo Ship',
  PatrolHelicopter: 'Patrol Heli',
  CH47: 'Chinook',
  Crate: 'Locked Crate',
  Airdrop: 'Airdrop',
  Explosion: 'Взрыв',
  TravellingVendor: 'Торговец',
};

function cleanRustText(s) {
  return String(s == null ? '' : s)
    .replace(/<\/?(?:color|size|b|i)(?:=[^>]*)?>/gi, '')
    .trim();
}

class AccountCore extends EventEmitter {
  constructor({ steamId, db, notifier, io, dataDir, globalFcm = null, logger = null }) {
    super();
    this.steamId = String(steamId).trim();
    this.db = db;
    this.notifier = notifier;
    this.io = io;
    this.dataDir = dataDir;
    this.globalFcm = globalFcm;
    this.logger = logger;

    this.bridge = null;
    this.fcm = null;
    this.bmPollTimer = null;
    this.tracker = new MarkerTracker();
    this.lastAlarm = new Map();
    this.outbox = [];
    this._vendingSig = '';
    this._initialized = false;

    this.state = {
      status: 'disconnected',
      statusDetail: '',
      lastError: null,
      selectedServer: null,
      info: null,
      time: null,
      map: null,
      markers: [],
      vending: [],
      team: null,
      chat: [],
      activeEvents: [],
      alarm: null,
    };

    this.timers = new TimerManager({
      getTimers: () => this.db.getPreferences(this.steamId).timers,
      setTimers: (timers) => this.db.upsertPreferences(this.steamId, { timers }),
    });
    this.timers.on('changed', (list) => this.broadcast('timers', list));
    this.timers.on('finished', (t) => this._onTimerFinished(t));

    this.parser = new ChatCommandParser({
      getPrefix: () => this.db.getPreferences(this.steamId).chat.prefix || '!',
      getPresets: () => this.db.getPreferences(this.steamId).presets,
      timers: this.timers,
      getState: () => this.state,
    });

    this.discord = new DiscordBridge({
      steamId: this.steamId,
      getConfig: () => this.db.getDiscordSettings(this.steamId),
      logger: this.logger,
    });
    this._wireDiscord();
  }

  get roomName() {
    return `steam:${this.steamId}`;
  }

  // ---------- API-ключи ----------

  getApiKeys() {
    const full = this.db.getFullAccountSettings(this.steamId);
    return {
      steamApiKey: full.apiKeys.steamApiKey,
      rustMapsApiKey: full.apiKeys.rustMapsApiKey,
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

  // ---------- Автовосстановление состояния аккаунта из SQLite ----------

  async init({ autoConnect = true } = {}) {
    if (this._initialized) return;
    this._initialized = true;

    const rp = this.db.getRustPlusSettings(this.steamId);
    const { steamApiKey, rustMapsApiKey } = this.getApiKeys();

    // 1. Восстанавливаем персональный FCM-слушатель, если у аккаунта сохранены fcmCredentials в SQLite
    if (rp.fcmCredentials) {
      this._startUserFcm(rp.fcmCredentials);
    }

    // 2. Восстанавливаем выбранный сервер каталога и карту RustMaps
    if (rp.selectedServer) {
      this._applySelectedServer(rp.selectedServer);
      if (steamApiKey) {
        fetchRustServerDetails(rp.selectedServer, { steamApiKey, rustMapsApiKey })
          .then((fresh) => {
            this.db.upsertRustPlusSettings(this.steamId, { selectedServer: fresh });
            this._applySelectedServer(fresh);
            this.broadcastState();
          })
          .catch(() => {});
      }
    } else if (steamApiKey) {
      fetchRustServers({ steamApiKey, rustMapsApiKey, page: 1, pageSize: 12 })
        .then(async (list) => {
          if (list.items && list.items.length > 0 && !this.state.selectedServer) {
            const firstFull = await fetchRustServerDetails(list.items[0], {
              steamApiKey,
              rustMapsApiKey,
            });
            this.db.upsertRustPlusSettings(this.steamId, { selectedServer: firstFull });
            this._applySelectedServer(firstFull);
            this.broadcastState();
          }
        })
        .catch(() => {});
    }

    this._startServerPoll();

    // 3. Автоматически поднимаем Discord-мост пользователя, если он включён в SQLite
    const dcCfg = this.db.getDiscordSettings(this.steamId);
    if (dcCfg.enabled && (dcCfg.webhookUrl || (dcCfg.botToken && dcCfg.channelId))) {
      this.discord.restart().catch((e) => {
        if (this.logger) this.logger.error('discord', `[${this.steamId}] Ошибка автозапуска Discord: ${e.message}`, e);
      });
    }

    // 4. Автоматически восстанавливаем живое подключение Rust+ к игровому серверу
    if (autoConnect && rp.autoConnect && rp.ip && rp.port && rp.steamId && rp.playerToken) {
      if (this.logger) {
        this.logger.info(
          'rustplus',
          `[${this.steamId}] Автовосстановление подключения Rust+ к ${rp.name || rp.ip + ':' + rp.port}`
        );
      }
      await this.connectRustPlus().catch((e) => {
        if (this.logger) this.logger.warn('rustplus', `[${this.steamId}] Автоподключение Rust+: ${e.message}`);
      });
    } else {
      this.broadcastState();
    }
  }

  _startUserFcm(credentials) {
    if (this.fcm) {
      this.fcm.stop();
      this.fcm = null;
    }
    if (!credentials) return;
    const fcm = new FcmListener(null);
    this._wireFcm(fcm);
    fcm.start(credentials);
    this.fcm = fcm;
  }

  updateFcmCredentials(credentials) {
    this.db.upsertRustPlusSettings(this.steamId, { fcmCredentials: credentials || null });
    if (credentials) this._startUserFcm(credentials);
    else if (this.fcm) {
      this.fcm.stop();
      this.fcm = null;
    }
    this.broadcastState();
  }

  // ---------- Выбор и автоопрос сервера из каталога (Steam + A2S + RustMaps) ----------

  async selectCatalogServer(idOrServer) {
    const { steamApiKey, rustMapsApiKey } = this.getApiKeys();
    const srv = await fetchRustServerDetails(idOrServer, { steamApiKey, rustMapsApiKey });
    this.db.upsertRustPlusSettings(this.steamId, { selectedServer: srv });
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
        this.db.upsertRustPlusSettings(this.steamId, { selectedServer: fresh });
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
    const rp = this.db.getRustPlusSettings(this.steamId);
    this.tracker.reset();

    try {
      this.bridge = new LiveBridge(
        {
          ip: rp.ip,
          port: rp.port,
          steamId: rp.steamId,
          playerToken: rp.playerToken,
          useFacepunchProxy: rp.useFacepunchProxy,
        },
        { dataDir: this.dataDir, accountKey: this.steamId }
      );
    } catch (e) {
      this.state.status = 'error';
      this.state.lastError = e.message;
      this.broadcastState();
      throw e;
    }

    // Фиксируем флаг autoConnect=true в SQLite, чтобы подключение пережило перезапуск контейнера на Railway
    this.db.upsertRustPlusSettings(this.steamId, { autoConnect: true });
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
    this.timers.stopAll();
    if (this.fcm) {
      this.fcm.stop();
      this.fcm = null;
    }
    await Promise.allSettled([this.stopBridge(), this.discord.stop()]);
  }

  async disconnect() {
    // Явное отключение пользователем — выключаем autoConnect в SQLite
    this.db.upsertRustPlusSettings(this.steamId, { autoConnect: false });
    await this.stopBridge();
    this.state.status = 'disconnected';
    this.state.markers = [];
    this.state.vending = [];
    this.state.activeEvents = [];
    this.state.team = null;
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

  // ---------- Привязка событий моста Rust+, Discord и FCM ----------

  _wireDiscord() {
    this.discord.on('incoming', (payload) => {
      this.handleDiscordMessage(payload).catch((e) => {
        if (this.logger) this.logger.warn('discord', `[${this.steamId}] Discord → Rust: ${e.message}`);
      });
    });
    this.discord.on('status', (st) => this.broadcast('discordStatus', st));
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
    fcm.on('server-paired', (srv) => this.onFcmServerPaired(srv));
    fcm.on('entity-paired', (ent) => this.onFcmEntityPaired(ent));
    fcm.on('alarm', (al) => this.raiseAlarm({ title: al.title, message: al.message, source: 'fcm' }));
    fcm.on('status', () => this.broadcastState());
  }

  onFcmServerPaired(srv) {
    this.db.upsertPairedServer(this.steamId, srv);
    this.logEvent({
      type: 'Pairing',
      key: 'pairing',
      title: 'Сопряжение сервера',
      message: `Получено сопряжение: ${srv.name} (${srv.ip}:${srv.port})`,
      severity: 'info',
    });
    this.broadcast('servers', this.db.listPairedServers(this.steamId));
  }

  onFcmEntityPaired(ent) {
    const type = { 1: 'switch', 2: 'alarm', 3: 'storage' }[ent.entityType] || 'switch';
    this.db.upsertSmartDevice(this.steamId, {
      entityId: ent.entityId,
      name: ent.name,
      type,
      group: 'Сопряжённые',
    });
    this.logEvent({
      type: 'Pairing',
      key: 'pairing',
      title: 'Новое устройство',
      message: `Сопряжено устройство: ${ent.name} (#${ent.entityId})`,
      severity: 'info',
    });
    this._refreshDevice(ent.entityId).catch(() => {});
    this.broadcast('devices', this.getDevices());
  }

  // ---------- Маркеры и события карты (всегда свежие настройки Telegram и Discord из SQLite) ----------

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
    // Читаем свежие настройки уведомлений, Telegram и Discord из SQLite
    const prefs = this.db.getPreferences(this.steamId);
    const tg = this.db.getTelegramSettings(this.steamId);
    const enabled = prefs.notifications[ev.key] !== false;

    this.logEvent(ev, { silent: !enabled });
    if (!enabled || ev.phase === 'active') return;

    if (prefs.notifications.eventPush) {
      this.notifier
        .pushToSteamId(this.steamId, {
          title: `Rust: ${EVENT_LABELS[ev.type] || ev.type}`,
          body: ev.message,
          tag: `event-${ev.type}`,
          url: '/?tab=map',
        })
        .catch(() => {});
    }

    if (tg.enabled && tg.events) {
      const serverLine = this.state.info?.name ? `\n🖥 <i>${escapeHtml(this.state.info.name)}</i>` : '';
      this.notifier
        .sendTelegram(
          this.steamId,
          `🗺 <b>${escapeHtml(EVENT_LABELS[ev.type] || ev.type)}</b>\n${escapeHtml(ev.message)}${serverLine}`,
          { kind: 'event' }
        )
        .then((res) => {
          if (!res.ok && !res.skipped && this.logger) {
            this.logger.warn('telegram', `[${this.steamId}] Не удалось отправить событие карты: ${res.error}`);
          }
        })
        .catch(() => {});
    }

    if (prefs.chat.announceEvents && ev.phase === 'spawn' && this.bridge) {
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
    const curLog = this.db.getPreferences(this.steamId).eventLog || [];
    this.db.upsertPreferences(this.steamId, {
      eventLog: [entry, ...curLog].slice(0, EVENT_LOG),
    });
    this.broadcast('event', entry);
    return entry;
  }

  clearEvents() {
    this.db.upsertPreferences(this.steamId, { eventLog: [] });
    this.broadcastState();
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
    const prefix = this.db.getDiscordSettings(this.steamId).rustPrefix || '[DC]';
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
    return this.db.getRustPlusSettings(this.steamId).steamId || (/^7656\d{13}$/.test(this.steamId) ? this.steamId : '');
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

    const prefix = this.db.getPreferences(this.steamId).chat.prefix || '!';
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
    const chatCfg = this.db.getPreferences(this.steamId).chat;
    if (!chatCfg.replyInChat || !this.bridge || this.state.status !== 'connected') return;
    this._sendTeam(text, 'companion').catch((e) => {
      if (this.logger) this.logger.warn('chat', `[${this.steamId}] Не удалось отправить ответ: ${e.message}`);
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
    const prefs = this.db.getPreferences(this.steamId);
    const dcCfg = this.db.getDiscordSettings(this.steamId);
    const cmdPrefix = prefs.chat.prefix || '!';
    const dcPrefix = dcCfg.rustPrefix || '[DC]';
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
    const prefs = this.db.getPreferences(this.steamId);
    const message = `⏰ Таймер "${t.name}" завершён (${fmtLeft(t.durationMs)})`;
    this.logEvent({ type: 'Timer', key: 'timer', title: 'Таймер', message, severity: 'warning' });
    this.broadcast('timerFinished', t);
    if (prefs.chat.announceTimerEnd && this.bridge && this.state.status === 'connected') {
      this._sendTeam(message, 'companion').catch(() => {});
    }
    if (this.discord) this.discord.notify(message, { kind: 'system' });
    this.notifier
      .pushToSteamId(this.steamId, {
        title: 'Таймер завершён',
        body: t.name,
        tag: `timer-${t.id}`,
        url: '/?tab=chat',
      })
      .catch(() => {});
  }

  // ---------- Умные устройства Smart Home (в SQLite) ----------

  getDevices() {
    return this.db.listSmartDevices(this.steamId);
  }

  _patchDevice(entityId, patch) {
    return this.db.upsertSmartDevice(this.steamId, { entityId: Number(entityId), ...patch });
  }

  async _subscribeDevices() {
    for (const d of this.getDevices()) {
      await this._refreshDevice(d.entityId).catch(() => {});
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
    });
  }

  async addDevice({ entityId, name, type, group }) {
    const id = Number(entityId);
    if (!Number.isFinite(id) || id <= 0) throw new Error('Некорректный Entity ID');
    if (this.getDevices().some((d) => d.entityId === id)) throw new Error('Устройство уже добавлено');
    this.db.upsertSmartDevice(this.steamId, {
      entityId: id,
      name: name || `Устройство #${id}`,
      type: type || 'switch',
      group: group || 'База',
      value: false,
    });
    if (this.bridge && this.state.status === 'connected') {
      await this._refreshDevice(id).catch(() => {});
    }
    this.broadcast('devices', this.getDevices());
    return this.getDevices().find((d) => d.entityId === id);
  }

  updateDevice(entityId, patch) {
    const allowed = {};
    for (const k of ['name', 'group', 'type', 'muted']) {
      if (k in patch) allowed[k] = patch[k];
    }
    const d = this._patchDevice(entityId, allowed);
    this.broadcast('devices', this.getDevices());
    return d;
  }

  removeDevice(entityId) {
    this.db.removeSmartDevice(this.steamId, entityId);
    this.broadcast('devices', this.getDevices());
  }

  async setSwitch(entityId, value) {
    if (!this.bridge || this.state.status !== 'connected') {
      throw new Error('Нет активного Rust+ подключения к серверу');
    }
    await this.bridge.setEntityValue(entityId, value);
    this._patchDevice(entityId, { value: !!value });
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
    const patch = { value };
    if (payload && (payload.items || []).length) patch.payload = summarizePayload(payload);
    if (dev.type === 'alarm' && value && !dev.value) patch.lastTriggered = Date.now();
    this._patchDevice(entityId, patch);
    this.broadcast('devices', this.getDevices());

    if (dev.type === 'alarm' && value && !dev.muted) {
      this.raiseAlarm({
        title: dev.name,
        message: `Сработала сигнализация «${dev.name}»!`,
        entityId: dev.entityId,
        source: 'entity',
      }).catch(() => {});
    }
  }

  // ---------- Тревоги Smart Alarm (всегда свежие Telegram & Discord настройки из SQLite) ----------

  async raiseAlarm({ title, message, entityId = null, source = 'manual', test = false }) {
    const key = entityId || title;
    if (!test) {
      const last = this.lastAlarm.get(key) || 0;
      if (Date.now() - last < 10_000) return null;
      this.lastAlarm.set(key, Date.now());
    }

    // Берём свежие настройки из SQLite на момент тревоги
    const prefs = this.db.getPreferences(this.steamId);
    const tg = this.db.getTelegramSettings(this.steamId);
    const dc = this.db.getDiscordSettings(this.steamId);

    const serverName = this.state.info ? this.state.info.name : '';
    const alarm = {
      id: `alarm-${Date.now()}`,
      title: title || 'Smart Alarm',
      message: message || 'Тревога на базе!',
      entityId,
      source,
      test,
      time: Date.now(),
      server: serverName,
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

    const delivery = {
      push: { sent: 0 },
      telegram: { ok: false, skipped: true },
      discord: { ok: false, skipped: true },
    };

    // 1. Web Push на смартфон / ПК
    if (prefs.notifications.alarmPush !== false) {
      delivery.push = await this.notifier
        .pushToSteamId(this.steamId, {
          title: `🚨 ${alarm.title}`,
          body: alarm.message + (serverName ? ` — ${serverName}` : ''),
          tag: 'raid-alarm',
          urgent: true,
          requireInteraction: true,
          url: '/?tab=devices',
        })
        .catch((e) => ({ sent: 0, error: e.message }));
    }

    // 2. Telegram-бот (читает свежие bot_token, chat_id и флаги из SQLite)
    if (tg.enabled && tg.alarms !== false) {
      const tgText = test
        ? `🚨 <b>ТЕСТ ТРЕВОГИ (Smart Alarm)</b>: Уведомления Rust+ успешно подключены!\n📋 ${escapeHtml(
            alarm.message
          )}${serverName ? `\n🖥 Сервер: <b>${escapeHtml(serverName)}</b>` : ''}`
        : `🚨🚨 <b>РЕЙД! ${escapeHtml(alarm.title)}</b>\n${escapeHtml(alarm.message)}${
            serverName ? `\n🖥 Сервер: <b>${escapeHtml(serverName)}</b>` : ''
          }`;
      delivery.telegram = await this.notifier.sendTelegram(this.steamId, tgText, {
        kind: 'alarm',
      });
    } else if (test && (tg.botToken || tg.chatId)) {
      delivery.telegram = {
        ok: false,
        skipped: true,
        reason: !tg.enabled
          ? 'Telegram-бот выключен (включите галочку «Включён» в Настройках)'
          : 'Отключена галочка «Критические алерты Smart Alarm»',
      };
    }

    // 3. Discord Webhook / Бот
    if (dc.enabled && dc.relayAlarms !== false) {
      delivery.discord = await this.discord.notifyImmediate(
        `🚨🚨 **РЕЙД-ТРЕВОГА: ${alarm.title}**\n${alarm.message}${
          serverName ? ` (${serverName})` : ''
        }${test ? ' *(тест тревоги)*' : ''}`,
        { kind: 'alarm' }
      );
    }

    return { alarm, delivery };
  }

  ackAlarm() {
    this.state.alarm = null;
    this.broadcast('alarmAck', {});
  }

  async testAlarm() {
    const result = await this.raiseAlarm({
      title: 'Проверка Smart Alarm',
      message: 'Тест звуковой сирены, Web Push, Telegram и Discord',
      source: 'test',
      test: true,
    });
    return {
      ok: Boolean(result && result.alarm),
      delivery: result ? result.delivery : null,
    };
  }

  // ---------- Снапшот состояния и изолированная рассылка в комнату пользователя ----------

  snapshot() {
    const prefs = this.db.getPreferences(this.steamId);
    const fcmStatus =
      (this.fcm && this.fcm.status !== 'disabled' && this.fcm.status) ||
      (this.globalFcm && this.globalFcm.status) ||
      'disabled';

    return {
      ...this.state,
      steamId: this.steamId,
      rustplusConnected: Boolean(this.bridge && this.state.status === 'connected'),
      timers: this.timers.list(),
      presets: prefs.presets,
      devices: this.getDevices(),
      events: (prefs.eventLog || []).slice(0, 100),
      servers: this.db.listPairedServers(this.steamId).map(({ playerToken, ...rest }) => ({
        ...rest,
        playerTokenSet: Boolean(playerToken),
      })),
      fcmStatus,
      discordStatus: this.discord ? this.discord.status() : null,
      apiKeysStatus: this.apiKeysStatus(),
      me: this.snapshotMe(),
    };
  }

  broadcast(event, payload) {
    if (this.io) {
      this.io.to(this.roomName).emit(event, payload);
    }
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

/**
 * Менеджер изолированных пользовательских ядер по steam_id + автовосстановление при старте сервера.
 */
class CoreManager {
  constructor({ db, notifier, io, dataDir, globalFcm = null, logger = null }) {
    this.db = db;
    this.notifier = notifier;
    this.io = io;
    this.dataDir = dataDir;
    this.globalFcm = globalFcm;
    this.logger = logger;
    this.cores = new Map(); // steamId -> AccountCore

    if (this.globalFcm) {
      this._wireGlobalFcm(this.globalFcm);
    }
  }

  _wireGlobalFcm(fcm) {
    fcm.on('server-paired', (srv) => {
      if (!srv.steamId) return;
      const core = this.getForSteamId(srv.steamId);
      core.onFcmServerPaired(srv);
    });
    fcm.on('entity-paired', (ent) => {
      const sid = ent.steamId || this._findSingleActiveSteamId();
      if (!sid) return;
      this.getForSteamId(sid).onFcmEntityPaired(ent);
    });
    fcm.on('alarm', (al) => {
      const sid = al.steamId || this._findSingleActiveSteamId();
      if (!sid) return;
      this.getForSteamId(sid).raiseAlarm({ title: al.title, message: al.message, source: 'fcm' }).catch(() => {});
    });
  }

  _findSingleActiveSteamId() {
    if (this.cores.size === 1) return [...this.cores.keys()][0];
    return null;
  }

  getForSteamId(steamId) {
    const sid = String(steamId || '').trim();
    if (!sid) throw new Error('Не указан steam_id пользователя');
    let core = this.cores.get(sid);
    if (!core) {
      core = new AccountCore({
        steamId: sid,
        db: this.db,
        notifier: this.notifier,
        io: this.io,
        dataDir: this.dataDir,
        globalFcm: this.globalFcm,
        logger: this.logger,
      });
      this.cores.set(sid, core);
    }
    return core;
  }

  async ensureInitialized(steamId, opts = {}) {
    const core = this.getForSteamId(steamId);
    await core.init(opts);
    return core;
  }

  /**
   * Автоматическое восстановление всех активных пользователей из SQLite при запуске сервера (Railway / рестарт).
   */
  async restoreAllFromDatabase() {
    const steamIds = this.db.listSteamIdsForAutoRestore();
    if (this.logger) {
      this.logger.info(
        'boot-restore',
        `Автовосстановление из SQLite: найдено активных профилей для запуска: ${steamIds.length}`
      );
    }
    await Promise.allSettled(
      steamIds.map(async (sid) => {
        try {
          const core = this.getForSteamId(sid);
          await core.init({ autoConnect: true });
        } catch (e) {
          if (this.logger) {
            this.logger.error('boot-restore', `Ошибка восстановления профиля ${sid}: ${e.message}`, e);
          }
        }
      })
    );
    return steamIds.length;
  }

  async stopAll() {
    await Promise.allSettled([...this.cores.values()].map((c) => c.stopAll()));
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

module.exports = { AccountCore, CoreManager };
