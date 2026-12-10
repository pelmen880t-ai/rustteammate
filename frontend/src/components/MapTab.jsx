import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  RotateCcw,
  ExternalLink,
  Layers,
  Bell,
  Trash2,
  Store,
  Crosshair,
  RefreshCw,
  Map as MapIcon,
  MapPinOff,
  ArrowLeft,
  Clock,
  Users,
  Ruler,
  Search,
  Sparkles,
  Globe,
  Mountain,
  Shield,
  Pickaxe,
  Anchor,
} from 'lucide-react';
import { api, formatNum, formatWipeAgo } from '../lib/api';

// Перевод токенов Rust+ и типов монументов RustMaps API v4 + категоризация
const MONUMENT_CATALOG = {
  // Крупные и средние РТ
  'Launch Site': { ru: 'Космодром', cat: 'radtown', tier: 3, badge: '🚀' },
  launchsite: { ru: 'Космодром', cat: 'radtown', tier: 3, badge: '🚀' },
  'Military Tunnels': { ru: 'Военные туннели', cat: 'radtown', tier: 3, badge: '🪖' },
  military_tunnels_display_name: { ru: 'Военные туннели', cat: 'radtown', tier: 3, badge: '🪖' },
  'Nuclear Missile Silo': { ru: 'Ракетная шахта', cat: 'radtown', tier: 3, badge: '☢️' },
  missile_silo_monument: { ru: 'Ракетная шахта', cat: 'radtown', tier: 3, badge: '☢️' },
  Airfield: { ru: 'Аэродром', cat: 'radtown', tier: 2, badge: '✈️' },
  airfield_display_name: { ru: 'Аэродром', cat: 'radtown', tier: 2, badge: '✈️' },
  Powerplant: { ru: 'Электростанция', cat: 'radtown', tier: 2, badge: '⚡' },
  power_plant_display_name: { ru: 'Электростанция', cat: 'radtown', tier: 2, badge: '⚡' },
  'Water Treatment': { ru: 'Водоочистная', cat: 'radtown', tier: 2, badge: '💧' },
  water_treatment_plant_display_name: { ru: 'Водоочистная', cat: 'radtown', tier: 2, badge: '💧' },
  'Train Yard': { ru: 'Ж/Д Депо', cat: 'radtown', tier: 2, badge: '🚂' },
  train_yard_display_name: { ru: 'Ж/Д Депо', cat: 'radtown', tier: 2, badge: '🚂' },
  'Arctic Research Base A': { ru: 'Арктическая база', cat: 'radtown', tier: 2, badge: '❄️' },
  arctic_base_a: { ru: 'Арктическая база', cat: 'radtown', tier: 2, badge: '❄️' },
  Radtown: { ru: 'Радтаун', cat: 'radtown', tier: 2, badge: '☣️' },
  'Military Base A': { ru: 'Заброшенная военная база', cat: 'radtown', tier: 2, badge: '🎖️' },
  'Military Base B': { ru: 'Заброшенная военная база', cat: 'radtown', tier: 2, badge: '🎖️' },
  'Military Base C': { ru: 'Заброшенная военная база', cat: 'radtown', tier: 2, badge: '🎖️' },
  'Military Base D': { ru: 'Заброшенная военная база', cat: 'radtown', tier: 2, badge: '🎖️' },
  'Sphere Tank': { ru: 'Сфера (Купол)', cat: 'radtown', tier: 1, badge: '🌐' },
  dome_monument_name: { ru: 'Сфера (Купол)', cat: 'radtown', tier: 1, badge: '🌐' },
  'Satellite Dish': { ru: 'Спутниковые тарелки', cat: 'radtown', tier: 1, badge: '📡' },
  satellite_dish_display_name: { ru: 'Спутниковые тарелки', cat: 'radtown', tier: 1, badge: '📡' },
  'Sewer Branch': { ru: 'Канализационный отвод', cat: 'radtown', tier: 1, badge: '🔩' },
  sewer_display_name: { ru: 'Канализационный отвод', cat: 'radtown', tier: 1, badge: '🔩' },
  Junkyard: { ru: 'Свалка', cat: 'radtown', tier: 1, badge: '🏗️' },
  junkyard_display_name: { ru: 'Свалка', cat: 'radtown', tier: 1, badge: '🏗️' },
  'Large Harbor': { ru: 'Большая гавань', cat: 'radtown', tier: 1, badge: '⚓' },
  'Small Harbor': { ru: 'Малая гавань', cat: 'radtown', tier: 1, badge: '⚓' },
  harbor_display_name: { ru: 'Большая гавань', cat: 'radtown', tier: 1, badge: '⚓' },
  harbor_2_display_name: { ru: 'Малая гавань', cat: 'radtown', tier: 1, badge: '⚓' },
  'Ferry Terminal': { ru: 'Паромный терминал', cat: 'radtown', tier: 1, badge: '⛴️' },
  ferryterminal: { ru: 'Паромный терминал', cat: 'radtown', tier: 1, badge: '⛴️' },
  'Gas Station': { ru: 'Заправка Oxum', cat: 'radtown', tier: 0, badge: '⛽' },
  gas_station: { ru: 'Заправка Oxum', cat: 'radtown', tier: 0, badge: '⛽' },
  Supermarket: { ru: 'Супермаркет', cat: 'radtown', tier: 0, badge: '🛒' },
  supermarket: { ru: 'Супермаркет', cat: 'radtown', tier: 0, badge: '🛒' },
  Warehouse: { ru: 'Склад', cat: 'radtown', tier: 0, badge: '📦' },
  mining_outpost_display_name: { ru: 'Склад', cat: 'radtown', tier: 0, badge: '📦' },
  Lighthouse: { ru: 'Маяк', cat: 'radtown', tier: 0, badge: '🗼' },
  lighthouse_display_name: { ru: 'Маяк', cat: 'radtown', tier: 0, badge: '🗼' },
  Ziggurat: { ru: 'Зиккурат (Джунгли)', cat: 'radtown', tier: 1, badge: '🏛️' },

  // Безопасные зоны
  Outpost: { ru: 'Аванпост (Город)', cat: 'safe', tier: 3, badge: '🛡️' },
  outpost: { ru: 'Аванпост (Город)', cat: 'safe', tier: 3, badge: '🛡️' },
  'Bandit Town': { ru: 'Лагерь бандитов', cat: 'safe', tier: 3, badge: '🎰' },
  bandit_camp: { ru: 'Лагерь бандитов', cat: 'safe', tier: 3, badge: '🎰' },
  'Apartments Complex': { ru: 'Жилой комплекс', cat: 'safe', tier: 2, badge: '🏢' },
  Ranch: { ru: 'Ранчо', cat: 'safe', tier: 1, badge: '🐎' },
  'Large Barn': { ru: 'Большой амбар', cat: 'safe', tier: 1, badge: '🐎' },
  'Fishing Village A': { ru: 'Рыбацкая деревня', cat: 'safe', tier: 1, badge: '🎣' },
  'Fishing Village B': { ru: 'Рыбацкая деревня', cat: 'safe', tier: 1, badge: '🎣' },
  'Fishing Village C': { ru: 'Большая рыбацкая деревня', cat: 'safe', tier: 1, badge: '🎣' },

  // Морские РТ (Нефтевышки и Лабы)
  'Large Oilrig': { ru: 'Большая нефтевышка', cat: 'offshore', tier: 3, badge: '🛢️' },
  large_oil_rig: { ru: 'Большая нефтевышка', cat: 'offshore', tier: 3, badge: '🛢️' },
  'Small Oilrig': { ru: 'Малая нефтевышка', cat: 'offshore', tier: 3, badge: '🛢️' },
  oil_rig_small: { ru: 'Малая нефтевышка', cat: 'offshore', tier: 3, badge: '🛢️' },
  'Underwater Lab A': { ru: 'Подводная лаборатория', cat: 'offshore', tier: 2, badge: '🤿' },
  'Underwater Lab B': { ru: 'Подводная лаборатория', cat: 'offshore', tier: 2, badge: '🤿' },
  'Underwater Lab C': { ru: 'Подводная лаборатория', cat: 'offshore', tier: 2, badge: '🤿' },
  'Underwater Lab D': { ru: 'Подводная лаборатория', cat: 'offshore', tier: 2, badge: '🤿' },
  underwater_lab: { ru: 'Подводная лаборатория', cat: 'offshore', tier: 2, badge: '🤿' },

  // Карьеры и Экскаватор
  Excavator: { ru: 'Гигантский экскаватор', cat: 'quarry', tier: 3, badge: '⚙️' },
  excavator: { ru: 'Гигантский экскаватор', cat: 'quarry', tier: 3, badge: '⚙️' },
  'Sulfur Quarry': { ru: 'Серный карьер', cat: 'quarry', tier: 2, badge: '🟡' },
  'Hqm Quarry': { ru: 'Карьер МВК', cat: 'quarry', tier: 2, badge: '💎' },
  'Stone Quarry': { ru: 'Каменный карьер', cat: 'quarry', tier: 2, badge: '🪨' },

  // Метро
  'Tunnel Entrance': { ru: 'Вход в метро', cat: 'metro', tier: 1, badge: '🚇' },
};

function classifyMonument(rawType, nameOverride = null) {
  const key = String(rawType || '').trim();
  if (MONUMENT_CATALOG[key]) {
    return {
      ...MONUMENT_CATALOG[key],
      ru: nameOverride || MONUMENT_CATALOG[key].ru,
    };
  }
  const low = key.toLowerCase();
  if (low.startsWith('underwater lab')) {
    return { ru: nameOverride || 'Подводная лаборатория', cat: 'offshore', tier: 2, badge: '🤿' };
  }
  if (low.startsWith('cave')) {
    const diff = low.includes('hard')
      ? 'Сложная'
      : low.includes('medium')
      ? 'Средняя'
      : 'Лёгкая';
    const sewer = low.includes('sewer') ? ' (Стоки)' : '';
    return { ru: `Пещера — ${diff}${sewer}`, cat: 'cave', tier: 1, badge: '🕳️' };
  }
  if (low.includes('god rock')) {
    const sz = low.includes('tiny') ? 'Малая' : low.includes('medium') ? 'Средняя' : 'Большая';
    return { ru: `God Rock (${sz} билд-скала)`, cat: 'rock', tier: 2, badge: '🏔️' };
  }
  if (low.includes('anvil rock')) {
    return { ru: 'Anvil Rock (Скала-наковальня)', cat: 'rock', tier: 2, badge: '🏔️' };
  }
  if (low.includes('3 wall rock')) {
    return { ru: '3-Wall Rock (Билд-скала)', cat: 'rock', tier: 2, badge: '🏔️' };
  }
  if (low.startsWith('iceberg')) {
    return { ru: 'Айсберг (под застройку)', cat: 'rock', tier: 1, badge: '🧊' };
  }
  if (low.startsWith('oasis')) {
    return { ru: 'Оазис (Пресная вода)', cat: 'nature', tier: 1, badge: '🌴' };
  }
  if (low.startsWith('lake')) {
    return { ru: 'Пресное озеро', cat: 'nature', tier: 1, badge: '🌊' };
  }
  if (low.startsWith('ice lake')) {
    return { ru: 'Замёрзшее озеро', cat: 'nature', tier: 1, badge: '🧊' };
  }
  if (low.startsWith('swamp')) {
    return { ru: 'Болото', cat: 'nature', tier: 0, badge: '🌿' };
  }
  if (low.startsWith('water well')) {
    return { ru: 'Колодец (Торговец)', cat: 'nature', tier: 0, badge: '🪣' };
  }
  if (low.startsWith('ruin')) {
    return { ru: 'Руины джунглей', cat: 'nature', tier: 0, badge: '🗿' };
  }
  if (low.startsWith('power substation') || low.startsWith('powerline')) {
    return { ru: key, cat: 'utility', tier: -1, badge: '🔌' };
  }
  return {
    ru: nameOverride || key.replace(/_display_name|_/g, ' ').trim(),
    cat: 'radtown',
    tier: 1,
    badge: '📍',
  };
}

const MONUMENT_CATEGORY_META = {
  radtown: { label: 'РТ', cls: 'bg-amber-500/90 text-black border-amber-200', dot: 'bg-amber-400' },
  safe: { label: 'Безоп. зоны', cls: 'bg-emerald-500/95 text-black border-emerald-200', dot: 'bg-emerald-400' },
  offshore: { label: 'Нефть / Лабы', cls: 'bg-sky-500/95 text-white border-sky-200', dot: 'bg-sky-400' },
  quarry: { label: 'Карьеры', cls: 'bg-yellow-400/95 text-black border-yellow-100', dot: 'bg-yellow-300' },
  cave: { label: 'Пещеры', cls: 'bg-purple-500/95 text-white border-purple-200', dot: 'bg-purple-400' },
  rock: { label: 'Билд-скалы', cls: 'bg-rose-500/95 text-white border-rose-200', dot: 'bg-rose-400' },
  metro: { label: 'Метро', cls: 'bg-orange-500/95 text-white border-orange-200', dot: 'bg-orange-400' },
  nature: { label: 'Озёра / Оазисы', cls: 'bg-teal-500/90 text-black border-teal-200', dot: 'bg-teal-400' },
};

const BIOME_META = [
  { key: 'f', label: 'Лес / Умеренный', cls: 'bg-emerald-500' },
  { key: 'd', label: 'Пустыня', cls: 'bg-amber-400' },
  { key: 't', label: 'Тундра', cls: 'bg-orange-700' },
  { key: 's', label: 'Снег / Арктика', cls: 'bg-sky-200' },
  { key: 'j', label: 'Джунгли', cls: 'bg-lime-500' },
];

const EVENT_BADGE = {
  CargoShip: { emoji: '🚢', label: 'Cargo Ship', cls: 'bg-sky-500 text-white border-sky-300' },
  PatrolHelicopter: { emoji: '🚁', label: 'Patrol Heli', cls: 'bg-red-600 text-white border-red-300' },
  CH47: { emoji: '🛩️', label: 'Chinook CH47', cls: 'bg-amber-500 text-black border-amber-200' },
  Crate: { emoji: '📦', label: 'Locked Crate', cls: 'bg-yellow-400 text-black border-yellow-100' },
  Airdrop: { emoji: '🪂', label: 'Airdrop', cls: 'bg-cyan-400 text-black border-cyan-100' },
  Explosion: { emoji: '💥', label: 'Взрыв', cls: 'bg-orange-600 text-white border-orange-200' },
  TravellingVendor: { emoji: '🚚', label: 'Торговец', cls: 'bg-purple-500 text-white border-purple-200' },
};

function colLetters(n) {
  if (n < 0) return 'A';
  let s = '';
  let num = n + 1;
  while (num > 0) {
    const m = (num - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    num = Math.floor((num - 1) / 26);
  }
  return s;
}

function centeredToGrid(cx, cy, mapSize) {
  if (!mapSize || mapSize <= 0) return '';
  const gridCols = Math.max(4, Math.floor(mapSize / 146.25));
  const px = cx + mapSize / 2;
  const py = mapSize / 2 - cy;
  const col = Math.max(0, Math.min(gridCols - 1, Math.floor((px / mapSize) * gridCols)));
  const row = Math.max(0, Math.min(gridCols - 1, Math.floor((py / mapSize) * gridCols)));
  return `${colLetters(col)}${row}`;
}

export default function MapTab({ state, focusedTarget, onClearFocus, onOpenServers, notify }) {
  const map = state.map;
  const info = state.info;
  const rustMaps = info?.rustMaps || map?.rustMaps || null;
  const hasLiveRustPlusMap = Boolean(state.rustplusConnected && map?.hasLiveJpg);

  const mapSize = rustMaps?.size || info?.mapSize || map?.mapSize || null;
  const seed = rustMaps?.seed ?? info?.seed ?? map?.seed ?? null;

  // Режим просмотра: 'interactive' (нативная HD/5K интерактивная карта с RustMaps данными) | 'embed' (оригинальный виджет сайта RustMaps.com)
  const [viewMode, setViewMode] = useState('interactive');
  // Качество/стиль подложки RustMaps: 'clean_hd' (imageUrl 1440px) | 'icons_hd' (imageIconUrl 1440px) | 'ultra_5k' (rawImageUrl 5000px) | 'rustplus'
  const [qualityMode, setQualityMode] = useState('clean_hd');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragMovedRef = useRef(false);
  const dragStart = useRef({ x: 0, y: 0, px: 0, py: 0 });
  const viewportRef = useRef(null);
  const mapCardRef = useRef(null);

  // Слои интерактивной карты
  const [layers, setLayers] = useState({
    grid: true,
    radtown: true,
    safe: true,
    offshore: true,
    quarry: true,
    cave: false,
    rock: false,
    metro: false,
    nature: false,
    players: true,
    events: true,
    vendors: true,
  });

  // Интерактивный выбор, поиск по РТ и тактическая линейка расстояний
  const [monumentSearch, setMonumentSearch] = useState('');
  const [selectedMonument, setSelectedMonument] = useState(null);
  const [selectedVendor, setSelectedVendor] = useState(null);
  const [hoverCoord, setHoverCoord] = useState(null); // { cx, cy, grid }
  const [rulerActive, setRulerActive] = useState(false);
  const [rulerPoints, setRulerPoints] = useState([]); // [{ cx, cy, grid }]

  const [mapStamp, setMapStamp] = useState(Date.now());
  const [imageLoading, setImageLoading] = useState(false);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);

  // Доступные реальные HD/5K URL из ответа RustMaps API v4
  const cleanHdUrl = rustMaps?.imageUrl || null;
  const iconsHdUrl = rustMaps?.imageIconUrl || null;
  const ultra5kUrl = rustMaps?.rawImageUrl || null;
  const fallbackThumbUrl = rustMaps?.thumbnailUrl || null;
  const hasAnyRustMapsImg = Boolean(cleanHdUrl || iconsHdUrl || ultra5kUrl || fallbackThumbUrl);

  // Выбор оптимального источника изображения карты высокого разрешения
  const effectiveSource = useMemo(() => {
    if (qualityMode === 'rustplus' && hasLiveRustPlusMap) {
      return { kind: 'rustplus', src: `/api/map/image?t=${mapStamp}`, label: 'Rust+ Live' };
    }
    if (qualityMode === 'ultra_5k' && ultra5kUrl) {
      return {
        kind: 'rustmaps',
        src: `/api/map/proxy-image?url=${encodeURIComponent(ultra5kUrl)}`,
        label: 'Ultra-HD 5K (1px = 1м)',
      };
    }
    if (qualityMode === 'icons_hd' && iconsHdUrl) {
      return {
        kind: 'rustmaps',
        src: `/api/map/proxy-image?url=${encodeURIComponent(iconsHdUrl)}`,
        label: 'HD + Иконки RustMaps (1440p)',
      };
    }
    if (cleanHdUrl) {
      return {
        kind: 'rustmaps',
        src: `/api/map/proxy-image?url=${encodeURIComponent(cleanHdUrl)}`,
        label: 'HD Чистая карта (1440p)',
      };
    }
    if (iconsHdUrl) {
      return {
        kind: 'rustmaps',
        src: `/api/map/proxy-image?url=${encodeURIComponent(iconsHdUrl)}`,
        label: 'HD + Иконки RustMaps (1440p)',
      };
    }
    if (ultra5kUrl) {
      return {
        kind: 'rustmaps',
        src: `/api/map/proxy-image?url=${encodeURIComponent(ultra5kUrl)}`,
        label: 'Ultra-HD 5K',
      };
    }
    if (hasLiveRustPlusMap) {
      return { kind: 'rustplus', src: `/api/map/image?t=${mapStamp}`, label: 'Rust+ Live' };
    }
    if (fallbackThumbUrl) {
      return {
        kind: 'rustmaps',
        src: `/api/map/proxy-image?url=${encodeURIComponent(fallbackThumbUrl)}`,
        label: 'Превью RustMaps',
      };
    }
    return { kind: 'none', src: null, label: '' };
  }, [
    qualityMode,
    hasLiveRustPlusMap,
    ultra5kUrl,
    iconsHdUrl,
    cleanHdUrl,
    fallbackThumbUrl,
    mapStamp,
  ]);

  const activeMapSrc = effectiveSource.src;
  const usingRustMapsCanvas = effectiveSource.kind === 'rustmaps';
  const isMapImageAvailable = Boolean(activeMapSrc && !imageLoadFailed);

  useEffect(() => {
    if (map?.updatedAt) setMapStamp(map.updatedAt);
  }, [map?.updatedAt]);

  // Сброс состояния при смене сервера или режима качества
  useEffect(() => {
    setImageLoadFailed(false);
    if (activeMapSrc) setImageLoading(true);
  }, [activeMapSrc]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSelectedVendor(null);
    setSelectedMonument(null);
    setRulerPoints([]);
  }, [info?.id, seed, mapSize]);

  // Автоматический опрос каждые 6 секунд, пока RustMaps генерирует свежую карту вайпа (generating=true)
  useEffect(() => {
    if (!rustMaps?.generating) return undefined;
    const timer = setInterval(() => {
      api('/map/refresh', { method: 'POST' }).catch(() => {});
    }, 6000);
    return () => clearInterval(timer);
  }, [rustMaps?.generating, info?.id]);

  // Синхронизация Fullscreen API браузера
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && mapCardRef.current) {
        await mapCardRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  };

  // Геометрия карты:
  // На всех рендерах RustMaps (rawImageUrl, imageUrl, imageIconUrl) отступ океана равен строго 500м с каждой стороны,
  // т.е. изображение охватывает worldSpan = mapSize + 1000 метров с центром (0, 0).
  const oceanMarginMeters = rustMaps?.oceanMargin || 500;

  const geometry = useMemo(() => {
    const effectiveSize = mapSize || 4000;
    if (usingRustMapsCanvas) {
      const worldSpan = effectiveSize + 2 * oceanMarginMeters;
      const playMarginPct = (oceanMarginMeters / worldSpan) * 100;
      const playSpanPct = (effectiveSize / worldSpan) * 100;
      return {
        effectiveSize,
        playLeftPct: playMarginPct,
        playTopPct: playMarginPct,
        playWidthPct: playSpanPct,
        playHeightPct: playSpanPct,
        centeredToPct: (cx, cy) => ({
          left: ((cx + worldSpan / 2) / worldSpan) * 100,
          top: ((worldSpan / 2 - cy) / worldSpan) * 100,
        }),
        rustPlusToPct: (rx, ry) => {
          const cx = rx - effectiveSize / 2;
          const cy = ry - effectiveSize / 2;
          return {
            left: ((cx + worldSpan / 2) / worldSpan) * 100,
            top: ((worldSpan / 2 - cy) / worldSpan) * 100,
          };
        },
        pctToCentered: (leftPct, topPct) => ({
          cx: (leftPct / 100) * worldSpan - worldSpan / 2,
          cy: worldSpan / 2 - (topPct / 100) * worldSpan,
        }),
      };
    }

    // Режим живого JPEG из Rust+
    const w = map?.width || 1000;
    const h = map?.height || 1000;
    const margin = map?.oceanMargin != null ? map.oceanMargin : 500;
    const playW = Math.max(1, w - 2 * margin);
    const playH = Math.max(1, h - 2 * margin);
    return {
      effectiveSize,
      playLeftPct: (margin / w) * 100,
      playTopPct: (margin / h) * 100,
      playWidthPct: (playW / w) * 100,
      playHeightPct: (playH / h) * 100,
      centeredToPct: (cx, cy) => {
        const rx = cx + effectiveSize / 2;
        const ry = cy + effectiveSize / 2;
        const px = margin + (rx / effectiveSize) * playW;
        const py = h - (margin + (ry / effectiveSize) * playH);
        return { left: (px / w) * 100, top: (py / h) * 100 };
      },
      rustPlusToPct: (rx, ry) => {
        const px = margin + (rx / effectiveSize) * playW;
        const py = h - (margin + (ry / effectiveSize) * playH);
        return { left: (px / w) * 100, top: (py / h) * 100 };
      },
      pctToCentered: (leftPct, topPct) => {
        const px = (leftPct / 100) * w;
        const py = (topPct / 100) * h;
        const rx = ((px - margin) / playW) * effectiveSize;
        const ry = ((h - py - margin) / playH) * effectiveSize;
        return { cx: rx - effectiveSize / 2, cy: ry - effectiveSize / 2 };
      },
    };
  }, [usingRustMapsCanvas, mapSize, oceanMarginMeters, map?.width, map?.height, map?.oceanMargin]);

  // Единый список монументов: из RustMaps API v4 (200+ объектов) ИЛИ из Rust+ при отсутствии RustMaps
  const allMonuments = useMemo(() => {
    const size = geometry.effectiveSize;
    if (Array.isArray(rustMaps?.monuments) && rustMaps.monuments.length > 0) {
      return rustMaps.monuments
        .map((m, i) => {
          const meta = classifyMonument(m.type, m.nameOverride);
          if (meta.cat === 'utility') return null; // пропускаем мелкие ЛЭП-столбы, чтобы не засорять карту
          const pos = geometry.centeredToPct(m.x, m.y);
          return {
            id: m.id || `rm-${i}`,
            rawType: m.type,
            label: meta.ru,
            cat: meta.cat,
            tier: meta.tier,
            badge: meta.badge,
            cx: Math.round(m.x),
            cy: Math.round(m.y),
            grid: centeredToGrid(m.x, m.y, size),
            left: pos.left,
            top: pos.top,
          };
        })
        .filter(Boolean);
    }

    if (Array.isArray(map?.monuments) && map.monuments.length > 0) {
      return map.monuments.map((m, i) => {
        const meta = classifyMonument(m.token);
        const cx = m.x - size / 2;
        const cy = m.y - size / 2;
        const pos = geometry.rustPlusToPct(m.x, m.y);
        return {
          id: `rp-${i}`,
          rawType: m.token,
          label: meta.ru,
          cat: meta.cat === 'utility' ? 'radtown' : meta.cat,
          tier: meta.tier,
          badge: meta.badge,
          cx: Math.round(cx),
          cy: Math.round(cy),
          grid: centeredToGrid(cx, cy, size),
          left: pos.left,
          top: pos.top,
        };
      });
    }
    return [];
  }, [rustMaps?.monuments, map?.monuments, geometry]);

  const monumentCounts = useMemo(() => {
    const counts = { radtown: 0, safe: 0, offshore: 0, quarry: 0, cave: 0, rock: 0, metro: 0, nature: 0 };
    for (const m of allMonuments) {
      if (counts[m.cat] !== undefined) counts[m.cat]++;
    }
    return counts;
  }, [allMonuments]);

  const visibleMonuments = useMemo(() => {
    const q = monumentSearch.trim().toLowerCase();
    return allMonuments.filter((m) => {
      if (selectedMonument && selectedMonument.id === m.id) return true;
      if (q) {
        return (
          m.label.toLowerCase().includes(q) ||
          m.rawType.toLowerCase().includes(q) ||
          m.grid.toLowerCase() === q
        );
      }
      // Если подложка уже с нарисованными иконками RustMaps — по умолчанию показываем выбранные дополнительные слои
      return Boolean(layers[m.cat]);
    });
  }, [allMonuments, layers, monumentSearch, selectedMonument]);

  const filteredDirectoryMonuments = useMemo(() => {
    const q = monumentSearch.trim().toLowerCase();
    const list = q
      ? allMonuments.filter(
          (m) =>
            m.label.toLowerCase().includes(q) ||
            m.rawType.toLowerCase().includes(q) ||
            m.grid.toLowerCase().includes(q)
        )
      : allMonuments.filter((m) => m.tier >= 1 || m.cat === 'rock' || m.cat === 'cave');
    return list.slice().sort((a, b) => b.tier - a.tier || a.label.localeCompare(b.label, 'ru'));
  }, [allMonuments, monumentSearch]);

  // Плавный фокус на точку (в процентах 0..100 на холсте)
  const focusPercentPosition = (leftPct, topPct, targetZoom = 3.2) => {
    if (!viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const z = Math.min(10, Math.max(1.8, targetZoom));
    const dx = ((50 - leftPct) / 100) * rect.width * z;
    const dy = ((50 - topPct) / 100) * rect.height * z;
    setZoom(z);
    setPan({ x: dx, y: dy });
  };

  const focusMonument = (m) => {
    setViewMode('interactive');
    setSelectedMonument(m);
    if (!layers[m.cat]) {
      setLayers((prev) => ({ ...prev, [m.cat]: true }));
    }
    setTimeout(() => focusPercentPosition(m.left, m.top, 3.6), 20);
  };

  // Фокус на цель из вкладки Торговых автоматов (координаты Rust+)
  useEffect(() => {
    if (!focusedTarget || !viewportRef.current || !isMapImageAvailable) return;
    const pos = geometry.rustPlusToPct(focusedTarget.x, focusedTarget.y);
    focusPercentPosition(pos.left, pos.top, 3.0);
    if (focusedTarget.vendorId) {
      const v = (state.vending || []).find((x) => x.id === focusedTarget.vendorId);
      if (v) setSelectedVendor(v);
    }
    onClearFocus?.();
  }, [focusedTarget, geometry, state.vending, onClearFocus, isMapImageAvailable]);

  // Зум колёсиком мыши ОТНОСИТЕЛЬНО КУРСОРА (до 10x для 5K карты!)
  const handleWheel = (e) => {
    if (!isMapImageAvailable || !viewportRef.current) return;
    e.preventDefault();
    const rect = viewportRef.current.getBoundingClientRect();
    const cursorOffsetX = e.clientX - (rect.left + rect.width / 2);
    const cursorOffsetY = e.clientY - (rect.top + rect.height / 2);

    const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
    setZoom((prevZoom) => {
      const nextZoom = Math.min(10, Math.max(1, +(prevZoom * factor).toFixed(3)));
      if (nextZoom === 1) {
        setPan({ x: 0, y: 0 });
      } else {
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: cursorOffsetX - (cursorOffsetX - prevPan.x) * ratio,
          y: cursorOffsetY - (cursorOffsetY - prevPan.y) * ratio,
        }));
      }
      return nextZoom;
    });
  };

  // Вычисление мировых координат под курсором мыши
  const eventToMapCoords = (e) => {
    if (!viewportRef.current) return null;
    const rect = viewportRef.current.getBoundingClientRect();
    const cxScreen = e.clientX - (rect.left + rect.width / 2);
    const cyScreen = e.clientY - (rect.top + rect.height / 2);
    const unscaledX = (cxScreen - pan.x) / zoom + rect.width / 2;
    const unscaledY = (cyScreen - pan.y) / zoom + rect.height / 2;
    const leftPct = (unscaledX / rect.width) * 100;
    const topPct = (unscaledY / rect.height) * 100;
    if (leftPct < 0 || leftPct > 100 || topPct < 0 || topPct > 100) return null;
    const { cx, cy } = geometry.pctToCentered(leftPct, topPct);
    return {
      leftPct,
      topPct,
      cx: Math.round(cx),
      cy: Math.round(cy),
      grid: centeredToGrid(cx, cy, geometry.effectiveSize),
    };
  };

  const onPointerDown = (e) => {
    if (!isMapImageAvailable || e.target.closest('button') || e.target.closest('a')) return;
    setDragging(true);
    dragMovedRef.current = false;
    dragStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  };

  const onPointerMove = (e) => {
    if (isMapImageAvailable) {
      const c = eventToMapCoords(e);
      if (c) setHoverCoord(c);
    }
    if (!dragging) return;
    const dx = e.clientX - dragStart.current.x;
    const dy = e.clientY - dragStart.current.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragMovedRef.current = true;
    }
    setPan({
      x: dragStart.current.px + dx,
      y: dragStart.current.py + dy,
    });
  };

  const onPointerUp = (e) => {
    const wasDragging = dragging;
    const moved = dragMovedRef.current;
    setDragging(false);

    if (wasDragging && !moved && rulerActive && isMapImageAvailable) {
      const pt = eventToMapCoords(e);
      if (pt) {
        setRulerPoints((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]));
      }
    }
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSelectedMonument(null);
  };

  const gridCols = mapSize ? Math.max(4, Math.floor(mapSize / 146.25)) : null;
  const eventMarkers = (state.markers || []).filter((m) => EVENT_BADGE[m.typeName]);
  const playerMarkers = state.team?.members || [];
  const vendors = state.vending || [];

  // Расчёт дистанции по тактической линейке
  const rulerMeasurement = useMemo(() => {
    if (rulerPoints.length < 2) return null;
    const [a, b] = rulerPoints;
    const distMeters = Math.round(Math.hypot(b.cx - a.cx, b.cy - a.cy));
    const walkSec = Math.round(distMeters / 5.5); // спринт ~5.5 м/с
    const miniSec = Math.round(distMeters / 30); // миникоптер ~30 м/с
    return { a, b, distMeters, walkSec, miniSec };
  }, [rulerPoints]);

  // Контрмасштабирование иконок при сильном зуме, чтобы на 5K карте метки были аккуратными и чёткими
  const pinInverseScale = 1 / Math.pow(Math.max(1, zoom), 0.72);

  const clearEvents = async () => {
    await api('/events', { method: 'DELETE' }).catch(() => {});
  };

  const refreshMapData = async () => {
    try {
      await api('/map/refresh', { method: 'POST' });
      setImageLoadFailed(false);
      setMapStamp(Date.now());
      notify?.('Интерактивная карта и данные сервера обновлены', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const toggleLayer = (k) => setLayers((prev) => ({ ...prev, [k]: !prev[k] }));

  return (
    <div className="space-y-4">
      {/* Шапка выбранного сервера */}
      <div className="p-3 rounded-2xl bg-card border border-line flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {onOpenServers && (
            <button
              type="button"
              onClick={onOpenServers}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-elevated hover:bg-accent hover:text-accent-fg border border-line transition shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Список серверов
            </button>
          )}

          {info ? (
            <>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase border ${
                  info.category === 'official'
                    ? 'bg-sky-500/15 text-sky-300 border-sky-400/40'
                    : info.category === 'community'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40'
                    : 'bg-amber-500/15 text-amber-300 border-amber-400/40'
                }`}
              >
                {info.category === 'official'
                  ? 'Официальный'
                  : info.category === 'community'
                  ? 'Community'
                  : 'Модовый'}
              </span>
              <span className="text-xs sm:text-sm font-extrabold text-ink truncate">
                {info.name}
              </span>
            </>
          ) : (
            <span className="text-xs text-muted">Сервер ещё не выбран — откройте список серверов</span>
          )}
        </div>

        {info && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-elevated/80 border border-line">
              <Clock className="w-3.5 h-3.5 text-accent" />
              <span className="text-muted">Вайп:</span>
              <b className="text-ink">{info.wipeTime ? formatWipeAgo(info.wipeTime) : 'Нет данных'}</b>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-elevated/80 border border-line font-mono">
              <Users className="w-3.5 h-3.5 text-accent" />
              <b className="text-ink">{info.players}</b>/{info.maxPlayers}
              {info.queuedPlayers > 0 && (
                <span className="text-accent font-bold">(+{info.queuedPlayers})</span>
              )}
            </span>
          </div>
        )}
      </div>

      {/* Панель переключения режима интерактивной карты (Нативная HD/5K vs Встроенный виджет RustMaps.com) + качество */}
      <div className="p-3 rounded-2xl bg-card border border-line flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Переключатель режима интеграции RustMaps */}
          <div className="inline-flex p-1 rounded-xl bg-elevated border border-line gap-1">
            <button
              type="button"
              onClick={() => setViewMode('interactive')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                viewMode === 'interactive'
                  ? 'bg-accent text-accent-fg shadow'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Интерактивная HD / 5K
            </button>
            {rustMaps?.url && (
              <button
                type="button"
                onClick={() => setViewMode('embed')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  viewMode === 'embed'
                    ? 'bg-accent text-accent-fg shadow'
                    : 'text-muted hover:text-ink'
                }`}
                title="Открыть оригинальный WebGL-виджет сайта RustMaps.com прямо внутри приложения"
              >
                <Globe className="w-3.5 h-3.5" />
                Виджет RustMaps.com
              </button>
            )}
          </div>

          {/* Переключатель разрешения и стиля карты */}
          {viewMode === 'interactive' && (hasAnyRustMapsImg || hasLiveRustPlusMap) && (
            <div className="inline-flex flex-wrap p-1 rounded-xl bg-elevated border border-line gap-1">
              {cleanHdUrl && (
                <button
                  type="button"
                  onClick={() => setQualityMode('clean_hd')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    qualityMode === 'clean_hd'
                      ? 'bg-card text-ink border border-accent/60 shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                  title="Чёткая чистая карта 1440×1440 с интерактивными векторными маркерами"
                >
                  HD Чистая
                </button>
              )}
              {iconsHdUrl && (
                <button
                  type="button"
                  onClick={() => setQualityMode('icons_hd')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    qualityMode === 'icons_hd'
                      ? 'bg-card text-ink border border-accent/60 shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                  title="Карта 1440×1440 с фирменными иконками RustMaps"
                >
                  HD + Иконки
                </button>
              )}
              {ultra5kUrl && (
                <button
                  type="button"
                  onClick={() => setQualityMode('ultra_5k')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition ${
                    qualityMode === 'ultra_5k'
                      ? 'bg-accent/20 text-accent border border-accent shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                  title="Максимальное разрешение 5000×5000 (1 пиксель = 1 метр) для 10-кратного зума без потери чёткости"
                >
                  Ultra-HD 5K
                </button>
              )}
              {hasLiveRustPlusMap && (
                <button
                  type="button"
                  onClick={() => setQualityMode('rustplus')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    qualityMode === 'rustplus'
                      ? 'bg-card text-ink border border-accent/60 shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  Rust+ JPEG
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {rustMaps?.isCustomMap && (
            <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-purple-500/20 text-purple-300 border border-purple-400/40">
              Кастомная карта
            </span>
          )}
          <span className="text-xs font-mono text-muted">
            Размер: <b className="text-ink">{mapSize || '—'}</b> • Seed:{' '}
            <b className="text-ink">{seed !== null ? seed : '—'}</b>
          </span>

          {rustMaps?.url ? (
            <a
              href={rustMaps.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-elevated hover:border-accent border border-line text-ink transition"
              title="Открыть страницу карты на сайте RustMaps.com в новой вкладке"
            >
              RustMaps.com
              <ExternalLink className="w-3.5 h-3.5 text-accent" />
            </a>
          ) : rustMaps?.generating ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/15 border border-amber-400/40 text-amber-300">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              Генерируется...
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-elevated border border-line text-muted">
              <MapPinOff className="w-3.5 h-3.5" />
              Карта недоступна
            </span>
          )}
        </div>
      </div>

      {/* Живые события Rust+ (если подключён протокол Rust+) */}
      {state.rustplusConnected && (state.activeEvents || []).length > 0 && (
        <div className="p-2.5 rounded-2xl bg-card border border-line flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-muted flex items-center gap-1.5 px-1">
            <Crosshair className="w-3.5 h-3.5 text-accent" />
            Активные события:
          </span>
          {state.activeEvents.map((ev) => {
            const meta = EVENT_BADGE[ev.type] || { emoji: '📍', cls: 'bg-accent text-white' };
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => {
                  setViewMode('interactive');
                  const pos = geometry.rustPlusToPct(ev.x, ev.y);
                  focusPercentPosition(pos.left, pos.top, 2.8);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border shadow-sm transition hover:scale-105 ${meta.cls}`}
              >
                <span>{meta.emoji}</span>
                <span>{ev.label}</span>
                {ev.grid && <span className="opacity-85 font-mono">[{ev.grid}]</span>}
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Главный контейнер интерактивной карты (занимает 8 из 12 колонок или весь экран в Fullscreen) */}
        <div
          ref={mapCardRef}
          className={`xl:col-span-8 rounded-2xl bg-card border border-line overflow-hidden flex flex-col ${
            isFullscreen ? 'fixed inset-0 z-50 rounded-none border-0' : ''
          }`}
        >
          {viewMode === 'embed' && rustMaps?.url ? (
            /* ВСТРОЕННЫЙ ИНТЕРАКТИВНЫЙ ВИДЖЕТ САЙТА RUSTMAPS.COM ПРЯМО В ПРИЛОЖЕНИИ */
            <div className="flex flex-col flex-1 min-h-[72vh] h-full">
              <div className="p-2.5 border-b border-line bg-panel/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Globe className="w-4 h-4 text-accent" />
                  <span className="font-bold text-ink">
                    Интерактивная карта RustMaps.com (встроена в приложение)
                  </span>
                  <span className="text-muted hidden sm:inline">
                    — доступно управление всеми слоями, спавнами и подземными туннелями RustMaps
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('interactive')}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-elevated border border-line hover:border-accent text-ink"
                  >
                    ← Нативная 5K карта
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="p-1.5 rounded-lg bg-card border border-line hover:border-accent text-ink"
                    title={isFullscreen ? 'Выйти из полного экрана' : 'На весь экран'}
                  >
                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <iframe
                src={rustMaps.url}
                title={`Интерактивная карта RustMaps ${mapSize}_${seed}`}
                className="w-full flex-1 min-h-[70vh] bg-[#0b1f28] border-0"
                allow="fullscreen; clipboard-write"
              />
            </div>
          ) : (
            /* НАТИВНАЯ ВЫСОКОЧЁТКАЯ (HD / ULTRA-HD 5K) ИНТЕРАКТИВНАЯ КАРТА В ПРИЛОЖЕНИИ */
            <>
              {/* Панель слоёв, линейки и управления масштабом */}
              <div className="p-2.5 border-b border-line flex flex-wrap items-center justify-between gap-2 bg-panel/60">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Layers className="w-4 h-4 text-muted mr-0.5 shrink-0" />
                  <button
                    type="button"
                    disabled={!isMapImageAvailable || !gridCols}
                    onClick={() => toggleLayer('grid')}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition disabled:opacity-40 ${
                      layers.grid && gridCols
                        ? 'bg-accent text-accent-fg border-accent'
                        : 'bg-card text-muted border-line hover:text-ink'
                    }`}
                  >
                    Сетка
                  </button>

                  {allMonuments.length > 0 &&
                    Object.entries(MONUMENT_CATEGORY_META).map(([catKey, meta]) => {
                      const cnt = monumentCounts[catKey] || 0;
                      if (!cnt) return null;
                      return (
                        <button
                          key={catKey}
                          type="button"
                          onClick={() => toggleLayer(catKey)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition inline-flex items-center gap-1 ${
                            layers[catKey]
                              ? 'bg-elevated text-ink border-accent shadow-sm'
                              : 'bg-card/70 text-muted border-line hover:text-ink'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
                          <span>{meta.label}</span>
                          <span className="opacity-70 font-mono text-[10px]">{cnt}</span>
                        </button>
                      );
                    })}

                  {state.rustplusConnected &&
                    [
                      ['players', 'Команда'],
                      ['events', 'События'],
                      ['vendors', `Автоматы (${vendors.length})`],
                    ].map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => toggleLayer(key)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition ${
                          layers[key]
                            ? 'bg-accent text-accent-fg border-accent'
                            : 'bg-card text-muted border-line hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                </div>

                {/* Кнопки линейки, зума и полноэкранного режима */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={!isMapImageAvailable}
                    onClick={() => {
                      setRulerActive((v) => !v);
                      setRulerPoints([]);
                    }}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 transition disabled:opacity-40 ${
                      rulerActive
                        ? 'bg-amber-400 text-black border-amber-200'
                        : 'bg-card border-line text-ink hover:border-accent'
                    }`}
                    title="Измерить расстояние между двумя точками на карте"
                  >
                    <Ruler className="w-3.5 h-3.5" />
                    Линейка
                  </button>

                  <span className="px-1.5 py-1 text-[11px] font-mono text-muted hidden sm:inline">
                    {zoom.toFixed(1)}×
                  </span>

                  <button
                    type="button"
                    disabled={!isMapImageAvailable}
                    onClick={() => setZoom((z) => Math.min(10, +(z * 1.35).toFixed(2)))}
                    className="p-1.5 rounded-lg bg-card border border-line hover:border-accent disabled:opacity-40"
                    title="Приблизить (до 10×)"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!isMapImageAvailable}
                    onClick={() =>
                      setZoom((z) => {
                        const n = Math.max(1, +(z / 1.35).toFixed(2));
                        if (n === 1) setPan({ x: 0, y: 0 });
                        return n;
                      })
                    }
                    className="p-1.5 rounded-lg bg-card border border-line hover:border-accent disabled:opacity-40"
                    title="Отдалить"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!isMapImageAvailable}
                    onClick={resetView}
                    className="p-1.5 rounded-lg bg-card border border-line hover:border-accent disabled:opacity-40"
                    title="Сбросить масштаб"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={refreshMapData}
                    className="p-1.5 rounded-lg bg-card border border-line hover:border-accent"
                    title="Обновить карту"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="p-1.5 rounded-lg bg-card border border-line hover:border-accent"
                    title={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}
                  >
                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Холст интерактивной карты */}
              <div
                ref={viewportRef}
                onWheel={handleWheel}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerLeave={() => {
                  setDragging(false);
                  setHoverCoord(null);
                }}
                className={`relative w-full mx-auto overflow-hidden select-none touch-none ${
                  isFullscreen ? 'flex-1 h-full' : 'aspect-square max-h-[76vh]'
                } ${
                  isMapImageAvailable
                    ? rulerActive
                      ? 'cursor-crosshair bg-[#0d2b36]'
                      : 'cursor-grab active:cursor-grabbing bg-[#0d2b36]'
                    : 'flex items-center justify-center bg-elevated/40'
                }`}
              >
                {isMapImageAvailable ? (
                  <div
                    className="relative w-full h-full flex items-center justify-center"
                    style={{
                      transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                      transformOrigin: 'center center',
                      willChange: 'transform',
                    }}
                  >
                    {/* Квадратный контейнер строго 1:1 по геометрии карты RustMaps */}
                    <div className="relative aspect-square h-full max-w-full max-h-full">
                      <img
                        src={activeMapSrc}
                        alt={info?.name ? `Карта ${info.name}` : 'Интерактивная карта Rust'}
                        draggable={false}
                        decoding="async"
                        onLoad={() => setImageLoading(false)}
                        onError={() => {
                          setImageLoading(false);
                          setImageLoadFailed(true);
                        }}
                        className="w-full h-full object-contain pointer-events-none"
                        style={{ imageRendering: 'auto' }}
                      />

                      {/* Координатная сетка Rust (строго по игровой зоне без 500м каймы океана) */}
                      {layers.grid && gridCols && (
                        <div
                          className="absolute pointer-events-none border border-white/25"
                          style={{
                            left: `${geometry.playLeftPct}%`,
                            top: `${geometry.playTopPct}%`,
                            width: `${geometry.playWidthPct}%`,
                            height: `${geometry.playHeightPct}%`,
                            backgroundSize: `${100 / gridCols}% ${100 / gridCols}%`,
                            backgroundImage:
                              'linear-gradient(to right, rgba(255,255,255,0.17) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.17) 1px, transparent 1px)',
                          }}
                        >
                          {Array.from({ length: gridCols }, (_, c) =>
                            zoom >= 2.2 || c % 2 === 0 ? (
                              <span
                                key={`c-${c}`}
                                className="absolute top-0.5 font-mono font-bold text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                                style={{
                                  left: `${((c + 0.18) / gridCols) * 100}%`,
                                  fontSize: `${Math.max(4.5, 9 * pinInverseScale)}px`,
                                }}
                              >
                                {colLetters(c)}
                              </span>
                            ) : null
                          )}
                          {Array.from({ length: gridCols }, (_, r) =>
                            zoom >= 2.2 || r % 2 === 0 ? (
                              <span
                                key={`r-${r}`}
                                className="absolute left-0.5 font-mono font-bold text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                                style={{
                                  top: `${((r + 0.12) / gridCols) * 100}%`,
                                  fontSize: `${Math.max(4.5, 9 * pinInverseScale)}px`,
                                }}
                              >
                                {r}
                              </span>
                            ) : null
                          )}
                        </div>
                      )}

                      {/* Линия тактической линейки на карте */}
                      {rulerPoints.length > 0 && (
                        <svg
                          viewBox="0 0 100 100"
                          preserveAspectRatio="none"
                          className="absolute inset-0 w-full h-full pointer-events-none z-30"
                        >
                          {rulerPoints.length === 2 && (
                            <line
                              x1={rulerPoints[0].leftPct}
                              y1={rulerPoints[0].topPct}
                              x2={rulerPoints[1].leftPct}
                              y2={rulerPoints[1].topPct}
                              stroke="#fbbf24"
                              strokeWidth={0.35 * pinInverseScale}
                              strokeDasharray={`${0.8 * pinInverseScale} ${0.5 * pinInverseScale}`}
                            />
                          )}
                          {rulerPoints.map((pt, idx) => (
                            <circle
                              key={idx}
                              cx={pt.leftPct}
                              cy={pt.topPct}
                              r={0.65 * pinInverseScale}
                              fill="#fbbf24"
                              stroke="#000"
                              strokeWidth={0.2 * pinInverseScale}
                            />
                          ))}
                        </svg>
                      )}

                      {/* Интерактивные векторные маркеры всех монументов, пещер, карьеров и God Rocks из RustMaps API v4 */}
                      {visibleMonuments.map((m) => {
                        const isSel = selectedMonument?.id === m.id;
                        const catMeta = MONUMENT_CATEGORY_META[m.cat] || MONUMENT_CATEGORY_META.radtown;
                        const showFullLabel =
                          isSel ||
                          zoom >= 2.1 ||
                          m.tier >= 2 ||
                          m.cat === 'safe' ||
                          m.cat === 'offshore' ||
                          Boolean(monumentSearch.trim());

                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMonument(isSel ? null : m);
                            }}
                            title={`${m.label} [${m.grid}] (${m.cx}, ${m.cy})`}
                            className={`absolute flex items-center gap-1 rounded-full border shadow-md transition-colors ${
                              isSel
                                ? 'z-40 bg-accent text-white border-white ring-2 ring-amber-300 px-2 py-0.5'
                                : showFullLabel
                                ? 'z-20 bg-black/80 hover:bg-black text-white border-white/30 px-1.5 py-0.5'
                                : `z-10 w-5 h-5 justify-center ${catMeta.cls}`
                            }`}
                            style={{
                              left: `${m.left}%`,
                              top: `${m.top}%`,
                              transform: `translate(-50%, -50%) scale(${
                                isSel ? pinInverseScale * 1.12 : pinInverseScale
                              })`,
                            }}
                          >
                            <span className="text-[10px] leading-none">{m.badge}</span>
                            {showFullLabel && (
                              <span className="text-[10px] font-bold whitespace-nowrap leading-none">
                                {m.label}
                              </span>
                            )}
                          </button>
                        );
                      })}

                      {/* Живые торговые автоматы Rust+ */}
                      {state.rustplusConnected &&
                        layers.vendors &&
                        vendors.map((v) => {
                          const pos = geometry.rustPlusToPct(v.x, v.y);
                          const isSel = selectedVendor?.id === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedVendor(v);
                              }}
                              title={`${v.name} [${v.grid}]`}
                              className={`absolute w-4 h-4 rounded-full flex items-center justify-center border shadow ${
                                isSel
                                  ? 'bg-accent text-white border-white z-40 ring-2 ring-white'
                                  : v.outOfStock
                                  ? 'bg-neutral-600/85 text-white/70 border-neutral-300/50 z-20'
                                  : 'bg-emerald-500 text-black border-emerald-950 z-20'
                              }`}
                              style={{
                                left: `${pos.left}%`,
                                top: `${pos.top}%`,
                                transform: `translate(-50%, -50%) scale(${pinInverseScale})`,
                              }}
                            >
                              <Store className="w-2.5 h-2.5" />
                            </button>
                          );
                        })}

                      {/* Живые игроки отряда Rust+ */}
                      {state.rustplusConnected &&
                        layers.players &&
                        playerMarkers.map((p) => {
                          const pos = geometry.rustPlusToPct(p.x, p.y);
                          return (
                            <div
                              key={p.steamId}
                              className="absolute z-30 pointer-events-none flex flex-col items-center"
                              style={{
                                left: `${pos.left}%`,
                                top: `${pos.top}%`,
                                transform: `translate(-50%, -50%) scale(${pinInverseScale})`,
                              }}
                            >
                              <span
                                className={`w-3.5 h-3.5 rounded-full border-2 border-white shadow ${
                                  !p.isAlive
                                    ? 'bg-red-500'
                                    : p.isOnline
                                    ? 'bg-lime-400'
                                    : 'bg-neutral-400'
                                }`}
                              />
                              <span className="mt-0.5 px-1.5 py-0.2 rounded bg-black/80 text-[10px] font-bold text-white whitespace-nowrap">
                                {p.name}
                              </span>
                            </div>
                          );
                        })}

                      {/* Живые события Rust+ (Cargo, Heli, Chinook, Crate, Airdrop) */}
                      {state.rustplusConnected &&
                        layers.events &&
                        eventMarkers.map((ev) => {
                          const pos = geometry.rustPlusToPct(ev.x, ev.y);
                          const meta = EVENT_BADGE[ev.typeName] || {
                            emoji: '📍',
                            cls: 'bg-accent text-white',
                          };
                          return (
                            <div
                              key={ev.id}
                              title={`${meta.label} [${ev.grid || ''}]`}
                              className="absolute z-40 pointer-events-none flex flex-col items-center"
                              style={{
                                left: `${pos.left}%`,
                                top: `${pos.top}%`,
                                transform: `translate(-50%, -50%) scale(${pinInverseScale})`,
                              }}
                            >
                              <span
                                className={`w-7 h-7 rounded-full border-2 flex items-center justify-center text-sm shadow-lg animate-bounce ${meta.cls}`}
                              >
                                {meta.emoji}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-black/85 text-[9px] font-bold text-white whitespace-nowrap">
                                {meta.label} {ev.grid ? `[${ev.grid}]` : ''}
                              </span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                ) : rustMaps?.generating ? (
                  /* Автоматическая генерация свежего сида на RustMaps */
                  <div className="p-8 text-center flex flex-col items-center justify-center gap-3 max-w-md">
                    <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-400/40 text-amber-300">
                      <RefreshCw className="w-10 h-10 animate-spin" />
                    </div>
                    <div className="text-base font-extrabold text-ink">
                      Генерируем HD-карту на RustMaps...
                    </div>
                    <p className="text-xs text-muted">
                      Этот сид только что отправлен на бесплатный рендер в RustMaps (обычно занимает 20–50 секунд). Карта загрузится автоматически — обновлять страницу не нужно.
                    </p>
                    {(mapSize || seed !== null) && (
                      <div className="text-xs font-mono text-muted">
                        {mapSize ? `Размер: ${mapSize}` : ''}{' '}
                        {seed !== null ? `${mapSize ? '• ' : ''}Seed: ${seed}` : ''}
                      </div>
                    )}
                  </div>
                ) : (
                  /* Заглушка «Карта недоступна» (когда сервер использует закрытый файл со стороннего хостинга) */
                  <div className="p-8 text-center flex flex-col items-center justify-center gap-3 max-w-md">
                    <div className="p-4 rounded-2xl bg-card border border-line text-muted">
                      <MapPinOff className="w-10 h-10" />
                    </div>
                    <div className="text-base font-extrabold text-ink">Карта недоступна</div>
                    <p className="text-xs text-muted">
                      {!state.apiKeysStatus?.rustMapsKeyConfigured
                        ? 'Укажите бесплатный RUSTMAPS_API_KEY во вкладке «Серверы» или в Настройках, чтобы загружать HD / 5K интерактивные карты RustMaps.'
                        : 'Сервер использует закрытый файл карты со стороннего хостинга или не отвечает по протоколу A2S_RULES.'}
                    </p>
                    <button
                      type="button"
                      onClick={refreshMapData}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-elevated hover:border-accent border border-line text-ink transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Повторить опрос карты
                    </button>
                    {(mapSize || seed !== null) && (
                      <div className="text-xs font-mono text-muted">
                        {mapSize ? `Размер: ${mapSize}` : ''}{' '}
                        {seed !== null ? `${mapSize ? '• ' : ''}Seed: ${seed}` : ''}
                      </div>
                    )}
                  </div>
                )}

                {/* Индикатор загрузки Ultra-HD 5K текстуры */}
                {imageLoading && isMapImageAvailable && (
                  <div className="absolute top-3 left-3 px-3 py-1.5 rounded-xl bg-black/75 backdrop-blur border border-white/15 text-xs font-semibold text-white flex items-center gap-2 z-40 pointer-events-none">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-accent" />
                    Загрузка {effectiveSource.label}...
                  </div>
                )}

                {/* HUD координат под курсором и активного режима */}
                {isMapImageAvailable && (
                  <div className="absolute bottom-3 right-3 px-2.5 py-1.5 rounded-xl bg-black/75 backdrop-blur border border-white/15 text-[11px] font-mono text-white flex items-center gap-2 z-30 pointer-events-none">
                    <span className="text-amber-300 font-bold">{effectiveSource.label}</span>
                    {hoverCoord && (
                      <>
                        <span className="opacity-40">|</span>
                        <span>
                          Квадрат <b className="text-emerald-300">[{hoverCoord.grid}]</b>
                        </span>
                        <span className="text-white/75 hidden sm:inline">
                          ({hoverCoord.cx}, {hoverCoord.cy})
                        </span>
                      </>
                    )}
                  </div>
                )}

                {/* HUD тактической линейки расстояний */}
                {rulerActive && isMapImageAvailable && (
                  <div className="absolute top-3 right-3 p-2.5 rounded-xl bg-black/85 backdrop-blur border border-amber-400/50 text-xs text-white z-40 max-w-xs space-y-1">
                    <div className="font-bold text-amber-300 flex items-center justify-between gap-3">
                      <span className="flex items-center gap-1.5">
                        <Ruler className="w-3.5 h-3.5" /> Тактическая линейка
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRulerPoints([]);
                          setRulerActive(false);
                        }}
                        className="text-[11px] px-1.5 py-0.2 rounded bg-white/10 hover:bg-white/20"
                      >
                        ✕
                      </button>
                    </div>
                    {rulerMeasurement ? (
                      <div className="space-y-0.5 font-mono text-[11px]">
                        <div>
                          [{rulerMeasurement.a.grid}] → [{rulerMeasurement.b.grid}]:{' '}
                          <b className="text-amber-300 text-xs">{rulerMeasurement.distMeters} м</b>
                        </div>
                        <div className="text-white/75">
                          Бегом: ~{Math.floor(rulerMeasurement.walkSec / 60)}м{' '}
                          {rulerMeasurement.walkSec % 60}с • Мини: ~{rulerMeasurement.miniSec}с
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-white/75">
                        {rulerPoints.length === 0
                          ? 'Кликните первую точку на карте'
                          : `Точка А [${rulerPoints[0].grid}] выбрана — кликните точку Б`}
                      </div>
                    )}
                  </div>
                )}

                {/* Карточка выбранного монумента / пещеры / билд-скалы */}
                {selectedMonument && !selectedVendor && (
                  <div className="absolute bottom-3 left-3 p-3 rounded-2xl bg-panel/95 backdrop-blur border border-accent/60 shadow-2xl z-40 max-w-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-extrabold text-ink flex items-center gap-1.5">
                          <span>{selectedMonument.badge}</span>
                          <span>{selectedMonument.label}</span>
                        </div>
                        <div className="text-[11px] font-mono text-muted mt-0.5">
                          Квадрат: <b className="text-accent">[{selectedMonument.grid}]</b> • X:{' '}
                          {selectedMonument.cx}, Y: {selectedMonument.cy}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedMonument(null)}
                        className="text-xs px-2 py-0.5 rounded bg-elevated text-muted hover:text-ink"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}

                {/* Попап выбранного торгового автомата (при подключении Rust+) */}
                {selectedVendor && (
                  <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-80 p-3 rounded-2xl bg-panel/95 backdrop-blur border border-line shadow-2xl z-40">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-emerald-400" />
                          {selectedVendor.name}
                          <span className="font-mono text-accent">[{selectedVendor.grid}]</span>
                        </div>
                        <div className="text-[11px] text-muted">
                          Лотов: {selectedVendor.orders?.length || 0}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedVendor(null)}
                        className="text-xs px-2 py-0.5 rounded bg-elevated text-muted hover:text-ink"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="mt-2 max-h-40 overflow-y-auto space-y-1.5 pr-1">
                      {(selectedVendor.orders || []).map((o, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 text-xs p-1.5 rounded-lg bg-card border border-line"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-ink truncate">
                              {formatNum(o.quantity)}× {o.itemName}
                            </div>
                            <div className="text-[10px] text-muted">
                              В наличии: {o.amountInStock}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-bold text-accent">{formatNum(o.costPerItem)}</span>
                            <div className="text-[10px] text-muted truncate max-w-[90px]">
                              {o.currencyName}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Правая панель (4 из 12 колонок): Навигатор по РТ/пещерам/God Rocks + Биомы RustMaps + Отряд и События */}
        <div className="xl:col-span-4 space-y-4 flex flex-col">
          {/* Интерактивный навигатор по объектам карты из RustMaps */}
          {allMonuments.length > 0 && (
            <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink flex items-center gap-1.5">
                  <MapIcon className="w-4 h-4 text-accent" />
                  Объекты на карте ({allMonuments.length})
                </h3>
                <span className="text-[11px] text-muted">Клик → фокус</span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={monumentSearch}
                  onChange={(e) => setMonumentSearch(e.target.value)}
                  placeholder="Найти РТ, пещеру, карьер, God Rock или квадрат (M14)..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
                />
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                {filteredDirectoryMonuments.length === 0 ? (
                  <p className="text-xs text-muted py-3 text-center">Объекты не найдены</p>
                ) : (
                  filteredDirectoryMonuments.slice(0, 80).map((m) => {
                    const isSel = selectedMonument?.id === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => focusMonument(m)}
                        className={`w-full px-2.5 py-1.5 rounded-xl border text-left text-xs flex items-center justify-between gap-2 transition ${
                          isSel
                            ? 'bg-accent/20 border-accent text-ink'
                            : 'bg-elevated/60 hover:bg-elevated border-line text-ink'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span>{m.badge}</span>
                          <span className="font-semibold truncate">{m.label}</span>
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-card border border-line font-mono text-[11px] text-accent shrink-0">
                          {m.grid}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Биомы и статистика генерации мира из RustMaps API v4 */}
          {rustMaps?.stats && (
            <div className="p-4 rounded-2xl bg-card border border-line space-y-3">
              <h3 className="text-sm font-bold text-ink flex items-center gap-1.5">
                <Mountain className="w-4 h-4 text-accent" />
                Биомы и ландшафт (RustMaps)
              </h3>

              {rustMaps.stats.biomes && (
                <div className="space-y-2">
                  <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-elevated">
                    {BIOME_META.map((b) => {
                      const pct = Number(rustMaps.stats.biomes[b.key] || 0);
                      if (pct <= 0.2) return null;
                      return (
                        <div
                          key={b.key}
                          className={b.cls}
                          style={{ width: `${pct}%` }}
                          title={`${b.label}: ${pct.toFixed(1)}%`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                    {BIOME_META.map((b) => {
                      const pct = Number(rustMaps.stats.biomes[b.key] || 0);
                      if (pct <= 0.2) return null;
                      return (
                        <span key={b.key} className="inline-flex items-center gap-1 text-muted">
                          <span className={`w-2 h-2 rounded-full ${b.cls}`} />
                          <span>{b.label}:</span>
                          <b className="text-ink font-mono">{Math.round(pct)}%</b>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 text-xs">
                {rustMaps.stats.landPercentage != null && (
                  <div className="p-2 rounded-xl bg-elevated/60 border border-line">
                    <div className="text-[10px] text-muted">Суша</div>
                    <div className="font-mono font-bold text-ink">{rustMaps.stats.landPercentage}%</div>
                  </div>
                )}
                {rustMaps.stats.buildableRocks != null && (
                  <div className="p-2 rounded-xl bg-elevated/60 border border-line">
                    <div className="text-[10px] text-muted">Билд-скалы</div>
                    <div className="font-mono font-bold text-ink">{rustMaps.stats.buildableRocks}</div>
                  </div>
                )}
                {rustMaps.stats.islands != null && (
                  <div className="p-2 rounded-xl bg-elevated/60 border border-line">
                    <div className="text-[10px] text-muted">Острова</div>
                    <div className="font-mono font-bold text-ink">{rustMaps.stats.islands}</div>
                  </div>
                )}
                {rustMaps.stats.rivers != null && (
                  <div className="p-2 rounded-xl bg-elevated/60 border border-line">
                    <div className="text-[10px] text-muted">Реки</div>
                    <div className="font-mono font-bold text-ink">{rustMaps.stats.rivers}</div>
                  </div>
                )}
                {rustMaps.stats.oases != null && (
                  <div className="p-2 rounded-xl bg-elevated/60 border border-line">
                    <div className="text-[10px] text-muted">Оазисы</div>
                    <div className="font-mono font-bold text-ink">{rustMaps.stats.oases}</div>
                  </div>
                )}
                {rustMaps.stats.iceLakes != null && (
                  <div className="p-2 rounded-xl bg-elevated/60 border border-line">
                    <div className="text-[10px] text-muted">Лёд. озёра</div>
                    <div className="font-mono font-bold text-ink">{rustMaps.stats.iceLakes}</div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Состав команды (при подключении Rust+) */}
          <div className="p-4 rounded-2xl bg-card border border-line">
            <h3 className="text-sm font-bold text-ink mb-2 flex items-center justify-between">
              <span>Отряд Rust+ ({playerMarkers.length})</span>
              <span className="text-[11px] font-normal text-muted">
                {state.rustplusConnected ? 'Подключено' : 'Rust+ не сопряжён'}
              </span>
            </h3>
            {playerMarkers.length === 0 ? (
              <p className="text-xs text-muted">
                {state.rustplusConnected
                  ? 'Нет данных об отряде'
                  : 'Для наложения живых координат тиммейтов, Cargo Ship, вертолёта и автоматов поверх HD-карты подключите сервер через Rust+ во вкладке «Настройки».'}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {playerMarkers.map((m) => (
                  <div
                    key={m.steamId}
                    className="p-2 rounded-xl bg-elevated/60 border border-line flex items-center gap-2"
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        !m.isAlive
                          ? 'bg-red-500'
                          : m.isOnline
                          ? 'bg-emerald-400'
                          : 'bg-neutral-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink truncate">{m.name}</div>
                      <div className="text-[10px] text-muted">
                        {!m.isAlive ? 'Мёртв' : m.isOnline ? 'В сети' : 'Офлайн'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Журнал событий и уведомлений */}
          <div className="p-4 rounded-2xl bg-card border border-line flex-1 flex flex-col min-h-[180px]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-ink flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-accent" />
                Лента событий
              </h3>
              {(state.events || []).length > 0 && (
                <button
                  type="button"
                  onClick={clearEvents}
                  className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Очистить
                </button>
              )}
            </div>

            <div className="space-y-2 overflow-y-auto max-h-[260px] pr-1">
              {(state.events || []).length === 0 ? (
                <p className="text-xs text-muted py-4 text-center">Журнал событий пуст</p>
              ) : (
                state.events.map((ev) => {
                  const isCrit = ev.severity === 'critical';
                  const isWarn = ev.severity === 'warning';
                  return (
                    <div
                      key={ev.id}
                      className={`p-2.5 rounded-xl border text-xs ${
                        isCrit
                          ? 'bg-red-500/15 border-red-500/50 text-ink'
                          : isWarn
                          ? 'bg-amber-500/10 border-amber-500/35 text-ink'
                          : 'bg-elevated/60 border-line text-ink'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{ev.title}</span>
                        <span className="text-[10px] font-mono text-muted shrink-0">
                          {new Date(ev.time).toLocaleTimeString('ru-RU', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                      <div className="text-muted mt-0.5">{ev.message}</div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
