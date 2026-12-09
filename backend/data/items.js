'use strict';
/**
 * Словарь itemId -> название предмета (для торговых автоматов).
 * Включён компактный набор популярных предметов. Полный список можно положить
 * в backend/data/items.json в одном из форматов:
 *   { "-932201673": "Scrap", ... }
 *   { "-932201673": { "shortname": "scrap", "name": "Scrap" }, ... }
 */
const fs = require('fs');
const path = require('path');

// [id, shortname, name, category]
const BUILTIN = [
  [-932201673, 'scrap', 'Scrap (Металлолом)', 'resource'],
  [-1581843485, 'sulfur', 'Сера', 'resource'],
  [-1157596551, 'sulfur.ore', 'Серная руда', 'resource'],
  [69511070, 'metal.fragments', 'Фрагменты металла', 'resource'],
  [317398316, 'metal.refined', 'МВК (HQM)', 'resource'],
  [-4031221, 'metal.ore', 'Металлическая руда', 'resource'],
  [-1982036270, 'hq.metal.ore', 'Руда МВК', 'resource'],
  [-1938052175, 'charcoal', 'Уголь', 'resource'],
  [-265876753, 'gunpowder', 'Порох', 'resource'],
  [-592016202, 'explosives', 'Взрывчатка', 'resource'],
  [-858312878, 'cloth', 'Ткань', 'resource'],
  [1381010055, 'leather', 'Кожа', 'resource'],
  [-151838493, 'wood', 'Дерево', 'resource'],
  [-2099697608, 'stones', 'Камень', 'resource'],
  [-946369541, 'lowgradefuel', 'Топливо низкого качества', 'resource'],
  [-321733511, 'crude.oil', 'Сырая нефть', 'resource'],
  [1719978075, 'bone.fragments', 'Костные фрагменты', 'resource'],
  [-1999722522, 'fat.animal', 'Животный жир', 'resource'],
  [1568388703, 'diesel_barrel', 'Дизельное топливо', 'resource'],

  [73681876, 'techparts', 'Техномусор', 'component'],
  [176787552, 'riflebody', 'Корпус винтовки', 'component'],
  [1230323789, 'smgbody', 'Корпус ПП', 'component'],
  [573926264, 'semibody', 'Корпус полуавтомата', 'component'],
  [95950017, 'metalpipe', 'Металлическая труба', 'component'],
  [-1021495308, 'metalspring', 'Металлическая пружина', 'component'],
  [479143914, 'gears', 'Шестерёнки', 'component'],
  [1234880403, 'sewingkit', 'Швейный набор', 'component'],
  [1414245522, 'rope', 'Верёвка', 'component'],
  [2019042823, 'tarp', 'Брезент', 'component'],
  [1199391518, 'roadsigns', 'Дорожные знаки', 'component'],
  [-1994909036, 'sheetmetal', 'Листовой металл', 'component'],
  [-1673693549, 'propanetank', 'Пустой баллон', 'component'],
  [1523195708, 'targeting.computer', 'Компьютер наведения', 'component'],
  [634478325, 'cctv.camera', 'CCTV камера', 'component'],

  [1545779598, 'rifle.ak', 'Автомат AK', 'weapon'],
  [-1812555177, 'rifle.lr300', 'LR-300', 'weapon'],
  [1588298435, 'rifle.bolt', 'Болтовая винтовка', 'weapon'],
  [-778367295, 'rifle.l96', 'L96', 'weapon'],
  [28201841, 'rifle.m39', 'M39', 'weapon'],
  [-904863145, 'rifle.semiauto', 'Полуавтоматическая винтовка', 'weapon'],
  [1318558775, 'smg.mp5', 'MP5A4', 'weapon'],
  [-1758372725, 'smg.thompson', 'Томпсон', 'weapon'],
  [1796682209, 'smg.2', 'Самодельный ПП', 'weapon'],
  [-2069578888, 'lmg.m249', 'M249', 'weapon'],
  [1373971859, 'pistol.python', 'Питон', 'weapon'],
  [649912614, 'pistol.revolver', 'Револьвер', 'weapon'],
  [818877484, 'pistol.semiauto', 'P250', 'weapon'],
  [-852563019, 'pistol.m92', 'M92', 'weapon'],
  [795371088, 'shotgun.pump', 'Помповый дробовик', 'weapon'],
  [-765183617, 'shotgun.double', 'Двустволка', 'weapon'],
  [442886268, 'rocket.launcher', 'Ракетница', 'weapon'],

  [-1211166256, 'ammo.rifle', 'Патрон 5.56', 'ammo'],
  [-1321651331, 'ammo.rifle.explosive', 'Разрывной 5.56', 'ammo'],
  [1712070256, 'ammo.rifle.hv', 'Скоростной 5.56', 'ammo'],
  [605467368, 'ammo.rifle.incendiary', 'Зажигательный 5.56', 'ammo'],
  [785728077, 'ammo.pistol', 'Пистолетный патрон', 'ammo'],
  [-1691396643, 'ammo.pistol.hv', 'Скоростной пист. патрон', 'ammo'],
  [-1685290200, 'ammo.shotgun', 'Патрон 12 калибра', 'ammo'],
  [-727717969, 'ammo.shotgun.slug', 'Пуля 12 калибра', 'ammo'],
  [-742865266, 'ammo.rocket.basic', 'Ракета', 'ammo'],
  [-1841918730, 'ammo.rocket.hv', 'Скоростная ракета', 'ammo'],
  [1638322904, 'ammo.rocket.fire', 'Зажигательная ракета', 'ammo'],

  [1248356124, 'explosive.timed', 'C4', 'explosive'],
  [-1878475007, 'explosive.satchel', 'Сумка с зарядом', 'explosive'],
  [1840822026, 'grenade.beancan', 'Бобовая граната', 'explosive'],
  [143803535, 'grenade.f1', 'Граната F1', 'explosive'],
  [1397052267, 'supply.signal', 'Сигнальная граната', 'explosive'],

  [-194953424, 'metal.facemask', 'Металлическая маска', 'armor'],
  [1110385766, 'metal.plate.torso', 'Металлический нагрудник', 'armor'],
  [1850456855, 'roadsign.kilt', 'Килт из знаков', 'armor'],
  [-2002277461, 'roadsign.jacket', 'Жилет из знаков', 'armor'],
  [-803263829, 'coffeecan.helmet', 'Шлем из банки', 'armor'],
  [1751045826, 'hoodie', 'Толстовка', 'armor'],
  [237239288, 'pants', 'Штаны', 'armor'],
  [1266491000, 'hazmatsuit', 'Костюм химзащиты', 'armor'],

  [1079279582, 'syringe.medical', 'Медицинский шприц', 'medical'],
  [254522515, 'largemedkit', 'Большая аптечка', 'medical'],
  [-2072273936, 'bandage', 'Бинт', 'medical'],

  [37122747, 'keycard_green', 'Зелёная карта', 'tool'],
  [-484206264, 'keycard_blue', 'Синяя карта', 'tool'],
  [-1880870149, 'keycard_red', 'Красная карта', 'tool'],
  [-2139580305, 'autoturret', 'Автотурель', 'tool'],
];

const items = new Map();
for (const [id, shortname, name, category] of BUILTIN) {
  items.set(id, { id, shortname, name, category });
}

function loadExternal(dataDir) {
  const file = path.join(dataDir, 'items.json');
  if (!fs.existsSync(file)) return 0;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    let n = 0;
    for (const [k, v] of Object.entries(raw)) {
      const id = Number(k);
      if (!Number.isFinite(id)) continue;
      const prev = items.get(id) || {};
      if (typeof v === 'string') items.set(id, { ...prev, id, name: v });
      else if (v && typeof v === 'object') {
        items.set(id, {
          id,
          shortname: v.shortname || v.shortName || prev.shortname,
          name: v.name || v.displayName || prev.name || v.shortname,
          category: v.category || prev.category || 'other',
        });
      }
      n++;
    }
    console.log(`[items] Загружено ${n} предметов из items.json`);
    return n;
  } catch (e) {
    console.warn('[items] Не удалось прочитать items.json:', e.message);
    return 0;
  }
}

function getItem(id) {
  return items.get(Number(id)) || { id: Number(id), shortname: null, name: `Предмет #${id}`, category: 'other' };
}

function allItems() { return [...items.values()]; }

module.exports = { getItem, allItems, loadExternal };
