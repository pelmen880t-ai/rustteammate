'use strict';
/**
 * Загрузка реального списка серверов Rust и их карт через бесплатные официальные источники:
 *  1) Steam Web API — IGameServersService/GetServerList/v1 (AppID 252490, бесплатный STEAM_API_KEY)
 *  2) Публичный манифест официальных серверов Facepunch (Servers.Official -> Address + Port)
 *  3) Прямой UDP A2S_RULES опрос игровых серверов (получение реальных world.size и world.seed)
 *  4) Бесплатный RustMaps API v4 (получение HD / Ultra-HD 5K карт, монументов, биомов и ссылки url)
 *
 * Никаких платных подписок, никаких mock-данных и никаких выдуманных URL.
 */

const { queryServerRules, enrichServersWithA2s } = require('../services/a2sQuery');
const { resolveServerRustMap, compactRustMap } = require('../services/rustMapsApi');

const STEAM_SERVER_LIST_URL = 'https://api.steampowered.com/IGameServersService/GetServerList/v1/';
const FACEPUNCH_MANIFEST_URL =
  'https://api.facepunch.com/api/public/manifest/?public_key=j0VF6sNnzn9rwt9qTZtI02zTYK8PRdN1';

const LIST_CACHE_TTL_MS = 30_000;
const MANIFEST_TTL_MS = 30 * 60_000;

const listCache = new Map(); // cacheKey -> { expiresAt, items }
const serverByIdCache = new Map(); // id -> server
let officialManifestCache = {
  expiresAt: 0,
  ips: new Set(),
  ipPorts: new Set(),
};

/**
 * Загружает список официальных серверов из публичного манифеста Facepunch.
 * Манифест Facepunch использует PascalCase: json.Servers.Official -> [{ Address, Port, Tags }].
 * Для совместимости поддерживается также lowercase json.servers.official.
 */
async function getOfficialManifest() {
  const now = Date.now();
  if (officialManifestCache.expiresAt > now && officialManifestCache.ips.size > 0) {
    return officialManifestCache;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(FACEPUNCH_MANIFEST_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'RustCompanionApp/2.1' },
    });
    if (!res.ok) return officialManifestCache;
    const json = await res.json();
    const list =
      (json && json.Servers && Array.isArray(json.Servers.Official) && json.Servers.Official) ||
      (json && json.servers && Array.isArray(json.servers.official) && json.servers.official) ||
      [];

    const ips = new Set();
    const ipPorts = new Set();

    for (const s of list) {
      if (!s) continue;
      const tags = String(s.Tags ?? s.tags ?? '');
      // Исключаем закрытые тестовые стенды Staging / Char
      if (/\b(staging|char)\b/i.test(tags)) continue;

      const ip = String(s.Address ?? s.ip ?? '').trim();
      const port = Number(s.Port ?? s.port ?? 0);
      if (!ip) continue;

      ips.add(ip);
      if (port > 0) {
        ipPorts.add(`${ip}:${port}`);
      }
    }

    if (ips.size > 0) {
      officialManifestCache = {
        expiresAt: now + MANIFEST_TTL_MS,
        ips,
        ipPorts,
      };
    }
    return officialManifestCache;
  } catch {
    return officialManifestCache;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Разбирает строку тегов Rust (gametype) из ответа Steam Master Server:
 *   cp<N> — текущий онлайн, mp<N> — макс. слотов, qp<N> — очередь,
 *   born<epochSec> — точное время вайпа карты,
 *   oxide / carbon / modded / ^z / z / ^ox — модовый сервер,
 *   ^v / v — vanilla.
 */
function parseRustGametypeTags(gametype = '') {
  const raw = String(gametype || '');
  const tokens = raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  let cp = null;
  let mp = null;
  let qp = 0;
  let wipeTime = null;
  let isModded = false;
  let isOfficialTag = false;
  let isVanillaTag = false;
  let wipeCycle = null;

  for (const tok of tokens) {
    const low = tok.toLowerCase();
    let m;
    if ((m = low.match(/^cp(\d+)$/))) {
      cp = Number(m[1]);
    } else if ((m = low.match(/^mp(\d+)$/))) {
      mp = Number(m[1]);
    } else if ((m = low.match(/^qp(\d+)$/))) {
      qp = Number(m[1]);
    } else if ((m = low.match(/^born(\d{9,11})$/))) {
      const ts = Number(m[1]) * 1000;
      if (ts > 1500000000000 && ts <= Date.now() + 86400_000) {
        wipeTime = ts;
      }
    } else if (
      low === 'oxide' ||
      low === 'carbon' ||
      low === 'modded' ||
      low === '^z' ||
      low === '^ox' ||
      low === '^cb' ||
      low === 'z' ||
      low === 'ox'
    ) {
      isModded = true;
    } else if (low === '^v' || low === 'v') {
      isVanillaTag = true;
    } else if (low === 'official') {
      isOfficialTag = true;
    } else if (low === 'monthly' || low === '^m' || low === 'm') {
      wipeCycle = 'Monthly';
    } else if (low === 'biweekly' || low === '^b' || low === 'b') {
      wipeCycle = 'Biweekly';
    } else if (low === 'weekly' || low === '^w' || low === 'w') {
      wipeCycle = 'Weekly';
    }
  }

  return { cp, mp, qp, wipeTime, isModded, isVanillaTag, isOfficialTag, wipeCycle, tokens };
}

const MODDED_NAME_RE =
  /\b(modded|oxide|carbon|([2-9]|10|15|20|25|50|100|1000)x|x([2-9]|10|15|20|25|50|100|1000))\b/i;

/**
 * Нормализует запись сервера из Steam IGameServersService/GetServerList/v1.
 * Принимает officialManifest ({ ips, ipPorts }) или Set IP-адресов.
 */
function parseSteamServerRow(row, officialManifest = null) {
  if (!row || !row.addr) return null;
  const addr = String(row.addr).trim();
  const colonIdx = addr.lastIndexOf(':');
  const ip = colonIdx > 0 ? addr.slice(0, colonIdx) : addr;
  const portQuery = colonIdx > 0 ? Number(addr.slice(colonIdx + 1)) : null;
  const gamePort = row.gameport ? Number(row.gameport) : null;
  const name = typeof row.name === 'string' ? row.name.trim() : addr;

  const tags = parseRustGametypeTags(row.gametype);

  const players = tags.cp !== null ? tags.cp : Number(row.players) || 0;
  const maxPlayers = tags.mp !== null ? tags.mp : Number(row.max_players) || 0;

  const offIps =
    officialManifest instanceof Set
      ? officialManifest
      : (officialManifest && officialManifest.ips) || new Set();
  const offIpPorts =
    officialManifest && officialManifest.ipPorts instanceof Set
      ? officialManifest.ipPorts
      : new Set();

  const matchesOfficialPort =
    (gamePort && offIpPorts.has(`${ip}:${gamePort}`)) ||
    (portQuery && offIpPorts.has(`${ip}:${portQuery}`));
  const matchesOfficialIp = offIps.has(ip) && !tags.isModded;

  let category = 'community';
  if (matchesOfficialPort || matchesOfficialIp || tags.isOfficialTag) {
    category = 'official';
  } else if (tags.isModded || MODDED_NAME_RE.test(name)) {
    category = 'modded';
  }

  const id = addr.replace(/[^a-zA-Z0-9.:_-]/g, '');

  return {
    id,
    steamId: row.steamid ? String(row.steamid) : null,
    addr,
    name,
    category,
    rustType: category,
    wipeCycle: tags.wipeCycle,
    ip,
    gamePort,
    portQuery,
    players,
    maxPlayers,
    queuedPlayers: tags.qp,
    status: 'online',
    wipeTime: tags.wipeTime,
    mapName: typeof row.map === 'string' && row.map.trim() ? row.map.trim() : null,
    headerImage: null,
    serverUrl: null,
    mapSize: null,
    seed: null,
    rustMaps: {
      available: false,
      thumbnailUrl: null,
      imageIconUrl: null,
      imageUrl: null,
      rawImageUrl: null,
      url: null,
      size: null,
      seed: null,
      monuments: [],
      stats: null,
    },
  };
}

/**
 * Экранирование строки поиска для фильтра Steam Master Server (\name_match\*...*)
 */
function buildSteamFilter({ search = '' } = {}) {
  let filter = '\\appid\\252490\\empty\\1';
  const cleanSearch = String(search || '')
    .replace(/[\\"*?]/g, '')
    .trim();
  if (cleanSearch) {
    filter += `\\name_match\\*${cleanSearch}*`;
  }
  return filter;
}

/**
 * Выполняет запрос к Steam Web API с автоповтором при кратковременных сетевых таймаутах.
 */
async function fetchSteamListWithRetry(url, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 11_000);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'RustCompanionApp/2.1' },
      });
      return res;
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Не удалось связаться со Steam Web API');
}

/**
 * Запрашивает список серверов Rust из Steam Web API (до 8000 живых серверов за 1 запрос,
 * включая все 200+ официальных серверов Facepunch/Rustoria/Rustafied/Moose) + обогащает
 * текущую страницу реальным сидом/размером (UDP A2S_RULES) и картой из RustMaps API v4.
 */
async function fetchRustServers({
  steamApiKey,
  rustMapsApiKey = '',
  search = '',
  category = 'all',
  limit = 8000,
  page = 1,
  pageSize = 24,
  sort = 'players',
} = {}) {
  const key = String(steamApiKey || '').trim();
  if (!key) {
    const err = new Error(
      'Не задан бесплатный STEAM_API_KEY. Укажите ключ в backend/.env или во вкладке «Серверы» / «Настройки».'
    );
    err.code = 'MISSING_STEAM_KEY';
    err.status = 400;
    throw err;
  }

  const safeLimit = Math.min(15000, Math.max(500, Number(limit) || 8000));
  const filter = buildSteamFilter({ search });
  const cacheKey = `${filter}|${safeLimit}`;
  const now = Date.now();

  let allServers;
  const cached = listCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    allServers = cached.items.map((s) => ({ ...s, rustMaps: { ...s.rustMaps } }));
  } else {
    const [officialManifest, res] = await Promise.all([
      getOfficialManifest(),
      fetchSteamListWithRetry(
        `${STEAM_SERVER_LIST_URL}?${new URLSearchParams({
          key,
          filter,
          limit: String(safeLimit),
        }).toString()}`
      ),
    ]);

    if (res.status === 401 || res.status === 403) {
      const err = new Error(
        'Steam Web API отклонил ключ (HTTP 403). Проверьте правильность STEAM_API_KEY.'
      );
      err.code = 'INVALID_STEAM_KEY';
      err.status = 403;
      throw err;
    }
    if (!res.ok) {
      const err = new Error(`Ошибка Steam Web API (HTTP ${res.status})`);
      err.status = 502;
      throw err;
    }

    const json = await res.json();
    const rawList = (json && json.response && json.response.servers) || [];
    allServers = rawList
      .map((r) => parseSteamServerRow(r, officialManifest))
      .filter((s) => s && s.maxPlayers > 0 && s.players >= 0);

    listCache.set(cacheKey, { expiresAt: now + LIST_CACHE_TTL_MS, items: allServers });
    if (listCache.size > 20) {
      for (const [k, v] of listCache) {
        if (v.expiresAt <= now) listCache.delete(k);
      }
    }
  }

  // Подсчёт по категориям до фильтрации вкладки
  const counts = { all: allServers.length, official: 0, modded: 0, community: 0 };
  for (const s of allServers) {
    if (s.category === 'official') counts.official++;
    else if (s.category === 'modded') counts.modded++;
    else counts.community++;
  }

  // Фильтр по выбранной категории
  const filtered =
    category === 'all' || !['official', 'modded', 'community'].includes(category)
      ? allServers.slice()
      : allServers.filter((s) => s.category === category);

  // Сортировка
  filtered.sort((a, b) => {
    if (sort === 'wipe') return (b.wipeTime || 0) - (a.wipeTime || 0) || b.players - a.players;
    return b.players - a.players;
  });

  // Пагинация страницы
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(50, Math.max(10, Number(pageSize) || 24));
  const startIdx = (safePage - 1) * safePageSize;
  const pageItems = filtered.slice(startIdx, startIdx + safePageSize);
  const hasMore = startIdx + safePageSize < filtered.length;

  // Обогащаем текущую страницу реальными world.size / world.seed / level_url через UDP A2S_RULES
  await enrichServersWithA2s(pageItems, {
    concurrency: 12,
    maxCount: pageItems.length,
    timeoutMs: 1700,
  });

  // Если задан бесплатный RUSTMAPS_API_KEY — подтягиваем как кастомные карты (по mapId из level_url),
  // так и процедурные карты (по реальному сиду из level_url или world.size/world.seed)
  if (rustMapsApiKey && String(rustMapsApiKey).trim()) {
    const genState = { remaining: 4 }; // ставим в очередь генерации до 4 действительно отсутствующих (404) процедурных сидов
    await Promise.all(
      pageItems.map(async (srv) => {
        if (srv.customMapId || srv.levelUrl || (srv.mapSize && srv.seed !== null)) {
          const fullMap = await resolveServerRustMap({
            size: srv.mapSize,
            seed: srv.seed,
            levelUrl: srv.levelUrl,
            customMapId: srv.customMapId,
            urlSize: srv.urlSize,
            urlSeed: srv.urlSeed,
            apiKey: rustMapsApiKey,
            genBudget: genState,
          });
          if (fullMap.size) srv.mapSize = fullMap.size;
          if (fullMap.seed !== null && fullMap.seed !== undefined) srv.seed = fullMap.seed;
          srv.rustMaps = compactRustMap(fullMap);
        }
      })
    );
  }

  for (const srv of pageItems) {
    serverByIdCache.set(srv.id, srv);
  }

  return {
    items: pageItems,
    counts,
    page: safePage,
    pageSize: safePageSize,
    totalFiltered: filtered.length,
    hasMore,
    rustMapsKeyConfigured: Boolean(rustMapsApiKey && String(rustMapsApiKey).trim()),
    fetchedAt: Date.now(),
  };
}

/**
 * Получает полные актуальные данные одного сервера (включая A2S_RULES сид/размер
 * и полный объект интерактивной карты RustMaps со всеми HD/5K слоями и 200+ монументами).
 */
async function fetchRustServerDetails(idOrServer, { steamApiKey = '', rustMapsApiKey = '' } = {}) {
  let srv =
    typeof idOrServer === 'object' && idOrServer !== null
      ? { ...idOrServer }
      : serverByIdCache.get(String(idOrServer));

  if (!srv && typeof idOrServer === 'string' && idOrServer.includes(':') && steamApiKey) {
    const officialManifest = await getOfficialManifest();
    const params = new URLSearchParams({
      key: steamApiKey,
      filter: `\\appid\\252490\\addr\\${idOrServer}`,
      limit: '5',
    });
    try {
      const res = await fetchSteamListWithRetry(`${STEAM_SERVER_LIST_URL}?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        const row = json?.response?.servers?.[0];
        if (row) srv = parseSteamServerRow(row, officialManifest);
      }
    } catch (_) {}
  }

  if (!srv) {
    throw new Error('Сервер не найден. Обновите список серверов и выберите сервер снова.');
  }

  // Перепроверяем официальный статус по актуальному манифесту Facepunch
  if (srv.ip) {
    const officialManifest = await getOfficialManifest();
    const matchesPort =
      (srv.gamePort && officialManifest.ipPorts.has(`${srv.ip}:${srv.gamePort}`)) ||
      (srv.portQuery && officialManifest.ipPorts.has(`${srv.ip}:${srv.portQuery}`));
    if (matchesPort || (officialManifest.ips.has(srv.ip) && srv.category !== 'modded')) {
      srv.category = 'official';
      srv.rustType = 'official';
    }
  }

  // Прямой опрос A2S_RULES для получения world.size, world.seed и level_url (с mapId кастомной карты)
  if (srv.ip && srv.portQuery) {
    const rules = await queryServerRules(srv.ip, srv.portQuery, { timeoutMs: 2400 });
    if (rules) {
      if (rules.size) srv.mapSize = rules.size;
      else if (rules.urlSize) srv.mapSize = rules.urlSize;
      if (rules.seed !== null) srv.seed = rules.seed;
      if (rules.headerImage) srv.headerImage = rules.headerImage;
      if (rules.serverUrl) srv.serverUrl = rules.serverUrl;
      if (rules.levelUrl) srv.levelUrl = rules.levelUrl;
      if (rules.customMapId) srv.customMapId = rules.customMapId;
      if (rules.urlSize) srv.urlSize = rules.urlSize;
      if (rules.urlSeed !== null) srv.urlSeed = rules.urlSeed;
    }
  }

  // Запрос полной интерактивной карты на RustMaps API v4 (кастомной по mapId ИЛИ процедурной по size/seed с автогенерацией)
  if (rustMapsApiKey && (srv.customMapId || srv.levelUrl || (srv.mapSize && srv.seed !== null))) {
    srv.rustMaps = await resolveServerRustMap({
      size: srv.mapSize,
      seed: srv.seed,
      levelUrl: srv.levelUrl,
      customMapId: srv.customMapId,
      urlSize: srv.urlSize,
      urlSeed: srv.urlSeed,
      apiKey: rustMapsApiKey,
      triggerGenerate: true,
    });
    if (srv.rustMaps.size) srv.mapSize = srv.rustMaps.size;
    if (srv.rustMaps.seed !== null && srv.rustMaps.seed !== undefined) srv.seed = srv.rustMaps.seed;
  } else {
    srv.rustMaps = {
      available: false,
      generating: false,
      isCustomMap: false,
      thumbnailUrl: null,
      imageIconUrl: null,
      imageUrl: null,
      rawImageUrl: null,
      url: null,
      size: srv.mapSize ?? null,
      seed: srv.seed ?? null,
      monuments: [],
      stats: null,
    };
  }

  serverByIdCache.set(srv.id, srv);
  return srv;
}

function clearServerListCache() {
  listCache.clear();
}

module.exports = {
  getOfficialManifest,
  parseRustGametypeTags,
  parseSteamServerRow,
  fetchRustServers,
  fetchRustServerDetails,
  clearServerListCache,
};
