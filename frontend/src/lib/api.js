/**
 * REST API клиент (сессия хранится в 30-дневной серверной HttpOnly cookie + SQLite,
 * с in-memory Bearer-резервом для встраиваемых WebView вроде Telegram Mini App на iOS — без localStorage).
 */

let memorySessionToken = '';

/**
 * Извлекает токен сессии из hash-фрагмента (#rc_session=...) после редиректа Steam OpenID
 * (используется как резерв для строгих WebView Telegram Mini App, где сторонние cookie ограничены ITP)
 * и сразу очищает URL.
 */
export function captureSessionFromUrlHash() {
  if (typeof window === 'undefined' || !window.location.hash) return '';
  const rawHash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(rawHash);
  const tok = params.get('rc_session');
  if (tok) {
    memorySessionToken = tok;
    params.delete('rc_session');
    const nextHash = params.toString() ? `#${params.toString()}` : '';
    window.history.replaceState(
      {},
      '',
      window.location.pathname + window.location.search + nextHash
    );
  }
  return memorySessionToken;
}

export function getSessionToken() {
  return memorySessionToken;
}

export function setSessionToken(token) {
  memorySessionToken = token ? String(token) : '';
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getSessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    credentials: 'include', // отправляет и принимает 30-дневную HttpOnly cookie (SameSite=None; Secure на HTTPS)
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

export function formatGameClock(t) {
  if (typeof t !== 'number') return '—:—';
  const h = Math.floor(t);
  const m = Math.floor((t - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatNum(n) {
  return Number(n || 0).toLocaleString('ru-RU');
}

export function formatSeconds(totalSeconds) {
  const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (sec < 60) return `${sec} сек`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h} ч ${m} мин${s ? ` ${s} сек` : ''}`;
  }
  return `${m} мин${s ? ` ${s} сек` : ''}`;
}

export function formatWipeAgo(wipeTs) {
  if (!wipeTs) return '—';
  const diffMs = Math.max(0, Date.now() - Number(wipeTs));
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 2) return 'Только что!';
  if (mins < 60) return `${mins} мин назад`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `${hours} ч ${remMins} мин назад` : `${hours} ч назад`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} дн ${remHours} ч назад` : `${days} дн назад`;
}

export function formatWipeDate(wipeTs) {
  if (!wipeTs) return '';
  return new Date(Number(wipeTs)).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
