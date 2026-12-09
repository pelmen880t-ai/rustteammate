import React, { useMemo, useState } from 'react';
import {
  Flame,
  Recycle,
  Bomb,
  Plus,
  Minus,
  RotateCcw,
  Timer,
  Zap,
  Trees,
  Sparkles,
  Search,
} from 'lucide-react';
import {
  EXPLOSIVES,
  RAID_CATEGORIES,
  RAID_TARGETS,
  findOptimalComboForTarget,
  calcExplosiveResources,
  RECYCLER_ZONES,
  RECYCLABLE_ITEMS,
  RESOURCE_LABELS,
  calcRecycleQueue,
  FURNACE_TYPES,
  SMELT_ORES,
  calcSmelting,
} from '../data/calculatorsData';
import { api, formatNum, formatSeconds } from '../lib/api';

export default function CalculatorsTab({ notify }) {
  const [subTab, setSubTab] = useState('raid'); // 'raid' | 'recycler' | 'furnace'

  return (
    <div className="space-y-4">
      {/* Переключатель трёх калькуляторов */}
      <div className="p-1.5 rounded-2xl bg-card border border-line grid grid-cols-3 gap-1.5">
        {[
          { id: 'raid', label: 'Калькулятор рейдов', short: 'Рейды', icon: Bomb },
          { id: 'recycler', label: 'Переработчик', short: 'Переработчик', icon: Recycle },
          { id: 'furnace', label: 'Калькулятор печей', short: 'Печи', icon: Flame },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition ${
                active
                  ? 'bg-accent text-accent-fg shadow'
                  : 'text-muted hover:text-ink hover:bg-elevated/60'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{t.label}</span>
              <span className="sm:hidden">{t.short}</span>
            </button>
          );
        })}
      </div>

      {subTab === 'raid' && <RaidCalculatorSection />}
      {subTab === 'recycler' && <RecyclerSection notify={notify} />}
      {subTab === 'furnace' && <FurnaceSection notify={notify} />}
    </div>
  );
}

/* ============================================================================
   1. КАЛЬКУЛЯТОР РЕЙДОВ
   ============================================================================ */
function RaidCalculatorSection() {
  const [cat, setCat] = useState('all');
  // По умолчанию пример: 1 каменная стена + 2 гаражные двери
  const [targets, setTargets] = useState({ door_garage: 2, door_metal: 1 });
  const [mode, setMode] = useState('optimal'); // 'optimal' | 'rocket' | 'c4' | 'expammo' | 'satchel' | 'beancan' | 'hvrocket' | 'manual'
  const [manualCounts, setManualCounts] = useState({
    rocket: 4,
    c4: 2,
    expammo: 64,
    satchel: 0,
    beancan: 0,
    hvrocket: 0,
  });

  const filteredCatalog = useMemo(
    () => RAID_TARGETS.filter((t) => cat === 'all' || t.category === cat),
    [cat]
  );

  const selectedList = useMemo(
    () =>
      Object.entries(targets)
        .filter(([, q]) => q > 0)
        .map(([id, qty]) => ({ def: RAID_TARGETS.find((t) => t.id === id), qty }))
        .filter((x) => x.def),
    [targets]
  );

  const totalHp = useMemo(
    () => selectedList.reduce((acc, x) => acc + x.def.hp * x.qty, 0),
    [selectedList]
  );

  // Расчёт оптимального комбо и каждого моно-способа для выбранного списка целей
  const raidPlans = useMemo(() => {
    const optimal = { rocket: 0, c4: 0, expammo: 0, satchel: 0, beancan: 0, hvrocket: 0 };
    const mono = Object.fromEntries(EXPLOSIVES.map((e) => [e.id, 0]));

    for (const { def, qty } of selectedList) {
      const combo = findOptimalComboForTarget(def);
      for (const k of Object.keys(optimal)) {
        optimal[k] += (combo[k] || 0) * qty;
      }
      for (const exp of EXPLOSIVES) {
        const perOne = Math.ceil(def.hp / def.dmg[exp.id]);
        mono[exp.id] += perOne * qty;
      }
    }

    return { optimal, mono };
  }, [selectedList]);

  const activeCounts = useMemo(() => {
    if (mode === 'manual') return manualCounts;
    if (mode === 'optimal') return raidPlans.optimal;
    return { [mode]: raidPlans.mono[mode] || 0 };
  }, [mode, manualCounts, raidPlans]);

  const resources = useMemo(() => calcExplosiveResources(activeCounts), [activeCounts]);

  const addTarget = (id, delta) => {
    setTargets((prev) => {
      const next = Math.max(0, (prev[id] || 0) + delta);
      const copy = { ...prev };
      if (next === 0) delete copy[id];
      else copy[id] = next;
      return copy;
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Выбор целей рейда */}
      <div className="xl:col-span-7 p-4 rounded-2xl bg-card border border-line space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">Цели рейда</h3>
            <p className="text-xs text-muted">
              Выберите стены, двери, турели и шкафы — калькулятор сложит взрывчатку
            </p>
          </div>
          {selectedList.length > 0 && (
            <button
              type="button"
              onClick={() => setTargets({})}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-elevated border border-line text-muted hover:text-ink"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Очистить ({selectedList.reduce((s, x) => s + x.qty, 0)})
            </button>
          )}
        </div>

        {/* Категории построек */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {RAID_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition shrink-0 ${
                cat === c.id
                  ? 'bg-accent text-accent-fg border-accent'
                  : 'bg-elevated/60 text-muted hover:text-ink border-line'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>

        {/* Сетка объектов */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[460px] overflow-y-auto pr-1">
          {filteredCatalog.map((t) => {
            const qty = targets[t.id] || 0;
            return (
              <div
                key={t.id}
                className={`p-3 rounded-xl border transition flex items-center justify-between gap-2 ${
                  qty > 0 ? 'bg-accent/10 border-accent' : 'bg-elevated/50 border-line'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ink truncate">{t.name}</div>
                  <div className="text-[11px] text-muted font-mono">{t.hp} HP</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {qty > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => addTarget(t.id, -1)}
                        className="w-7 h-7 rounded-lg bg-card border border-line flex items-center justify-center hover:border-accent"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-6 text-center text-xs font-mono font-bold text-accent">
                        {qty}
                      </span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => addTarget(t.id, 1)}
                    className="w-7 h-7 rounded-lg bg-accent text-accent-fg flex items-center justify-center hover:bg-accent-strong"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Результаты расчёта и выбор способа */}
      <div className="xl:col-span-5 space-y-4">
        <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Способ рейда</h3>
            <span className="text-xs font-mono text-muted">Суммарно: {formatNum(totalHp)} HP</span>
          </div>

          {/* Выбор метода: Оптимальный комбо / Моно / Ручной */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('optimal')}
              className={`col-span-2 p-2.5 rounded-xl border text-left transition flex items-center justify-between ${
                mode === 'optimal'
                  ? 'bg-accent/15 border-accent ring-1 ring-accent'
                  : 'bg-elevated/60 border-line hover:border-accent/50'
              }`}
            >
              <div>
                <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                  Оптимальный комбо (минимум серы)
                </div>
                <div className="text-[11px] text-muted mt-0.5">
                  Без перерасхода урона (добивание разрывными / HV)
                </div>
              </div>
              <span className="text-xs font-mono font-extrabold text-accent">
                {formatNum(calcExplosiveResources(raidPlans.optimal).sulfur)} серы
              </span>
            </button>

            {EXPLOSIVES.map((exp) => {
              const count = raidPlans.mono[exp.id] || 0;
              const sulfur = count * exp.sulfur;
              const active = mode === exp.id;
              return (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => setMode(exp.id)}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    active
                      ? 'bg-accent/15 border-accent ring-1 ring-accent'
                      : 'bg-elevated/60 border-line hover:border-accent/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-ink truncate">{exp.short}</span>
                    <span className="text-xs font-mono font-bold text-accent">{formatNum(count)}×</span>
                  </div>
                  <div className="text-[10px] font-mono text-muted mt-0.5">
                    {formatNum(sulfur)} серы
                  </div>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`col-span-2 p-2 rounded-xl border text-xs font-semibold transition ${
                mode === 'manual'
                  ? 'bg-accent text-accent-fg border-accent'
                  : 'bg-elevated/60 text-muted hover:text-ink border-line'
              }`}
            >
              Ручной набор взрывчатки (свой микс)
            </button>
          </div>

          {/* Ручной конструктор */}
          {mode === 'manual' && (
            <div className="p-3 rounded-xl bg-elevated/60 border border-line grid grid-cols-2 gap-2">
              {EXPLOSIVES.map((exp) => (
                <label key={exp.id} className="text-xs space-y-1">
                  <span className="text-muted block truncate">{exp.short}</span>
                  <input
                    type="number"
                    min="0"
                    value={manualCounts[exp.id] || 0}
                    onChange={(e) =>
                      setManualCounts((prev) => ({
                        ...prev,
                        [exp.id]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-card border border-line text-ink"
                  />
                </label>
              ))}
            </div>
          )}

          {/* Состав выбранного набора взрывчатки */}
          <div className="p-3 rounded-xl bg-elevated/70 border border-line space-y-1.5">
            <div className="text-xs font-bold text-ink">Требуемая взрывчатка:</div>
            <div className="flex flex-wrap gap-1.5">
              {EXPLOSIVES.filter((e) => (activeCounts[e.id] || 0) > 0).length === 0 ? (
                <span className="text-xs text-muted">Добавьте хотя бы одну цель слева</span>
              ) : (
                EXPLOSIVES.filter((e) => (activeCounts[e.id] || 0) > 0).map((e) => (
                  <span
                    key={e.id}
                    className="px-2.5 py-1 rounded-lg bg-accent text-accent-fg text-xs font-bold"
                  >
                    {formatNum(activeCounts[e.id])}× {e.name}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Итоговая сводка ресурсов для крафта */}
        <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
          <h3 className="text-sm font-bold text-ink">Итоговая сводка по ресурсам</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {[
              ['Сера', resources.sulfur, true],
              ['Уголь', resources.charcoal, false],
              ['Порох', resources.gunpowder, false],
              ['Взрывчатка', resources.explosives, false],
              ['Фрагм. металла', resources.metal, false],
              ['ТНК (Топливо)', resources.lgf, false],
              ['Ткань', resources.cloth, false],
              ['Металл. трубы', resources.pipes, false],
              ['Техномусор', resources.techparts, false],
              ['Верёвки', resources.rope, false],
            ]
              .filter(([, val, always]) => always || val > 0)
              .map(([label, val, highlight]) => (
                <div
                  key={label}
                  className={`p-2.5 rounded-xl border ${
                    highlight ? 'bg-accent/15 border-accent' : 'bg-elevated/60 border-line'
                  }`}
                >
                  <div className="text-[11px] text-muted">{label}</div>
                  <div className="text-sm font-mono font-extrabold text-ink mt-0.5">
                    {formatNum(val)}
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   2. МОДУЛЬ ПЕРЕРАБОТЧИКА (RECYCLER)
   ============================================================================ */
function RecyclerSection({ notify }) {
  const [zoneId, setZoneId] = useState('radtown');
  const [deepRecycle, setDeepRecycle] = useState(true);
  const [search, setSearch] = useState('');
  const [queue, setQueue] = useState({
    riflebody: 3,
    techparts: 5,
    gears: 8,
    sewingkit: 10,
    metalpipe: 6,
  });

  const result = useMemo(
    () => calcRecycleQueue(queue, zoneId, deepRecycle),
    [queue, zoneId, deepRecycle]
  );

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return RECYCLABLE_ITEMS.filter((i) => !q || i.name.toLowerCase().includes(q) || i.cat.toLowerCase().includes(q));
  }, [search]);

  const setQty = (id, qty) => {
    setQueue((prev) => {
      const v = Math.max(0, Math.floor(Number(qty) || 0));
      const copy = { ...prev };
      if (v === 0) delete copy[id];
      else copy[id] = v;
      return copy;
    });
  };

  const startRecycleTimer = async () => {
    if (result.durationSec <= 0) return;
    try {
      await api('/timers', {
        method: 'POST',
        body: {
          name: `Переработчик (${result.zone.name})`,
          seconds: result.durationSec,
        },
      });
      notify?.('Таймер переработки запущен', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Каталог компонентов для переработки */}
      <div className="xl:col-span-7 p-4 rounded-2xl bg-card border border-line space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">Компоненты и предметы</h3>
            <p className="text-xs text-muted">{result.zone.desc}</p>
          </div>
          {Object.keys(queue).length > 0 && (
            <button
              type="button"
              onClick={() => setQueue({})}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-elevated border border-line text-muted hover:text-ink"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Сбросить
            </button>
          )}
        </div>

        {/* Режим зоны переработчика */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {RECYCLER_ZONES.map((z) => (
            <button
              key={z.id}
              type="button"
              onClick={() => setZoneId(z.id)}
              className={`p-2.5 rounded-xl border text-left transition ${
                zoneId === z.id
                  ? 'bg-accent/15 border-accent ring-1 ring-accent'
                  : 'bg-elevated/60 border-line hover:border-accent/50'
              }`}
            >
              <div className="text-xs font-bold text-ink">{z.name}</div>
              <div className="text-[10px] text-muted">{z.secPerItem} сек / цикл</div>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск компонента (корпус, шестерёнки, камера, брезент)..."
              className="w-full pl-9 pr-3 py-1.5 rounded-xl text-xs bg-elevated border border-line text-ink"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={deepRecycle}
              onChange={(e) => setDeepRecycle(e.target.checked)}
              className="accent-[rgb(var(--c-accent))]"
            />
            Допереработать промежуточные (верёвки/техномусор)
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[430px] overflow-y-auto pr-1">
          {visibleItems.map((item) => {
            const qty = queue[item.id] || 0;
            const yieldText = Object.entries(item.yield)
              .map(([k, v]) => `${Math.round(v * result.zone.mult)} ${RESOURCE_LABELS[k]?.name.split(' ')[0] || k}`)
              .join(', ');
            return (
              <div
                key={item.id}
                className={`p-2.5 rounded-xl border transition flex items-center justify-between gap-2 ${
                  qty > 0 ? 'bg-accent/10 border-accent' : 'bg-elevated/50 border-line'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ink truncate">{item.name}</div>
                  <div className="text-[10px] text-muted truncate">1 шт. → {yieldText}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setQty(item.id, qty - 1)}
                    className="w-6 h-6 rounded bg-card border border-line flex items-center justify-center text-xs"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    min="0"
                    value={qty}
                    onChange={(e) => setQty(item.id, e.target.value)}
                    className="w-12 px-1 py-0.5 rounded text-center text-xs font-mono bg-card border border-line text-ink"
                  />
                  <button
                    type="button"
                    onClick={() => setQty(item.id, qty + 1)}
                    className="w-6 h-6 rounded bg-accent text-accent-fg flex items-center justify-center text-xs font-bold"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    onClick={() => setQty(item.id, qty + 5)}
                    className="px-1.5 h-6 rounded bg-elevated border border-line text-[10px] font-mono hover:border-accent"
                  >
                    +5
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Выход переработчика */}
      <div className="xl:col-span-5 space-y-4">
        <div className="p-4 rounded-2xl bg-card border border-line space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Выход ресурсов</h3>
            <span className="text-xs font-mono text-muted">
              Время: ~{formatSeconds(result.durationSec)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {Object.entries(result.totals)
              .filter(([k, val]) => val > 0 || ['scrap', 'hqm', 'metal', 'cloth'].includes(k))
              .map(([key, val]) => (
                <div
                  key={key}
                  className={`p-3 rounded-xl border ${
                    key === 'scrap' && val > 0
                      ? 'bg-accent/15 border-accent'
                      : 'bg-elevated/60 border-line'
                  }`}
                >
                  <div className="text-xs text-muted">{RESOURCE_LABELS[key]?.name || key}</div>
                  <div className="text-lg font-mono font-extrabold text-ink mt-0.5">
                    {formatNum(val)}
                  </div>
                </div>
              ))}
          </div>

          {result.durationSec > 0 && (
            <button
              type="button"
              onClick={startRecycleTimer}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg inline-flex items-center justify-center gap-2 transition shadow"
            >
              <Timer className="w-4 h-4" />
              Запустить таймер переработки ({formatSeconds(result.durationSec)})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   3. КАЛЬКУЛЯТОР ПЕЧЕЙ (FURNACES)
   ============================================================================ */
function FurnaceSection({ notify }) {
  const [furnaceTypeId, setFurnaceTypeId] = useState('small');
  const [furnaceCount, setFurnaceCount] = useState(3);
  const [amounts, setAmounts] = useState({
    metal: 3600,
    sulfur: 0,
    hqm: 0,
    crude: 900,
  });

  const smelt = useMemo(
    () => calcSmelting({ furnaceTypeId, furnaceCount, amounts }),
    [furnaceTypeId, furnaceCount, amounts]
  );

  const selectFurnace = (id) => {
    setFurnaceTypeId(id);
    if (id === 'refinery' && !amounts.crude) {
      setAmounts((prev) => ({ ...prev, crude: 900 }));
    }
  };

  const startSmeltTimer = async () => {
    if (!smelt.durationSec) return;
    try {
      await api('/timers', {
        method: 'POST',
        body: {
          name: `${smelt.furnace.name} ×${smelt.furnaceCount}`,
          seconds: smelt.durationSec,
          announce: true,
        },
      });
      notify?.(`Таймер плавки запущен на ${formatSeconds(smelt.durationSec)}`, 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Параметры печей и руды */}
      <div className="xl:col-span-7 p-4 rounded-2xl bg-card border border-line space-y-4">
        <div>
          <h3 className="text-sm font-bold text-ink">Тип и количество печей</h3>
          <p className="text-xs text-muted">
            Расчёт времени переплавки, оптимальной раскладки по слотам и расхода топлива
          </p>
        </div>

        {/* Тип печи */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {FURNACE_TYPES.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => selectFurnace(f.id)}
              className={`p-3 rounded-xl border text-left transition ${
                furnaceTypeId === f.id
                  ? 'bg-accent/15 border-accent ring-1 ring-accent'
                  : 'bg-elevated/60 border-line hover:border-accent/50'
              }`}
            >
              <div className="text-xs font-bold text-ink">{f.name}</div>
              <div className="text-[11px] text-muted mt-0.5">{f.desc}</div>
            </button>
          ))}
        </div>

        {/* Ползунок количества печей */}
        <div className="p-3.5 rounded-xl bg-elevated/60 border border-line space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink">Количество печей одновременно:</span>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 6, 10, 15].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setFurnaceCount(n)}
                  className={`px-2 py-0.5 rounded text-xs font-mono border ${
                    Number(furnaceCount) === n
                      ? 'bg-accent text-accent-fg border-accent font-bold'
                      : 'bg-card text-muted border-line hover:text-ink'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min="1"
              max="24"
              value={furnaceCount}
              onChange={(e) => setFurnaceCount(Number(e.target.value))}
              className="flex-1 accent-[rgb(var(--c-accent))]"
            />
            <input
              type="number"
              min="1"
              max="50"
              value={furnaceCount}
              onChange={(e) => setFurnaceCount(Math.max(1, Number(e.target.value) || 1))}
              className="w-16 px-2 py-1 rounded-lg text-center text-xs font-mono font-bold bg-card border border-line text-ink"
            />
          </div>
        </div>

        {/* Ввод количества руды / нефти */}
        <div className="space-y-2.5">
          <div className="text-xs font-bold text-ink">Количество сырья для переплавки:</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {smelt.furnace.supportedOres.map((oreId) => {
              const ore = SMELT_ORES[oreId];
              return (
                <div key={oreId} className="p-3 rounded-xl bg-elevated/60 border border-line space-y-2">
                  <div className="text-xs font-bold text-ink">{ore.name}</div>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={amounts[oreId] || 0}
                    onChange={(e) =>
                      setAmounts((prev) => ({
                        ...prev,
                        [oreId]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg text-sm font-mono font-bold bg-card border border-line text-ink"
                  />
                  <div className="flex flex-wrap gap-1">
                    {[0, 1000, 3000, 6000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmounts((prev) => ({ ...prev, [oreId]: preset }))}
                        className="px-2 py-0.5 rounded bg-card border border-line text-[10px] font-mono text-muted hover:text-ink hover:border-accent"
                      >
                        {preset === 0 ? '0' : `${preset / 1000}k`}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Результаты расчёта плавки */}
      <div className="xl:col-span-5 space-y-4">
        <div className="p-4 rounded-2xl bg-card border border-line space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Итоги переплавки</h3>
            <span className="px-2.5 py-1 rounded-full text-xs font-mono font-bold bg-accent/15 text-accent border border-accent/30">
              {smelt.furnaceCount}× {smelt.furnace.name}
            </span>
          </div>

          {/* Главные метрики: время и топливо/энергия */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-accent/15 border border-accent">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <Timer className="w-3.5 h-3.5 text-accent" /> Время плавки
              </div>
              <div className="text-lg font-mono font-extrabold text-ink mt-1">
                {formatSeconds(smelt.durationSec)}
              </div>
            </div>

            {smelt.furnace.usesWood ? (
              <div className="p-3 rounded-xl bg-elevated/70 border border-line">
                <div className="text-[11px] text-muted flex items-center gap-1">
                  <Trees className="w-3.5 h-3.5 text-emerald-400" /> Нужно дерева
                </div>
                <div className="text-lg font-mono font-extrabold text-ink mt-1">
                  {formatNum(smelt.woodTotal)}
                </div>
                <div className="text-[10px] text-muted">
                  По {formatNum(smelt.woodPerFurnace)} в каждую печь
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-elevated/70 border border-line">
                <div className="text-[11px] text-muted flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-amber-400" /> Энергопотребление
                </div>
                <div className="text-lg font-mono font-extrabold text-ink mt-1">
                  {smelt.powerTotalRw} rW
                </div>
                <div className="text-[10px] text-muted">По 3 rW на каждую электропечь</div>
              </div>
            )}
          </div>

          {/* Раскладка по слотам в КАЖДУЮ печь */}
          <div className="p-3 rounded-xl bg-elevated/60 border border-line space-y-2">
            <div className="text-xs font-bold text-ink">
              Оптимальная загрузка в 1 печь ({smelt.slotsPerFurnace.length} из {smelt.furnace.oreSlots} слотов):
            </div>
            {smelt.slotsPerFurnace.length === 0 ? (
              <p className="text-xs text-muted">Укажите количество руды слева</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {smelt.slotsPerFurnace.map((slot, idx) => (
                  <div
                    key={idx}
                    className="p-2 rounded-lg bg-card border border-line text-xs flex flex-col"
                  >
                    <span className="text-[10px] text-muted truncate">
                      Слот #{idx + 1}: {slot.oreName}
                    </span>
                    <span className="font-mono font-bold text-accent mt-0.5">
                      {formatNum(slot.qty)} шт.
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Выход готовой продукции и угля */}
          <div className="space-y-1.5">
            <div className="text-xs font-bold text-ink">Выход после переплавки:</div>
            <div className="grid grid-cols-2 gap-2">
              {smelt.outputs.map((o) => (
                <div key={o.id} className="p-2.5 rounded-xl bg-elevated/60 border border-line">
                  <div className="text-[11px] text-muted">{o.name}</div>
                  <div className="text-sm font-mono font-bold text-ink mt-0.5">
                    {formatNum(o.qty)}
                  </div>
                </div>
              ))}
              {smelt.charcoalTotal > 0 && (
                <div className="p-2.5 rounded-xl bg-elevated/60 border border-line">
                  <div className="text-[11px] text-muted">Попутный уголь</div>
                  <div className="text-sm font-mono font-bold text-ink mt-0.5">
                    ~{formatNum(smelt.charcoalTotal)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {smelt.durationSec > 0 && (
            <button
              type="button"
              onClick={startSmeltTimer}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg inline-flex items-center justify-center gap-2 transition shadow"
            >
              <Timer className="w-4 h-4" />
              Запустить таймер плавки ({formatSeconds(smelt.durationSec)})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
