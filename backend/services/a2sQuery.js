'use strict';
/**
 * Бесплатный прямой опрос игровых серверов Rust по стандартному протоколу Valve UDP A2S_RULES (0x56).
 * Позволяет без сторонних платных сервисов получить напрямую от сервера Rust реальные параметры карты:
 *   - world.seed (сид карты)
 *   - world.size (размер карты в метрах)
 *   - headerimage, url, level_url, description, fps
 * Поддерживает как однопакетные (0xFFFFFFFF), так и фрагментированные Source-ответы (0xFFFFFFFE).
 */
const dgram = require('dgram');

const A2S_RULES_INIT = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x56, 0xff, 0xff, 0xff, 0xff]);
const RULES_CACHE_TTL_MS = 10 * 60_000; // сид и размер не меняются до вайпа
const NEGATIVE_CACHE_TTL_MS = 45_000;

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
 * Выполняет UDP A2S_RULES запрос к ip:queryPort.
 * @returns {Promise<{seed:number|null, size:number|null, levelUrl:string|null, headerImage:string|null, serverUrl:string|null, raw:object}|null>}
 */
function queryServerRules(ip, queryPort, { timeoutMs = 1800 } = {}) {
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
    let totalSplit = 0;
    const chunks = new Map();

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch (_) {}

      rulesCache.set(cacheKey, {
        expiresAt: Date.now() + (result ? RULES_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS),
        data: result,
      });
      if (rulesCache.size > 600) {
        const t = Date.now();
        for (const [k, v] of rulesCache) {
          if (v.expiresAt <= t) rulesCache.delete(k);
        }
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    socket.on('error', () => finish(null));

    socket.on('message', (msg) => {
      try {
        if (!msg || msg.length < 5) return;
        const header = msg.readInt32LE(0);

        // Однопакетный ответ (0xFFFFFFFF)
        if (header === -1) {
          const type = msg[4];
          // S2C_CHALLENGE (0x41) — отправляем 4 байта challenge обратно
          if (type === 0x41 && msg.length >= 9) {
            const req = Buffer.concat([
              Buffer.from([0xff, 0xff, 0xff, 0xff, 0x56]),
              msg.subarray(5, 9),
            ]);
            socket.send(req, port, host);
            return;
          }
          // S2A_RULES (0x45)
          if (type === 0x45) {
            const rules = decodeRulesPayload(msg);
            return finish(extractRustWorldRules(rules));
          }
          return;
        }

        // Многопакетный Source-ответ (0xFFFFFFFE)
        if (header === -2 && msg.length >= 12) {
          const reqId = msg.readInt32LE(4);
          // Если включено bzip2-сжатие (старший бит) — пропускаем, без сторонних нативных либ
          if ((reqId & 0x80000000) !== 0) return finish(null);
          const total = msg[8];
          const index = msg[9];
          if (total <= 0 || total > 32 || index >= total) return;
          totalSplit = total;
          // В Source Engine (AppID >= 240, включая Rust 252490) байты 10..12 — splitSize (uint16LE)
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

  return {
    seed,
    size,
    levelUrl: cleanUrl(rules['level_url'] || rules['server.levelurl']),
    headerImage: cleanUrl(rules['headerimage'] || rules['server.headerimage']),
    serverUrl: cleanUrl(rules['url'] || rules['server.url']),
  };
}

/** Ограниченный параллельный опрос A2S_RULES для пачки серверов */
async function enrichServersWithA2s(servers, { concurrency = 12, maxCount = 28, timeoutMs = 1300 } = {}) {
  const targets = servers.slice(0, maxCount);
  let idx = 0;

  const worker = async () => {
    while (idx < targets.length) {
      const current = targets[idx++];
      if (!current || !current.ip || !current.portQuery) continue;
      if (current.mapSize && current.seed !== null) continue;
      const rules = await queryServerRules(current.ip, current.portQuery, { timeoutMs });
      if (rules) {
        if (rules.size) current.mapSize = rules.size;
        if (rules.seed !== null) current.seed = rules.seed;
        if (rules.headerImage && !current.headerImage) current.headerImage = rules.headerImage;
        if (rules.serverUrl && !current.serverUrl) current.serverUrl = rules.serverUrl;
        if (rules.levelUrl) current.levelUrl = rules.levelUrl;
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

module.exports = { queryServerRules, enrichServersWithA2s, decodeRulesPayload };
