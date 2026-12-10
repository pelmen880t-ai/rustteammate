'use strict';
/**
 * Бесплатный прямой опрос игровых серверов Rust по стандартному протоколу Valve UDP A2S_RULES (0x56).
 * Извлекает:
 *   - world.seed и world.size
 *   - level_url (и достаёт из него 32-символьный RustMaps mapId кастомной карты,
 *     а также реальный процедурный seed/size для серверов вроде Magic Rust, скрывающих seed в A2S)
 *   - headerimage, url
 *
 * Включает автоповтор UDP-пакета при потере первого пакета (для стабильности с US/AU/EU серверами).
 */
const dgram = require('dgram');

const A2S_RULES_INIT = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x56, 0xff, 0xff, 0xff, 0xff]);
const RULES_CACHE_TTL_MS = 10 * 60_000;
const NEGATIVE_CACHE_TTL_MS = 30_000;

const rulesCache = new Map(); // "ip:queryPort" -> { expiresAt, data }

function parseNullTerminatedPairs(buf, offset, expectedCount) {
  const rules = {};
  let pos = offset;
  let read = 0;

  while (pos < buf.length && (expectedCount == null || read < expectedCount)) {
    const keyEnd = buf.indexOf(0x00, pos);
    if (keyEnd === -1) break;
    const key = buf.toString('utf8', pos, keyEnd);
    pos = keyEnd + 1;

    const valEnd = buf.indexOf(0x00, pos);
    if (valEnd === -1) break;
    const val = buf.toString('utf8', pos, valEnd);
    pos = valEnd + 1;

    if (key) rules[key] = val;
    read++;
  }
  return rules;
}

function decodeRulesPayload(payload) {
  if (!payload || payload.length < 7) return null;
  let offset = 0;
  if (payload.readInt32LE(0) === -1) offset = 4;
  if (payload[offset] !== 0x45) return null; // 'E' = S2A_RULES
  const count = payload.readUInt16LE(offset + 1);
  return parseNullTerminatedPairs(payload, offset + 3, count);
}

/**
 * Извлекает из level_url:
 *  1) customMapId — 32-символьный hex ID карты на RustMaps (для кастомных/модовых карт и карт с Merged Outpost:
 *     maps.rustmaps.com/<ver>/<32hex>/..., wb4250_<32hex>.map, Rustopia_4750_<32hex>_...map и т.д.),
 *     исключая префиксы 64-символьных SHA256 хешей CDN Facepunch.
 *  2) urlSize и urlSeed — реальные размер и сид из имени файла вида proceduralv2x.4500.365550509.291.map
 *     (используется проектами вроде Magic Rust, которые в A2S отдают фиктивный seed 1112022/1337).
 */
function parseLevelUrlHints(levelUrl) {
  if (!levelUrl || typeof levelUrl !== 'string') {
    return { customMapId: null, urlSize: null, urlSeed: null };
  }

  let decoded = levelUrl;
  try {
    decoded = decodeURIComponent(levelUrl);
  } catch (_) {}

  // Собираем 64-символьные SHA256 хеши в URL (например files.facepunch.com/rust/maps/<sha256>/..._<sha256_prefix32>.map),
  // чтобы не перепутать первые 32 символа SHA256 с ID карты на RustMaps
  const sha256Prefixes = new Set();
  const shaMatches = decoded.match(/[0-9a-f]{64}/gi) || [];
  for (const h64 of shaMatches) {
    sha256Prefixes.add(h64.slice(0, 32).toLowerCase());
  }

  let customMapId = null;

  // Приоритет 1: прямая ссылка на CDN RustMaps (maps.rustmaps.com/<saveVer>/<mapId>/... или content.rustmaps.com/maps/<saveVer>/<mapId>/...)
  const rmCdnMatch = decoded.match(/rustmaps\.com\/(?:maps\/)?\d+\/([0-9a-f]{32})(?:\/|$)/i);
  if (rmCdnMatch) {
    customMapId = rmCdnMatch[1].toLowerCase();
  } else {
    // Приоритет 2: самостоятельный 32-символьный hex GUID в пути или имени .map файла (не часть 64-hex SHA256)
    const regex32 = /(?:^|[^0-9a-f])([0-9a-f]{32})(?=$|[^0-9a-f])/gi;
    let m;
    while ((m = regex32.exec(decoded)) !== null) {
      const candidate = m[1].toLowerCase();
      if (!sha256Prefixes.has(candidate)) {
        customMapId = candidate;
        break;
      }
    }
  }

  // Извлечение реального размера и 32-битного сида из имени .map файла:
  // Примеры:
  //   proceduralv2x.4500.365550509.291.map -> size=4500, seed=365550509
  //   proceduralmod.4000.985155642.291.map -> size=4000, seed=985155642
  //   RedditMaps_4000_1842084939_11-30-2026.map -> size=4000, seed=1842084939
  let urlSize = null;
  let urlSeed = null;

  const procMatch = decoded.match(
    /(?:procedural[a-z0-9_-]*|maps?)[._-](\d{4})[._-](\d{1,10})(?:[._-]\d{2,4})?[._-]/i
  ) || decoded.match(/(?:procedural[a-z0-9_-]*)[._-](\d{4})[._-](\d{1,10})\.\d{2,4}\.map/i);

  if (procMatch) {
    const sz = Number(procMatch[1]);
    const sd = Number(procMatch[2]);
    // Валидный размер карты Rust (1000..6500) и валидный 32-битный unsigned seed (<= 4294967295, не миллисекундный timestamp)
    if (sz >= 1000 && sz <= 6500 && Number.isInteger(sd) && sd > 0 && sd <= 4294967295) {
      urlSize = sz;
      urlSeed = sd;
    }
  }

  return { customMapId, urlSize, urlSeed };
}

/**
 * Выполняет UDP A2S_RULES запрос к ip:queryPort с автоповтором при потере пакета.
 */
function queryServerRules(ip, queryPort, { timeoutMs = 2000 } = {}) {
  const host = String(ip || '').trim();
  const port = Number(queryPort);
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return Promise.resolve(null);
  }

  const cacheKey = `${host}:${port}`;
  const now = Date.now();
  const cached = rulesCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return Promise.resolve(cached.data);
  }

  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    let gotAnyPacket = false;
    let totalSplit = 0;
    const chunks = new Map();

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      try {
        socket.close();
      } catch (_) {}

      rulesCache.set(cacheKey, {
        expiresAt: Date.now() + (result ? RULES_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS),
        data: result,
      });
      if (rulesCache.size > 800) {
        const t = Date.now();
        for (const [k, v] of rulesCache) {
          if (v.expiresAt <= t) rulesCache.delete(k);
        }
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    // Повторная отправка init-пакета через 750 мс, если первый UDP-пакет потерялся в сети
    const retryTimer = setTimeout(() => {
      if (!settled && !gotAnyPacket) {
        try {
          socket.send(A2S_RULES_INIT, port, host);
        } catch (_) {}
      }
    }, Math.min(800, Math.floor(timeoutMs * 0.45)));

    socket.on('error', () => finish(null));

    socket.on('message', (msg) => {
      gotAnyPacket = true;
      try {
        if (!msg || msg.length < 5) return;
        const header = msg.readInt32LE(0);

        if (header === -1) {
          const type = msg[4];
          if (type === 0x41 && msg.length >= 9) {
            const req = Buffer.concat([
              Buffer.from([0xff, 0xff, 0xff, 0xff, 0x56]),
              msg.subarray(5, 9),
            ]);
            socket.send(req, port, host);
            return;
          }
          if (type === 0x45) {
            const rules = decodeRulesPayload(msg);
            return finish(extractRustWorldRules(rules));
          }
          return;
        }

        if (header === -2 && msg.length >= 12) {
          const reqId = msg.readInt32LE(4);
          if ((reqId & 0x80000000) !== 0) return finish(null);
          const total = msg[8];
          const index = msg[9];
          if (total <= 0 || total > 32 || index >= total) return;
          totalSplit = total;
          chunks.set(index, msg.subarray(12));

          if (chunks.size === totalSplit) {
            const ordered = [];
            for (let i = 0; i < totalSplit; i++) {
              if (!chunks.has(i)) return;
              ordered.push(chunks.get(i));
            }
            const full = Buffer.concat(ordered);
            const rules = decodeRulesPayload(full);
            return finish(extractRustWorldRules(rules));
          }
        }
      } catch (_) {
        finish(null);
      }
    });

    try {
      socket.send(A2S_RULES_INIT, port, host);
    } catch (_) {
      finish(null);
    }
  });
}

function extractRustWorldRules(rules) {
  if (!rules || typeof rules !== 'object') return null;
  const rawSeed = rules['world.seed'] ?? rules['server.seed'];
  const rawSize = rules['world.size'] ?? rules['server.worldsize'];

  const seedNum = rawSeed !== undefined && rawSeed !== '' ? Number(rawSeed) : null;
  const sizeNum = rawSize !== undefined && rawSize !== '' ? Number(rawSize) : null;

  const seed = Number.isFinite(seedNum) ? seedNum : null;
  const size = Number.isFinite(sizeNum) && sizeNum > 0 ? sizeNum : null;

  const cleanUrl = (u) => {
    if (typeof u !== 'string' || !u.trim()) return null;
    try {
      const parsed = new URL(u.trim());
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? u.trim() : null;
    } catch {
      return null;
    }
  };

  const levelUrl = cleanUrl(rules['level_url'] || rules['server.levelurl']);
  const hints = parseLevelUrlHints(levelUrl);

  return {
    seed,
    size,
    levelUrl,
    customMapId: hints.customMapId,
    urlSize: hints.urlSize,
    urlSeed: hints.urlSeed,
    headerImage: cleanUrl(rules['headerimage'] || rules['server.headerimage']),
    serverUrl: cleanUrl(rules['url'] || rules['server.url']),
  };
}

/** Ограниченный параллельный опрос A2S_RULES для пачки серверов */
async function enrichServersWithA2s(servers, { concurrency = 12, maxCount = 28, timeoutMs = 1700 } = {}) {
  const targets = servers.slice(0, maxCount);
  let idx = 0;

  const worker = async () => {
    while (idx < targets.length) {
      const current = targets[idx++];
      if (!current || !current.ip || !current.portQuery) continue;
      if (current.mapSize && current.seed !== null && current.a2sQueried) continue;
      const rules = await queryServerRules(current.ip, current.portQuery, { timeoutMs });
      current.a2sQueried = true;
      if (rules) {
        if (rules.size) current.mapSize = rules.size;
        else if (rules.urlSize) current.mapSize = rules.urlSize;

        if (rules.urlSeed !== null && (rules.seed === null || rules.seed === 1337 || rules.seed === 1112022)) {
          current.seed = rules.urlSeed;
        } else if (rules.seed !== null) {
          current.seed = rules.seed;
        }

        if (rules.headerImage && !current.headerImage) current.headerImage = rules.headerImage;
        if (rules.serverUrl && !current.serverUrl) current.serverUrl = rules.serverUrl;
        if (rules.levelUrl) current.levelUrl = rules.levelUrl;
        if (rules.customMapId) current.customMapId = rules.customMapId;
        if (rules.urlSize) current.urlSize = rules.urlSize;
        if (rules.urlSeed !== null) current.urlSeed = rules.urlSeed;

        current.rustMaps = {
          ...current.rustMaps,
          size: current.mapSize,
          seed: current.seed,
        };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));
  return servers;
}

module.exports = {
  queryServerRules,
  enrichServersWithA2s,
  decodeRulesPayload,
  parseLevelUrlHints,
};
