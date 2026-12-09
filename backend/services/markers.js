'use strict';
/**
 * Типы маркеров Rust+ (AppMarkerType из rustplus.proto) и детектор событий карты.
 * Детектор сравнивает текущий снимок маркеров с предыдущим и генерирует события
 * появления/исчезновения Cargo Ship, Patrol Heli, CH47, Locked Crate и т.д.
 */

const MARKER_TYPES = {
  0: 'Undefined',
  1: 'Player',
  2: 'Explosion',
  3: 'VendingMachine',
  4: 'CH47',
  5: 'CargoShip',
  6: 'Crate',
  7: 'GenericRadius',
  8: 'PatrolHelicopter',
  9: 'TravellingVendor',
};

// Псевдо-тип, который генерирует детектор (у Rust+ нет отдельного маркера аирдропа)
const SYNTHETIC = { Airdrop: 'Airdrop' };

function markerTypeName(type) {
  if (typeof type === 'string') return type;
  return MARKER_TYPES[type] || `Type${type}`;
}

/** Перевод мировых координат в сетку карты (A0, B12 ...). */
function toGrid(x, y, mapSize) {
  if (!mapSize) return '';
  const cell = 146.25; // размер клетки сетки в Rust
  const cols = Math.floor(mapSize / cell);
  const col = Math.min(Math.max(Math.floor(x / cell), 0), cols - 1);
  const row = Math.min(Math.max(Math.floor((mapSize - y) / cell), 0), cols - 1);
  return colName(col) + row;
}

function colName(n) {
  let s = '';
  n += 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function dist(a, b) {
  return Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0));
}

const EVENT_META = {
  CargoShip: { key: 'cargo', icon: 'ship', spawn: 'Cargo Ship вошёл на карту', despawn: 'Cargo Ship покинул карту', severity: 'info' },
  PatrolHelicopter: { key: 'heli', icon: 'heli', spawn: 'Патрульный вертолёт на карте', despawn: 'Патрульный вертолёт улетел / сбит', severity: 'warning' },
  CH47: { key: 'chinook', icon: 'chinook', spawn: 'Chinook CH47 летит с Locked Crate', despawn: 'Chinook CH47 улетел', severity: 'info' },
  Crate: { key: 'crate', icon: 'crate', spawn: 'Locked Crate сброшен', despawn: 'Locked Crate залутан / исчез', severity: 'warning' },
  Explosion: { key: 'explosion', icon: 'explosion', spawn: 'Взрыв: сбит вертолёт / уничтожен Bradley', despawn: null, severity: 'warning' },
  TravellingVendor: { key: 'vendor', icon: 'vendor', spawn: 'Странствующий торговец на карте', despawn: 'Странствующий торговец уехал', severity: 'info' },
  Airdrop: { key: 'airdrop', icon: 'airdrop', spawn: 'Airdrop (Supply Drop) сброшен', despawn: 'Airdrop залутан / исчез', severity: 'info' },
};

class MarkerTracker {
  constructor() {
    this.prev = new Map(); // id -> marker
    this.initialized = false;
    this.mapSize = 0;
    this.monuments = [];
  }

  reset() {
    this.prev.clear();
    this.initialized = false;
  }

  setMapInfo({ mapSize, monuments }) {
    if (mapSize) this.mapSize = mapSize;
    if (monuments) this.monuments = monuments;
  }

  nearestMonument(m) {
    let best = null;
    for (const mon of this.monuments) {
      const d = dist(m, mon);
      if (!best || d < best.d) best = { d, mon };
    }
    return best && best.d < 300 ? best.mon : null;
  }

  /**
   * @param {Array} markers нормализованные маркеры {id,type,typeName,x,y,...}
   * @returns {Array} события
   */
  diff(markers) {
    const events = [];
    const now = new Map(markers.map((m) => [String(m.id), m]));
    if (!this.initialized) {
      this.prev = now;
      this.initialized = true;
      // Сообщаем о событиях, которые уже на карте на момент подключения
      for (const m of markers) {
        const meta = EVENT_META[m.typeName];
        if (meta && m.typeName !== 'Explosion') events.push(this._event(m, 'active', meta));
      }
      return events;
    }
    for (const [id, m] of now) {
      if (!this.prev.has(id)) {
        const meta = EVENT_META[m.typeName];
        if (meta) events.push(this._event(m, 'spawn', meta));
      }
    }
    for (const [id, m] of this.prev) {
      if (!now.has(id)) {
        const meta = EVENT_META[m.typeName];
        if (meta && meta.despawn) events.push(this._event(m, 'despawn', meta));
      }
    }
    this.prev = now;
    return events;
  }

  _event(m, phase, meta) {
    const grid = toGrid(m.x, m.y, this.mapSize);
    const mon = this.nearestMonument(m);
    let title = phase === 'despawn' ? meta.despawn : meta.spawn;
    if (phase === 'active') title = meta.spawn + ' (уже на карте)';
    let place = grid ? ` [${grid}]` : '';
    if (mon) place += ` у ${monumentName(mon.token)}`;
    return {
      id: `${m.typeName}-${m.id}-${phase}-${Date.now()}`,
      type: m.typeName,
      key: meta.key,
      phase,
      title,
      message: title + place,
      grid,
      x: m.x,
      y: m.y,
      severity: meta.severity,
      time: Date.now(),
    };
  }
}

const MONUMENT_NAMES = {
  oil_rig_small: 'Малая нефтевышка',
  large_oil_rig: 'Большая нефтевышка',
  launchsite: 'Космодром',
  airfield_display_name: 'Аэродром',
  military_tunnels_display_name: 'Военные туннели',
  power_plant_display_name: 'Электростанция',
  train_yard_display_name: 'Депо',
  water_treatment_plant_display_name: 'Водоочистная станция',
  excavator: 'Экскаватор',
  dome_monument_name: 'Купол',
  satellite_dish_display_name: 'Спутниковые тарелки',
  sewer_display_name: 'Канализация',
  harbor_display_name: 'Гавань',
  harbor_2_display_name: 'Гавань',
  junkyard_display_name: 'Свалка',
  outpost: 'Аванпост',
  bandit_camp: 'Лагерь бандитов',
  lighthouse_display_name: 'Маяк',
  mining_outpost_display_name: 'Шахтёрский аванпост',
  gas_station: 'Заправка',
  supermarket: 'Супермаркет',
  fishing_village_display_name: 'Рыбацкая деревня',
  large_fishing_village_display_name: 'Большая рыбацкая деревня',
  arctic_base_a: 'Арктическая база',
  underwater_lab: 'Подводная лаборатория',
  ferryterminal: 'Паромный терминал',
  missile_silo_monument: 'Ракетная шахта',
  stables_a: 'Конюшня',
  swamp_c: 'Болото',
  train_tunnel_display_name: 'Вход в метро',
  AbandonedMilitaryBase: 'Заброшенная военная база',
  mining_quarry_stone_display_name: 'Каменный карьер',
  mining_quarry_sulfur_display_name: 'Серный карьер',
  mining_quarry_hqm_display_name: 'Карьер МВК',
};

function monumentName(token) {
  return MONUMENT_NAMES[token] || String(token || '').replace(/_display_name|_/g, ' ').trim();
}

module.exports = { MARKER_TYPES, SYNTHETIC, markerTypeName, toGrid, MarkerTracker, EVENT_META, monumentName, dist };
