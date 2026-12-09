'use strict';
/**
 * Менеджер таймеров + парсер команд командного чата.
 *
 * Поддерживаемые команды (префикс настраивается, по умолчанию "!"):
 *   !<пресет>                 — запуск таймера пресета (например !oil, !lab, !crate)
 *   !timer <название> <мин>   — произвольный таймер (минуты, можно 1.5 или 10m / 90s / 1h)
 *   !timers                   — список активных таймеров
 *   !cancel <название|#id>    — отмена таймера
 *   !events                   — активные события карты
 *   !pop                      — онлайн сервера
 *   !time                     — игровое время
 *   !help                     — справка
 */
const { EventEmitter } = require('events');
const crypto = require('crypto');

function parseDuration(str) {
  if (str == null) return null;
  const s = String(str).trim().toLowerCase().replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?)(h|ч|m|м|min|мин|s|с|sec|сек)?$/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  const unit = m[2] || 'm';
  if (['h', 'ч'].includes(unit)) return v * 3600_000;
  if (['s', 'с', 'sec', 'сек'].includes(unit)) return v * 1000;
  return v * 60_000;
}

function fmtLeft(ms) {
  if (ms <= 0) return '0:00';
  const t = Math.round(ms / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

class TimerManager extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.handles = new Map();
    // Восстановление активных таймеров после рестарта
    const timers = this.store.get('timers') || [];
    const alive = timers.filter((t) => t.endsAt > Date.now() - 60_000);
    this.store.set('timers', alive);
    alive.forEach((t) => this._schedule(t));
  }

  list() {
    return (this.store.get('timers') || []).slice().sort((a, b) => a.endsAt - b.endsAt);
  }

  create({ name, durationMs, createdBy = 'UI', source = 'ui', presetId = null }) {
    if (!durationMs || durationMs <= 0 || durationMs > 7 * 24 * 3600_000) throw new Error('Некорректная длительность');
    const timer = {
      id: crypto.randomBytes(3).toString('hex'),
      name: String(name || 'Таймер').slice(0, 64),
      durationMs,
      startedAt: Date.now(),
      endsAt: Date.now() + durationMs,
      createdBy,
      source,
      presetId,
    };
    this.store.update('timers', (arr) => [...(arr || []), timer]);
    this._schedule(timer);
    this.emit('created', timer);
    this.emit('changed', this.list());
    return timer;
  }

  cancel(idOrName) {
    const q = String(idOrName || '').replace(/^#/, '').toLowerCase();
    const timer = this.list().find((t) => t.id === q || t.name.toLowerCase() === q) ||
      this.list().find((t) => t.name.toLowerCase().includes(q));
    if (!timer) return null;
    clearTimeout(this.handles.get(timer.id));
    this.handles.delete(timer.id);
    this.store.update('timers', (arr) => arr.filter((t) => t.id !== timer.id));
    this.emit('cancelled', timer);
    this.emit('changed', this.list());
    return timer;
  }

  _schedule(timer) {
    const left = Math.max(0, timer.endsAt - Date.now());
    // setTimeout ограничен ~24.8 днями — для наших длительностей достаточно
    const h = setTimeout(() => this._fire(timer.id), left);
    this.handles.set(timer.id, h);
  }

  _fire(id) {
    const timer = this.list().find((t) => t.id === id);
    this.handles.delete(id);
    if (!timer) return;
    this.store.update('timers', (arr) => arr.filter((t) => t.id !== id));
    this.emit('finished', timer);
    this.emit('changed', this.list());
  }
}

class ChatCommandParser {
  /**
   * @param {object} ctx { store, timers, getState, reply(text) }
   */
  constructor(ctx) {
    this.ctx = ctx;
  }

  get prefix() {
    return this.ctx.store.get('settings').chat.prefix || '!';
  }

  /** @returns {{handled:boolean, reply?:string, timer?:object}} */
  handle(msg) {
    const text = String(msg.message || '').trim();
    const prefix = this.prefix;
    if (!text.startsWith(prefix)) return { handled: false };
    const [rawCmd, ...args] = text.slice(prefix.length).trim().split(/\s+/);
    const cmd = (rawCmd || '').toLowerCase();
    if (!cmd) return { handled: false };
    const author = msg.name || 'player';
    const { timers, store, getState } = this.ctx;

    if (cmd === 'timer' || cmd === 't' || cmd === 'таймер') {
      // !timer <название...> <минуты>  или  !timer <минуты> <название...>
      if (args.length < 1) return { handled: true, reply: `Использование: ${prefix}timer <название> <минуты>` };
      let dur = parseDuration(args[args.length - 1]);
      let name = args.slice(0, -1).join(' ');
      if (dur == null) {
        dur = parseDuration(args[0]);
        name = args.slice(1).join(' ');
      }
      if (dur == null) return { handled: true, reply: `Не понял длительность. Пример: ${prefix}timer печка 10` };
      const t = timers.create({ name: name || 'Таймер', durationMs: dur, createdBy: author, source: 'chat' });
      return { handled: true, timer: t, reply: `⏱ Таймер "${t.name}" запущен на ${fmtLeft(dur)} (${author})` };
    }

    if (cmd === 'timers' || cmd === 'таймеры') {
      const list = timers.list();
      if (!list.length) return { handled: true, reply: 'Активных таймеров нет' };
      return { handled: true, reply: list.map((t) => `${t.name}: ${fmtLeft(t.endsAt - Date.now())}`).join(' | ') };
    }

    if (cmd === 'cancel' || cmd === 'stop' || cmd === 'отмена') {
      const t = timers.cancel(args.join(' '));
      return { handled: true, reply: t ? `✖ Таймер "${t.name}" отменён` : 'Таймер не найден' };
    }

    if (cmd === 'pop' || cmd === 'online') {
      const info = getState().info;
      if (!info) return { handled: true, reply: 'Нет данных о сервере' };
      return { handled: true, reply: `Онлайн: ${info.players}/${info.maxPlayers}${info.queuedPlayers ? ` (+${info.queuedPlayers} в очереди)` : ''}` };
    }

    if (cmd === 'time' || cmd === 'время') {
      const time = getState().time;
      if (!time) return { handled: true, reply: 'Нет данных о времени' };
      return { handled: true, reply: `Игровое время: ${formatGameTime(time.time)}` };
    }

    if (cmd === 'events' || cmd === 'события') {
      const ev = getState().activeEvents || [];
      if (!ev.length) return { handled: true, reply: 'Активных событий нет' };
      return { handled: true, reply: ev.map((e) => `${e.label}${e.grid ? ' ' + e.grid : ''}`).join(' | ') };
    }

    if (cmd === 'help' || cmd === 'помощь') {
      const presets = (store.get('presets') || []).filter((p) => p.enabled).map((p) => prefix + p.command).join(' ');
      return { handled: true, reply: `Команды: ${prefix}timer <имя> <мин>, ${prefix}timers, ${prefix}cancel <имя>, ${prefix}pop, ${prefix}time, ${prefix}events. Пресеты: ${presets}` };
    }

    const preset = (store.get('presets') || []).find((p) => p.enabled && p.command.toLowerCase() === cmd);
    if (preset) {
      const t = timers.create({ name: preset.name, durationMs: preset.minutes * 60_000, createdBy: author, source: 'chat', presetId: preset.id });
      return { handled: true, timer: t, reply: `⏱ ${preset.name}: таймер ${fmtLeft(t.durationMs)} запущен (${author})` };
    }

    return { handled: false };
  }
}

function formatGameTime(t) {
  if (typeof t !== 'number') return '—';
  const h = Math.floor(t);
  const m = Math.floor((t - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

module.exports = { TimerManager, ChatCommandParser, parseDuration, fmtLeft, formatGameTime };
