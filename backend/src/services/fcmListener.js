'use strict';
/**
 * Необязательный слушатель FCM (как `rustplus fcm-listen`).
 * Принимает push-уведомления Rust+, отправленные на зарегистрированное «устройство»:
 *   - channelId "pairing": сопряжение сервера (ip, port, playerId, playerToken) или
 *     умного устройства (entityId, entityType, entityName)
 *   - channelId "alarm": срабатывание Smart Alarm (заголовок + сообщение)
 *
 * Требуется rustplus.config.json с fcm_credentials, созданный командой:
 *   npx @liamcottle/rustplus.js fcm-register --config-file=./data/rustplus.config.json
 */
const fs = require('fs');
const { EventEmitter } = require('events');

class FcmListener extends EventEmitter {
  constructor(configFile) {
    super();
    this.configFile = configFile;
    this.client = null;
    this.status = 'disabled';
    this.persistentIds = [];
  }

  start() {
    if (!this.configFile || !fs.existsSync(this.configFile)) {
      this.status = 'no-config';
      return false;
    }
    let config;
    try {
      config = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
    } catch (e) {
      this.status = 'bad-config';
      console.warn('[fcm] Не удалось прочитать конфиг:', e.message);
      return false;
    }
    const gcm = config.fcm_credentials && config.fcm_credentials.gcm;
    if (!gcm || !gcm.androidId || !gcm.securityToken) {
      this.status = 'bad-config';
      console.warn('[fcm] В конфиге нет fcm_credentials.gcm — выполните fcm-register');
      return false;
    }
    let PushReceiverClient;
    try {
      PushReceiverClient = require('@liamcottle/push-receiver/src/client');
    } catch (e) {
      this.status = 'no-lib';
      console.warn('[fcm] Модуль @liamcottle/push-receiver недоступен:', e.message);
      return false;
    }
    this.client = new PushReceiverClient(gcm.androidId, gcm.securityToken, this.persistentIds);
    this.client.on('connect', () => { this.status = 'listening'; this.emit('status', this.status); console.log('[fcm] Слушаю уведомления Rust+'); });
    this.client.on('disconnect', () => { this.status = 'reconnecting'; this.emit('status', this.status); });
    this.client.on('ON_DATA_RECEIVED', (data) => this._onData(data));
    this.client.connect().catch((e) => {
      this.status = 'error';
      console.warn('[fcm] Ошибка подключения:', e.message);
    });
    this.status = 'connecting';
    return true;
  }

  _onData(data) {
    try {
      const kv = {};
      for (const { key, value } of data.appData || []) kv[key] = value;
      let body = {};
      try { body = kv.body ? JSON.parse(kv.body) : {}; } catch (_) {}
      const channel = kv.channelId;
      if (channel === 'pairing') {
        if (body.type === 'server') {
          this.emit('server-paired', {
            name: body.name,
            ip: body.ip,
            port: body.port,
            steamId: String(body.playerId),
            playerToken: String(body.playerToken),
            img: body.img,
            url: body.url,
            desc: body.desc,
          });
        } else if (body.type === 'entity') {
          this.emit('entity-paired', {
            entityId: Number(body.entityId),
            entityType: Number(body.entityType),
            name: body.entityName || 'Устройство',
            serverIp: body.ip,
            serverPort: body.port,
          });
        }
      } else if (channel === 'alarm') {
        this.emit('alarm', { title: kv.title || 'Smart Alarm', message: kv.message || '', serverIp: body.ip, serverPort: body.port });
      } else {
        this.emit('other', { kv, body });
      }
    } catch (e) {
      console.warn('[fcm] Не удалось разобрать уведомление:', e.message);
    }
  }
}

module.exports = { FcmListener };
