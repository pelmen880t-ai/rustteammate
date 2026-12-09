'use strict';
/**
 * Автоматическая проверка доступности TCP-порта перед запуском HTTP/WebSocket сервера.
 * Проверяет как IPv4 (127.0.0.1 / 0.0.0.0), так и wildcard (::), чтобы избежать EADDRINUSE
 * на Windows dual-stack сокетах, и при занятости подбирает ближайший свободный порт.
 */
const net = require('net');
const fs = require('fs');
const path = require('path');

function probeHostPort(port, host) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.unref();
    tester.once('error', (err) => {
      // EAFNOSUPPORT значит IPv6 отключён в ОС — это не занятость порта
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL') {
        return resolve({ free: true });
      }
      resolve({ free: false, code: err.code, message: err.message });
    });
    tester.once('listening', () => {
      tester.close(() => resolve({ free: true }));
    });
    try {
      if (host) tester.listen(port, host);
      else tester.listen(port);
    } catch (err) {
      resolve({ free: false, code: err.code, message: err.message });
    }
  });
}

async function isPortAvailable(port) {
  const p = Number(port);
  if (!Number.isInteger(p) || p <= 0 || p > 65535) {
    return { free: false, code: 'EINVAL', message: `Некорректный порт: ${port}` };
  }
  // Проверяем wildcard (так же, как слушает http.Server.listen(port)) и явно 127.0.0.1
  const wild = await probeHostPort(p, undefined);
  if (!wild.free) return wild;
  const v4 = await probeHostPort(p, '127.0.0.1');
  if (!v4.free) return v4;
  return { free: true };
}

/**
 * Находит доступный порт, начиная с preferredPort.
 * @param {number} preferredPort желаемый порт (по умолчанию 3001)
 * @param {object} opts { maxAttempts, strict, dataDir, logger }
 */
async function resolveAvailablePort(
  preferredPort = 3001,
  { maxAttempts = 15, strict = false, dataDir = null, logger = null } = {}
) {
  const base = Number(preferredPort) || 3001;
  const firstCheck = await isPortAvailable(base);

  if (firstCheck.free) {
    writeActivePortFile(dataDir, base);
    return { port: base, preferredPort: base, changed: false };
  }

  const reason = `${firstCheck.code || 'BUSY'}: ${firstCheck.message || 'порт занят'}`;
  if (strict) {
    throw new Error(`Порт ${base} занят (${reason}), а STRICT_PORT=true запрещает автосмену порта.`);
  }

  if (logger) {
    logger.warn('port-check', `Порт ${base} занят (${reason}). Ищу свободный порт...`);
  }

  for (let offset = 1; offset <= maxAttempts; offset++) {
    const candidate = base + offset;
    if (candidate > 65535) break;
    const res = await isPortAvailable(candidate);
    if (res.free) {
      writeActivePortFile(dataDir, candidate);
      if (logger) {
        logger.warn(
          'port-check',
          `Выбран свободный порт ${candidate} вместо занятого ${base}. Откройте http://localhost:${candidate}`
        );
      }
      return { port: candidate, preferredPort: base, changed: true, reason };
    }
  }

  throw new Error(`Не удалось найти свободный порт в диапазоне ${base}..${base + maxAttempts}`);
}

function writeActivePortFile(dataDir, port) {
  if (!dataDir) return;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'active-port.txt'), String(port), 'utf8');
  } catch (_) {}
}

module.exports = { isPortAvailable, resolveAvailablePort };
