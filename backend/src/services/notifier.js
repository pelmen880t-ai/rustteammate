'use strict';
/**
 * Уведомления: Web Push (VAPID) и Telegram Bot API.
 */
const webpush = require('web-push');

class Notifier {
  constructor(store, { vapidSubject }) {
    this.store = store;
    let vapid = store.get('vapid');
    if (!vapid || !vapid.publicKey) {
      vapid = webpush.generateVAPIDKeys();
      store.set('vapid', vapid);
      console.log('[push] Сгенерированы новые VAPID-ключи');
    }
    webpush.setVapidDetails(vapidSubject || 'mailto:admin@example.com', vapid.publicKey, vapid.privateKey);
    this.publicKey = vapid.publicKey;
  }

  addSubscription(sub, meta = {}) {
    if (!sub || !sub.endpoint) throw new Error('Некорректная подписка');
    this.store.update('pushSubscriptions', (arr) => {
      const list = (arr || []).filter((s) => s.endpoint !== sub.endpoint);
      list.push({ ...sub, meta: { ...meta, createdAt: Date.now() } });
      return list;
    });
  }

  removeSubscription(endpoint) {
    this.store.update('pushSubscriptions', (arr) => (arr || []).filter((s) => s.endpoint !== endpoint));
  }

  subscriptionCount() {
    return (this.store.get('pushSubscriptions') || []).length;
  }

  async push(payload) {
    const subs = this.store.get('pushSubscriptions') || [];
    if (!subs.length) return { sent: 0 };
    const body = JSON.stringify(payload);
    let sent = 0;
    const dead = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, {
            TTL: 60 * 10,
            urgency: payload.urgent ? 'high' : 'normal',
          });
          sent++;
        } catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint);
          else console.warn('[push] Ошибка отправки:', e.statusCode || '', e.message);
        }
      })
    );
    if (dead.length) {
      this.store.update('pushSubscriptions', (arr) => arr.filter((s) => !dead.includes(s.endpoint)));
    }
    return { sent };
  }

  async telegram(text, { force = false, botToken, chatId } = {}) {
    const tg = this.store.get('settings').telegram;
    const token = botToken || tg.botToken;
    const chat = chatId || tg.chatId;
    if (!force && !tg.enabled) return { ok: false, skipped: true };
    if (!token || !chat) return { ok: false, error: 'Не заданы токен бота или Chat ID' };
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!json.ok) return { ok: false, error: json.description || `HTTP ${res.status}` };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

module.exports = { Notifier, escapeHtml };
