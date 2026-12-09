import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Timer,
  Plus,
  Trash2,
  Play,
  Settings2,
  MessageSquare,
  Save,
  X,
  ArrowLeftRight,
} from 'lucide-react';
import { api, formatDuration } from '../lib/api';

export default function ChatTimersTab({ state, settings, notify }) {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(Date.now());
  const chatEndRef = useRef(null);

  // Ручной таймер
  const [customName, setCustomName] = useState('');
  const [customMinutes, setCustomMinutes] = useState('15');
  const [announceChat, setAnnounceChat] = useState(true);

  // Редактор пресетов команд
  const [editingPresets, setEditingPresets] = useState(false);
  const [presetDraft, setPresetDraft] = useState([]);

  const prefix = settings?.chat?.prefix || '!';

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.chat?.length]);

  const sendMessage = async (textToSend) => {
    const text = (textToSend ?? message).trim();
    if (!text) return;
    setSending(true);
    try {
      await api('/chat', { method: 'POST', body: { message: text } });
      if (textToSend === undefined) setMessage('');
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setSending(false);
    }
  };

  const startPresetTimer = async (preset) => {
    try {
      await api('/timers', {
        method: 'POST',
        body: { presetId: preset.id, announce: announceChat },
      });
      notify?.(`Таймер «${preset.name}» запущен`, 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const startCustomTimer = async (e) => {
    e.preventDefault();
    const mins = parseFloat(String(customMinutes).replace(',', '.'));
    if (!mins || mins <= 0) return notify?.('Укажите длительность в минутах', 'error');
    try {
      await api('/timers', {
        method: 'POST',
        body: {
          name: customName.trim() || 'Таймер',
          minutes: mins,
          announce: announceChat,
        },
      });
      setCustomName('');
      notify?.('Таймер запущен', 'ok');
    } catch (err) {
      notify?.(err.message, 'error');
    }
  };

  const cancelTimer = async (id) => {
    await api(`/timers/${id}`, { method: 'DELETE' }).catch(() => {});
  };

  const openPresetEditor = () => {
    setPresetDraft((state.presets || []).map((p) => ({ ...p })));
    setEditingPresets(true);
  };

  const savePresets = async () => {
    try {
      await api('/presets', { method: 'PUT', body: presetDraft });
      setEditingPresets(false);
      notify?.('Пресеты команд сохранены', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Левая часть: Командный чат (Team Chat) */}
      <div className="lg:col-span-7 rounded-2xl bg-card border border-line flex flex-col h-[72vh] min-h-[460px]">
        <div className="p-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2 bg-panel/50">
          <div>
            <h2 className="text-sm font-bold text-ink flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-accent" />
              Командный чат (Rust+ ⇄ Discord)
            </h2>
            <p className="text-[11px] text-muted">
              Парсер команд: <code className="text-accent">{prefix}oil</code>,{' '}
              <code className="text-accent">{prefix}lab</code>,{' '}
              <code className="text-accent">{prefix}timer печка 10</code>,{' '}
              <code className="text-accent">{prefix}events</code>
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {state.discordStatus && (
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1 ${
                  state.discordStatus.botStatus === 'ready' ||
                  (state.discordStatus.enabled && state.discordStatus.webhookConfigured)
                    ? 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40'
                    : 'bg-elevated text-muted border-line'
                }`}
                title="Статус двустороннего моста Rust ⇄ Discord"
              >
                <ArrowLeftRight className="w-3 h-3" />
                Discord:{' '}
                {state.discordStatus.botStatus === 'ready'
                  ? `Бот (${state.discordStatus.channelName || 'Online'})`
                  : state.discordStatus.enabled && state.discordStatus.webhookConfigured
                  ? 'Webhook'
                  : 'Откл'}
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-elevated text-muted border border-line">
              {(state.chat || []).length} сообщ.
            </span>
          </div>
        </div>

        {/* Сообщения */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {(state.chat || []).length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-muted text-xs px-4">
              <MessageSquare className="w-8 h-8 opacity-30 mb-2" />
              <p>Сообщений пока нет. Напишите в чат или нажмите быструю команду ниже.</p>
            </div>
          ) : (
            state.chat.map((m) => {
              const isCmd = String(m.message || '').trim().startsWith(prefix);
              const isDiscord = m.source === 'discord';
              const isApp = m.source === 'app';
              const isCompanion =
                m.source === 'companion' ||
                String(m.message || '').startsWith('⏱') ||
                String(m.message || '').startsWith('⏰') ||
                String(m.message || '').startsWith('[Компаньон]');
              return (
                <div
                  key={m.id}
                  className={`p-2.5 rounded-xl border text-xs ${
                    isDiscord
                      ? 'bg-indigo-500/10 border-indigo-400/40'
                      : isCompanion
                      ? 'bg-accent/10 border-accent/40'
                      : isCmd
                      ? 'bg-elevated/90 border-accent/30'
                      : 'bg-elevated/50 border-line'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase tracking-wider shrink-0 ${
                          isDiscord
                            ? 'bg-indigo-600 text-white'
                            : isCompanion
                            ? 'bg-accent text-accent-fg'
                            : isApp
                            ? 'bg-emerald-600 text-white'
                            : 'bg-card text-muted border border-line'
                        }`}
                      >
                        {isDiscord ? 'Discord' : isCompanion ? 'Бот' : isApp ? 'Web' : 'Rust+'}
                      </span>
                      <span
                        className="font-bold truncate"
                        style={{
                          color: isDiscord
                            ? '#a5b4fc'
                            : isCompanion
                            ? 'rgb(var(--c-accent-strong))'
                            : m.color || undefined,
                        }}
                      >
                        {m.name}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-muted shrink-0">
                      {new Date(m.time).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-ink mt-1 break-words leading-relaxed">{m.message}</p>
                </div>
              );
            })
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Быстрые кнопки команд */}
        <div className="px-3 pt-2 pb-1 border-t border-line flex items-center gap-1.5 overflow-x-auto">
          {(state.presets || [])
            .filter((p) => p.enabled)
            .slice(0, 6)
            .map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => sendMessage(`${prefix}${p.command}`)}
                className="px-2 py-1 rounded-lg text-[11px] font-mono bg-elevated hover:bg-accent hover:text-accent-fg border border-line transition shrink-0"
                title={`${p.name} (${p.minutes} мин)`}
              >
                {prefix}{p.command}
              </button>
            ))}
          {['timers', 'events', 'pop', 'help'].map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => sendMessage(`${prefix}${cmd}`)}
              className="px-2 py-1 rounded-lg text-[11px] font-mono bg-card hover:bg-elevated text-muted hover:text-ink border border-line transition shrink-0"
            >
              {prefix}{cmd}
            </button>
          ))}
        </div>

        {/* Поле ввода */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="p-3 flex items-center gap-2"
        >
          <input
            type="text"
            maxLength={128}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={`Сообщение в чат отряда или команда (${prefix}oil)...`}
            className="flex-1 px-3 py-2 rounded-xl text-sm bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={sending || !message.trim()}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-accent hover:bg-accent-strong text-accent-fg disabled:opacity-50 transition inline-flex items-center gap-1.5"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Отправить</span>
          </button>
        </form>
      </div>

      {/* Правая часть: Активные таймеры и пресеты */}
      <div className="lg:col-span-5 space-y-4">
        {/* Активные таймеры */}
        <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-ink flex items-center gap-2">
              <Timer className="w-4 h-4 text-accent" />
              Активные таймеры ({(state.timers || []).length})
            </h2>
            <label className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={announceChat}
                onChange={(e) => setAnnounceChat(e.target.checked)}
                className="accent-[rgb(var(--c-accent))]"
              />
              Писать в чат
            </label>
          </div>

          {(state.timers || []).length === 0 ? (
            <p className="text-xs text-muted py-4 text-center border border-dashed border-line rounded-xl">
              Нет запущенных таймеров — запустите пресет или отправьте <code>{prefix}oil</code> в чат
            </p>
          ) : (
            <div className="space-y-2.5">
              {state.timers.map((t) => {
                const left = Math.max(0, t.endsAt - now);
                const pct = Math.min(100, Math.max(0, ((t.durationMs - left) / t.durationMs) * 100));
                return (
                  <div key={t.id} className="p-3 rounded-xl bg-elevated/70 border border-line space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-ink truncate">{t.name}</div>
                        <div className="text-[10px] text-muted">
                          Запустил: {t.createdBy} ({t.source === 'chat' ? 'из чата' : 'из UI'})
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-base font-mono font-extrabold text-accent">
                          {formatDuration(left)}
                        </span>
                        <button
                          type="button"
                          onClick={() => cancelTimer(t.id)}
                          className="p-1.5 rounded-lg bg-card hover:bg-red-500/20 text-muted hover:text-red-400 border border-line"
                          title="Отменить таймер"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-card overflow-hidden">
                      <div
                        className="h-full bg-accent transition-all duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Форма произвольного таймера */}
          <form onSubmit={startCustomTimer} className="pt-2 border-t border-line flex flex-wrap gap-2">
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Название (напр. Крейт РТ)"
              className="flex-1 min-w-[130px] px-3 py-1.5 rounded-xl text-xs bg-elevated border border-line text-ink"
            />
            <input
              type="number"
              step="0.5"
              min="0.1"
              max="1440"
              value={customMinutes}
              onChange={(e) => setCustomMinutes(e.target.value)}
              className="w-20 px-2.5 py-1.5 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
              title="Минуты"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent-strong text-accent-fg inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Старт (мин)
            </button>
          </form>
        </div>

        {/* Пресеты таймеров и настройка команд */}
        <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Пресеты команд чата</h3>
            {!editingPresets ? (
              <button
                type="button"
                onClick={openPresetEditor}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-elevated hover:border-accent border border-line"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Настроить
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={savePresets}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-accent text-accent-fg"
                >
                  <Save className="w-3.5 h-3.5" />
                  Сохранить
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPresets(false)}
                  className="p-1 rounded-lg bg-elevated border border-line"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {!editingPresets ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(state.presets || []).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!p.enabled}
                  onClick={() => startPresetTimer(p)}
                  className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                    p.enabled
                      ? 'bg-elevated/60 hover:bg-elevated border-line hover:border-accent'
                      : 'opacity-45 bg-card border-line cursor-not-allowed'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink truncate">{p.name}</div>
                    <div className="text-[11px] font-mono text-accent">
                      {prefix}{p.command} • {p.minutes} мин
                    </div>
                  </div>
                  <Play className="w-3.5 h-3.5 text-accent shrink-0" />
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {presetDraft.map((p, idx) => (
                <div
                  key={idx}
                  className="p-2 rounded-xl bg-elevated/70 border border-line flex flex-wrap items-center gap-1.5"
                >
                  <input
                    type="checkbox"
                    checked={p.enabled !== false}
                    onChange={(e) => {
                      const copy = [...presetDraft];
                      copy[idx] = { ...p, enabled: e.target.checked };
                      setPresetDraft(copy);
                    }}
                    className="accent-[rgb(var(--c-accent))]"
                  />
                  <input
                    type="text"
                    value={p.command}
                    onChange={(e) => {
                      const copy = [...presetDraft];
                      copy[idx] = { ...p, command: e.target.value };
                      setPresetDraft(copy);
                    }}
                    placeholder="команда"
                    className="w-20 px-2 py-1 rounded bg-card border border-line text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={p.name}
                    onChange={(e) => {
                      const copy = [...presetDraft];
                      copy[idx] = { ...p, name: e.target.value };
                      setPresetDraft(copy);
                    }}
                    placeholder="Описание таймера"
                    className="flex-1 min-w-[110px] px-2 py-1 rounded bg-card border border-line text-xs"
                  />
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={p.minutes}
                    onChange={(e) => {
                      const copy = [...presetDraft];
                      copy[idx] = { ...p, minutes: Number(e.target.value) };
                      setPresetDraft(copy);
                    }}
                    className="w-16 px-2 py-1 rounded bg-card border border-line text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setPresetDraft(presetDraft.filter((_, i) => i !== idx))}
                    className="p-1 text-muted hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setPresetDraft([
                    ...presetDraft,
                    { id: `custom_${Date.now()}`, command: 'raid', name: 'Новый таймер', minutes: 15, enabled: true },
                  ])
                }
                className="w-full py-1.5 rounded-xl border border-dashed border-line text-xs text-muted hover:text-ink hover:border-accent"
              >
                + Добавить команду-пресет
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
