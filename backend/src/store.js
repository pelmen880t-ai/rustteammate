'use strict';
/**
 * JSON-хранилище с атомарной отложенной записью.
 * Хранит настройки Rust+, выбранный реальный сервер (Steam Web API + A2S + RustMaps),
 * токены сопряжения, пресеты и активные таймеры, умные устройства, push-подписки.
 */
const fs = require('fs');
const path = require('path');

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

const DEFAULT_DB = {
  version: 3,
  settings: {
    apiKeys: {
      steamApiKey: '',
      rustMapsApiKey: '',
    },
    server: {
      name: '',
      ip: '',
      port: '',
      steamId: '',
      playerToken: '',
      useFacepunchProxy: false,
    },
    telegram: { enabled: false, botToken: '', chatId: '', events: true, alarms: true },
    discord: {
      enabled: false,
      botToken: '',
      channelId: '',
      webhookUrl: '',
      incomingSecret: '',
      rustPrefix: '[DC]',
      relayRustToDiscord: true,
      relayDiscordToRust: true,
      relayAlarms: true,
      relayEvents: false,
    },
    chat: {
      prefix: '!',
      replyInChat: true,
      announceTimerEnd: true,
      announceEvents: false,
    },
    notifications: {
      cargo: true,
      heli: true,
      chinook: true,
      crate: true,
      airdrop: true,
      explosion: true,
      vendor: true,
      alarmPush: true,
      eventPush: false,
    },
  },
  selectedServerAddr: null,
  selectedServerSnapshot: null,
  servers: [], // реальные сопряжения Rust+ (из FCM или вручную)
  presets: DEFAULT_PRESETS,
  timers: [],
  devices: [], // реальные сопряжённые устройства Rust+
  pushSubscriptions: [],
  vapid: null,
  eventLog: [],
};

class Store {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.file = path.join(this.dataDir, 'db.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.data = this._load();
    this._timer = null;
  }

  _load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        // Удаляем устаревшие mock-поля из старых версий db.json, если они были
        delete raw.mockDevices;
        delete raw.customCatalogServers;
        delete raw.selectedCatalogServer;
        delete raw.selectedBattleMetricsId;
        if (raw.settings) {
          delete raw.settings.mode;
          delete raw.settings.rustmapsUrl;
        }
        return deepMerge(structuredClone(DEFAULT_DB), raw);
      }
    } catch (e) {
      console.error('[store] Не удалось прочитать db.json, создаю новый:', e.message);
      try {
        fs.copyFileSync(this.file, this.file + '.broken-' + Date.now());
      } catch (_) {}
    }
    return structuredClone(DEFAULT_DB);
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
    return value;
  }

  update(key, fn) {
    this.data[key] = fn(this.data[key]);
    this.save();
    return this.data[key];
  }

  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 250);
  }

  flush() {
    clearTimeout(this._timer);
    const tmp = this.file + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[store] Ошибка записи:', e.message);
    }
  }
}

function deepMerge(target, source) {
  if (Array.isArray(source)) return source;
  if (source && typeof source === 'object') {
    for (const [k, v] of Object.entries(source)) {
      if (
        v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        target[k] &&
        typeof target[k] === 'object' &&
        !Array.isArray(target[k])
      ) {
        target[k] = deepMerge(target[k], v);
      } else {
        target[k] = v;
      }
    }
  }
  return target;
}

module.exports = { Store, DEFAULT_PRESETS, deepMerge };
