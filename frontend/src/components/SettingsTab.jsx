import React, { useEffect, useState } from 'react';
import {
  Server,
  PlugZap,
  Send,
  BellRing,
  Save,
  Trash2,
  Play,
  FileJson,
  ArrowLeftRight,
  Wrench,
  RefreshCw,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Database,
} from 'lucide-react';
import {
  api,
  getCurrentPushSubscription,
  subscribeWebPush,
  unsubscribeWebPush,
} from '../lib/api';
import { ThemeSelectorPanel } from '../lib/theme';

function StatusBanner({ status }) {
  if (!status) return null;
  const isOk = status.type === 'ok';
  return (
    <div
      className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
        isOk
          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
          : 'bg-red-500/15 border-red-500/40 text-red-200'
      }`}
    >
      {isOk ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
      ) : (
        <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
      )}
      <div className="space-y-0.5">
        <div className="font-bold">{status.title}</div>
        {status.detail && <div className="opacity-90">{status.detail}</div>}
      </div>
    </div>
  );
}

export default function SettingsTab({ state, settings, onSettingsSaved, notify }) {
  const [form, setForm] = useState(null);
  const [rawPairingJson, setRawPairingJson] = useState('');
  const [rawFcmJson, setRawFcmJson] = useState('');

  // Независимые статусы сохранения и проверок по блокам
  const [savingBlock, setSavingBlock] = useState(''); // '' | 'all' | 'telegram' | 'discord' | 'rustplus' | 'keys'
  const [connecting, setConnecting] = useState(false);
  const [tgTesting, setTgTesting] = useState(false);
  const [dcTesting, setDcTesting] = useState(false);

  const [tgStatus, setTgStatus] = useState(null);
  const [dcStatus, setDcStatus] = useState(null);
  const [rpStatus, setRpStatus] = useState(null);
  const [globalStatus, setGlobalStatus] = useState(null);

  const [pushSub, setPushSub] = useState(false);
  const [bundleStatus, setBundleStatus] = useState(null);
  const [errorLogs, setErrorLogs] = useState([]);

  // Всегда подтягиваем свежие настройки пользователя из SQLite при открытии вкладки Настройки
  useEffect(() => {
    api('/settings')
      .then((fresh) => {
        onSettingsSaved?.(fresh);
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (settings) {
      const cloned = structuredClone(settings);
      if (!cloned.apiKeys) {
        cloned.apiKeys = { steamApiKey: '', rustMapsApiKey: '' };
      }
      if (!cloned.telegram) {
        cloned.telegram = { enabled: false, botToken: '', chatId: '', alarms: true, events: true };
      }
      if (!cloned.discord) {
        cloned.discord = {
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
        };
      }
      setForm(cloned);
    }
  }, [settings]);

  useEffect(() => {
    api('/bundle-status').then(setBundleStatus).catch(() => {});
    api('/logs?limit=15').then(setErrorLogs).catch(() => {});
  }, []);

  useEffect(() => {
    getCurrentPushSubscription()
      .then((s) => setPushSub(!!s))
      .catch(() => {});
  }, []);

  if (!form) {
    return (
      <div className="p-8 rounded-2xl bg-card border border-line text-center text-sm text-muted">
        Синхронизация настроек аккаунта с SQLite...
      </div>
    );
  }

  const updateSection = (sec, patch) => {
    setForm((prev) => ({ ...prev, [sec]: { ...prev[sec], ...patch } }));
  };

  const nowTime = () => new Date().toLocaleTimeString('ru-RU');

  // ---------- Атомарные сохранения по блокам (UPSERT в SQLite) ----------

  const saveTelegramBlock = async () => {
    setSavingBlock('telegram');
    setTgStatus(null);
    try {
      const res = await api('/settings/telegram', {
        method: 'PUT',
        body: form.telegram,
      });
      if (res.settings) onSettingsSaved?.(res.settings);
      setTgStatus({
        type: 'ok',
        title: `Сохранено в SQLite (${nowTime()})`,
        detail: 'Токен, Chat ID и флаги уведомлений записаны за вашим Steam-аккаунтом.',
      });
      notify?.('Настройки Telegram сохранены в БД', 'ok');
    } catch (err) {
      setTgStatus({ type: 'error', title: 'Ошибка сохранения Telegram', detail: err.message });
      notify?.(err.message, 'error');
    } finally {
      setSavingBlock('');
    }
  };

  const saveDiscordBlock = async () => {
    setSavingBlock('discord');
    setDcStatus(null);
    try {
      const res = await api('/settings/discord', {
        method: 'PUT',
        body: form.discord,
      });
      if (res.settings) onSettingsSaved?.(res.settings);
      setDcStatus({
        type: 'ok',
        title: `Сохранено в SQLite (${nowTime()})`,
        detail: 'Настройки Discord Webhook и бота синхронизированы с сервером.',
      });
      notify?.('Настройки Discord сохранены в БД', 'ok');
    } catch (err) {
      setDcStatus({ type: 'error', title: 'Ошибка сохранения Discord', detail: err.message });
      notify?.(err.message, 'error');
    } finally {
      setSavingBlock('');
    }
  };

  const saveRustPlusBlock = async () => {
    setSavingBlock('rustplus');
    setRpStatus(null);
    try {
      const payload = { ...form.server };
      if (rawFcmJson.trim()) {
        payload.fcmCredentials = rawFcmJson.trim();
      }
      const res = await api('/settings/rustplus', {
        method: 'PUT',
        body: payload,
      });
      setRawFcmJson('');
      if (res.settings) onSettingsSaved?.(res.settings);
      setRpStatus({
        type: 'ok',
        title: `Сохранено в SQLite (${nowTime()})`,
        detail: 'Данные сервера Rust+ сохранены и не сбросятся при перезапуске сервера.',
      });
      notify?.('Данные Rust+ сохранены в БД', 'ok');
    } catch (err) {
      setRpStatus({ type: 'error', title: 'Ошибка сохранения Rust+', detail: err.message });
      notify?.(err.message, 'error');
    } finally {
      setSavingBlock('');
    }
  };

  const saveAllSettings = async (e) => {
    e?.preventDefault();
    setSavingBlock('all');
    setGlobalStatus(null);
    try {
      const updated = await api('/settings', { method: 'PUT', body: form });
      onSettingsSaved?.(updated);
      setGlobalStatus({
        type: 'ok',
        title: `Все настройки сохранены в SQLite (${nowTime()})`,
        detail: 'Изменения синхронизированы для ПК, телефона и Telegram Mini App.',
      });
      notify?.('Все настройки сохранены в базе данных', 'ok');
    } catch (err) {
      setGlobalStatus({ type: 'error', title: 'Ошибка сохранения настроек', detail: err.message });
      notify?.(err.message, 'error');
    } finally {
      setSavingBlock('');
    }
  };

  // ---------- Подключение и управление спаренными серверами Rust+ ----------

  const connectLive = async () => {
    setConnecting(true);
    setRpStatus(null);
    try {
      const res = await api('/connect', { method: 'POST', body: { server: form.server } });
      if (res.settings) onSettingsSaved?.(res.settings);
      if (res.error) {
        setRpStatus({ type: 'error', title: 'Ошибка подключения Rust+', detail: res.error });
        notify?.(res.error, 'error');
      } else {
        setRpStatus({
          type: 'ok',
          title: `Данные сохранены в БД и подключение запущено (${nowTime()})`,
          detail: 'Активное соединение будет автоматически восстанавливаться при рестарте сервера.',
        });
        notify?.('Подключение к серверу Rust+ запущено', 'ok');
      }
    } catch (e) {
      setRpStatus({ type: 'error', title: 'Не удалось подключиться к Rust+', detail: e.message });
      notify?.(e.message, 'error');
    } finally {
      setConnecting(false);
    }
  };

  const disconnectLive = async () => {
    setConnecting(true);
    try {
      await api('/disconnect', { method: 'POST' });
      setRpStatus({
        type: 'ok',
        title: `Отключено (${nowTime()})`,
        detail: 'Автоподключение выключено до следующего запуска.',
      });
      notify?.('Отключено от сервера Rust+', 'info');
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setConnecting(false);
    }
  };

  const importPairing = async () => {
    if (!rawPairingJson.trim()) return;
    setRpStatus(null);
    try {
      const res = await api('/servers', { method: 'POST', body: { raw: rawPairingJson } });
      setRawPairingJson('');
      if (res.settings) onSettingsSaved?.(res.settings);
      const srv = res.server || res;
      setRpStatus({
        type: 'ok',
        title: `Сервер сопряжён и сохранён в SQLite: ${srv.name}`,
        detail: `${srv.ip}:${srv.port} (SteamID: ${srv.steamId})`,
      });
      notify?.(`Сопряжение сохранено в БД: ${srv.name}`, 'ok');
    } catch (e) {
      setRpStatus({ type: 'error', title: 'Ошибка импорта JSON сопряжения', detail: e.message });
      notify?.(e.message, 'error');
    }
  };

  const useSavedServer = async (serverKeyOrIdx) => {
    try {
      const res = await api(`/servers/${encodeURIComponent(serverKeyOrIdx)}/use`, { method: 'POST' });
      if (res.settings) onSettingsSaved?.(res.settings);
      notify?.('Переключение на выбранный сервер...', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const removeSavedServer = async (serverKeyOrIdx) => {
    try {
      await api(`/servers/${encodeURIComponent(serverKeyOrIdx)}`, { method: 'DELETE' });
      notify?.('Сопряжение удалено из БД', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  // ---------- Проверка Telegram (с автосохранением в SQLite и выводом реальной ошибки API) ----------

  const testTelegram = async () => {
    setTgTesting(true);
    setTgStatus(null);
    try {
      const res = await api('/telegram/test', {
        method: 'POST',
        body: {
          enabled: form.telegram.enabled,
          botToken: form.telegram.botToken,
          chatId: form.telegram.chatId,
          alarms: form.telegram.alarms,
          events: form.telegram.events,
        },
      });
      if (res.settings) onSettingsSaved?.(res.settings);
      setTgStatus({
        type: 'ok',
        title: `Тестовое сообщение о рейде доставлено! (${nowTime()})`,
        detail: `Настройки сохранены в SQLite. Сообщение отправлено в чат «${res.chatTitle || form.telegram.chatId}».`,
      });
      notify?.('Тестовая тревога доставлена в Telegram!', 'ok');
    } catch (e) {
      setTgStatus({
        type: 'error',
        title: 'Telegram API отклонил отправку',
        detail: e.message,
      });
      notify?.(e.message, 'error');
    } finally {
      setTgTesting(false);
    }
  };

  const testDiscord = async () => {
    setDcTesting(true);
    setDcStatus(null);
    try {
      const res = await api('/discord/test', {
        method: 'POST',
        body: { discord: form.discord },
      });
      if (res.settings) onSettingsSaved?.(res.settings);
      setDcStatus({
        type: 'ok',
        title: `Тестовое сообщение отправлено в Discord (${res.via})!`,
        detail: `Настройки сохранены в SQLite (${nowTime()}).`,
      });
      notify?.(`Тестовое сообщение отправлено в Discord (${res.via})!`, 'ok');
    } catch (e) {
      setDcStatus({
        type: 'error',
        title: 'Ошибка проверки Discord',
        detail: e.message,
      });
      notify?.(e.message, 'error');
    } finally {
      setDcTesting(false);
    }
  };

  const togglePush = async () => {
    try {
      if (pushSub) {
        await unsubscribeWebPush();
        setPushSub(false);
        notify?.('Push-подписка удалена из БД', 'ok');
      } else {
        await subscribeWebPush();
        setPushSub(true);
        notify?.('Push-уведомления активированы и привязаны к аккаунту!', 'ok');
      }
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const sendTestPush = async () => {
    try {
      const r = await api('/push/test', { method: 'POST' });
      notify?.(`Отправлено push-уведомлений на ваши устройства: ${r.sent}`, 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Информационная плашка привязки данных к SteamID в SQLite */}
      <div className="p-3.5 rounded-2xl bg-card border border-line flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-ink">
          <Database className="w-4 h-4 text-accent shrink-0" />
          <span>
            Все настройки и привязки хранятся на сервере в <b>SQLite (WAL)</b> за профилем{' '}
            <code className="px-1.5 py-0.5 rounded bg-elevated text-accent font-bold">
              {form.steamId || state.steamId || 'аккаунт'}
            </code>
          </span>
        </div>
        <span className="text-emerald-400 font-semibold">
          ✓ Синхронизация: ПК • Смартфон • Telegram Mini App
        </span>
      </div>

      {/* Выбор темы оформления (Бургунди / Светлая / Кастомная) */}
      <div className="p-4 rounded-2xl bg-card border border-line">
        <ThemeSelectorPanel />
      </div>

      {/* Бесплатные API-ключи для загрузки списка серверов и карт */}
      <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
        <div>
          <h2 className="text-sm font-bold text-ink flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-accent" />
            Бесплатные ключи загрузки серверов и карт (Steam Web API + RustMaps API)
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Сохраняются в SQLite (или задаются глобально через <code>STEAM_API_KEY</code> и{' '}
            <code>RUSTMAPS_API_KEY</code> в переменных окружения Railway / <code>.env</code>).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-muted flex items-center gap-1.5">
                Steam Web API Key
                {form.apiKeys?.steamApiKeySet && (
                  <span className="text-emerald-400 font-semibold">✓ активен</span>
                )}
              </span>
              <a
                href="https://steamcommunity.com/dev/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent hover:underline font-semibold"
              >
                steamcommunity.com/dev/apikey ↗
              </a>
            </div>
            <input
              type="password"
              value={form.apiKeys?.steamApiKey || ''}
              onChange={(e) => updateSection('apiKeys', { steamApiKey: e.target.value })}
              placeholder={
                state.apiKeysStatus?.steamFromEnv
                  ? 'Задан через переменную окружения STEAM_API_KEY'
                  : 'Вставьте бесплатный STEAM_API_KEY'
              }
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-muted flex items-center gap-1.5">
                RustMaps API Key (HD / 5K карты)
                {form.apiKeys?.rustMapsApiKeySet && (
                  <span className="text-emerald-400 font-semibold">✓ активен</span>
                )}
              </span>
              <a
                href="https://rustmaps.com/user/profile"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent hover:underline font-semibold"
              >
                rustmaps.com/user/profile ↗
              </a>
            </div>
            <input
              type="password"
              value={form.apiKeys?.rustMapsApiKey || ''}
              onChange={(e) => updateSection('apiKeys', { rustMapsApiKey: e.target.value })}
              placeholder={
                state.apiKeysStatus?.rustMapsFromEnv
                  ? 'Задан через переменную окружения RUSTMAPS_API_KEY'
                  : 'Вставьте бесплатный RUSTMAPS_API_KEY'
              }
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>
        </div>
      </div>

      {/* Прямое подключение к серверу Rust+ (Companion API) */}
      <div className="p-4 rounded-2xl bg-card border border-line space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-ink flex items-center gap-2">
              <Server className="w-4 h-4 text-accent" />
              Сопряжение с сервером Rust+ (Companion API)
            </h2>
            <p className="text-xs text-muted mt-0.5">
              FCM статус: <span className="font-mono text-ink">{state.fcmStatus}</span> • Статус Rust+:{' '}
              <b className="text-accent">{state.status}</b>
              {form.server.playerTokenSet && (
                <span className="text-emerald-400 font-semibold ml-2">• Токен в БД ✓</span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingBlock === 'rustplus'}
              onClick={saveRustPlusBlock}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-elevated hover:border-accent text-ink border border-line transition"
            >
              <Save className="w-3.5 h-3.5 text-accent" />
              {savingBlock === 'rustplus' ? 'Сохранение...' : 'Сохранить Rust+'}
            </button>

            {state.rustplusConnected && (
              <button
                type="button"
                disabled={connecting}
                onClick={disconnectLive}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-elevated hover:border-red-500 text-ink border border-line transition"
              >
                Отключить Rust+
              </button>
            )}
            <button
              type="button"
              disabled={connecting}
              onClick={connectLive}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg border border-accent transition"
            >
              <PlugZap className="w-3.5 h-3.5" />
              {connecting ? 'Подключение...' : 'Сохранить и подключить Rust+'}
            </button>
          </div>
        </div>

        <StatusBanner status={rpStatus} />

        {state.lastError && (
          <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200">
            Ошибка подключения Rust+: {state.lastError}
          </div>
        )}

        {/* Поля сопряжения Rust+ */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] text-muted mb-1">Название сервера</label>
            <input
              type="text"
              value={form.server.name || ''}
              onChange={(e) => updateSection('server', { name: e.target.value })}
              placeholder="Rustoria EU Main"
              className="w-full px-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink"
            />
          </div>
          <div>
            <label className="block text-[11px] text-muted mb-1">IP сервера</label>
            <input
              type="text"
              value={form.server.ip}
              onChange={(e) => updateSection('server', { ip: e.target.value })}
              placeholder="185.207.214.10"
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>
          <div>
            <label className="block text-[11px] text-muted mb-1">Порт Rust+ (app.port)</label>
            <input
              type="text"
              value={form.server.port}
              onChange={(e) => updateSection('server', { port: e.target.value })}
              placeholder="28082"
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>
          <div>
            <label className="block text-[11px] text-muted mb-1">SteamID64 (playerId)</label>
            <input
              type="text"
              value={form.server.steamId}
              onChange={(e) => updateSection('server', { steamId: e.target.value })}
              placeholder="76561198..."
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>
          <div>
            <label className="block text-[11px] text-muted mb-1">Player Token</label>
            <input
              type="password"
              value={form.server.playerToken}
              onChange={(e) => updateSection('server', { playerToken: e.target.value })}
              placeholder="-1428591024"
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-muted cursor-pointer">
          <input
            type="checkbox"
            checked={!!form.server.useFacepunchProxy}
            onChange={(e) => updateSection('server', { useFacepunchProxy: e.target.checked })}
            className="accent-[rgb(var(--c-accent))]"
          />
          Использовать прокси Facepunch (<code>wss://companion-rust.facepunch.com</code>)
        </label>

        {/* Быстрый импорт JSON из fcm-listen + загрузка FCM Credentials в SQLite */}
        <div className="pt-3 border-t border-line grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-ink flex items-center gap-1.5">
              <FileJson className="w-3.5 h-3.5 text-accent" />
              Быстрый импорт JSON сопряжения сервера (из <code>fcm-listen</code>)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={rawPairingJson}
                onChange={(e) => setRawPairingJson(e.target.value)}
                placeholder='{"ip":"...","port":"28082","playerId":"...","playerToken":"..."}'
                className="flex-1 px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
              <button
                type="button"
                onClick={importPairing}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-elevated hover:bg-accent hover:text-accent-fg border border-line transition shrink-0"
              >
                В базу
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-ink flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5">
                <FileJson className="w-3.5 h-3.5 text-accent" />
                FCM конфиг (<code>rustplus.config.json</code> для автоприёма из игры)
              </span>
              {form.server.fcmConfigured && (
                <span className="text-[11px] text-emerald-400 font-semibold">✓ Сохранён в БД</span>
              )}
            </label>
            <input
              type="text"
              value={rawFcmJson}
              onChange={(e) => setRawFcmJson(e.target.value)}
              placeholder='Вставьте содержимое rustplus.config.json и нажмите «Сохранить Rust+»'
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>
        </div>

        {/* Сохранённые в SQLite серверы аккаунта */}
        {(state.servers || []).length > 0 && (
          <div className="pt-2 space-y-2">
            <div className="text-xs font-semibold text-ink">
              Сохранённые сопряжения серверов вашего аккаунта ({state.servers.length}):
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {state.servers.map((srv, idx) => {
                const key = srv.serverKey || idx;
                return (
                  <div
                    key={key}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      srv.isActive
                        ? 'bg-accent/10 border-accent/60'
                        : 'bg-elevated/60 border-line'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-ink truncate flex items-center gap-1.5">
                        <span>{srv.name}</span>
                        {srv.isActive && (
                          <span className="px-1.5 py-0.2 rounded text-[10px] bg-emerald-500/20 text-emerald-300">
                            Активен
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-muted truncate">
                        {srv.ip}:{srv.port} • {srv.steamId}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => useSavedServer(key)}
                        className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-accent text-accent-fg inline-flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" /> Подкл.
                      </button>
                      <button
                        type="button"
                        onClick={() => removeSavedServer(key)}
                        className="p-1.5 text-muted hover:text-red-400"
                        title="Удалить из БД"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Уведомления: Telegram-бот, Web Push и Discord */}
      <form onSubmit={saveAllSettings} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Telegram Bot */}
        <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink flex items-center gap-2">
              <Send className="w-4 h-4 text-accent" />
              Telegram-бот (Рейд-алерты и события)
              {form.telegram.botTokenSet && (
                <span className="text-[11px] font-semibold text-emerald-400">✓ Токен в БД</span>
              )}
            </h3>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={!!form.telegram.enabled}
                onChange={(e) => updateSection('telegram', { enabled: e.target.checked })}
                className="accent-[rgb(var(--c-accent))]"
              />
              Включён
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-muted mb-1">Bot Token (@BotFather)</label>
              <input
                type="password"
                value={form.telegram.botToken}
                onChange={(e) => updateSection('telegram', { botToken: e.target.value })}
                placeholder="123456789:AAH..."
                className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
            </div>
            <div>
              <label className="block text-[11px] text-muted mb-1">
                Chat ID (нажмите /start у бота!)
              </label>
              <input
                type="text"
                value={form.telegram.chatId}
                onChange={(e) => updateSection('telegram', { chatId: e.target.value })}
                placeholder="Личный ID или -1001234567890"
                className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.telegram.alarms !== false}
                onChange={(e) => updateSection('telegram', { alarms: e.target.checked })}
                className="accent-[rgb(var(--c-accent))]"
              />
              Критические алерты Smart Alarm (рейды)
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={!!form.telegram.events}
                onChange={(e) => updateSection('telegram', { events: e.target.checked })}
                className="accent-[rgb(var(--c-accent))]"
              />
              События карты (Cargo, Heli, Crate)
            </label>
          </div>

          <StatusBanner status={tgStatus} />

          <div className="pt-1 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={savingBlock === 'telegram'}
              onClick={saveTelegramBlock}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg transition"
            >
              <Save className="w-3.5 h-3.5" />
              {savingBlock === 'telegram' ? 'Сохранение...' : 'Сохранить Telegram'}
            </button>
            <button
              type="button"
              disabled={tgTesting}
              onClick={testTelegram}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-elevated hover:border-accent border border-line transition"
            >
              {tgTesting ? 'Отправка теста...' : '🚨 Проверить Telegram (тест рейда)'}
            </button>
          </div>
        </div>

        {/* Web Push + Чат и фильтры карты */}
        <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
          <h3 className="text-sm font-bold text-ink flex items-center gap-2">
            <BellRing className="w-4 h-4 text-accent" />
            Web Push на смартфон / ПК и чат-парсер
          </h3>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={togglePush}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                pushSub
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                  : 'bg-accent text-accent-fg border-accent'
              }`}
            >
              {pushSub ? 'Push подключён (Отключить)' : 'Включить Web Push на устройстве'}
            </button>
            {pushSub && (
              <button
                type="button"
                onClick={sendTestPush}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-elevated border border-line hover:border-accent"
              >
                Тест Push
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-line text-xs">
            <label className="flex items-center gap-2">
              <span className="text-muted">Префикс команд:</span>
              <input
                type="text"
                maxLength={3}
                value={form.chat.prefix}
                onChange={(e) => updateSection('chat', { prefix: e.target.value })}
                className="w-12 px-2 py-1 rounded-lg font-mono text-center bg-elevated border border-line"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={!!form.chat.replyInChat}
                onChange={(e) => updateSection('chat', { replyInChat: e.target.checked })}
                className="accent-[rgb(var(--c-accent))]"
              />
              Отвечать ботом в Team Chat
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={!!form.chat.announceTimerEnd}
                onChange={(e) => updateSection('chat', { announceTimerEnd: e.target.checked })}
                className="accent-[rgb(var(--c-accent))]"
              />
              Писать в чат о конце таймера
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={!!form.notifications.eventPush}
                onChange={(e) => updateSection('notifications', { eventPush: e.target.checked })}
                className="accent-[rgb(var(--c-accent))]"
              />
              Web Push для событий карты
            </label>
          </div>
        </div>

        {/* Discord-бот (discord.js) и Webhooks — двусторонняя синхронизация чата */}
        <div className="lg:col-span-2 p-4 rounded-2xl bg-card border border-line space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-accent" />
                Discord-бот (discord.js) и Webhooks — Синхронизация чата и алертов
                {form.discord?.webhookUrlSet && (
                  <span className="text-[11px] font-semibold text-emerald-400">✓ Webhook в БД</span>
                )}
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Автоматически восстанавливается при старте сервера из SQLite за вашим SteamID.
              </p>
            </div>

            <div className="flex items-center gap-3">
              {state.discordStatus && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-elevated border border-line text-ink">
                  Статус: {state.discordStatus.botStatus}
                  {state.discordStatus.channelName ? ` (${state.discordStatus.channelName})` : ''}
                </span>
              )}
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!form.discord?.enabled}
                  onChange={(e) => updateSection('discord', { enabled: e.target.checked })}
                  className="accent-[rgb(var(--c-accent))]"
                />
                Включён
              </label>
            </div>
          </div>

          <StatusBanner status={dcStatus} />

          {state.discordStatus?.botError && (
            <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200">
              {state.discordStatus.botError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-muted mb-1">
                Discord Webhook URL (Rust → Discord и алерты)
              </label>
              <input
                type="password"
                value={form.discord?.webhookUrl || ''}
                onChange={(e) => updateSection('discord', { webhookUrl: e.target.value })}
                placeholder="https://discord.com/api/webhooks/..."
                className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
            </div>

            <div>
              <label className="block text-[11px] text-muted mb-1">
                Discord Bot Token (discord.js, Discord → Rust)
              </label>
              <input
                type="password"
                value={form.discord?.botToken || ''}
                onChange={(e) => updateSection('discord', { botToken: e.target.value })}
                placeholder="MTI0..."
                className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
            </div>

            <div>
              <label className="block text-[11px] text-muted mb-1">
                Channel ID канала Discord
              </label>
              <input
                type="text"
                value={form.discord?.channelId || ''}
                onChange={(e) => updateSection('discord', { channelId: e.target.value })}
                placeholder="123456789012345678"
                className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] text-muted mb-1">
                Префикс сообщений из Discord в Rust
              </label>
              <input
                type="text"
                maxLength={10}
                value={form.discord?.rustPrefix || '[DC]'}
                onChange={(e) => updateSection('discord', { rustPrefix: e.target.value })}
                className="w-full px-3 py-1.5 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
            </div>

            <div>
              <label className="block text-[11px] text-muted mb-1">
                Секрет входящего вебхука (<code>POST /api/discord/incoming</code>)
              </label>
              <input
                type="password"
                value={form.discord?.incomingSecret || ''}
                onChange={(e) => updateSection('discord', { incomingSecret: e.target.value })}
                placeholder="Необязательный ключ"
                className="w-full px-3 py-1.5 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              />
            </div>

            <div className="sm:col-span-2 flex flex-wrap gap-3 text-xs pb-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.discord?.relayRustToDiscord !== false}
                  onChange={(e) => updateSection('discord', { relayRustToDiscord: e.target.checked })}
                  className="accent-[rgb(var(--c-accent))]"
                />
                Чат Rust → Discord
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.discord?.relayDiscordToRust !== false}
                  onChange={(e) => updateSection('discord', { relayDiscordToRust: e.target.checked })}
                  className="accent-[rgb(var(--c-accent))]"
                />
                Чат Discord → Rust
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.discord?.relayAlarms !== false}
                  onChange={(e) => updateSection('discord', { relayAlarms: e.target.checked })}
                  className="accent-[rgb(var(--c-accent))]"
                />
                Рейд-алерты в Discord
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!form.discord?.relayEvents}
                  onChange={(e) => updateSection('discord', { relayEvents: e.target.checked })}
                  className="accent-[rgb(var(--c-accent))]"
                />
                События карты
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={savingBlock === 'discord'}
              onClick={saveDiscordBlock}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg transition"
            >
              <Save className="w-3.5 h-3.5" />
              {savingBlock === 'discord' ? 'Сохранение...' : 'Сохранить Discord'}
            </button>
            <button
              type="button"
              disabled={dcTesting}
              onClick={testDiscord}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-elevated hover:border-accent border border-line transition"
            >
              {dcTesting ? 'Проверка...' : 'Проверить Discord'}
            </button>
          </div>
        </div>

        <div className="lg:col-span-2 space-y-2">
          <StatusBanner status={globalStatus} />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingBlock === 'all'}
              className="px-6 py-2.5 rounded-xl text-sm font-bold bg-accent hover:bg-accent-strong text-accent-fg shadow inline-flex items-center gap-2 transition"
            >
              <Save className="w-4 h-4" />
              {savingBlock === 'all' ? 'Сохранение в SQLite...' : 'Сохранить все настройки'}
            </button>
          </div>
        </div>
      </form>

      {/* Диагностика готовности бандла, Fallback-панель и логи ошибок */}
      <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink flex items-center gap-2">
              <Wrench className="w-4 h-4 text-accent" />
              Диагностика сборки (Bundle Readiness), Fallback и логи ошибок
            </h3>
            <p className="text-xs text-muted mt-0.5">
              Статус бандла:{' '}
              <b className={bundleStatus?.ready ? 'text-emerald-400' : 'text-red-400'}>
                {bundleStatus
                  ? bundleStatus.ready
                    ? `Готов (${bundleStatus.assets?.length || 0} ассетов)`
                    : bundleStatus.reason
                  : 'Проверка...'}
              </b>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                api('/bundle-status').then(setBundleStatus).catch(() => {});
                api('/logs?limit=15').then(setErrorLogs).catch(() => {});
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-elevated border border-line hover:border-accent"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Обновить логи
            </button>
            <button
              type="button"
              onClick={() => window.__resetSwAndReload && window.__resetSwAndReload()}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-elevated border border-line hover:border-accent"
            >
              Сбросить Service Worker и кэш
            </button>
            <a
              href="/fallback"
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-elevated border border-line hover:border-accent"
            >
              Открыть /fallback ↗
            </a>
          </div>
        </div>

        {errorLogs.length > 0 && (
          <div className="max-h-44 overflow-y-auto space-y-1.5 pt-1">
            {errorLogs.map((l) => (
              <div
                key={l.id}
                className="p-2 rounded-xl bg-elevated/60 border border-line text-[11px] font-mono flex items-start justify-between gap-2"
              >
                <span className="text-ink break-all">
                  <b className={l.level === 'error' ? 'text-red-400' : 'text-amber-300'}>
                    [{l.level.toUpperCase()}] [{l.scope}]
                  </b>{' '}
                  {l.message}
                </span>
                <span className="text-muted shrink-0">
                  {new Date(l.time).toLocaleTimeString('ru-RU')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
