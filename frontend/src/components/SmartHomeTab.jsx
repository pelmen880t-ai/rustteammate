import React, { useEffect, useMemo, useState } from 'react';
import {
  Power,
  ShieldAlert,
  BellRing,
  Send,
  Plus,
  Trash2,
  RefreshCw,
  Box,
  Volume2,
  VolumeX,
  Zap,
  CheckCircle2,
} from 'lucide-react';
import {
  api,
  formatNum,
  getCurrentPushSubscription,
  subscribeWebPush,
  unsubscribeWebPush,
} from '../lib/api';

export default function SmartHomeTab({ state, settings, notify, onNavigateSettings }) {
  const devices = state.devices || [];
  const [busyId, setBusyId] = useState(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  // Форма добавления устройства
  const [showAdd, setShowAdd] = useState(false);
  const [entityId, setEntityId] = useState('');
  const [devName, setDevName] = useState('');
  const [devType, setDevType] = useState('switch');
  const [devGroup, setDevGroup] = useState('База');

  useEffect(() => {
    getCurrentPushSubscription()
      .then((sub) => setPushSubscribed(!!sub))
      .catch(() => {});
  }, []);

  const groups = useMemo(() => {
    const map = new Map();
    for (const d of devices) {
      const g = d.group || 'Основные';
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(d);
    }
    return [...map.entries()];
  }, [devices]);

  const toggleSwitch = async (dev) => {
    setBusyId(dev.entityId);
    try {
      await api(`/devices/${dev.entityId}/switch`, {
        method: 'POST',
        body: { value: !dev.value },
      });
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const switchGroup = async (group, value) => {
    try {
      const r = await api('/devices/group/switch', {
        method: 'POST',
        body: { group, value },
      });
      notify?.(`${value ? 'Включено' : 'Выключено'} устройств: ${r.count}`, 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const toggleAlarmMute = async (dev) => {
    try {
      await api(`/devices/${dev.entityId}`, {
        method: 'PATCH',
        body: { muted: !dev.muted },
      });
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const refreshDevice = async (id) => {
    setBusyId(id);
    try {
      await api(`/devices/${id}/refresh`, { method: 'POST' });
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const removeDevice = async (id) => {
    await api(`/devices/${id}`, { method: 'DELETE' }).catch((e) => notify?.(e.message, 'error'));
  };

  const addDevice = async (e) => {
    e.preventDefault();
    try {
      await api('/devices', {
        method: 'POST',
        body: {
          entityId: Number(entityId),
          name: devName.trim() || `Устройство #${entityId}`,
          type: devType,
          group: devGroup.trim() || 'База',
        },
      });
      setEntityId('');
      setDevName('');
      setShowAdd(false);
      notify?.('Умное устройство добавлено', 'ok');
    } catch (err) {
      notify?.(err.message, 'error');
    }
  };

  const handlePushToggle = async () => {
    setPushBusy(true);
    try {
      if (pushSubscribed) {
        await unsubscribeWebPush();
        setPushSubscribed(false);
        notify?.('Push-уведомления на этом устройстве отключены', 'ok');
      } else {
        await subscribeWebPush();
        setPushSubscribed(true);
        notify?.('Web Push подключён! Вы получите мгновенный сигнал при рейде', 'ok');
      }
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setPushBusy(false);
    }
  };

  const triggerTestRaid = async () => {
    try {
      const res = await api('/alarm/test', { method: 'POST' });
      const tg = res?.delivery?.telegram;
      if (tg && !tg.ok && !tg.skipped && tg.error) {
        notify?.(`Сирена запущена, но Telegram вернул ошибку: ${tg.error}`, 'error');
      } else if (tg && tg.skipped && tg.reason) {
        notify?.(`Сирена запущена (${tg.reason})`, 'warn');
      } else if (tg && tg.ok) {
        notify?.('Тест рейд-тревоги запущен и доставлен в Telegram!', 'ok');
      } else {
        notify?.('Тест рейд-тревоги запущен', 'ok');
      }
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const tgConfigured = settings?.telegram?.enabled && (settings?.telegram?.botTokenSet || settings?.telegram?.botToken);

  return (
    <div className="space-y-4">
      {/* Верхний блок: статус защиты базы и оповещений о рейде */}
      <div className="p-4 rounded-2xl bg-card border border-line grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-5 flex items-start gap-3">
          <div className="p-3 rounded-2xl bg-accent/15 text-accent border border-accent/30 shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-ink">Система оповещения о рейдах</h2>
            <p className="text-xs text-muted mt-0.5">
              Smart Alarms мгновенно включают звуковую сирену, отправляют Web Push на телефон и дублируют тревогу в Telegram-бота.
            </p>
          </div>
        </div>

        <div className="lg:col-span-7 flex flex-wrap items-center justify-start lg:justify-end gap-2">
          {/* Кнопка Web Push */}
          <button
            type="button"
            disabled={pushBusy}
            onClick={handlePushToggle}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition ${
              pushSubscribed
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                : 'bg-elevated hover:border-accent text-ink border-line'
            }`}
          >
            <BellRing className="w-4 h-4" />
            {pushSubscribed ? 'Web Push активен' : 'Подключить Push'}
          </button>

          {/* Статус Telegram */}
          <button
            type="button"
            onClick={onNavigateSettings}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition ${
              tgConfigured
                ? 'bg-sky-500/15 text-sky-400 border-sky-500/40'
                : 'bg-elevated hover:border-accent text-muted hover:text-ink border-line'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            {tgConfigured ? 'Telegram подключён' : 'Настроить Telegram'}
          </button>

          {/* Тест сирены / рейд-алерта */}
          <button
            type="button"
            onClick={triggerTestRaid}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-500 text-white shadow transition"
          >
            <ShieldAlert className="w-4 h-4" />
            Тест рейд-тревоги
          </button>

          {/* Добавить устройство */}
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-accent hover:bg-accent-strong text-accent-fg transition"
          >
            <Plus className="w-4 h-4" />
            Устройство
          </button>
        </div>
      </div>

      {/* Форма добавления нового Smart Switch / Smart Alarm / Storage Monitor */}
      {showAdd && (
        <form
          onSubmit={addDevice}
          className="p-4 rounded-2xl bg-card border border-accent/50 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <label className="block text-[11px] font-medium text-muted mb-1">Entity ID (из Rust+)</label>
            <input
              type="number"
              required
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
              placeholder="Напр. 14829104"
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-elevated border border-line text-ink"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted mb-1">Название</label>
            <input
              type="text"
              value={devName}
              onChange={(e) => setDevName(e.target.value)}
              placeholder="Турели крыша / Свет"
              className="w-full px-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted mb-1">Тип устройства</label>
            <select
              value={devType}
              onChange={(e) => setDevType(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink"
            >
              <option value="switch">Smart Switch (Переключатель)</option>
              <option value="alarm">Smart Alarm (Сигнализация)</option>
              <option value="storage">Storage Monitor (Монитор ящика/шкафа)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted mb-1">Группа</label>
            <input
              type="text"
              value={devGroup}
              onChange={(e) => setDevGroup(e.target.value)}
              placeholder="База / Оборона / Печи"
              className="w-full px-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 py-2 px-3 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg"
            >
              Добавить
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="py-2 px-3 rounded-xl text-xs bg-elevated border border-line text-muted hover:text-ink"
            >
              Отмена
            </button>
          </div>
        </form>
      )}

      {/* Умные устройства по группам */}
      {groups.length === 0 ? (
        <div className="p-8 rounded-2xl bg-card border border-line text-center text-muted text-sm">
          Устройства ещё не добавлены. Нажмите «+ Устройство» или выполните сопряжение в игре с включённым FCM.
        </div>
      ) : (
        groups.map(([groupName, list]) => {
          const hasSwitches = list.some((d) => d.type === 'switch');
          return (
            <div key={groupName} className="p-4 rounded-2xl bg-card border border-line space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                  <Zap className="w-4 h-4 text-accent" />
                  {groupName}
                  <span className="text-xs font-normal text-muted">({list.length})</span>
                </h3>
                {hasSwitches && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => switchGroup(groupName, true)}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/30 transition"
                    >
                      Вкл все
                    </button>
                    <button
                      type="button"
                      onClick={() => switchGroup(groupName, false)}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-elevated hover:bg-red-500/20 text-muted hover:text-red-300 border border-line transition"
                    >
                      Выкл все
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {list.map((dev) => {
                  const isBusy = busyId === dev.entityId;
                  if (dev.type === 'switch') {
                    return (
                      <div
                        key={dev.entityId}
                        className={`p-3.5 rounded-2xl border transition flex items-center justify-between gap-3 ${
                          dev.value
                            ? 'bg-accent/10 border-accent/50'
                            : 'bg-elevated/50 border-line'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                dev.value ? 'bg-emerald-400 shadow shadow-emerald-400' : 'bg-neutral-500'
                              }`}
                            />
                            <span className="text-sm font-bold text-ink truncate">{dev.name}</span>
                          </div>
                          <div className="text-[11px] font-mono text-muted mt-0.5">
                            ID #{dev.entityId} • {dev.value ? 'ПИТАНИЕ ВКЛ' : 'ОТКЛЮЧЕНО'}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => toggleSwitch(dev)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition shadow-sm ${
                              dev.value
                                ? 'bg-accent text-accent-fg hover:bg-accent-strong'
                                : 'bg-card text-ink border border-line hover:border-accent'
                            }`}
                          >
                            <Power className="w-4 h-4" />
                            {dev.value ? 'ВКЛ' : 'ВЫКЛ'}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDevice(dev.entityId)}
                            className="p-2 rounded-xl text-muted hover:text-red-400"
                            title="Удалить"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  if (dev.type === 'alarm') {
                    return (
                      <div
                        key={dev.entityId}
                        className={`p-3.5 rounded-2xl border transition flex items-center justify-between gap-3 ${
                          dev.value
                            ? 'bg-red-600/20 border-red-500 animate-pulse'
                            : 'bg-elevated/50 border-line'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <ShieldAlert
                              className={`w-4 h-4 shrink-0 ${
                                dev.value ? 'text-red-500' : 'text-accent'
                              }`}
                            />
                            <span className="text-sm font-bold text-ink truncate">{dev.name}</span>
                          </div>
                          <div className="text-[11px] text-muted mt-0.5">
                            ID #{dev.entityId} •{' '}
                            {dev.value
                              ? '🚨 ТРЕВОГА СЕЙЧАС!'
                              : dev.lastTriggered
                              ? `Сработка: ${new Date(dev.lastTriggered).toLocaleTimeString('ru-RU')}`
                              : 'На охране'}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleAlarmMute(dev)}
                            className={`p-2 rounded-xl border text-xs ${
                              dev.muted
                                ? 'bg-amber-500/15 text-amber-400 border-amber-500/40'
                                : 'bg-card text-muted hover:text-ink border-line'
                            }`}
                            title={dev.muted ? 'Уведомления заглушены' : 'Заглушить датчик'}
                          >
                            {dev.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDevice(dev.entityId)}
                            className="p-2 rounded-xl text-muted hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  // Storage Monitor (шкаф / ящик)
                  const items = dev.payload?.items || [];
                  return (
                    <div
                      key={dev.entityId}
                      className="p-3.5 rounded-2xl bg-elevated/50 border border-line space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Box className="w-4 h-4 text-accent shrink-0" />
                            <span className="text-sm font-bold text-ink truncate">{dev.name}</span>
                          </div>
                          <div className="text-[11px] text-muted">
                            ID #{dev.entityId}{' '}
                            {dev.payload?.hasProtection && (
                              <span className="text-emerald-400 inline-flex items-center gap-0.5 ml-1">
                                <CheckCircle2 className="w-3 h-3" /> Защита базы ОК
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => refreshDevice(dev.entityId)}
                            className="p-1.5 rounded-lg bg-card border border-line text-muted hover:text-ink"
                            title="Обновить содержимое"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDevice(dev.entityId)}
                            className="p-1.5 rounded-lg text-muted hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {items.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {items.map((it, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-lg bg-card border border-line text-[11px] text-ink"
                            >
                              {it.name}: <b className="text-accent">{formatNum(it.quantity)}</b>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
