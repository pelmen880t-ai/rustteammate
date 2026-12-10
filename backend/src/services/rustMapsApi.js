'use strict';
/**
 * Клиент бесплатного RustMaps API v4 с полной поддержкой:
 *  1) Кастомных и модовых карт по их 32-символьному mapId из level_url (GET /v4/maps/{mapId}) —
 *     используется большинством крупных проектов (WARBANDITS, Rustafied, Rustoria, Rusty Moose,
 *     Rustopia, MIRAGE, Atlas, VitalRust, Reddit, AimTrain и др.);
 *  2) Процедурных карт с обфусцированным в A2S сидом (извлечение реального size/seed из level_url, напр. Magic Rust);
 *  3) Стандартных процедурных карт по size и seed (GET /v4/maps/{size}/{seed}?staging=false);
 *  4) Автоматического запуска бесплатной генерации на RustMaps (POST /v4/maps), если свежий процедурный
 *     сид после вайпа ещё никто не открывал на RustMaps (генерируется за ~20–50 секунд).
 *
 * Строгое правило: никаких выдуманных URL — возвращаются только реальные данные из ответа RustMaps API v4.
 */

const { parseLevelUrlHints } = require('./a2sQuery');

const RUSTMAPS_BASE = 'https://api.rustmaps.com/v4/maps';
const POSITIVE_TTL_MS = 30 * 60_000;
const NEGATIVE_TTL_MS = 60_000;
const GENERATING_TTL_MS = 4_000; // короткий кэш на время генерации карты
const RUSTMAPS_OCEAN_MARGIN = 500;

const mapCache = new Map(); // cacheKey -> { expiresAt, data }

function nonEmptyHttpUrl(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

function normalizeMonuments(rawMonuments) {
  if (!Array.isArray(rawMonuments)) return [];
  const out = [];
  for (let i = 0; i < rawMonuments.length; i++) {
    const m = rawMonuments[i];
    if (!m || !m.coordinates) continue;
    const x = Number(m.coordinates.x);
    const y = Number(m.coordinates.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const type = String(m.type || m.monument || 'Monument').trim();
    const nameOverride =
      typeof m.nameOverride === 'string' && m.nameOverride.trim() ? m.nameOverride.trim() : null;
    out.push({
      id: `${type}-${i}`,
      type,
      nameOverride,
      x,
      y,
    });
  }
  return out;
}

function makeEmptyResult(size = null, seed = null, extra = {}) {
  const numSize = Number(size);
  const numSeed = seed !== null && seed !== undefined && seed !== '' ? Number(seed) : NaN;
  return {
    available: false,
    generating: false,
    isCustomMap: false,
    mapId: null,
    type: null,
    thumbnailUrl: null,
    imageIconUrl: null,
    imageUrl: null,
    rawImageUrl: null,
    url: null,
    oceanMargin: RUSTMAPS_OCEAN_MARGIN,
    size: Number.isFinite(numSize) && numSize > 0 ? numSize : null,
    seed: Number.isFinite(numSeed) ? numSeed : null,
    monuments: [],
    stats: null,
    ...extra,
  };
}

function parseRustMapsPayload(json, fallbackSize = null, fallbackSeed = null) {
  const d = (json && typeof json.data === 'object' && json.data) || (json && json.map) || json || {};

  const rawImageUrl = nonEmptyHttpUrl(d.rawImageUrl);
  const imageUrl = nonEmptyHttpUrl(d.imageUrl);
  const imageIconUrl = nonEmptyHttpUrl(d.imageIconUrl);
  const thumbnailUrl = nonEmptyHttpUrl(d.thumbnailUrl) || imageIconUrl || imageUrl || null;
  const url = nonEmptyHttpUrl(d.url) || nonEmptyHttpUrl(d.pageUrl) || null;
  const monuments = normalizeMonuments(d.monuments);

  const resolvedSize =
    Number.isFinite(Number(d.size)) && Number(d.size) > 0
      ? Number(d.size)
      : Number.isFinite(Number(fallbackSize)) && Number(fallbackSize) > 0
      ? Number(fallbackSize)
      : null;

  const resolvedSeed =
    d.seed !== undefined && d.seed !== null && Number.isFinite(Number(d.seed))
      ? Number(d.seed)
      : fallbackSeed !== undefined && fallbackSeed !== null && Number.isFinite(Number(fallbackSeed))
      ? Number(fallbackSeed)
      : null;

  const stats = {
    totalMonuments: Number.isFinite(Number(d.totalMonuments)) ? Number(d.totalMonuments) : monuments.length,
    landPercentage: Number.isFinite(Number(d.landPercentageOfMap)) ? Number(d.landPercentageOfMap) : null,
    biomes: d.biomePercentages && typeof d.biomePercentages === 'object' ? d.biomePercentages : null,
    islands: Number.isFinite(Number(d.islands)) ? Number(d.islands) : null,
    mountains: Number.isFinite(Number(d.mountains)) ? Number(d.mountains) : null,
    iceLakes: Number.isFinite(Number(d.iceLakes)) ? Number(d.iceLakes) : null,
    rivers: Number.isFinite(Number(d.rivers)) ? Number(d.rivers) : null,
    lakes: Number.isFinite(Number(d.lakes)) ? Number(d.lakes) : null,
    oases: Number.isFinite(Number(d.oases)) ? Number(d.oases) : null,
    canyons: Number.isFinite(Number(d.canyons)) ? Number(d.canyons) : null,
    buildableRocks: Number.isFinite(Number(d.buildableRocks)) ? Number(d.buildableRocks) : null,
  };

  return {
    available: Boolean(imageIconUrl || imageUrl || rawImageUrl || thumbnailUrl || url),
    generating: false,
    isCustomMap: Boolean(d.isCustomMap),
    mapId: typeof d.id === 'string' ? d.id : null,
    type: typeof d.type === 'string' ? d.type : d.isCustomMap ? 'Custom' : 'Procedural',
    thumbnailUrl,
    imageIconUrl,
    imageUrl,
    rawImageUrl,
    url,
    oceanMargin: RUSTMAPS_OCEAN_MARGIN,
    size: resolvedSize,
    seed: resolvedSeed,
    monuments,
    stats,
  };
}

/**
 * Запрашивает карту на RustMaps по её уникальному 32-символьному mapId (включая кастомные/модовые карты!).
 */
async function lookupRustMapById(mapId, apiKey, { fallbackSize = null, fallbackSeed = null } = {}) {
  const cleanId = String(mapId || '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(cleanId)) {
    return makeEmptyResult(fallbackSize, fallbackSeed, { reason: 'invalid_map_id' });
  }
  if (!apiKey || !String(apiKey).trim()) {
    return makeEmptyResult(fallbackSize, fallbackSeed, { reason: 'no_api_key' });
  }

  const cacheKey = `id:${cleanId}`;
  const now = Date.now();
  const cached = mapCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`${RUSTMAPS_BASE}/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-API-Key': String(apiKey).trim(),
        'User-Agent': 'RustCompanionApp/2.3',
      },
    });

    if (res.status === 409) {
      const json = await res.json().catch(() => ({}));
      const gen = makeEmptyResult(json?.data?.size || fallbackSize, json?.data?.seed ?? fallbackSeed, {
        generating: true,
        mapId: cleanId,
        reason: 'generating',
      });
      mapCache.set(cacheKey, { expiresAt: now + GENERATING_TTL_MS, data: gen });
      return gen;
    }

    if (!res.ok) {
      const neg = makeEmptyResult(fallbackSize, fallbackSeed, {
        reason: res.status === 401 || res.status === 403 ? 'invalid_api_key' : `http_${res.status}`,
      });
      mapCache.set(cacheKey, { expiresAt: now + NEGATIVE_TTL_MS, data: neg });
      return neg;
    }

    const json = await res.json().catch(() => ({}));
    const result = parseRustMapsPayload(json, fallbackSize, fallbackSeed);
    mapCache.set(cacheKey, {
      expiresAt: now + (result.available ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS),
      data: result,
    });
    return result;
  } catch (e) {
    return makeEmptyResult(fallbackSize, fallbackSeed, { reason: e.message });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Запрашивает процедурную карту на RustMaps API v4 по size и seed.
 * При HTTP 404 и triggerGenerate=true отправляет бесплатный запрос POST /v4/maps на генерацию карты.
 */
async function lookupRustMap(size, seed, apiKey, { triggerGenerate = false, genBudget = null } = {}) {
  const numSize = Number(size);
  const numSeed = seed !== null && seed !== undefined && seed !== '' ? Number(seed) : NaN;

  if (!apiKey || !String(apiKey).trim()) {
    return makeEmptyResult(size, seed, { reason: 'no_api_key' });
  }
  if (!Number.isFinite(numSize) || numSize <= 0 || !Number.isFinite(numSeed)) {
    return makeEmptyResult(size, seed, { reason: 'no_size_or_seed' });
  }

  const cacheKey = `ss:${numSize}:${numSeed}`;
  const now = Date.now();
  const cached = mapCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    // Если раньше в кэше лежал 404 со списка, а теперь пользователь открыл сервер (triggerGenerate=true) — не берём старый 404
    if (!(triggerGenerate && cached.data && cached.data.reason === 'http_404')) {
      return cached.data;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const endpoint = `${RUSTMAPS_BASE}/${encodeURIComponent(numSize)}/${encodeURIComponent(numSeed)}?staging=false`;
    const res = await fetch(endpoint, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-API-Key': String(apiKey).trim(),
        'User-Agent': 'RustCompanionApp/2.3',
      },
    });

    if (res.status === 409) {
      // Карта уже генерируется на RustMaps прямо сейчас
      const json = await res.json().catch(() => ({}));
      const gen = makeEmptyResult(numSize, numSeed, {
        generating: true,
        mapId: json?.data?.id || json?.data?.mapId || null,
        reason: 'generating',
      });
      mapCache.set(cacheKey, { expiresAt: now + GENERATING_TTL_MS, data: gen });
      return gen;
    }

    const canGen = triggerGenerate || (genBudget && genBudget.remaining > 0);
    if (res.status === 404 && canGen && numSize >= 1000 && numSize <= 6500 && numSeed >= 0) {
      if (genBudget && !triggerGenerate) genBudget.remaining--;
      // Запускаем бесплатную генерацию процедурной карты на RustMaps
      const genReq = await requestRustMapGeneration(numSize, numSeed, apiKey);
      if (genReq) {
        mapCache.set(cacheKey, { expiresAt: now + GENERATING_TTL_MS, data: genReq });
        return genReq;
      }
    }

    if (!res.ok) {
      const neg = makeEmptyResult(numSize, numSeed, {
        reason: res.status === 401 || res.status === 403 ? 'invalid_api_key' : `http_${res.status}`,
      });
      mapCache.set(cacheKey, { expiresAt: now + NEGATIVE_TTL_MS, data: neg });
      return neg;
    }

    const json = await res.json().catch(() => ({}));
    const result = parseRustMapsPayload(json, numSize, numSeed);
    mapCache.set(cacheKey, {
      expiresAt: now + (result.available ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS),
      data: result,
    });
    return result;
  } catch (e) {
    return makeEmptyResult(numSize, numSeed, { reason: e.message });
  } finally {
    clearTimeout(timer);
  }
}

async function requestRustMapGeneration(size, seed, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(RUSTMAPS_BASE, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-API-Key': String(apiKey).trim(),
        'User-Agent': 'RustCompanionApp/2.3',
      },
      body: JSON.stringify({
        size: Number(size),
        seed: Number(seed),
        staging: false,
      }),
    });

    if (res.status === 200 || res.status === 201 || res.status === 409) {
      const json = await res.json().catch(() => ({}));
      // Если карта уже оказалась готовой в ответе POST 200
      if (res.status === 200 && (json?.data?.imageUrl || json?.data?.imageIconUrl)) {
        return parseRustMapsPayload(json, size, seed);
      }
      return makeEmptyResult(size, seed, {
        generating: true,
        mapId: json?.data?.mapId || json?.data?.id || null,
        queuePosition: json?.data?.queuePosition ?? null,
        reason: 'generating',
      });
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Универсальный резолвер карты любого сервера Rust (кастомной, модовой или процедурной):
 *  Шаг 1: Если в levelUrl есть 32-символьный mapId на RustMaps — загружает реальную кастомную карту (/v4/maps/{mapId}).
 *  Шаг 2: Если в levelUrl зашит реальный процедурный size/seed (напр. Magic Rust) — ищет его (/v4/maps/{urlSize}/{urlSeed}).
 *  Шаг 3: Ищет по A2S world.size / world.seed (и при triggerGenerate=true ставит в очередь генерации, если сид новый).
 */
async function resolveServerRustMap({
  size = null,
  seed = null,
  levelUrl = null,
  customMapId = null,
  urlSize = null,
  urlSeed = null,
  apiKey = '',
  triggerGenerate = false,
  genBudget = null,
} = {}) {
  if (!apiKey || !String(apiKey).trim()) {
    return makeEmptyResult(size || urlSize, seed ?? urlSeed, { reason: 'no_api_key' });
  }

  const hints = levelUrl ? parseLevelUrlHints(levelUrl) : { customMapId: null, urlSize: null, urlSeed: null };
  const effectiveMapId = customMapId || hints.customMapId;
  const effectiveUrlSize = urlSize || hints.urlSize;
  const effectiveUrlSeed = urlSeed !== null && urlSeed !== undefined ? urlSeed : hints.urlSeed;

  // 1. Поиск по точному mapId кастомной / Merged-Outpost карты из level_url
  if (effectiveMapId) {
    const byId = await lookupRustMapById(effectiveMapId, apiKey, {
      fallbackSize: size || effectiveUrlSize,
      fallbackSeed: seed ?? effectiveUrlSeed,
    });
    if (byId.available || byId.generating) {
      return byId;
    }
  }

  // 2. Поиск по реальному процедурному сиду из имени файла level_url (напр. Magic Rust proceduralv2x.4500.365550509.291.map)
  if (effectiveUrlSeed !== null && effectiveUrlSeed !== undefined) {
    const targetSz = effectiveUrlSize || size;
    if (targetSz) {
      const byUrlSeed = await lookupRustMap(targetSz, effectiveUrlSeed, apiKey, {
        triggerGenerate,
        genBudget,
      });
      if (byUrlSeed.available || byUrlSeed.generating) {
        return byUrlSeed;
      }
    }
  }

  // 3. Стандартный поиск по A2S world.size и world.seed
  const isDummyCustomSeed =
    Boolean(levelUrl) && (Number(seed) === 1112022 || (Number(seed) === 1337 && Number(size) === 1337));
  if (size && seed !== null && seed !== undefined && !isDummyCustomSeed) {
    return lookupRustMap(size, seed, apiKey, { triggerGenerate, genBudget });
  }

  return makeEmptyResult(size || effectiveUrlSize, seed ?? effectiveUrlSeed, {
    reason: 'custom_map_not_on_rustmaps',
  });
}

function compactRustMap(rm) {
  if (!rm) return rm;
  return {
    available: Boolean(rm.available),
    generating: Boolean(rm.generating),
    isCustomMap: Boolean(rm.isCustomMap),
    mapId: rm.mapId || null,
    type: rm.type || null,
    thumbnailUrl: rm.thumbnailUrl || null,
    imageIconUrl: rm.imageIconUrl || null,
    imageUrl: rm.imageUrl || null,
    rawImageUrl: rm.rawImageUrl || null,
    url: rm.url || null,
    oceanMargin: rm.oceanMargin || RUSTMAPS_OCEAN_MARGIN,
    size: rm.size ?? null,
    seed: rm.seed ?? null,
    stats: rm.stats || null,
    reason: rm.reason || null,
  };
}

function clearRustMapsCache() {
  mapCache.clear();
}

module.exports = {
  lookupRustMap,
  lookupRustMapById,
  resolveServerRustMap,
  compactRustMap,
  clearRustMapsCache,
  RUSTMAPS_OCEAN_MARGIN,
};
