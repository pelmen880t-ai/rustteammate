import React, { useMemo, useState } from 'react';
import { Search, Store, Navigation, ArrowUpDown, MapPin, PackageCheck } from 'lucide-react';
import { formatNum } from '../lib/api';

const CATEGORIES = [
  { id: 'all', name: 'Все товары' },
  { id: 'resource', name: 'Ресурсы' },
  { id: 'weapon', name: 'Оружие' },
  { id: 'ammo', name: 'Патроны' },
  { id: 'explosive', name: 'Взрывчатка' },
  { id: 'component', name: 'Компоненты' },
  { id: 'armor', name: 'Броня' },
  { id: 'medical', name: 'Медицина' },
];

export default function VendingTab({ state, onLocateVendor }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [sortBy, setSortBy] = useState('price'); // 'price' | 'distance' | 'stock'
  const [refPoint, setRefPoint] = useState('me'); // 'me' | 'center' | steamId

  const members = state.team?.members || [];
  const mapSize = state.info?.mapSize || state.map?.mapSize || 3500;

  const anchor = useMemo(() => {
    if (refPoint === 'center') return { x: mapSize / 2, y: mapSize / 2, label: 'Центр карты' };
    const found =
      members.find((m) => m.steamId === (refPoint === 'me' ? state.me : refPoint)) || members[0];
    if (found) return { x: found.x, y: found.y, label: found.name };
    return { x: mapSize / 2, y: mapSize / 2, label: 'Центр карты' };
  }, [refPoint, members, state.me, mapSize]);

  // Разворачиваем все лоты всех торговых автоматов с расчётом дистанции и цены за 1 шт.
  const offers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [];
    for (const v of state.vending || []) {
      const distance = Math.round(Math.hypot((v.x || 0) - anchor.x, (v.y || 0) - anchor.y));
      for (const o of v.orders || []) {
        if (inStockOnly && (!o.amountInStock || o.amountInStock <= 0)) continue;
        if (category !== 'all' && o.itemCategory !== category) continue;
        if (
          q &&
          !String(o.itemName || '').toLowerCase().includes(q) &&
          !String(o.currencyName || '').toLowerCase().includes(q) &&
          !String(v.name || '').toLowerCase().includes(q) &&
          !String(v.grid || '').toLowerCase().includes(q)
        ) {
          continue;
        }
        const unitPrice = o.costPerItem / Math.max(1, o.quantity);
        list.push({
          vendorId: v.id,
          vendorName: v.name,
          grid: v.grid,
          x: v.x,
          y: v.y,
          distance,
          ...o,
          unitPrice,
        });
      }
    }

    list.sort((a, b) => {
      if (sortBy === 'distance') return a.distance - b.distance || a.unitPrice - b.unitPrice;
      if (sortBy === 'stock') return b.amountInStock - a.amountInStock || a.unitPrice - b.unitPrice;
      return a.unitPrice - b.unitPrice || a.distance - b.distance;
    });

    return list;
  }, [state.vending, anchor, query, category, inStockOnly, sortBy]);

  return (
    <div className="space-y-4">
      {/* Панель фильтров и поиска */}
      <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-ink flex items-center gap-2">
              <Store className="w-5 h-5 text-accent" />
              Сканер торговых автоматов ({(state.vending || []).length} магаз. / {offers.length} лотов)
            </h2>
            <p className="text-xs text-muted">
              Поиск ресурсов, оружия и патронов по всей карте с расчётом дистанции от «{anchor.label}»
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          {/* Поле поиска */}
          <div className="lg:col-span-5 relative">
            <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Найти предмет (Сера, AK, 5.56, C4, МВК) или квадрат..."
              className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
            />
          </div>

          {/* Сортировка */}
          <div className="lg:col-span-3 flex items-center gap-1.5">
            <ArrowUpDown className="w-4 h-4 text-muted shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink"
            >
              <option value="price">Сначала дешевле (за 1 ед.)</option>
              <option value="distance">Сначала ближайшие</option>
              <option value="stock">Больше в наличии</option>
            </select>
          </div>

          {/* Откуда считать расстояние */}
          <div className="lg:col-span-2 flex items-center gap-1.5">
            <Navigation className="w-4 h-4 text-muted shrink-0" />
            <select
              value={refPoint}
              onChange={(e) => setRefPoint(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl text-xs bg-elevated border border-line text-ink"
            >
              <option value="me">От меня</option>
              {members.map((m) => (
                <option key={m.steamId} value={m.steamId}>
                  От {m.name}
                </option>
              ))}
              <option value="center">От центра карты</option>
            </select>
          </div>

          {/* Только в наличии */}
          <label className="lg:col-span-2 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-elevated border border-line text-xs text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => setInStockOnly(e.target.checked)}
              className="accent-[rgb(var(--c-accent))]"
            />
            <PackageCheck className="w-3.5 h-3.5 text-emerald-400" />
            В наличии
          </label>
        </div>

        {/* Категории */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition shrink-0 ${
                category === c.id
                  ? 'bg-accent text-accent-fg border-accent'
                  : 'bg-elevated/60 text-muted hover:text-ink border-line'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      {/* Список найденных предложений */}
      {offers.length === 0 ? (
        <div className="p-10 rounded-2xl bg-card border border-line text-center text-muted text-sm">
          По вашему запросу предложений не найдено. Попробуйте сбросить фильтр категории или снять галочку «В наличии».
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {offers.map((o, idx) => (
            <div
              key={`${o.vendorId}-${o.itemId}-${o.currencyId}-${idx}`}
              className="p-3.5 rounded-2xl bg-card border border-line hover:border-accent/60 transition flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-ink truncate">
                    {formatNum(o.quantity)}× {o.itemName}
                    {o.itemIsBlueprint && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] bg-sky-500/20 text-sky-300">
                        Чертёж
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted mt-0.5 truncate">
                    За <b className="text-accent">{formatNum(o.costPerItem)}</b> {o.currencyName}
                    {o.quantity > 1 && (
                      <span className="text-[11px] opacity-80">
                        {' '}
                        ({o.unitPrice < 1 ? o.unitPrice.toFixed(2) : o.unitPrice.toFixed(1)} за 1 шт.)
                      </span>
                    )}
                  </div>
                </div>

                <span
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold shrink-0 ${
                    o.amountInStock > 0
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                      : 'bg-neutral-500/15 text-muted border border-line'
                  }`}
                >
                  {o.amountInStock > 0 ? `Сток: ${o.amountInStock}` : 'Нет'}
                </span>
              </div>

              <div className="pt-2 border-t border-line flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-ink truncate">{o.vendorName}</div>
                  <div className="text-[11px] text-muted font-mono">
                    Квадрат [{o.grid || '?'}] • ~{formatNum(o.distance)} м
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onLocateVendor?.({
                      x: o.x,
                      y: o.y,
                      vendorId: o.vendorId,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-elevated hover:bg-accent hover:text-accent-fg border border-line transition shrink-0"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  На карте
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
