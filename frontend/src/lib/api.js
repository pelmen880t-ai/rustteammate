/**
 * REST API клиент (с поддержкой HttpOnly сессионных cookies и резервного JWT-токена)
 * и вспомогательные утилиты для Web Push и форматирования.
 */

const TOKEN_STORAGE = 'rust_companion_jwt';

export function getSessionToken() {
  return localStorage.getItem(TOKEN_STORAGE) || '';
}

export function setSessionToken(token) {
  if (token) localStorage.setItem(TOKEN_STORAGE, token);
  else localStorage.removeItem(TOKEN_STORAGE);
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getSessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    credentials: 'include', // обязательно для отправки и приёма 30-дневной HttpOnly cookie
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Ошибка HTTP ${res.status}`);
    err.status = res.status;
    err.authRequired = Boolean(data.authRequired);
    throw err;
  }
  return data;
}

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeWebPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Браузер не поддерживает Web Push уведомления');
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    throw new Error('Разрешение на уведомления отклонено');
  }
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api('/push/key');
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
  const res = await api('/push/subscribe', {
    method: 'POST',
    body: { subscription: sub.toJSON() },
  });
  return { subscription: sub, count: res.subscriptions };
}

export async function unsubscribeWebPush() {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  }
}

export async function getCurrentPushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

export function formatDuration(ms) {
  if (ms <= 0) return '00:00';
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatSeconds(sec) {
  if (!sec || sec <= 0) return '0 сек';
  const total = Math.ceil(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts = [];
  if (h > 0) parts.push(`${h} ч`);
  if (m > 0) parts.push(`${m} мин`);
  if (s > 0 && h === 0) parts.push(`${s} сек`);
  return parts.join(' ');
}

export function formatGameClock(timeFloat) {
  if (typeof timeFloat !== 'number') return '--:--';
  const h = Math.floor(timeFloat) % 24;
  const m = Math.floor((timeFloat - Math.floor(timeFloat)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatNum(n) {
  return Number(n || 0).toLocaleString('ru-RU');
}

export function formatWipeAgo(wipeTimeMs) {
  if (!wipeTimeMs) return 'Неизвестно';
  const diffMs = Math.max(0, Date.now() - Number(wipeTimeMs));
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'только что';
  if (mins < 60) return `${mins} мин. назад`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `${hours} ч. ${remMins} мин. назад` : `${hours} ч. назад`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} дн. ${remHours} ч. назад` : `${days} дн. назад`;
}

export function formatWipeDate(wipeTimeMs) {
  if (!wipeTimeMs) return '';
  return new Date(Number(wipeTimeMs)).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
