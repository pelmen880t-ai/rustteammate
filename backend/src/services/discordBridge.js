'use strict';
/**
 * Двусторонний мост чата Rust <-> Discord с привязкой к конкретному steam_id в SQLite.
 * Всегда читает свежие настройки discord_settings через getConfig().
 */
const { EventEmitter } = require('events');

const RUST_MSG_LIMIT = 128;
const DISCORD_MSG_LIMIT = 1900;
const SEND_INTERVAL_MS = 1100;

function chunkText(text, size) {
  const out = [];
  let s = String(text || '');
  while (s.length > size) {
    let cut = s.lastIndexOf(' ', size);
    if (cut < size * 0.5) cut = size;
    out.push(s.slice(0, cut).trim());
    s = s.slice(cut).trim();
  }
  if (s) out.push(s);
  return out;
}

function discordToPlain(message) {
  let text = String(message.content || '');
  if (message.mentions && message.mentions.users) {
    for (const [id, user] of message.mentions.users) {
      const name = (message.guild && message.guild.members.cache.get(id)?.displayName) || user.username;
      text = text.replace(new RegExp(`<@!?${id}>`, 'g'), `@${name}`);
    }
  }
  text = text
    .replace(/<#(\d+)>/g, '#канал')
    .replace(/<@&(\d+)>/g, '@роль')
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/\s+/g, ' ')
    .trim();
  if (message.attachments && message.attachments.size) {
    text = (text ? text + ' ' : '') + `[вложение x${message.attachments.size}]`;
  }
  return text;
}

class DiscordBridge extends EventEmitter {
  /**
   * @param {object} opts { getConfig: () => object, logger, steamId }
   */
  constructor({ getConfig, logger, steamId = '' }) {
    super();
    this._getConfig = getConfig;
    this.logger = logger;
    this.steamId = steamId;
    this.client = null;
    this.channel = null;
    this.botStatus = 'disabled';
    this.botError = null;
    this.botUser = null;
    this.queue = [];
    this.sending = false;
    this.stats = { toDiscord: 0, toRust: 0, errors: 0, lastActivity: null };
    this._lib = undefined;
  }

  get cfg() {
    return (this._getConfig && this._getConfig()) || {};
  }

  status() {
    const c = this.cfg;
    return {
      enabled: !!c.enabled,
      botStatus: this.botStatus,
      botError: this.botError,
      botUser: this.botUser,
      channelId: c.channelId || '',
      channelName: this.channel ? `#${this.channel.name}` : null,
      webhookConfigured: !!c.webhookUrl,
      relayRustToDiscord: c.relayRustToDiscord !== false,
      relayDiscordToRust: c.relayDiscordToRust !== false,
      libInstalled: !!this._loadLib(),
      queue: this.queue.length,
      stats: this.stats,
    };
  }

  _emitStatus() {
    this.emit('status', this.status());
  }

  _loadLib() {
    if (this._lib !== undefined) return this._lib;
    try {
      this._lib = require('discord.js');
    } catch {
      this._lib = null;
    }
    return this._lib;
  }

  async restart() {
    await this.stop();
    const c = this.cfg;
    if (!c.enabled) {
      this.botStatus = 'disabled';
      this._emitStatus();
      return;
    }
    if (c.botToken && c.channelId) {
      await this._startBot();
    } else {
      this.botStatus = c.webhookUrl ? 'webhook-only' : 'disabled';
      this._emitStatus();
    }
  }

  async _startBot() {
    const lib = this._loadLib();
    if (!lib) {
      this.botStatus = 'no-lib';
      this.botError = 'Пакет discord.js не установлен';
      if (this.logger) this.logger.warn('discord', `[${this.steamId}] ${this.botError}`);
      this._emitStatus();
      return;
    }
    const { Client, GatewayIntentBits, Partials, Events } = lib;
    const c = this.cfg;
    this.botStatus = 'connecting';
    this.botError = null;
    this._emitStatus();

    const client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
      partials: [Partials.Channel],
      allowedMentions: { parse: [] },
    });
    this.client = client;

    client.once(Events.ClientReady, async (ready) => {
      this.botUser = ready.user.tag;
      try {
        const ch = await client.channels.fetch(String(c.channelId));
        if (!ch || typeof ch.send !== 'function') throw new Error('Канал не найден или не текстовый');
        this.channel = ch;
        this.botStatus = 'ready';
        if (this.logger) {
          this.logger.info('discord', `[${this.steamId}] Бот ${this.botUser} подключён к каналу #${ch.name}`);
        }
      } catch (e) {
        this.botStatus = 'error';
        this.botError = `Не удалось открыть канал ${c.channelId}: ${e.message}`;
        if (this.logger) this.logger.error('discord', `[${this.steamId}] ${this.botError}`);
      }
      this._emitStatus();
    });

    client.on(Events.MessageCreate, (message) => this._onDiscordMessage(message));
    client.on(Events.Error, (e) => {
      this.stats.errors++;
      if (this.logger) this.logger.error('discord', `[${this.steamId}] Ошибка клиента Discord: ${e.message}`, e);
    });
    client.on(Events.ShardDisconnect, () => {
      if (this.botStatus === 'ready') {
        this.botStatus = 'connecting';
        this._emitStatus();
      }
    });
    client.on(Events.ShardResume, () => {
      if (this.channel) {
        this.botStatus = 'ready';
        this._emitStatus();
      }
    });

    try {
      await client.login(String(c.botToken).trim());
    } catch (e) {
      this.botStatus = 'error';
      const hint = /disallowed intents/i.test(e.message)
        ? ' — включите "MESSAGE CONTENT INTENT" в Discord Developer Portal → Bot'
        : '';
      this.botError = `Вход бота не удался: ${e.message}${hint}`;
      if (this.logger) this.logger.error('discord', `[${this.steamId}] ${this.botError}`);
      this.client = null;
      try {
        client.destroy();
      } catch (_) {}
      this._emitStatus();
    }
  }

  async stop() {
    this.channel = null;
    this.botUser = null;
    if (this.client) {
      try {
        await this.client.destroy();
      } catch (_) {}
      this.client = null;
    }
  }

  _onDiscordMessage(message) {
    const c = this.cfg;
    if (!c.enabled || c.relayDiscordToRust === false) return;
    if (!message || String(message.channelId) !== String(c.channelId)) return;
    if (message.author?.bot || message.webhookId) return;
    const text = discordToPlain(message);
    if (!text) return;
    const author =
      message.member?.displayName ||
      message.author?.globalName ||
      message.author?.username ||
      'Discord';
    this.stats.toRust++;
    this.stats.lastActivity = Date.now();
    this.emit('incoming', { author, text, source: 'discord-bot', discordMessageId: message.id });
  }

  receiveExternal({ author, text }) {
    const c = this.cfg;
    if (!c.enabled || c.relayDiscordToRust === false) {
      throw new Error('Пересылка Discord → Rust отключена в настройках пользователя');
    }
    const clean = String(text || '').trim();
    if (!clean) throw new Error('Пустое сообщение');
    this.stats.toRust++;
    this.stats.lastActivity = Date.now();
    this.emit('incoming', {
      author: String(author || 'Discord').slice(0, 32),
      text: clean,
      source: 'discord-webhook',
    });
  }

  relayRustMessage(msg) {
    const c = this.cfg;
    if (!c.enabled || c.relayRustToDiscord === false) return false;
    if (!c.webhookUrl && !(this.channel && this.botStatus === 'ready')) return false;
    const prefix = c.rustPrefix || '[DC]';
    const text = String(msg.message || '');
    if (text.startsWith(prefix)) return false;
    this._enqueue({ username: msg.name || 'Rust', content: text, kind: 'chat' });
    return true;
  }

  /** Отправляет уведомление (рейд-тревогу или событие карты) со свежими настройками из SQLite */
  async notifyImmediate(text, { kind = 'event' } = {}) {
    const c = this.cfg;
    if (!c.enabled) return { ok: false, skipped: true, reason: 'Discord отключён' };
    if (kind === 'alarm' && c.relayAlarms === false) {
      return { ok: false, skipped: true, reason: 'Рейд-алерты в Discord отключены' };
    }
    if (kind === 'event' && !c.relayEvents) {
      return { ok: false, skipped: true, reason: 'События карты в Discord отключены' };
    }
    if (!c.webhookUrl && !(this.channel && this.botStatus === 'ready')) {
      return { ok: false, error: 'Не задан Discord Webhook URL и не подключён бот' };
    }
    try {
      await this._sendToDiscord({ username: 'Rust+ Companion', content: text, kind });
      return { ok: true, via: c.webhookUrl ? 'webhook' : 'bot' };
    } catch (e) {
      this.stats.errors++;
      if (this.logger) this.logger.warn('discord', `[${this.steamId}] ${e.message}`);
      return { ok: false, error: e.message };
    }
  }

  notify(text, { kind = 'event' } = {}) {
    const c = this.cfg;
    if (!c.enabled) return false;
    if (kind === 'alarm' && c.relayAlarms === false) return false;
    if (kind === 'event' && !c.relayEvents) return false;
    if (!c.webhookUrl && !(this.channel && this.botStatus === 'ready')) return false;
    this._enqueue({ username: 'Rust+ Companion', content: text, kind });
    return true;
  }

  _enqueue(item) {
    if (this.queue.length > 8) {
      const last = this.queue[this.queue.length - 1];
      if (
        last.kind === 'chat' &&
        item.kind === 'chat' &&
        last.content.length + item.content.length < DISCORD_MSG_LIMIT - 40
      ) {
        last.content += `\n**${item.username}:** ${item.content}`;
        last.username = 'Rust Team Chat';
        return;
      }
    }
    if (this.queue.length > 60) this.queue.shift();
    this.queue.push(item);
    this._drain();
  }

  async _drain() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.queue.length) {
        const item = this.queue.shift();
        await this._sendToDiscord(item).catch((e) => {
          this.stats.errors++;
          if (this.logger) this.logger.warn('discord', `[${this.steamId}] Не удалось отправить в Discord: ${e.message}`);
        });
        await new Promise((r) => setTimeout(r, SEND_INTERVAL_MS));
      }
    } finally {
      this.sending = false;
    }
  }

  async _sendToDiscord({ username, content, kind }) {
    const c = this.cfg;
    const body = String(content).slice(0, DISCORD_MSG_LIMIT);
    if (c.webhookUrl) {
      const cleanUrl = String(c.webhookUrl).trim();
      const res = await fetch(cleanUrl + (cleanUrl.includes('?') ? '&' : '?') + 'wait=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: kind === 'chat' ? `${String(username).slice(0, 70)} (Rust)` : String(username).slice(0, 80),
          content: body,
          allowed_mentions: { parse: [] },
        }),
      });
      if (res.status === 429) {
        const j = await res.json().catch(() => ({}));
        const wait = Math.ceil((j.retry_after || 2) * 1000);
        await new Promise((r) => setTimeout(r, wait));
        this.queue.unshift({ username, content, kind });
        return;
      }
      if (!res.ok) {
        const t = await res.text().catch(() => '');
        throw new Error(`Discord Webhook вернул HTTP ${res.status}: ${t.slice(0, 140)}`);
      }
    } else if (this.channel) {
      const line = kind === 'chat' ? `**${username}:** ${body}` : body;
      await this.channel.send({ content: line.slice(0, DISCORD_MSG_LIMIT), allowedMentions: { parse: [] } });
    } else {
      throw new Error('Не настроен ни Discord Webhook URL, ни Discord-бот');
    }
    this.stats.toDiscord++;
    this.stats.lastActivity = Date.now();
  }

  async test() {
    const c = this.cfg;
    if (!c.webhookUrl && !(this.channel && this.botStatus === 'ready')) {
      throw new Error('Укажите Discord Webhook URL или подключите бота (Bot Token + Channel ID)');
    }
    await this._sendToDiscord({
      username: 'Rust+ Companion',
      content: '✅ Проверка связи: интеграция Rust+ Companion ⇄ Discord успешно сохранена и работает!',
      kind: 'system',
    });
    return { ok: true, via: c.webhookUrl ? 'webhook' : 'bot' };
  }
}

module.exports = { DiscordBridge, chunkText, RUST_MSG_LIMIT };
