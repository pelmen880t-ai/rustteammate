import React, { useEffect, useState } from 'react';
import {
  Server,
  PlugZap,
  Sparkles,
  Send,
  BellRing,
  Save,
  Trash2,
  Play,
  FileJson,
  Sliders,
  ArrowLeftRight,
  Wrench,
  RefreshCw,
  KeyRound,
} from 'lucide-react';
import {
  api,
  getCurrentPushSubscription,
  subscribeWebPush,
  unsubscribeWebPush,
} from '../lib/api';
import { ThemeSelectorPanel } from '../lib/theme';

export default function SettingsTab({ state, settings, onSettingsSaved, notify }) {
  const [form, setForm] = useState(null);
  const [rawPairingJson, setRawPairingJson] = useState('');
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [tgTesting, setTgTesting] = useState(false);
  const [dcTesting, setDcTesting] = useState(false);
  const [pushSub, setPushSub] = useState(false);
  const [bundleStatus, setBundleStatus] = useState(null);
  const [errorLogs, setErrorLogs] = useState([]);

  useEffect(() => {
    if (settings) {
      const cloned = structuredClone(settings);
      if (!cloned.apiKeys) {
        cloned.apiKeys = { steamApiKey: '', rustMapsApiKey: '' };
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
        Загрузка настроек...
      </div>
    );
  }

  const updateSection = (sec, patch) => {
    setForm((prev) => ({ ...prev, [sec]: { ...prev[sec], ...patch } }));
  };

  const saveSettings = async (e) => {
    e?.preventDefault();
    setSaving(true);
    try {
      const updated = await api('/settings', { method: 'PUT', body: form });
      onSettingsSaved?.(updated);
      notify?.('Настройки сохранены', 'ok');
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const connectLive = async () => {
    setConnecting(true);
    try {
      await api('/settings', { method: 'PUT', body: form });
      const res = await api('/connect', { method: 'POST', body: { server: form.server } });
      if (res.error) notify?.(res.error, 'error');
      else notify?.('Подключение к серверу Rust+ запущено', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setConnecting(false);
    }
  };

  const disconnectLive = async () => {
    setConnecting(true);
    try {
      await api('/disconnect', { method: 'POST' });
      notify?.('Отключено от сервера Rust+', 'info');
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setConnecting(false);
    }
  };

  const importPairing = async () => {
    if (!rawPairingJson.trim()) return;
    try {
      const srv = await api('/servers', { method: 'POST', body: { raw: rawPairingJson } });
      setRawPairingJson('');
      updateSection('server', {
        name: srv.name,
        ip: srv.ip,
        port: srv.port,
        steamId: srv.steamId,
        playerToken: srv.playerToken,
      });
      notify?.(`Сопряжение импортировано: ${srv.name}`, 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const useSavedServer = async (idx) => {
    try {
      await api(`/servers/${idx}/use`, { method: 'POST' });
      notify?.('Переключение на выбранный сервер...', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const removeSavedServer = async (idx) => {
    await api(`/servers/${idx}`, { method: 'DELETE' }).catch(() => {});
  };

  const testTelegram = async () => {
    setTgTesting(true);
    try {
      await api('/telegram/test', {
        method: 'POST',
        body: {
          botToken: form.telegram.botToken,
          chatId: form.telegram.chatId,
        },
      });
      notify?.('Тестовое сообщение отправлено в Telegram!', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setTgTesting(false);
    }
  };

  const testDiscord = async () => {
    setDcTesting(true);
    try {
      await api('/settings', { method: 'PUT', body: form });
      const r = await api('/discord/test', {
        method: 'POST',
        body: { webhookUrl: form.discord?.webhookUrl },
      });
      notify?.(`Тестовое сообщение отправлено в Discord (${r.via})!`, 'ok');
    } catch (e) {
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
        notify?.('Push-подписка удалена', 'ok');
      } else {
        await subscribeWebPush();
        setPushSub(true);
        notify?.('Push-уведомления активированы!', 'ok');
      }
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const sendTestPush = async () => {
    try {
      const r = await api('/push/test', { method: 'POST' });
      notify?.(`Отправлено push-уведомлений: ${r.sent}`, 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  return (
    <div className="space-y-5">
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
            Ключи можно указать здесь или прописать в <code>backend/.env</code> (<code>STEAM_API_KEY</code> и <code>RUSTMAPS_API_KEY</code>).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-muted">Steam Web API Key (список серверов)</span>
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
                  ? 'Задан через backend/.env'
                  : 'Вставьте бесплатный STEAM_API_KEY'
              }
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-muted">RustMaps API Key (превью и ссылки на карты)</span>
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
                  ? 'Задан через backend/.env'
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
            </p>
          </div>

          <div className="flex items-center gap-2">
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
              Подключить Rust+
            </button>
          </div>
        </div>

        {state.lastError && (
          <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200">
            Ошибка подключения: {state.lastError}
          </div>
        )}

        {/* Поля сопряжения Rust+ */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-muted mb-1">IP сервера</label>
            <input
              type="text"
              value={form.server.ip}
              onChange={(e) => updateSection('server', { ip: e.target.value })}
              placeholder="IP-адрес сервера"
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
              placeholder="Ваш SteamID64"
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

        {/* Быстрый импорт JSON из fcm-listen */}
        <div className="pt-3 border-t border-line space-y-2">
          <label className="text-xs font-semibold text-ink flex items-center gap-1.5">
            <FileJson className="w-3.5 h-3.5 text-accent" />
            Быстрый импорт JSON сопряжения из <code>rustplus fcm-listen</code>
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={rawPairingJson}
              onChange={(e) => setRawPairingJson(e.target.value)}
              placeholder='Вставьте JSON вида {"ip":"...","port":"28082","playerId":"...","playerToken":"..."}'
              className="flex-1 px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
            <button
              type="button"
              onClick={importPairing}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-elevated hover:bg-accent hover:text-accent-fg border border-line transition shrink-0"
            >
              Импортировать
            </button>
          </div>
        </div>

        {/* Сохранённые серверы (из FCM или импорта) */}
        {(state.servers || []).length > 0 && (
          <div className="pt-2 space-y-2">
            <div className="text-xs font-semibold text-ink">Сохранённые сопряжения серверов:</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {state.servers.map((srv, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-elevated/60 border border-line flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-ink truncate">{srv.name}</div>
                    <div className="text-[11px] font-mono text-muted truncate">
                      {srv.ip}:{srv.port} • {srv.steamId}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => useSavedServer(idx)}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-accent text-accent-fg inline-flex items-center gap-1"
                    >
                      <Play className="w-3 h-3" /> Подкл.
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSavedServer(idx)}
                      className="p-1.5 text-muted hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Уведомления: Web Push и Telegram-бот */}
      <form onSubmit={saveSettings} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Telegram Bot */}
        <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink flex items-center gap-2">
              <Send className="w-4 h-4 text-accent" />
              Telegram-бот (Дублирование тревог)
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
              <label className="block text-[11px] text-muted mb-1">Chat ID (личный или группы)</label>
              <input
                type="text"
                value={form.telegram.chatId}
                onChange={(e) => updateSection('telegram', { chatId: e.target.value })}
                placeholder="-1001234567890"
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
              Критические алерты Smart Alarm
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

          <div className="pt-1 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={tgTesting}
              onClick={testTelegram}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-elevated hover:border-accent border border-line transition"
            >
              {tgTesting ? 'Отправка...' : 'Проверить Telegram'}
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
                Discord-бот (discord.js) и Webhooks — Двусторонняя синхронизация чата Rust ⇄ Discord
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Webhook передаёт сообщения из чата Rust в Discord с никами игроков, а бот на{' '}
                <code>discord.js</code> читает канал Discord и отправляет ответы и команды (<code>!oil</code>, <code>!timers</code>) обратно в игру.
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

          {state.discordStatus?.botError && (
            <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200">
              {state.discordStatus.botError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-muted mb-1">
                Discord Webhook URL (Rust → Discord)
              </label>
              <input
                type="password"
                value={form.discord?.webhookUrl || ''}
                onChange={(e) => updateSection('discord', { webhookUrl: e.target.value })}
                placeholder="URL вебхука Discord"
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
              disabled={dcTesting}
              onClick={testDiscord}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-elevated hover:border-accent border border-line transition"
            >
              {dcTesting ? 'Проверка...' : 'Проверить Discord'}
            </button>
            <span className="text-[11px] text-muted">
              Для чтения сообщений ботом включите <b>Message Content Intent</b> в Discord Developer Portal → Bot.
            </span>
          </div>
        </div>

        <div className="lg:col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl text-sm font-bold bg-accent hover:bg-accent-strong text-accent-fg shadow inline-flex items-center gap-2 transition"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Сохранение...' : 'Сохранить все настройки'}
          </button>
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
                {bundleStatus ? (bundleStatus.ready ? `Готов (${bundleStatus.assets?.length || 0} ассетов)` : bundleStatus.reason) : 'Проверка...'}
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
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-accent text-accent-fg"
            >
              Открыть /fallback
            </a>
          </div>
        </div>

        {errorLogs.length > 0 && (
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {errorLogs.map((l) => (
              <div
                key={l.id}
                className="p-2 rounded-xl bg-elevated/60 border border-line text-xs font-mono flex items-start justify-between gap-2"
              >
                <span className="break-all">
                  <b className={l.level === 'error' || l.level === 'client' ? 'text-red-400' : 'text-amber-300'}>
                    [{l.level.toUpperCase()}:{l.scope}]
                  </b>{' '}
                  {l.message}
                </span>
                <span className="text-[10px] text-muted shrink-0">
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
