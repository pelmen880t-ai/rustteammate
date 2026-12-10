import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  Globe,
  Map as MapIcon,
  MessageSquare,
  Shield,
  Store,
  Calculator,
  Settings,
  Users,
  Clock,
  Sun,
  Moon,
  Volume2,
  VolumeX,
  Palette,
  Download,
  Wifi,
  WifiOff,
  LogOut,
} from 'lucide-react';

import {
  api,
  captureSessionFromUrlHash,
  formatGameClock,
  formatWipeAgo,
  getSessionToken,
  setSessionToken,
} from './lib/api';
import {
  isSoundEnabled,
  setSoundEnabled,
  startAlarmSiren,
  stopAlarmSiren,
  playTimerBeep,
  playEventPing,
  unlockAudio,
} from './lib/sound';
import { ThemeSelectorPanel, useTheme } from './lib/theme';

import AuthScreen from './components/AuthScreen';
import AlarmOverlay from './components/AlarmOverlay';
import ServersTab from './components/ServersTab';
import MapTab from './components/MapTab';
import ChatTimersTab from './components/ChatTimersTab';
import SmartHomeTab from './components/SmartHomeTab';
import VendingTab from './components/VendingTab';
import CalculatorsTab from './components/CalculatorsTab';
import SettingsTab from './components/SettingsTab';

const TABS = [
  { id: 'servers', label: 'Серверы (Офиц. / Мод.)', short: 'Серверы', icon: Globe },
  { id: 'map', label: 'Карта сервера', short: 'Карта', icon: MapIcon },
  { id: 'chat', label: 'Чат и таймеры', short: 'Чат', icon: MessageSquare },
  { id: 'devices', label: 'Smart Home / Рейд', short: 'База', icon: Shield },
  { id: 'vending', label: 'Торговые автоматы', short: 'Автоматы', icon: Store },
  { id: 'calc', label: 'Калькуляторы', short: 'Расчёт', icon: Calculator },
  { id: 'settings', label: 'Настройки', short: 'Опции', icon: Settings },
];

const INITIAL_STATE = {
  status: 'disconnected',
  rustplusConnected: false,
  selectedServer: null,
  statusDetail: '',
  lastError: null,
  info: null,
  time: null,
  map: null,
  markers: [],
  vending: [],
  team: null,
  chat: [],
  activeEvents: [],
  timers: [],
  presets: [],
  devices: [],
  events: [],
  servers: [],
  alarm: null,
  fcmStatus: 'disabled',
  discordStatus: null,
  apiKeysStatus: null,
  me: '',
};

export default function App() {
  const { isLight, toggleLightDark, hydrateUserTheme } = useTheme();

  // Состояние авторизации аккаунта (30-дневная сессия через HttpOnly cookie / JWT)
  const [authChecking, setAuthChecking] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);
  const [userFavorites, setUserFavorites] = useState([]);

  const [activeTab, setActiveTab] = useState(() => {
    const param = new URLSearchParams(window.location.search).get('tab');
    return TABS.some((t) => t.id === param) ? param : 'servers';
  });

  const [state, setState] = useState(INITIAL_STATE);
  const [settings, setSettings] = useState(null);
  const [socketOk, setSocketOk] = useState(false);

  const [soundOn, setSoundOn] = useState(isSoundEnabled());
  const [sirenMuted, setSirenMuted] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [focusedTarget, setFocusedTarget] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [installPrompt, setInstallPrompt] = useState(null);

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const socketRef = useRef(null);

  const notify = useCallback((text, type = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const applyAuthenticatedProfile = useCallback(
    ({ user, profileData, settings: initialSettings }) => {
      setCurrentUser(user || null);
      if (initialSettings) {
        setSettings(initialSettings);
      }
      if (profileData) {
        if (Array.isArray(profileData.favorites)) {
          setUserFavorites(profileData.favorites);
        }
        if (profileData.soundEnabled !== undefined) {
          const snd = Boolean(profileData.soundEnabled);
          setSoundOn(snd);
          setSoundEnabled(snd);
        }
        hydrateUserTheme?.({
          theme: profileData.theme,
          customTheme: profileData.customTheme,
        });
      }
    },
    [hydrateUserTheme]
  );

  // Автоматическая проверка 30-дневной серверной сессии (HttpOnly cookie + резерв для Telegram Mini App WebView)
  useEffect(() => {
    let cancelled = false;
    captureSessionFromUrlHash();
    api('/auth/me')
      .then((res) => {
        if (cancelled) return;
        if (res.authenticated && res.user) {
          applyAuthenticatedProfile(res);
          const params = new URLSearchParams(window.location.search);
          if (params.get('steamLogin') === 'ok') {
            params.delete('steamLogin');
            const cleanUrl =
              window.location.pathname + (params.toString() ? `?${params.toString()}` : '');
            window.history.replaceState({}, '', cleanUrl);
            notify(`Добро пожаловать, ${res.user.displayName}!`, 'ok');
          }
        } else {
          setCurrentUser(null);
        }
      })
      .catch(() => {
        if (!cancelled) setCurrentUser(null);
      })
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applyAuthenticatedProfile, notify]);

  // Разблокировка Web Audio при первом клике
  useEffect(() => {
    const handler = () => unlockAudio();
    window.addEventListener('pointerdown', handler, { once: true });
    return () => window.removeEventListener('pointerdown', handler);
  }, []);

  // PWA install prompt
  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  // Навигация из Service Worker по клику на Push-уведомление
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (ev) => {
      if (ev.data?.type === 'NAVIGATE' && ev.data.url) {
        const clean = ev.data.url.replace(/^\//, '');
        if (clean === 'devices') setActiveTab('devices');
        else if (clean === 'timers') setActiveTab('chat');
        else if (clean === 'map') setActiveTab('map');
      }
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);

  // Подключение к защищённым REST API и Socket.io после подтверждения сессии пользователя
  useEffect(() => {
    if (!currentUser) return undefined;

    api('/state')
      .then((snap) => setState(snap))
      .catch((err) => {
        if (err.status === 401) setCurrentUser(null);
      });

    api('/settings')
      .then(setSettings)
      .catch(() => {});

    const socket = io('/', {
      withCredentials: true,
      auth: { token: getSessionToken() },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => setSocketOk(true));
    socket.on('disconnect', () => setSocketOk(false));
    socket.on('connect_error', (err) => {
      setSocketOk(false);
      if (err.message === 'unauthorized') setCurrentUser(null);
    });

    socket.on('state', (snap) => {
      setState(snap);
      if (snap.alarm) {
        setSirenMuted(false);
        startAlarmSiren();
      }
    });

    socket.on('settings', (s) => {
      setSettings(s);
      if (s && s.theme) {
        hydrateUserTheme?.({ theme: s.theme, customTheme: s.customTheme });
      }
      if (s && s.soundEnabled !== undefined) {
        setSoundOn(Boolean(s.soundEnabled));
        setSoundEnabled(Boolean(s.soundEnabled));
      }
    });
    socket.on('favorites', (favs) => {
      if (Array.isArray(favs)) setUserFavorites(favs);
    });
    socket.on('status', (p) =>
      setState((prev) => ({
        ...prev,
        status: p.status,
        rustplusConnected: p.status === 'connected',
        statusDetail: p.detail || '',
        lastError: p.lastError || null,
      }))
    );
    socket.on('selectedServer', (selectedServer) =>
      setState((prev) => ({ ...prev, selectedServer }))
    );
    socket.on('info', (info) => setState((prev) => ({ ...prev, info })));
    socket.on('time', (time) => setState((prev) => ({ ...prev, time })));
    socket.on('map', (map) => setState((prev) => ({ ...prev, map })));
    socket.on('markers', (markers) => setState((prev) => ({ ...prev, markers })));
    socket.on('vending', (vending) => setState((prev) => ({ ...prev, vending })));
    socket.on('team', (team) => setState((prev) => ({ ...prev, team })));
    socket.on('activeEvents', (activeEvents) => setState((prev) => ({ ...prev, activeEvents })));
    socket.on('timers', (timers) => setState((prev) => ({ ...prev, timers })));
    socket.on('presets', (presets) => setState((prev) => ({ ...prev, presets })));
    socket.on('devices', (devices) => setState((prev) => ({ ...prev, devices })));
    socket.on('servers', (servers) => setState((prev) => ({ ...prev, servers })));
    socket.on('discordStatus', (discordStatus) =>
      setState((prev) => ({ ...prev, discordStatus }))
    );

    socket.on('chatReset', (chatList) => {
      setState((prev) => ({ ...prev, chat: Array.isArray(chatList) ? chatList : [] }));
    });

    socket.on('chat', (msg) => {
      setState((prev) => ({ ...prev, chat: [...(prev.chat || []), msg].slice(-200) }));
      if (activeTabRef.current !== 'chat') {
        setUnreadChat((n) => n + 1);
      }
    });

    socket.on('event', (ev) => {
      setState((prev) => ({ ...prev, events: [ev, ...(prev.events || [])].slice(0, 120) }));
      if (!ev.silent && ev.phase !== 'active' && ev.key !== 'alarm') {
        playEventPing();
        notify(ev.message, ev.severity === 'warning' ? 'warn' : 'info');
      }
    });

    socket.on('timerFinished', (t) => {
      playTimerBeep();
      notify(`⏰ Таймер завершён: ${t.name}`, 'warn');
    });

    socket.on('alarm', (alarm) => {
      setState((prev) => ({ ...prev, alarm }));
      setSirenMuted(false);
      startAlarmSiren();
    });

    socket.on('alarmAck', () => {
      stopAlarmSiren();
      setState((prev) => ({ ...prev, alarm: null }));
    });

    return () => {
      stopAlarmSiren();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [currentUser, notify]);

  // Полный выход из аккаунта (удаляет сессию в SQLite, очищает HttpOnly cookie и JWT)
  const handleLogout = async () => {
    stopAlarmSiren();
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch (_) {}
    setSessionToken('');
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    setCurrentUser(null);
    setState(INITIAL_STATE);
    notify('Вы вышли из аккаунта', 'info');
  };

  const handleTabChange = (id) => {
    setActiveTab(id);
    if (id === 'chat') setUnreadChat(0);
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
    api('/user/profile', { method: 'PUT', body: { soundEnabled: next } }).catch(() => {});
  };

  const ackAlarm = async () => {
    stopAlarmSiren();
    setState((prev) => ({ ...prev, alarm: null }));
    await api('/alarm/ack', { method: 'POST' }).catch(() => {});
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    setInstallPrompt(null);
  };

  // Экран проверки существующей 30-дневной сессии
  if (authChecking) {
    return (
      <div className="min-h-screen bg-base text-ink flex items-center justify-center p-4">
        <div className="px-6 py-4 rounded-2xl bg-card border border-line flex items-center gap-3 shadow-xl">
          <div className="w-5 h-5 rounded-full border-2 border-line border-t-accent animate-spin" />
          <span className="text-sm font-semibold text-ink">Проверка сессии аккаунта...</span>
        </div>
      </div>
    );
  }

  // Если пользователь не авторизован — показываем экран Входа / Регистрации / Входа через Steam
  if (!currentUser) {
    return (
      <AuthScreen
        onAuthenticated={(res) => {
          applyAuthenticatedProfile(res);
          notify(`Добро пожаловать, ${res.user?.displayName || 'игрок'}!`, 'ok');
        }}
      />
    );
  }

  const isDay =
    state.time && typeof state.time.time === 'number'
      ? state.time.time >= (state.time.sunrise || 7) && state.time.time < (state.time.sunset || 20)
      : true;

  const userInitial = (currentUser.displayName || 'U').slice(0, 1).toUpperCase();

  return (
    <div className="min-h-screen bg-base text-ink flex flex-col md:flex-row">
      {/* Аварийный баннер Smart Alarm */}
      <AlarmOverlay
        alarm={state.alarm}
        sirenMuted={sirenMuted}
        onMuteSiren={() => {
          stopAlarmSiren();
          setSirenMuted(true);
        }}
        onOpenDevices={() => handleTabChange('devices')}
        onAck={ackAlarm}
      />

      {/* Боковое меню для ПК */}
      <aside className="hidden md:flex md:w-64 shrink-0 bg-panel border-r border-line flex-col justify-between p-3.5 sticky top-0 h-screen">
        <div className="space-y-5">
          {/* Брендинг */}
          <div className="flex items-center gap-2.5 px-2 pt-1">
            <img src="/icon.svg" alt="Rust+" className="w-9 h-9 rounded-xl shadow" />
            <div className="min-w-0">
              <div className="text-sm font-extrabold tracking-tight text-ink truncate">
                RUST+ COMPANION
              </div>
              <div className="text-[11px] text-muted flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    state.rustplusConnected
                      ? 'bg-emerald-400'
                      : state.status === 'connecting' || state.status === 'reconnecting'
                      ? 'bg-amber-400 animate-pulse'
                      : 'bg-sky-400'
                  }`}
                />
                {state.rustplusConnected ? 'Rust+ подключён' : 'Steam + RustMaps'}
              </div>
            </div>
          </div>

          {/* Навигация */}
          <nav className="space-y-1">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              const badge =
                t.id === 'chat'
                  ? (state.timers?.length || 0) + unreadChat
                  : t.id === 'map'
                  ? state.activeEvents?.length || 0
                  : t.id === 'devices' && state.alarm
                  ? '!'
                  : 0;

              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleTabChange(t.id)}
                  className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition ${
                    active
                      ? 'bg-accent text-accent-fg shadow'
                      : 'text-muted hover:text-ink hover:bg-elevated/70'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{t.label}</span>
                  </span>
                  {badge ? (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        active ? 'bg-white/25 text-white' : 'bg-accent/20 text-accent'
                      }`}
                    >
                      {badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Блок профиля пользователя + кнопка «Выйти» */}
        <div className="space-y-2.5">
          <div className="p-3 rounded-2xl bg-card border border-line space-y-2.5">
            <div className="flex items-center gap-2.5">
              {currentUser.avatarUrl ? (
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.displayName}
                  className="w-9 h-9 rounded-xl object-cover border border-line shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-xl bg-accent text-accent-fg font-extrabold text-sm flex items-center justify-center shrink-0">
                  {userInitial}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-ink truncate">
                  {currentUser.displayName}
                </div>
                <div className="text-[10px] font-mono text-muted truncate">
                  {currentUser.steamId
                    ? `Steam: ${currentUser.steamId}`
                    : currentUser.email || currentUser.username || 'Локальный аккаунт'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="w-full py-1.5 px-3 rounded-xl text-xs font-bold bg-elevated hover:bg-red-600/20 hover:text-red-300 hover:border-red-500/40 border border-line text-ink inline-flex items-center justify-center gap-1.5 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              Выйти
            </button>
          </div>

          <div className="px-3 py-2 rounded-xl bg-card border border-line flex items-center justify-between text-[11px] text-muted">
            <span className="flex items-center gap-1">
              {socketOk ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-red-400" />
              )}
              WebSocket
            </span>
            <span className="font-mono">{socketOk ? 'Online' : 'Offline'}</span>
          </div>

          {installPrompt && (
            <button
              type="button"
              onClick={handleInstallPwa}
              className="w-full py-1.5 px-2.5 rounded-xl text-xs bg-accent text-accent-fg font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Установить PWA
            </button>
          )}
        </div>
      </aside>

      {/* Основная рабочая область */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 md:pb-0">
        {/* Верхний статус-бар */}
        <header className="sticky top-0 z-30 bg-panel/90 backdrop-blur border-b border-line px-3 sm:px-5 py-2.5 pt-safe flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="Rust+" className="w-7 h-7 rounded-lg md:hidden shrink-0" />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-ink truncate flex items-center gap-2">
                <span className="truncate">
                  {state.info?.name || 'Rust+ Companion'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                    state.rustplusConnected
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                      : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                  }`}
                >
                  {state.rustplusConnected ? 'Rust+ Live' : 'Steam API'}
                </span>
              </div>

              {state.info && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted mt-0.5">
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3 h-3 text-accent" />
                    <b className="text-ink">{state.info.players}</b>/{state.info.maxPlayers}
                    {state.info.queuedPlayers > 0 && ` (+${state.info.queuedPlayers})`}
                  </span>
                  {state.info.wipeTime && (
                    <span className="inline-flex items-center gap-1">
                      Вайп: <b className="text-ink">{formatWipeAgo(state.info.wipeTime)}</b>
                    </span>
                  )}
                  {state.time && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="w-3 h-3 text-accent" />
                      {formatGameClock(state.time.time)} {isDay ? '☀️' : '🌙'}
                    </span>
                  )}
                  {activeTab !== 'servers' && (
                    <button
                      type="button"
                      onClick={() => handleTabChange('servers')}
                      className="text-accent hover:underline font-semibold"
                    >
                      ⇄ Сменить сервер
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Правая часть шапки: переключатели + мини-профиль и кнопка «Выйти» на мобильных */}
          <div className="flex items-center gap-1.5 shrink-0">
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                title="Установить приложение"
                className="md:hidden p-2 rounded-xl bg-accent text-accent-fg"
              >
                <Download className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleSound}
              title={soundOn ? 'Звук и сирена включены' : 'Звук отключён'}
              className={`p-2 rounded-xl border transition ${
                soundOn
                  ? 'bg-card border-line text-ink hover:border-accent'
                  : 'bg-red-500/15 border-red-500/40 text-red-400'
              }`}
            >
              {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={toggleLightDark}
              title={isLight ? 'Включить тёмно-бордовую тему' : 'Включить светлую тему'}
              className="p-2 rounded-xl bg-card border border-line text-ink hover:border-accent transition"
            >
              {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setShowThemeModal((v) => !v)}
              title="Выбор палитры и кастомная тема"
              className={`px-2.5 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                showThemeModal
                  ? 'bg-accent text-accent-fg border-accent'
                  : 'bg-card border-line text-ink hover:border-accent'
              }`}
            >
              <Palette className="w-4 h-4" />
              <span className="hidden sm:inline">Тема</span>
            </button>

            {/* Кнопка выхода на мобильных (на ПК она также есть в сайдбаре) */}
            <button
              type="button"
              onClick={handleLogout}
              title={`Выйти (${currentUser.displayName})`}
              className="md:hidden inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-card border border-line text-ink hover:border-red-500 hover:text-red-300 text-xs font-semibold transition"
            >
              {currentUser.avatarUrl ? (
                <img
                  src={currentUser.avatarUrl}
                  alt=""
                  className="w-4 h-4 rounded-full object-cover"
                />
              ) : null}
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Выпадающая панель выбора тем */}
        {showThemeModal && (
          <div className="mx-3 sm:mx-5 mt-3 p-4 rounded-2xl bg-card border border-accent shadow-xl">
            <ThemeSelectorPanel compact />
          </div>
        )}

        {/* Контент активной вкладки */}
        <main className="flex-1 p-3 sm:p-5 max-w-[1600px] w-full mx-auto">
          {activeTab === 'servers' && (
            <ServersTab
              state={state}
              userFavorites={userFavorites}
              onFavoritesChange={setUserFavorites}
              onServerSelected={() => handleTabChange('map')}
              notify={notify}
            />
          )}
          {activeTab === 'map' && (
            <MapTab
              state={state}
              settings={settings}
              focusedTarget={focusedTarget}
              onClearFocus={() => setFocusedTarget(null)}
              onOpenServers={() => handleTabChange('servers')}
              notify={notify}
            />
          )}
          {activeTab === 'chat' && (
            <ChatTimersTab state={state} settings={settings} notify={notify} />
          )}
          {activeTab === 'devices' && (
            <SmartHomeTab
              state={state}
              settings={settings}
              notify={notify}
              onNavigateSettings={() => handleTabChange('settings')}
            />
          )}
          {activeTab === 'vending' && (
            <VendingTab
              state={state}
              onLocateVendor={(target) => {
                setFocusedTarget(target);
                handleTabChange('map');
              }}
            />
          )}
          {activeTab === 'calc' && <CalculatorsTab notify={notify} />}
          {activeTab === 'settings' && (
            <SettingsTab
              state={state}
              settings={settings}
              onSettingsSaved={setSettings}
              notify={notify}
            />
          )}
        </main>
      </div>

      {/* Нижняя мобильная панель навигации */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-panel/95 backdrop-blur border-t border-line px-1 pt-1.5 pb-safe grid grid-cols-7 gap-0.5">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          const badge =
            t.id === 'chat'
              ? (state.timers?.length || 0) + unreadChat
              : t.id === 'devices' && state.alarm
              ? '!'
              : 0;

          return (
            <button
              key={t.id}
              type="button"
              onClick={() => handleTabChange(t.id)}
              className={`relative py-1.5 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition ${
                active ? 'text-accent font-bold' : 'text-muted'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] truncate max-w-full">{t.short}</span>
              {badge ? (
                <span className="absolute top-0.5 right-2 px-1 min-w-[16px] text-center rounded-full text-[9px] font-bold bg-accent text-accent-fg">
                  {badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* Всплывающие уведомления */}
      <div className="fixed bottom-20 md:bottom-5 right-3 sm:right-5 z-50 space-y-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-3.5 py-2.5 rounded-xl border shadow-lg text-xs font-medium backdrop-blur ${
              t.type === 'error'
                ? 'bg-red-950/90 border-red-500 text-red-100'
                : t.type === 'ok'
                ? 'bg-emerald-950/90 border-emerald-500 text-emerald-100'
                : t.type === 'warn'
                ? 'bg-amber-950/90 border-amber-500 text-amber-100'
                : 'bg-panel/95 border-accent text-ink'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
