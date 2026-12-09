/**
 * Актуальные игровые данные Rust для трёх тактических калькуляторов:
 * 1) Калькулятор рейдов (постройки, двери, турели, оптимальный комбо-расчёт и ресурсы)
 * 2) Модуль переработчика (РТ 60% / Safe Zone 40% / Классика 50% + глубокая переработка)
 * 3) Калькулятор печей (Малая, Большая, Электропечь, НПЗ — слоты, время, дерево/энергия, выход)
 */

// ============================================================================
// 1. КАЛЬКУЛЯТОР РЕЙДОВ
// ============================================================================

export const EXPLOSIVES = [
  {
    id: 'rocket',
    name: 'Ракета',
    short: 'Ракеты',
    sulfur: 1400,
    charcoal: 1950,
    gunpowder: 650,
    explosives: 10,
    metal: 100,
    lgf: 30,
    cloth: 0,
    pipes: 2,
    techparts: 0,
    rope: 0,
  },
  {
    id: 'c4',
    name: 'Взрывчатка C4',
    short: 'C4',
    sulfur: 2200,
    charcoal: 3000,
    gunpowder: 1000,
    explosives: 20,
    metal: 200,
    lgf: 60,
    cloth: 5,
    pipes: 0,
    techparts: 2,
    rope: 0,
  },
  {
    id: 'expammo',
    name: 'Разрывной патрон 5.56',
    short: 'Разрывные 5.56',
    sulfur: 25,
    charcoal: 30,
    gunpowder: 10,
    explosives: 0,
    metal: 5,
    lgf: 0,
    cloth: 0,
    pipes: 0,
    techparts: 0,
    rope: 0,
  },
  {
    id: 'satchel',
    name: 'Сумка с зарядом (Сачель)',
    short: 'Сачели',
    sulfur: 480,
    charcoal: 720,
    gunpowder: 240,
    explosives: 0,
    metal: 80,
    lgf: 0,
    cloth: 10,
    pipes: 0,
    techparts: 0,
    rope: 1,
  },
  {
    id: 'beancan',
    name: 'Бобовая граната',
    short: 'Бобовки',
    sulfur: 120,
    charcoal: 180,
    gunpowder: 60,
    explosives: 0,
    metal: 20,
    lgf: 0,
    cloth: 0,
    pipes: 0,
    techparts: 0,
    rope: 0,
  },
  {
    id: 'hvrocket',
    name: 'Скоростная ракета (HV)',
    short: 'Скоростные ракеты',
    sulfur: 200,
    charcoal: 300,
    gunpowder: 100,
    explosives: 0,
    metal: 0,
    lgf: 0,
    cloth: 0,
    pipes: 1,
    techparts: 0,
    rope: 0,
  },
];

export const RAID_CATEGORIES = [
  { id: 'all', name: 'Все' },
  { id: 'walls', name: 'Стены и полы' },
  { id: 'doors', name: 'Двери и окна' },
  { id: 'defense', name: 'Турели и оборона' },
  { id: 'base', name: 'Шкаф и база' },
];

/**
 * dmg — точный урон за 1 ед. взрывчатки по данному типу объекта.
 * Количество для моно-рейда = Math.ceil(hp / dmg[type]).
 */
export const RAID_TARGETS = [
  // Стены
  {
    id: 'wall_wood',
    name: 'Деревянная стена / пол',
    category: 'walls',
    hp: 250,
    dmg: { rocket: 137.5, c4: 275, expammo: 5.15, satchel: 91, beancan: 19.5, hvrocket: 28 },
  },
  {
    id: 'wall_stone',
    name: 'Каменная стена / пол',
    category: 'walls',
    hp: 500,
    dmg: { rocket: 137.5, c4: 275, expammo: 2.71, satchel: 51.5, beancan: 11, hvrocket: 15.7 },
  },
  {
    id: 'wall_metal',
    name: 'Металлическая стена / пол',
    category: 'walls',
    hp: 1000,
    dmg: { rocket: 137.5, c4: 275, expammo: 2.5, satchel: 43.5, beancan: 9, hvrocket: 15 },
  },
  {
    id: 'wall_hqm',
    name: 'Стена из МВК (Бронированная)',
    category: 'walls',
    hp: 2000,
    dmg: { rocket: 137.5, c4: 275, expammo: 2.504, satchel: 43.5, beancan: 9, hvrocket: 15 },
  },

  // Двери и окна
  {
    id: 'door_wood',
    name: 'Деревянная дверь',
    category: 'doors',
    hp: 200,
    dmg: { rocket: 220, c4: 440, expammo: 10.6, satchel: 170, beancan: 35, hvrocket: 50 },
  },
  {
    id: 'door_metal',
    name: 'Металлическая дверь',
    category: 'doors',
    hp: 250,
    dmg: { rocket: 220, c4: 440, expammo: 4.0, satchel: 70, beancan: 14, hvrocket: 23 },
  },
  {
    id: 'door_garage',
    name: 'Гаражная дверь',
    category: 'doors',
    hp: 600,
    dmg: { rocket: 220, c4: 440, expammo: 4.0, satchel: 70, beancan: 14.3, hvrocket: 24 },
  },
  {
    id: 'door_armored',
    name: 'Бронированная дверь (МВК)',
    category: 'doors',
    hp: 1000,
    dmg: { rocket: 220, c4: 440, expammo: 4.0, satchel: 70, beancan: 14.5, hvrocket: 24 },
  },
  {
    id: 'ladder_hatch',
    name: 'Лестничный люк',
    category: 'doors',
    hp: 250,
    dmg: { rocket: 220, c4: 440, expammo: 4.0, satchel: 70, beancan: 14, hvrocket: 23 },
  },
  {
    id: 'shopfront_metal',
    name: 'Металлическая витрина',
    category: 'doors',
    hp: 750,
    dmg: { rocket: 137.5, c4: 275, expammo: 2.5, satchel: 43.5, beancan: 9, hvrocket: 15 },
  },
  {
    id: 'window_glass',
    name: 'Укреплённое стеклянное окно',
    category: 'doors',
    hp: 500,
    dmg: { rocket: 137.5, c4: 275, expammo: 3.58, satchel: 56, beancan: 12, hvrocket: 20 },
  },

  // Турели и оборона
  {
    id: 'autoturret',
    name: 'Автотурель',
    category: 'defense',
    hp: 1000,
    dmg: { rocket: 250, c4: 1000, expammo: 9.0, satchel: 500, beancan: 100, hvrocket: 340 },
  },
  {
    id: 'samsite',
    name: 'ПВО (SAM Site)',
    category: 'defense',
    hp: 1000,
    dmg: { rocket: 250, c4: 500, expammo: 5.0, satchel: 500, beancan: 100, hvrocket: 30 },
  },
  {
    id: 'guntrap',
    name: 'Гантрап (Дробовик-ловушка)',
    category: 'defense',
    hp: 300,
    dmg: { rocket: 220, c4: 440, expammo: 9.0, satchel: 300, beancan: 60, hvrocket: 170 },
  },
  {
    id: 'flameturret',
    name: 'Огнемётная турель',
    category: 'defense',
    hp: 300,
    dmg: { rocket: 220, c4: 440, expammo: 9.0, satchel: 300, beancan: 60, hvrocket: 170 },
  },
  {
    id: 'ext_wall_stone',
    name: 'Внешняя каменная стена',
    category: 'defense',
    hp: 500,
    dmg: { rocket: 137.5, c4: 275, expammo: 2.71, satchel: 51.5, beancan: 11, hvrocket: 15.7 },
  },
  {
    id: 'ext_wall_wood',
    name: 'Внешняя деревянная стена',
    category: 'defense',
    hp: 500,
    dmg: { rocket: 165, c4: 330, expammo: 5.15, satchel: 95, beancan: 20, hvrocket: 35 },
  },

  // Шкаф и база
  {
    id: 'tc',
    name: 'Шкаф с инструментами (TC)',
    category: 'base',
    hp: 100,
    dmg: { rocket: 137.5, c4: 275, expammo: 10.0, satchel: 100, beancan: 20, hvrocket: 50 },
  },
  {
    id: 'wb2',
    name: 'Верстак 2 уровня',
    category: 'base',
    hp: 500,
    dmg: { rocket: 137.5, c4: 390, expammo: 2.6, satchel: 96, beancan: 20, hvrocket: 30 },
  },
  {
    id: 'wb3',
    name: 'Верстак 3 уровня',
    category: 'base',
    hp: 750,
    dmg: { rocket: 137.5, c4: 390, expammo: 2.6, satchel: 96, beancan: 20, hvrocket: 30 },
  },
  {
    id: 'vending',
    name: 'Торговый автомат',
    category: 'base',
    hp: 1250,
    dmg: { rocket: 137.5, c4: 275, expammo: 2.5, satchel: 43.5, beancan: 9, hvrocket: 15 },
  },
];

/** Поиск минимальной по сере комбинации взрывчатки для одного объекта */
export function findOptimalComboForTarget(target) {
  const hp = target.hp;
  const d = target.dmg;
  const maxC4 = Math.ceil(hp / d.c4);
  const maxRocket = Math.ceil(hp / d.rocket);
  const maxHv = Math.min(12, Math.ceil(hp / d.hvrocket));
  const maxSatchel = Math.min(10, Math.ceil(hp / d.satchel));

  let best = null;

  for (let c4 = 0; c4 <= maxC4; c4++) {
    const rem1 = hp - c4 * d.c4;
    for (let rocket = 0; rocket <= (rem1 > 0 ? Math.ceil(rem1 / d.rocket) : 0); rocket++) {
      const rem2 = rem1 - rocket * d.rocket;
      for (let hv = 0; hv <= (rem2 > 0 ? Math.min(maxHv, Math.ceil(rem2 / d.hvrocket)) : 0); hv++) {
        const rem3 = rem2 - hv * d.hvrocket;
        for (let sat = 0; sat <= (rem3 > 0 ? Math.min(maxSatchel, Math.ceil(rem3 / d.satchel)) : 0); sat++) {
          const rem4 = rem3 - sat * d.satchel;
          const expammo = rem4 > 0 ? Math.ceil(rem4 / d.expammo) : 0;
          const counts = { c4, rocket, hvrocket: hv, satchel: sat, expammo, beancan: 0 };
          const sulfur =
            c4 * 2200 + rocket * 1400 + hv * 200 + sat * 480 + expammo * 25;
          if (!best || sulfur < best.sulfur) {
            best = { counts, sulfur };
          }
        }
      }
    }
  }
  return best.counts;
}

/** Итоговые ресурсы для заданного словаря количества взрывчатки { rocket: N, c4: M, ... } */
export function calcExplosiveResources(counts) {
  const totals = {
    sulfur: 0,
    charcoal: 0,
    gunpowder: 0,
    explosives: 0,
    metal: 0,
    lgf: 0,
    cloth: 0,
    pipes: 0,
    techparts: 0,
    rope: 0,
  };
  for (const exp of EXPLOSIVES) {
    const qty = Number(counts[exp.id] || 0);
    if (qty <= 0) continue;
    totals.sulfur += exp.sulfur * qty;
    totals.charcoal += exp.charcoal * qty;
    totals.gunpowder += exp.gunpowder * qty;
    totals.explosives += exp.explosives * qty;
    totals.metal += exp.metal * qty;
    totals.lgf += exp.lgf * qty;
    totals.cloth += exp.cloth * qty;
    totals.pipes += exp.pipes * qty;
    totals.techparts += exp.techparts * qty;
    totals.rope += exp.rope * qty;
  }
  return totals;
}

// ============================================================================
// 2. МОДУЛЬ ПЕРЕРАБОТЧИКА (RECYCLER)
// ============================================================================

export const RECYCLER_ZONES = [
  {
    id: 'radtown',
    name: 'Монумент / РТ (60%)',
    mult: 1.2, // 60% относительно базовых 50%
    secPerItem: 5,
    desc: 'Обычные монументы: +20% ресурсов относительно стандарта, быстрая переработка (5 сек)',
  },
  {
    id: 'safezone',
    name: 'Безопасная зона (40%)',
    mult: 0.8, // 40% относительно базовых 50%
    secPerItem: 8,
    desc: 'Аванпост / Лагерь бандитов / Деревня: сниженный выход (40%) и 8 сек на цикл',
  },
  {
    id: 'classic',
    name: 'Классический (50%)',
    mult: 1.0,
    secPerItem: 5,
    desc: 'Классическая формула 50% (модифицированные и классические серверы)',
  },
];

/**
 * yield — базовый выход при 50% эффективности.
 * Промежуточные компоненты (rope, techparts, cctv, computer) могут доперерабатываться при deep=true.
 */
export const RECYCLABLE_ITEMS = [
  { id: 'techparts', name: 'Техномусор', cat: 'Компоненты', yield: { scrap: 20, hqm: 1 } },
  { id: 'riflebody', name: 'Корпус винтовки', cat: 'Компоненты', yield: { scrap: 25, hqm: 2 } },
  { id: 'smgbody', name: 'Корпус ПП', cat: 'Компоненты', yield: { scrap: 15, hqm: 2 } },
  { id: 'semibody', name: 'Корпус полуавтомата', cat: 'Компоненты', yield: { scrap: 15, hqm: 2, metal: 75 } },
  { id: 'metalpipe', name: 'Металлическая труба', cat: 'Компоненты', yield: { scrap: 5, hqm: 1 } },
  { id: 'metalspring', name: 'Металлическая пружина', cat: 'Компоненты', yield: { scrap: 10, hqm: 1 } },
  { id: 'gears', name: 'Шестерёнки', cat: 'Компоненты', yield: { scrap: 10, metal: 13 } },
  { id: 'roadsigns', name: 'Дорожные знаки', cat: 'Компоненты', yield: { scrap: 5, hqm: 1 } },
  { id: 'sheetmetal', name: 'Листовой металл', cat: 'Компоненты', yield: { scrap: 8, metal: 100, hqm: 1 } },
  { id: 'propanetank', name: 'Пустой баллон', cat: 'Компоненты', yield: { scrap: 1, metal: 50 } },
  { id: 'metalblade', name: 'Металлическое лезвие', cat: 'Компоненты', yield: { scrap: 2, metal: 15 } },
  { id: 'fuse', name: 'Электр. предохранитель', cat: 'Компоненты', yield: { scrap: 20 } },
  { id: 'sewingkit', name: 'Швейный набор', cat: 'Ткань', yield: { cloth: 10, rope: 2 } },
  { id: 'rope', name: 'Верёвка', cat: 'Ткань', yield: { cloth: 15 } },
  { id: 'tarp', name: 'Брезент', cat: 'Ткань', yield: { cloth: 50 } },
  { id: 'computer', name: 'Компьютер наведения', cat: 'Электроника', yield: { techparts: 3, hqm: 1, metal: 50 } },
  { id: 'cctv', name: 'Камера видеонаблюдения', cat: 'Электроника', yield: { techparts: 2, hqm: 2 } },
  { id: 'autoturret', name: 'Автотурель', cat: 'Электроника', yield: { computer: 1, cctv: 1, hqm: 20 } },
  { id: 'solarpanel', name: 'Большая солнечная панель', cat: 'Электроника', yield: { techparts: 1, hqm: 3 } },
  { id: 'rfpager', name: 'RF-пейджер / Датчик', cat: 'Электроника', yield: { techparts: 1, hqm: 1, metal: 25 } },
];

export const RESOURCE_LABELS = {
  scrap: { name: 'Металлолом (Scrap)', unit: 'шт.' },
  hqm: { name: 'МВК (HQM)', unit: 'шт.' },
  metal: { name: 'Фрагменты металла', unit: 'шт.' },
  cloth: { name: 'Ткань', unit: 'шт.' },
  rope: { name: 'Верёвка', unit: 'шт.' },
  techparts: { name: 'Техномусор', unit: 'шт.' },
  computer: { name: 'Компьютер наведения', unit: 'шт.' },
  cctv: { name: 'CCTV камера', unit: 'шт.' },
};

function scaleYield(val, mult) {
  // В Rust дробная часть обрабатывается как шанс доп. единицы; для точного расчёта
  // одного предмета округляем по формуле Rust, а на пачке даём математическое ожидание
  return Math.floor(val * mult + 1e-9);
}

export function calcRecycleQueue(queueMap, zoneId = 'radtown', deepRecycle = true) {
  const zone = RECYCLER_ZONES.find((z) => z.id === zoneId) || RECYCLER_ZONES[0];
  const itemById = Object.fromEntries(RECYCLABLE_ITEMS.map((i) => [i.id, i]));
  const totals = { scrap: 0, hqm: 0, metal: 0, cloth: 0, rope: 0, techparts: 0 };
  let totalCycles = 0;

  // Очередь обработки (поддерживает каскадную переработку computer -> techparts -> scrap/hqm)
  const pending = { ...queueMap };
  const INTERMEDIATE = ['autoturret', 'computer', 'cctv', 'sewingkit', 'techparts', 'rope'];

  const processItem = (id, count) => {
    if (!count || count <= 0) return;
    const def = itemById[id];
    if (!def) return;
    // Пачки до 20 предметов за тик переработчика (в Rust стак перерабатывается поштучно или по 10%)
    totalCycles += count;
    for (const [resKey, baseVal] of Object.entries(def.yield)) {
      const gained = Math.round(baseVal * zone.mult * count);
      if (deepRecycle && itemById[resKey] && id !== resKey) {
        pending[resKey] = (pending[resKey] || 0) + gained;
      } else {
        totals[resKey] = (totals[resKey] || 0) + gained;
      }
    }
  };

  // Сначала обычные предметы
  for (const [id, qty] of Object.entries(pending)) {
    if (!INTERMEDIATE.includes(id)) {
      delete pending[id];
      processItem(id, qty);
    }
  }
  // Затем каскадные уровни по порядку иерархии
  for (const id of INTERMEDIATE) {
    const qty = pending[id] || 0;
    if (qty > 0) {
      delete pending[id];
      processItem(id, qty);
    }
  }

  return {
    totals,
    totalCycles,
    durationSec: totalCycles * zone.secPerItem,
    zone,
    scaleYield: (v) => scaleYield(v, zone.mult),
  };
}

// ============================================================================
// 3. КАЛЬКУЛЯТОР ПЕЧЕЙ (FURNACES & REFINERY)
// ============================================================================

export const FURNACE_TYPES = [
  {
    id: 'small',
    name: 'Малая печь',
    oreSlots: 3,
    usesWood: true,
    woodPerSec: 0.5, // 1 дерево за 2 сек (1000 дерева = 2000 сек)
    charcoalRate: 0.75,
    speedMult: 1.0,
    powerRw: 0,
    supportedOres: ['metal', 'sulfur', 'hqm'],
    desc: '3 слота руды + дерево + уголь + выход',
  },
  {
    id: 'large',
    name: 'Большая печь',
    oreSlots: 15,
    usesWood: true,
    woodPerSec: 1.25, // в 2 раза экономичнее по дереву в пересчёте на 15 слотов
    charcoalRate: 0.75,
    speedMult: 1.0,
    powerRw: 0,
    supportedOres: ['metal', 'sulfur', 'hqm'],
    desc: '15 рабочих слотов руды, высокая эффективность дерева',
  },
  {
    id: 'electric',
    name: 'Электропечь',
    oreSlots: 2,
    usesWood: false,
    woodPerSec: 0,
    charcoalRate: 0,
    speedMult: 1.6667, // плавит в 1.67 раза быстрее на слот (металл за 3 сек, сера за 1.5 сек)
    powerRw: 3,
    supportedOres: ['metal', 'sulfur', 'hqm'],
    desc: '2 слота руды, 3 rW энергии, без дерева и без угля',
  },
  {
    id: 'refinery',
    name: 'Малый НПЗ (Нефтеперегонка)',
    oreSlots: 3,
    usesWood: true,
    woodPerSec: 0.5,
    charcoalRate: 0.75,
    speedMult: 1.0,
    powerRw: 0,
    supportedOres: ['crude'],
    desc: '3 слота сырой нефти → 3 ТНК за каждую 1 ед. нефти',
  },
];

export const SMELT_ORES = {
  metal: {
    id: 'metal',
    name: 'Металлическая руда',
    outputName: 'Фрагменты металла',
    baseSecPerUnit: 5.0,
    yieldPerUnit: 1,
    stackSize: 1000,
  },
  sulfur: {
    id: 'sulfur',
    name: 'Серная руда',
    outputName: 'Сера',
    baseSecPerUnit: 2.5,
    yieldPerUnit: 1,
    stackSize: 1000,
  },
  hqm: {
    id: 'hqm',
    name: 'Руда МВК',
    outputName: 'МВК (HQM)',
    baseSecPerUnit: 10.0,
    yieldPerUnit: 1,
    stackSize: 100,
  },
  crude: {
    id: 'crude',
    name: 'Сырая нефть',
    outputName: 'Топливо низкого качества (ТНК)',
    baseSecPerUnit: 3.3333,
    yieldPerUnit: 3,
    stackSize: 500,
  },
};

/**
 * Рассчитывает оптимальное распределение руды по N печам, время, дерево/энергию и выход.
 */
export function calcSmelting({ furnaceTypeId = 'small', furnaceCount = 1, amounts = {} }) {
  const furnace = FURNACE_TYPES.find((f) => f.id === furnaceTypeId) || FURNACE_TYPES[0];
  const count = Math.max(1, Math.min(50, Number(furnaceCount) || 1));

  // Фильтруем только поддерживаемые данным типом печи ресурсы
  const activeOres = furnace.supportedOres
    .map((id) => ({
      def: SMELT_ORES[id],
      totalQty: Math.max(0, Math.floor(Number(amounts[id]) || 0)),
    }))
    .filter((x) => x.totalQty > 0);

  if (activeOres.length === 0) {
    return {
      furnace,
      furnaceCount: count,
      durationSec: 0,
      woodTotal: 0,
      woodPerFurnace: 0,
      charcoalTotal: 0,
      powerTotalRw: furnace.powerRw * count,
      slotsPerFurnace: [],
      outputs: [],
    };
  }

  // Сколько руды приходится на 1 печь
  const perFurnaceOres = activeOres.map((x) => ({
    def: x.def,
    totalQty: x.totalQty,
    perFurnaceQty: Math.ceil(x.totalQty / count),
    secPerUnit: x.def.baseSecPerUnit / furnace.speedMult,
  }));

  // Распределяем furnace.oreSlots слотов одной печи пропорционально времени плавки каждого вида руды
  const totalSlots = furnace.oreSlots;
  const slotAlloc = {};
  perFurnaceOres.forEach((o) => {
    slotAlloc[o.def.id] = 1;
  });

  // Если видов руды меньше чем слотов — отдаём оставшиеся слоты тому виду, который дольше всего плавится
  let usedSlots = perFurnaceOres.length;
  while (usedSlots < totalSlots) {
    let slowest = perFurnaceOres[0];
    let slowestTime = (slowest.perFurnaceQty / slotAlloc[slowest.def.id]) * slowest.secPerUnit;
    for (const o of perFurnaceOres.slice(1)) {
      const t = (o.perFurnaceQty / slotAlloc[o.def.id]) * o.secPerUnit;
      if (t > slowestTime) {
        slowest = o;
        slowestTime = t;
      }
    }
    slotAlloc[slowest.def.id] += 1;
    usedSlots += 1;
  }

  // Формируем наглядную раскладку слотов одной печи
  const slotsPerFurnace = [];
  let maxSlotSec = 0;

  for (const o of perFurnaceOres) {
    const slots = slotAlloc[o.def.id];
    const basePerSlot = Math.floor(o.perFurnaceQty / slots);
    const rem = o.perFurnaceQty % slots;
    for (let s = 0; s < slots; s++) {
      const qtyInSlot = basePerSlot + (s < rem ? 1 : 0);
      if (qtyInSlot > 0) {
        const slotSec = qtyInSlot * o.secPerUnit;
        if (slotSec > maxSlotSec) maxSlotSec = slotSec;
        slotsPerFurnace.push({
          oreId: o.def.id,
          oreName: o.def.name,
          qty: qtyInSlot,
          durationSec: slotSec,
        });
      }
    }
  }

  const woodPerFurnace = furnace.usesWood ? Math.ceil(maxSlotSec * furnace.woodPerSec) : 0;
  const woodTotal = woodPerFurnace * count;
  const charcoalTotal = Math.floor(woodTotal * furnace.charcoalRate);

  const outputs = activeOres.map((o) => ({
    id: o.def.id,
    name: o.def.outputName,
    qty: o.totalQty * o.def.yieldPerUnit,
  }));

  return {
    furnace,
    furnaceCount: count,
    durationSec: Math.ceil(maxSlotSec),
    woodTotal,
    woodPerFurnace,
    charcoalTotal,
    powerTotalRw: furnace.powerRw * count,
    slotsPerFurnace,
    outputs,
  };
}
