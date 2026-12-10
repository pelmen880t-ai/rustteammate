'use strict';
/**
 * Централизованное логирование ошибок и событий сервера + приём ошибок фронтенда (клиента).
 * Хранит кольцевой буфер в памяти и дописывает критические ошибки в backend/data/errors.log.
 */
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const MAX_ENTRIES = 300;

class Logger extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.logFile = path.join(this.dataDir, 'errors.log');
    this.entries = [];
  }

  _record(level, scope, message, details = null) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time: Date.now(),
      iso: new Date().toISOString(),
      level, // 'info' | 'warn' | 'error' | 'client'
      scope,
      message: String(message || ''),
      details: details ? sanitizeDetails(details) : null,
    };

    this.entries.unshift(entry);
    if (this.entries.length > MAX_ENTRIES) this.entries.length = MAX_ENTRIES;

    const prefix = `[${entry.iso}] [${level.toUpperCase()}] [${scope}]`;
    if (level === 'error' || level === 'client') {
      console.error(prefix, entry.message, entry.details ? JSON.stringify(entry.details) : '');
      this._appendFile(entry);
    } else if (level === 'warn') {
      console.warn(prefix, entry.message);
      this._appendFile(entry);
    } else {
      console.log(prefix, entry.message);
    }

    this.emit('entry', entry);
    return entry;
  }

  _appendFile(entry) {
    try {
      const line = JSON.stringify(entry) + '\n';
      // Ротация при превышении 2 МБ
      if (fs.existsSync(this.logFile) && fs.statSync(this.logFile).size > 2 * 1024 * 1024) {
        fs.renameSync(this.logFile, this.logFile + '.old');
      }
      fs.appendFileSync(this.logFile, line, 'utf8');
    } catch (_) {}
  }

  info(scope, msg, details) {
    return this._record('info', scope, msg, details);
  }

  warn(scope, msg, details) {
    return this._record('warn', scope, msg, details);
  }

  error(scope, msg, errOrDetails) {
    const details =
      errOrDetails instanceof Error
        ? { stack: errOrDetails.stack, code: errOrDetails.code }
        : errOrDetails;
    return this._record('error', scope, msg, details);
  }

  clientError(payload = {}) {
    return this._record('client', payload.source || 'browser', payload.message || 'Client JS Error', {
      url: payload.url,
      line: payload.line,
      col: payload.col,
      stack: payload.stack,
      componentStack: payload.componentStack,
      ua: payload.ua,
    });
  }

  list({ limit = 100, level } = {}) {
    let list = this.entries;
    if (level) list = list.filter((e) => e.level === level);
    return list.slice(0, Math.min(MAX_ENTRIES, Number(limit) || 100));
  }

  clear() {
    this.entries = [];
    try {
      if (fs.existsSync(this.logFile)) fs.unlinkSync(this.logFile);
    } catch (_) {}
  }
}

function sanitizeDetails(d) {
  try {
    const str = JSON.stringify(d);
    if (str.length > 4000) return { truncated: str.slice(0, 4000) + '...' };
    return JSON.parse(str);
  } catch {
    return { text: String(d).slice(0, 1000) };
  }
}

module.exports = { Logger };
