'use strict';
/**
 * Клиент бесплатного RustMaps API v4 для получения:
 *  - HD / Ultra-HD изображений карты:
 *      • rawImageUrl   — 5000×5000 Ultra-HD (1 пикс = 1 метр, размер + 1000м океана)
 *      • imageUrl      — 1440×1440 HD чистая карта рельефа (идеально под интерактивные маркеры)
 *      • imageIconUrl  — 1440×1440 HD карта с фирменными иконками RustMaps
 *      • thumbnailUrl  — компактное превью для карточек в списке серверов
 *  - рабочей ссылки на интерактивную карту (url)
 *  - полного списка всех монументов, пещер, карьеров, нефтевышек и билд-скал (monuments) с точными координатами
 *  - статистики биомов и ландшафта (biomePercentages, islands, buildableRocks и др.)
 *
 * Строгое правило:
 *  - никаких сгенерированных или сконструированных вручную URL;
 *  - используются ТОЛЬКО реальные данные из JSON-ответа RustMaps API v4;
 *  - если ключ не задан или карта не найдена — возвращается { available: false, ... }.
 */

const RUSTMAPS_BASE = 'https://api.rustmaps.com/v4/maps';
const POSITIVE_TTL_MS = 30 * 60_000;
const NEGATIVE_TTL_MS = 3 * 60_000;
const RUSTMAPS_OCEAN_MARGIN = 500;

const mapCache = new Map(); // "size:seed" -> { expiresAt, data }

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

/**
 * Запрашивает полные данные процедурной карты на RustMaps API v4 по size и seed.
 */
async function lookupRustMap(size, seed, apiKey) {
  const numSize = Number(size);
  const numSeed = seed !== null && seed !== undefined && seed !== '' ? Number(seed) : NaN;

  const emptyResult = {
    available: false,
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
  };

  if (!apiKey || !String(apiKey).trim()) {
    return { ...emptyResult, reason: 'no_api_key' };
  }
  if (!Number.isFinite(numSize) || numSize <= 0 || !Number.isFinite(numSeed)) {
    return { ...emptyResult, reason: 'no_size_or_seed' };
  }

  const cacheKey = `${numSize}:${numSeed}`;
  const now = Date.now();
  const cached = mapCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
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
        'User-Agent': 'RustCompanionApp/2.1',
      },
    });

    if (!res.ok) {
      const neg = {
        ...emptyResult,
        reason: res.status === 401 || res.status === 403 ? 'invalid_api_key' : `http_${res.status}`,
      };
      mapCache.set(cacheKey, { expiresAt: now + NEGATIVE_TTL_MS, data: neg });
      return neg;
    }

    const json = await res.json().catch(() => ({}));
    const d = (json && typeof json.data === 'object' && json.data) || (json && json.map) || json || {};

    const rawImageUrl = nonEmptyHttpUrl(d.rawImageUrl);
    const imageUrl = nonEmptyHttpUrl(d.imageUrl);
    const imageIconUrl = nonEmptyHttpUrl(d.imageIconUrl);
    const thumbnailUrl = nonEmptyHttpUrl(d.thumbnailUrl) || imageIconUrl || imageUrl || null;
    const url = nonEmptyHttpUrl(d.url) || nonEmptyHttpUrl(d.pageUrl) || null;
    const monuments = normalizeMonuments(d.monuments);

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

    const result = {
      available: Boolean(imageIconUrl || imageUrl || rawImageUrl || thumbnailUrl || url),
      mapId: typeof d.id === 'string' ? d.id : null,
      type: typeof d.type === 'string' ? d.type : 'Procedural',
      thumbnailUrl,
      imageIconUrl,
      imageUrl,
      rawImageUrl,
      url,
      oceanMargin: RUSTMAPS_OCEAN_MARGIN,
      size: emptyResult.size,
      seed: emptyResult.seed,
      monuments,
      stats,
    };

    mapCache.set(cacheKey, {
      expiresAt: now + (result.available ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS),
      data: result,
    });
    return result;
  } catch (e) {
    return { ...emptyResult, reason: e.message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Компактная копия объекта карты для списка серверов (без массива из 200+ монументов на каждую карточку),
 * чтобы ответ /api/servers/list оставался лёгким и быстрым.
 */
function compactRustMap(rm) {
  if (!rm) return rm;
  return {
    available: Boolean(rm.available),
    mapId: rm.mapId || null,
    thumbnailUrl: rm.thumbnailUrl || null,
    imageIconUrl: rm.imageIconUrl || null,
    imageUrl: rm.imageUrl || null,
    rawImageUrl: rm.rawImageUrl || null,
    url: rm.url || null,
    oceanMargin: rm.oceanMargin || RUSTMAPS_OCEAN_MARGIN,
    size: rm.size ?? null,
    seed: rm.seed ?? null,
    stats: rm.stats || null,
  };
}

function clearRustMapsCache() {
  mapCache.clear();
}

module.exports = { lookupRustMap, compactRustMap, clearRustMapsCache, RUSTMAPS_OCEAN_MARGIN };
