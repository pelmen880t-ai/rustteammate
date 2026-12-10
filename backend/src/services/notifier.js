'use strict';
/**
 * Сервис уведомлений с прямой работой через SQLite (по steam_id):
 *  - Web Push (VAPID ключи хранятся в SQLite app_meta, подписки — в push_subscriptions по steam_id)
 *  - Telegram Bot API (всегда читает свежие bot_token, chat_id и флаги из telegram_settings для steam_id,
 *    не глотает ошибки и возвращает понятную диагностику для пользователя)
 */
const webpush = require('web-push');

function formatTelegramApiError(status, description = '') {
  const desc = String(description || '').trim();
  const low = desc.toLowerCase();

  if (status === 401 || low.includes('unauthorized')) {
    return `Ошибка Telegram API (401 Unauthorized): Неверный Bot Token. Проверьте токен бота от @BotFather.`;
  }
  if (status === 404 && low.includes('not found')) {
    return `Ошибка Telegram API (404 Not Found): Некорректный формат Bot Token. Скопируйте полный токен вида 123456789:AAH... от @BotFather.`;
  }
  if (low.includes('chat not found')) {
    return `Ошибка Telegram API (400 Bad Request: chat not found): Чат не найден. Откройте диалог с вашим ботом в Telegram и нажмите /start, либо проверьте правильность Chat ID.`;
  }
  if (low.includes('bot was blocked by the user')) {
    return `Ошибка Telegram API (403 Forbidden): Бот заблокирован пользователем. Разблокируйте бота в Telegram и нажмите /start.`;
  }
  if (low.includes('bot is not a member') || low.includes('need administrator rights')) {
    return `Ошибка Telegram API (403 Forbidden): Бот не добавлен в указанную группу/канал или не имеет прав на отправку сообщений (${desc}).`;
  }
  if (low.includes('group chat was upgraded to a supergroup')) {
    return `Ошибка Telegram API (400): Группа была преобразована в супергруппу — обновите Chat ID (начинается с -100...).`;
  }
  if (low.includes('chat_id is empty')) {
    return `Ошибка Telegram API: Поле Chat ID пустое. Укажите ваш личный Chat ID или ID группы.`;
  }
  return `Ошибка Telegram API (HTTP ${status}): ${desc || 'Неизвестная ошибка'}`;
}

class Notifier {
  constructor(db, { vapidSubject, logger = null } = {}) {
    this.db = db;
    this.logger = logger;

    let vapid = null;
    try {
      const raw = db.getMeta('vapid_keys');
      if (raw) vapid = JSON.parse(raw);
    } catch (_) {}

    if (!vapid || !vapid.publicKey || !vapid.privateKey) {
      vapid = webpush.generateVAPIDKeys();
      db.setMeta('vapid_keys', JSON.stringify(vapid));
      console.log('[push] Сгенерированы и сохранены в SQLite VAPID-ключи');
    }

    webpush.setVapidDetails(
      vapidSubject || 'mailto:admin@example.com',
      vapid.publicKey,
      vapid.privateKey
    );
    this.publicKey = vapid.publicKey;
  }

  addSubscription(steamId, sub, userAgent = '') {
    return this.db.upsertPushSubscription(steamId, sub, userAgent);
  }

  removeSubscription(steamId, endpoint) {
    this.db.removePushSubscription(steamId, endpoint);
  }

  subscriptionCount(steamId) {
    return this.db.listPushSubscriptions(steamId).length;
  }

  async pushToSteamId(steamId, payload) {
    const subs = this.db.listPushSubscriptions(steamId);
    if (!subs.length) return { sent: 0, total: 0 };

    const body = JSON.stringify(payload);
    let sent = 0;
    const dead = [];

    await Promise.all(
      subs.map(async (item) => {
        const s = item.subscription;
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: s.keys },
            body,
            {
              TTL: 60 * 10,
              urgency: payload.urgent ? 'high' : 'normal',
            }
          );
          sent++;
        } catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) {
            dead.push(s.endpoint);
          } else if (this.logger) {
            this.logger.warn('push', `Ошибка Web Push (${steamId}): ${e.statusCode || ''} ${e.message}`);
          }
        }
      })
    );

    for (const ep of dead) {
      this.db.removePushSubscription(steamId, ep);
    }
    return { sent, total: subs.length };
  }

  /**
   * Отправляет сообщение в Telegram для конкретного steam_id, всегда читая свежие настройки из SQLite.
   * @param {string} steamId
   * @param {string} text HTML-форматированный текст сообщения
   * @param {object} opts { force?: boolean, kind?: 'alarm'|'event'|'test', botToken?: string, chatId?: string }
   */
  async sendTelegram(steamId, text, { force = false, kind = 'alarm', botToken, chatId } = {}) {
    const tg = this.db.getTelegramSettings(steamId);
    const token = String(botToken !== undefined ? botToken : tg.botToken || '').trim();
    const chat = String(chatId !== undefined ? chatId : tg.chatId || '').trim();

    if (!force) {
      if (!tg.enabled) {
        return { ok: false, skipped: true, reason: 'Telegram-уведомления выключены в настройках' };
      }
      if (kind === 'alarm' && !tg.alarms) {
        return { ok: false, skipped: true, reason: 'Алерты Smart Alarm отключены в настройках Telegram' };
      }
      if (kind === 'event' && !tg.events) {
        return { ok: false, skipped: true, reason: 'События карты отключены в настройках Telegram' };
      }
    }

    if (!token) {
      return {
        ok: false,
        error: 'Не указан Telegram Bot Token. Получите токен у @BotFather и сохраните настройки.',
      };
    }
    if (!/^\d{5,15}:[A-Za-z0-9_-]{20,}$/.test(token)) {
      return {
        ok: false,
        error:
          'Некорректный формат Bot Token. Токен от @BotFather должен иметь вид 123456789:AAH...',
      };
    }
    if (!chat) {
      return {
        ok: false,
        error:
          'Не указан Chat ID. Укажите ваш личный ID (из @userinfobot) или ID группового чата (начинается с -100...).',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chat,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        const errMsg = formatTelegramApiError(res.status, json.description);
        if (this.logger) {
          this.logger.warn('telegram', `[${steamId}] ${errMsg}`);
        }
        return {
          ok: false,
          status: res.status,
          telegramDescription: json.description || null,
          error: errMsg,
        };
      }

      return {
        ok: true,
        messageId: json.result?.message_id || null,
        chatTitle:
          json.result?.chat?.title ||
          json.result?.chat?.username ||
          json.result?.chat?.first_name ||
          String(chat),
      };
    } catch (e) {
      const errMsg =
        e.name === 'AbortError'
          ? 'Превышено время ожидания ответа от api.telegram.org (10 сек). Проверьте доступность Telegram API с сервера.'
          : `Сетевая ошибка при обращении к Telegram API: ${e.message}`;
      if (this.logger) {
        this.logger.error('telegram', `[${steamId}] ${errMsg}`, e);
      }
      return { ok: false, error: errMsg };
    } finally {
      clearTimeout(timer);
    }
  }
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

module.exports = { Notifier, escapeHtml, formatTelegramApiError };
