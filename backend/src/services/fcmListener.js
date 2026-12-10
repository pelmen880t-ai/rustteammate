'use strict';
/**
 * Слушатель FCM (сопряжения серверов, устройств и Smart Alarm из игры).
 * Поддерживает запуск как из объекта fcmCredentials, сохранённого в SQLite за steam_id,
 * так и из файла rustplus.config.json (с маршрутизацией по playerId -> steam_id).
 */
const fs = require('fs');
const { EventEmitter } = require('events');

class FcmListener extends EventEmitter {
  constructor(configFile = null) {
    super();
    this.configFile = configFile;
    this.client = null;
    this.status = 'disabled';
    this.persistentIds = [];
  }

  start(credentialsOverride = null) {
    this.stop();

    let config = credentialsOverride;
    if (!config) {
      if (!this.configFile || !fs.existsSync(this.configFile)) {
        this.status = 'no-config';
        return false;
      }
      try {
        config = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
      } catch (e) {
        this.status = 'bad-config';
        console.warn('[fcm] Не удалось прочитать конфиг:', e.message);
        return false;
      }
    }

    const gcm =
      (config.fcm_credentials && config.fcm_credentials.gcm) ||
      (config.gcm && config.gcm.androidId ? config.gcm : null);
    if (!gcm || !gcm.androidId || !gcm.securityToken) {
      this.status = 'bad-config';
      return false;
    }

    let PushReceiverClient;
    try {
      PushReceiverClient = require('@liamcottle/push-receiver/src/client');
    } catch {
      this.status = 'no-lib';
      return false;
    }

    this.client = new PushReceiverClient(gcm.androidId, gcm.securityToken, this.persistentIds);
    this.client.on('connect', () => {
      this.status = 'listening';
      this.emit('status', this.status);
    });
    this.client.on('disconnect', () => {
      this.status = 'reconnecting';
      this.emit('status', this.status);
    });
    this.client.on('ON_DATA_RECEIVED', (data) => this._onData(data));
    this.client.connect().catch((e) => {
      this.status = 'error';
      console.warn('[fcm] Ошибка подключения FCM:', e.message);
    });
    this.status = 'connecting';
    return true;
  }

  stop() {
    if (this.client) {
      try {
        this.client.removeAllListeners();
        if (typeof this.client.destroy === 'function') this.client.destroy();
        else if (this.client._socket && typeof this.client._socket.destroy === 'function') {
          this.client._socket.destroy();
        }
      } catch (_) {}
      this.client = null;
    }
    this.status = 'disabled';
  }

  _onData(data) {
    try {
      const kv = {};
      for (const { key, value } of data.appData || []) kv[key] = value;
      let body = {};
      try {
        body = kv.body ? JSON.parse(kv.body) : {};
      } catch (_) {}
      const channel = kv.channelId;
      if (channel === 'pairing') {
        if (body.type === 'server') {
          this.emit('server-paired', {
            name: body.name,
            ip: body.ip,
            port: String(body.port),
            steamId: String(body.playerId),
            playerId: String(body.playerId),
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
            steamId: body.playerId ? String(body.playerId) : null,
            serverIp: body.ip,
            serverPort: body.port,
          });
        }
      } else if (channel === 'alarm') {
        this.emit('alarm', {
          title: kv.title || 'Smart Alarm',
          message: kv.message || 'Сработала внутриигровая сигнализация!',
          steamId: body.playerId ? String(body.playerId) : null,
          serverIp: body.ip,
          serverPort: body.port,
        });
      }
    } catch (e) {
      console.warn('[fcm] Не удалось разобрать уведомление:', e.message);
    }
  }
}

module.exports = { FcmListener };
