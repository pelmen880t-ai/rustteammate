import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Globe,
  Search,
  Users,
  Clock,
  Flame,
  Star,
  Map as MapIcon,
  MapPinOff,
  RefreshCw,
  ShieldCheck,
  Wrench,
  ArrowUpDown,
  ArrowRight,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  KeyRound,
  Save,
} from 'lucide-react';
import { api, formatWipeAgo, formatWipeDate } from '../lib/api';

export default function ServersTab({
  state,
  userFavorites = [],
  onFavoritesChange,
  onServerSelected,
  notify,
}) {
  const [category, setCategory] = useState('all'); // 'all' | 'official' | 'modded' | 'community' | 'fav'
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [sortBy, setSortBy] = useState('players'); // 'players' | 'wipe'

  const [servers, setServers] = useState([]);
  const [apiCounts, setApiCounts] = useState({ all: 0, official: 0, modded: 0, community: 0 });
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [requiresSteamKey, setRequiresSteamKey] = useState(false);
  const [keysStatus, setKeysStatus] = useState(null);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [selectingId, setSelectingId] = useState(null);
  const [failedThumbs, setFailedThumbs] = useState({});

  // Форма ввода бесплатных ключей Steam Web API и RustMaps API
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [steamKeyInput, setSteamKeyInput] = useState('');
  const [rustMapsKeyInput, setRustMapsKeyInput] = useState('');
  const [savingKeys, setSavingKeys] = useState(false);

  const [favorites, setFavorites] = useState(() =>
    Array.isArray(userFavorites) ? userFavorites : []
  );

  useEffect(() => {
    if (Array.isArray(userFavorites)) {
      setFavorites(userFavorites);
    }
  }, [userFavorites]);

  const fetchList = useCallback(
    async ({ q = '', cat = 'all', sort = 'players', pageNum = 1, append = false } = {}) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({
          page: String(pageNum),
          pageSize: '24',
          sort,
        });
        if (cat && cat !== 'all' && cat !== 'fav') params.set('category', cat);
        if (q.trim()) params.set('q', q.trim());

        const res = await api(`/servers/list?${params.toString()}`);
        setRequiresSteamKey(Boolean(res.requiresSteamKey));
        setKeysStatus(res.apiKeysStatus || null);
        if (res.counts) setApiCounts(res.counts);

        const incoming = Array.isArray(res.items) ? res.items : [];
        setServers((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((s) => s.id));
          return [...prev, ...incoming.filter((s) => !seen.has(s.id))];
        });
        setPage(pageNum);
        setHasMore(Boolean(res.hasMore));
      } catch (e) {
        setError(e.message || 'Не удалось загрузить серверы');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    fetchList({
      q: appliedSearch,
      cat: category === 'fav' ? 'all' : category,
      sort: sortBy,
      pageNum: 1,
      append: false,
    });
  }, [appliedSearch, category, sortBy, fetchList]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setAppliedSearch(searchInput.trim());
  };

  const handleSaveKeys = async (e) => {
    e.preventDefault();
    setSavingKeys(true);
    try {
      const body = {};
      if (steamKeyInput.trim()) body.steamApiKey = steamKeyInput.trim();
      if (rustMapsKeyInput.trim()) body.rustMapsApiKey = rustMapsKeyInput.trim();
      await api('/api-keys', { method: 'POST', body });
      setSteamKeyInput('');
      setRustMapsKeyInput('');
      setShowKeyForm(false);
      notify?.('Бесплатные API-ключи сохранены! Загружаю список серверов...', 'ok');
      fetchList({
        q: appliedSearch,
        cat: category === 'fav' ? 'all' : category,
        sort: sortBy,
        pageNum: 1,
        append: false,
      });
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setSavingKeys(false);
    }
  };

  const toggleFav = async (e, srv) => {
    e.stopPropagation();
    const id = typeof srv === 'object' ? srv.id : srv;
    const isAlreadyFav = favorites.includes(id);
    const optimistic = isAlreadyFav ? favorites.filter((x) => x !== id) : [...favorites, id];
    setFavorites(optimistic);
    onFavoritesChange?.(optimistic);

    try {
      const res = isAlreadyFav
        ? await api(`/user/favorites/${encodeURIComponent(id)}`, { method: 'DELETE' })
        : await api('/user/favorites', {
            method: 'POST',
            body: { serverId: id, server: typeof srv === 'object' ? srv : null },
          });
      if (Array.isArray(res.favorites)) {
        setFavorites(res.favorites);
        onFavoritesChange?.(res.favorites);
      }
      notify?.(isAlreadyFav ? 'Убрано из избранного (сохранено в БД)' : 'Добавлено в избранное (сохранено в БД)', 'ok');
    } catch (err) {
      setFavorites(favorites);
      onFavoritesChange?.(favorites);
      notify?.(err.message, 'error');
    }
  };

  const visibleServers = useMemo(() => {
    let list = servers;
    if (category === 'fav') {
      list = list.filter((s) => favorites.includes(s.id));
    }
    const localQ = searchInput.trim().toLowerCase();
    if (localQ && localQ !== appliedSearch.toLowerCase()) {
      list = list.filter((s) => s.name.toLowerCase().includes(localQ));
    }
    return list;
  }, [servers, category, favorites, searchInput, appliedSearch]);

  const handleSelectServer = async (srv) => {
    setSelectingId(srv.id);
    try {
      await api('/catalog/select', {
        method: 'POST',
        body: { serverId: srv.id, server: srv },
      });
      notify?.(`Выбран сервер: ${srv.name}`, 'ok');
      onServerSelected?.(srv);
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setSelectingId(null);
    }
  };

  const activeId = state.selectedServer?.id || state.info?.id;
  const effectiveKeysStatus = keysStatus || state.apiKeysStatus || {};

  return (
    <div className="space-y-4">
      {/* Шапка списка серверов (Steam Web API + UDP A2S + RustMaps API) */}
      <div className="p-4 rounded-2xl bg-card border border-line space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-ink flex items-center gap-2">
              <Globe className="w-5 h-5 text-accent" />
              Серверы Rust (Steam Web API + A2S + RustMaps)
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Бесплатная загрузка живых серверов через Steam Master Server, прямой опрос сида/размера (A2S_RULES) и реальные карты RustMaps
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowKeyForm((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                requiresSteamKey || !effectiveKeysStatus.rustMapsKeyConfigured
                  ? 'bg-accent/15 text-accent border-accent'
                  : 'bg-elevated text-ink border-line hover:border-accent'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              API-ключи
              {!effectiveKeysStatus.rustMapsKeyConfigured && effectiveKeysStatus.steamKeyConfigured
                ? ' (нет RustMaps)'
                : ''}
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() =>
                fetchList({
                  q: appliedSearch,
                  cat: category === 'fav' ? 'all' : category,
                  sort: sortBy,
                  pageNum: 1,
                  append: false,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-elevated hover:border-accent border border-line text-ink transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-accent' : ''}`} />
              Обновить
            </button>
          </div>
        </div>

        {/* Карточка настройки бесплатных ключей (показывается автоматически, если STEAM_API_KEY ещё не задан) */}
        {(requiresSteamKey || showKeyForm) && (
          <form
            onSubmit={handleSaveKeys}
            className="p-4 rounded-2xl bg-elevated/80 border border-accent/60 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-accent" />
                Бесплатные ключи API (можно сохранить здесь или прописать в <code>backend/.env</code>)
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span
                  className={
                    effectiveKeysStatus.steamKeyConfigured ? 'text-emerald-400 font-semibold' : 'text-amber-300'
                  }
                >
                  Steam API: {effectiveKeysStatus.steamKeyConfigured ? 'Подключён ✓' : 'Не задан'}
                </span>
                <span className="text-muted">•</span>
                <span
                  className={
                    effectiveKeysStatus.rustMapsKeyConfigured ? 'text-emerald-400 font-semibold' : 'text-muted'
                  }
                >
                  RustMaps API: {effectiveKeysStatus.rustMapsKeyConfigured ? 'Подключён ✓' : 'Не задан (опц.)'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-ink">1. Steam Web API Key (обязателен, бесплатно)</span>
                  <a
                    href="https://steamcommunity.com/dev/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent hover:underline inline-flex items-center gap-0.5 font-semibold"
                  >
                    Получить за 30 сек ↗
                  </a>
                </div>
                <input
                  type="password"
                  value={steamKeyInput}
                  onChange={(e) => setSteamKeyInput(e.target.value)}
                  placeholder={
                    effectiveKeysStatus.steamKeyConfigured
                      ? 'Ключ уже сохранён (введите новый для замены)'
                      : 'Вставьте 32-символьный STEAM_API_KEY...'
                  }
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-card border border-line text-ink"
                />
                <p className="text-[10px] text-muted">
                  На странице Steam укажите домен <code>localhost</code> и скопируйте ключ.
                </p>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-ink">2. RustMaps API Key (для превью и ссылок на карты)</span>
                  <a
                    href="https://rustmaps.com/user/profile"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent hover:underline inline-flex items-center gap-0.5 font-semibold"
                  >
                    Получить в профиле ↗
                  </a>
                </div>
                <input
                  type="password"
                  value={rustMapsKeyInput}
                  onChange={(e) => setRustMapsKeyInput(e.target.value)}
                  placeholder={
                    effectiveKeysStatus.rustMapsKeyConfigured
                      ? 'Ключ уже сохранён (введите новый для замены)'
                      : 'Вставьте бесплатный RUSTMAPS_API_KEY...'
                  }
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-card border border-line text-ink"
                />
                <p className="text-[10px] text-muted">
                  Войдите на RustMaps через Steam → Profile → скопируйте бесплатный API Key.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              {!requiresSteamKey && (
                <button
                  type="button"
                  onClick={() => setShowKeyForm(false)}
                  className="px-3 py-1.5 rounded-xl text-xs bg-card border border-line text-muted hover:text-ink"
                >
                  Закрыть
                </button>
              )}
              <button
                type="submit"
                disabled={savingKeys || (!steamKeyInput.trim() && !rustMapsKeyInput.trim())}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingKeys ? 'Сохранение...' : 'Сохранить ключи и загрузить серверы'}
              </button>
            </div>
          </form>
        )}

        {/* Вкладки категорий */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {[
            { id: 'all', label: 'Все', count: apiCounts.all, icon: Globe },
            { id: 'official', label: 'Официальные', count: apiCounts.official, icon: ShieldCheck },
            { id: 'modded', label: 'Модовые', count: apiCounts.modded, icon: Wrench },
            { id: 'community', label: 'Community', count: apiCounts.community, icon: Users },
            { id: 'fav', label: 'Избранные', count: favorites.length, icon: Star },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between gap-1.5 ${
                  active
                    ? 'bg-accent/15 border-accent ring-1 ring-accent'
                    : 'bg-elevated/60 border-line hover:border-accent/50'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold text-ink truncate">
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-accent' : 'text-muted'}`} />
                  <span className="truncate">{tab.label}</span>
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-card border border-line text-accent">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Поиск по Steam Master Server и сортировка */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <form onSubmit={handleSearchSubmit} className="sm:col-span-8 flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Поиск сервера по названию в Steam Master Server (нажмите Enter для поиска)..."
                className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>
            <button
              type="submit"
              disabled={loading || requiresSteamKey}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg transition shrink-0 disabled:opacity-50"
            >
              Найти
            </button>
            {appliedSearch && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setAppliedSearch('');
                }}
                className="px-3 py-2 rounded-xl text-xs bg-elevated border border-line text-muted hover:text-ink shrink-0"
              >
                Сброс
              </button>
            )}
          </form>

          <div className="sm:col-span-4 flex items-center gap-1.5">
            <ArrowUpDown className="w-4 h-4 text-muted shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink"
            >
              <option value="players">Сначала высокий онлайн</option>
              <option value="wipe">Сначала свежий вайп</option>
            </select>
          </div>
        </div>
      </div>

      {/* Ошибка запроса */}
      {error && (
        <div className="p-4 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-start gap-3 text-xs text-red-200">
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold text-sm text-white">Ошибка загрузки списка серверов</div>
            <div>{error}</div>
          </div>
        </div>
      )}

      {/* Сетка карточек серверов */}
      {requiresSteamKey ? (
        <div className="p-10 rounded-2xl bg-card border border-line text-center text-sm text-muted">
          Укажите бесплатный <code>STEAM_API_KEY</code> выше (или в файле <code>backend/.env</code>), чтобы загрузить реальный список серверов Rust.
        </div>
      ) : loading && servers.length === 0 ? (
        <div className="p-12 rounded-2xl bg-card border border-line text-center text-sm text-muted">
          Загрузка реальных серверов из Steam Web API и опрос параметров мира (A2S_RULES)...
        </div>
      ) : visibleServers.length === 0 ? (
        <div className="p-10 rounded-2xl bg-card border border-line text-center text-sm text-muted">
          По текущему запросу серверы не найдены.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {visibleServers.map((srv) => {
              const isOfficial = srv.category === 'official';
              const isCommunity = srv.category === 'community';
              const isActive = activeId === srv.id;
              const isFav = favorites.includes(srv.id);
              const isSelecting = selectingId === srv.id;

              const fillPct =
                srv.maxPlayers > 0
                  ? Math.min(100, Math.round(((srv.players || 0) / srv.maxPlayers) * 100))
                  : 0;
              const hoursSinceWipe = srv.wipeTime ? (Date.now() - srv.wipeTime) / 3600_000 : null;
              const isFreshWipe = hoursSinceWipe !== null && hoursSinceWipe <= 6;

              const rm = srv.rustMaps || {};
              const mapSize = rm.size ?? srv.mapSize ?? null;
              const mapSeed = rm.seed ?? srv.seed ?? null;
              const cardImgUrl = rm.thumbnailUrl || rm.imageIconUrl || rm.imageUrl || null;
              const hasThumb = Boolean(cardImgUrl && !failedThumbs[srv.id]);
              const proxiedThumb = cardImgUrl
                ? `/api/map/proxy-image?url=${encodeURIComponent(cardImgUrl)}`
                : null;

              return (
                <div
                  key={srv.id}
                  onClick={() => handleSelectServer(srv)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && handleSelectServer(srv)}
                  className={`group p-3.5 rounded-2xl border transition cursor-pointer flex flex-col sm:flex-row gap-3.5 ${
                    isActive
                      ? 'bg-accent/10 border-accent ring-1 ring-accent shadow-lg'
                      : 'bg-card hover:bg-elevated/50 border-line hover:border-accent/60'
                  }`}
                >
                  {/* Превью карты из RustMaps API ИЛИ заглушка «Карта недоступна» */}
                  <div className="relative w-full sm:w-32 h-36 sm:h-32 rounded-xl overflow-hidden bg-elevated border border-line shrink-0 flex items-center justify-center">
                    {hasThumb ? (
                      <img
                        src={proxiedThumb}
                        alt={`Карта ${srv.name}`}
                        loading="lazy"
                        onError={() =>
                          setFailedThumbs((prev) => ({ ...prev, [srv.id]: true }))
                        }
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    ) : rm.generating ? (
                      <div className="p-2 text-center flex flex-col items-center justify-center gap-1.5 text-amber-300">
                        <RefreshCw className="w-5 h-5 animate-spin" />
                        <span className="text-[11px] font-semibold leading-tight">
                          Генерация карты...
                        </span>
                      </div>
                    ) : (
                      <div className="p-2 text-center flex flex-col items-center justify-center gap-1 text-muted">
                        <MapPinOff className="w-5 h-5 opacity-60" />
                        <span className="text-[11px] font-semibold leading-tight">
                          Карта недоступна
                        </span>
                      </div>
                    )}

                    {mapSize && (
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                        {mapSize}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={(e) => toggleFav(e, srv)}
                      title={isFav ? 'Убрать из избранного' : 'В избранное'}
                      className="absolute top-1 right-1 p-1 rounded-lg bg-black/65 hover:bg-black/85 text-white"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          isFav ? 'fill-amber-400 text-amber-400' : 'text-white/75'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Информация о сервере */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide border ${
                            isOfficial
                              ? 'bg-sky-500/15 text-sky-300 border-sky-400/40'
                              : isCommunity
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40'
                              : 'bg-amber-500/15 text-amber-300 border-amber-400/40'
                          }`}
                        >
                          {isOfficial
                            ? 'Официальный'
                            : isCommunity
                            ? 'Community'
                            : 'Модовый'}
                        </span>

                        {rm.isCustomMap && (
                          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-purple-500/20 border border-purple-400/40 text-purple-300">
                            Custom Map
                          </span>
                        )}

                        {srv.wipeCycle && (
                          <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-elevated border border-line text-muted">
                            {srv.wipeCycle}
                          </span>
                        )}

                        {isFreshWipe && (
                          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-600/90 text-white">
                            <Flame className="w-3 h-3" /> Свежий вайп
                          </span>
                        )}

                        {isActive && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                            <CheckCircle2 className="w-3 h-3" /> Выбран
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-extrabold text-ink truncate group-hover:text-accent transition">
                        {srv.name}
                      </h3>
                    </div>

                    {/* ВРЕМЯ ВАЙПА и ОНЛАЙН */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2 rounded-xl bg-elevated/70 border border-line">
                        <div className="text-[10px] text-muted flex items-center gap-1">
                          <Clock className="w-3 h-3 text-accent" />
                          Последний вайп
                        </div>
                        <div className="text-xs font-bold text-ink mt-0.5 truncate">
                          {srv.wipeTime ? formatWipeAgo(srv.wipeTime) : 'Нет данных'}
                        </div>
                        <div className="text-[10px] font-mono text-muted">
                          {srv.wipeTime ? formatWipeDate(srv.wipeTime) : '—'}
                        </div>
                      </div>

                      <div className="p-2 rounded-xl bg-elevated/70 border border-line">
                        <div className="flex items-center justify-between text-[10px] text-muted">
                          <span className="flex items-center gap-1">
                            <Users className="w-3 h-3 text-accent" />
                            Онлайн
                          </span>
                          <span className="font-mono">{fillPct}%</span>
                        </div>
                        <div className="text-xs font-mono font-extrabold text-ink mt-0.5 flex items-center gap-1.5">
                          <span>
                            {srv.players} / {srv.maxPlayers}
                          </span>
                          {srv.queuedPlayers > 0 && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-accent/20 text-accent">
                              +{srv.queuedPlayers}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-card overflow-hidden">
                          <div
                            className={`h-full transition-all ${
                              fillPct >= 92
                                ? 'bg-red-500'
                                : fillPct >= 65
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            }`}
                            style={{ width: `${fillPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Размер / Сид (из A2S_RULES) и реальная ссылка на карту из RustMaps API */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] font-mono text-muted truncate">
                        {mapSize ? `Размер ${mapSize}` : 'Размер —'} •{' '}
                        {mapSeed !== null && mapSeed !== undefined ? `Seed ${mapSeed}` : 'Seed —'}
                      </span>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {rm.url ? (
                          <a
                            href={rm.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-xl text-xs font-semibold bg-elevated hover:border-accent border border-line text-muted hover:text-ink transition"
                            title="Открыть на сайте RustMaps.com в новой вкладке"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        ) : (
                          <span className="px-2 py-1 rounded-xl text-[11px] bg-elevated/60 border border-line text-muted">
                            Карта недоступна
                          </span>
                        )}

                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold bg-accent text-accent-fg group-hover:bg-accent-strong transition">
                          <MapIcon className="w-3.5 h-3.5" />
                          {isSelecting ? 'Загрузка...' : rm.available ? 'Карта HD' : 'Открыть'}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {hasMore && category !== 'fav' && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() =>
                  fetchList({
                    q: appliedSearch,
                    cat: category,
                    sort: sortBy,
                    pageNum: page + 1,
                    append: true,
                  })
                }
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-card hover:bg-elevated border border-line hover:border-accent text-ink transition"
              >
                <ChevronDown className="w-4 h-4 text-accent" />
                {loadingMore ? 'Опрос серверов...' : 'Загрузить ещё серверы'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
