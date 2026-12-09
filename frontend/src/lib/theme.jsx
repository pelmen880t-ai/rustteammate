import React, { createContext, useContext, useEffect, useState } from 'react';
import { Sun, Moon, Palette, RotateCcw, Check } from 'lucide-react';

export const THEME_PRESETS = [
  {
    id: 'burgundy',
    name: 'Бургунди (Базовая)',
    desc: 'Тёмно-красная и бордовая тактическая палитра',
    isLight: false,
    preview: ['#12080b', '#251017', '#be183c'],
    metaColor: '#1c0c11',
  },
  {
    id: 'light',
    name: 'Светлая тема',
    desc: 'Чистый светлый интерфейс с бордовым акцентом',
    isLight: true,
    preview: ['#f6f2f3', '#ffffff', '#9f1239'],
    metaColor: '#ffffff',
  },
  {
    id: 'rust',
    name: 'Классический Rust',
    desc: 'Графитовый тёмный фон и ржаво-оранжевый акцент',
    isLight: false,
    preview: ['#101215', '#1e2228', '#cd412b'],
    metaColor: '#171a1e',
  },
  {
    id: 'tactical',
    name: 'Военный Радар',
    desc: 'Тёмно-оливковый фон и изумрудный индикатор',
    isLight: false,
    preview: ['#0b1210', '#162420', '#10b981'],
    metaColor: '#111b18',
  },
  {
    id: 'obsidian',
    name: 'Обсидиан',
    desc: 'Глубокий ночной фон с малиновым акцентом',
    isLight: false,
    preview: ['#0d0c12', '#1b1926', '#a81c4f'],
    metaColor: '#14121c',
  },
  {
    id: 'custom',
    name: 'Кастомная тема',
    desc: 'Собственная настройка оттенков и акцента',
    isLight: false,
    preview: ['#1a0b10', '#2b121b', '#e11d48'],
    metaColor: '#1a0b10',
  },
];

const DEFAULT_CUSTOM = {
  baseMode: 'dark', // 'dark' | 'light'
  accent: '#be183c',
  bgBase: '#14080c',
  bgCard: '#261018',
};

function hexToRgbTuple(hex) {
  const clean = String(hex || '#000000').replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  if (Number.isNaN(num)) return [190, 24, 60];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

const fmt = (rgb) => `${rgb[0]} ${rgb[1]} ${rgb[2]}`;

function applyCustomVars(el, cfg) {
  const isLight = cfg.baseMode === 'light';
  const base = hexToRgbTuple(cfg.bgBase);
  const card = hexToRgbTuple(cfg.bgCard);
  const accent = hexToRgbTuple(cfg.accent);
  const white = [255, 255, 255];
  const black = [15, 10, 12];

  const panel = mixRgb(base, card, 0.55);
  const elevated = isLight ? mixRgb(card, black, 0.08) : mixRgb(card, white, 0.08);
  const line = isLight ? mixRgb(card, black, 0.18) : mixRgb(card, white, 0.17);
  const ink = isLight ? [26, 16, 20] : [248, 241, 243];
  const muted = isLight ? [105, 88, 94] : [182, 155, 164];
  const accentStrong = mixRgb(accent, white, 0.14);
  // Контрастный текст на акценте
  const lum = (0.299 * accent[0] + 0.587 * accent[1] + 0.114 * accent[2]) / 255;
  const accentFg = lum > 0.65 ? [20, 12, 15] : [255, 255, 255];

  const vars = {
    '--c-base': fmt(base),
    '--c-panel': fmt(panel),
    '--c-card': fmt(card),
    '--c-elevated': fmt(elevated),
    '--c-line': fmt(line),
    '--c-ink': fmt(ink),
    '--c-muted': fmt(muted),
    '--c-accent': fmt(accent),
    '--c-accent-strong': fmt(accentStrong),
    '--c-accent-fg': fmt(accentFg),
  };
  Object.entries(vars).forEach(([k, v]) => el.style.setProperty(k, v));
  el.style.colorScheme = isLight ? 'light' : 'dark';
}

function clearCustomVars(el) {
  [
    '--c-base',
    '--c-panel',
    '--c-card',
    '--c-elevated',
    '--c-line',
    '--c-ink',
    '--c-muted',
    '--c-accent',
    '--c-accent-strong',
    '--c-accent-fg',
  ].forEach((k) => el.style.removeProperty(k));
  el.style.removeProperty('color-scheme');
}

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => localStorage.getItem('rust_companion_theme') || 'burgundy');
  const [lastDarkTheme, setLastDarkTheme] = useState(
    () => localStorage.getItem('rust_companion_last_dark') || 'burgundy'
  );
  const [customTheme, setCustomThemeState] = useState(() => {
    try {
      const raw = localStorage.getItem('rust_companion_custom_theme');
      return raw ? { ...DEFAULT_CUSTOM, ...JSON.parse(raw) } : DEFAULT_CUSTOM;
    } catch {
      return DEFAULT_CUSTOM;
    }
  });

  const isLight =
    theme === 'light' || (theme === 'custom' && customTheme.baseMode === 'light');

  const syncThemeToAccount = (patch) => {
    fetch('/api/user/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(patch),
    }).catch(() => {});
  };

  const hydrateUserTheme = ({ theme: userTheme, customTheme: userCustom } = {}) => {
    if (userTheme && THEME_PRESETS.some((p) => p.id === userTheme)) {
      setThemeState(userTheme);
      localStorage.setItem('rust_companion_theme', userTheme);
    }
    if (userCustom && typeof userCustom === 'object') {
      const merged = { ...DEFAULT_CUSTOM, ...userCustom };
      setCustomThemeState(merged);
      localStorage.setItem('rust_companion_custom_theme', JSON.stringify(merged));
    }
  };

  const setTheme = (next) => {
    setThemeState(next);
    localStorage.setItem('rust_companion_theme', next);
    if (next !== 'light' && !(next === 'custom' && customTheme.baseMode === 'light')) {
      setLastDarkTheme(next);
      localStorage.setItem('rust_companion_last_dark', next);
    }
    syncThemeToAccount({ theme: next });
  };

  const toggleLightDark = () => {
    if (isLight) {
      setTheme(lastDarkTheme === 'light' ? 'burgundy' : lastDarkTheme || 'burgundy');
    } else {
      setTheme('light');
    }
  };

  const updateCustomTheme = (patch) => {
    setCustomThemeState((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem('rust_companion_custom_theme', JSON.stringify(next));
      syncThemeToAccount({ theme: 'custom', customTheme: next });
      return next;
    });
    if (theme !== 'custom') setThemeState('custom');
  };

  const resetCustomTheme = () => {
    setCustomThemeState(DEFAULT_CUSTOM);
    localStorage.setItem('rust_companion_custom_theme', JSON.stringify(DEFAULT_CUSTOM));
  };

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'custom') {
      root.setAttribute('data-theme', customTheme.baseMode === 'light' ? 'light' : 'burgundy');
      applyCustomVars(root, customTheme);
    } else {
      clearCustomVars(root);
      root.setAttribute('data-theme', theme);
    }
    const meta = document.getElementById('meta-theme-color');
    if (meta) {
      const preset = THEME_PRESETS.find((p) => p.id === theme);
      meta.setAttribute('content', theme === 'custom' ? customTheme.bgBase : (preset?.metaColor || '#1c0c11'));
    }
  }, [theme, customTheme]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        setTheme,
        isLight,
        toggleLightDark,
        customTheme,
        updateCustomTheme,
        resetCustomTheme,
        hydrateUserTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

/** Панель выбора темы и кастомизации палитры */
export function ThemeSelectorPanel({ compact = false }) {
  const { theme, setTheme, isLight, toggleLightDark, customTheme, updateCustomTheme, resetCustomTheme } = useTheme();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
            <Palette className="w-4 h-4 text-accent" />
            Тема оформления
          </h3>
          {!compact && (
            <p className="text-xs text-muted mt-0.5">
              Базовая бордовая палитра (Бургунди), светлая тема и пользовательские цвета
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={toggleLightDark}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-elevated hover:bg-accent hover:text-accent-fg border border-line transition"
        >
          {isLight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          {isLight ? 'На тёмную (Бургунди)' : 'На светлую тему'}
        </button>
      </div>

      <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'}`}>
        {THEME_PRESETS.map((p) => {
          const active = theme === p.id;
          const swatches = p.id === 'custom' ? [customTheme.bgBase, customTheme.bgCard, customTheme.accent] : p.preview;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setTheme(p.id)}
              className={`text-left p-2.5 rounded-xl border transition flex items-center justify-between gap-2 ${
                active
                  ? 'border-accent bg-accent/10 ring-1 ring-accent'
                  : 'border-line bg-card hover:bg-elevated'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-ink truncate flex items-center gap-1.5">
                  {p.name}
                  {active && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                </div>
                {!compact && <div className="text-[11px] text-muted truncate mt-0.5">{p.desc}</div>}
              </div>
              <div className="flex items-center -space-x-1 shrink-0">
                {swatches.map((hex, idx) => (
                  <span
                    key={idx}
                    className="w-4 h-4 rounded-full border border-white/25 shadow-sm"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>

      {/* Редактор кастомной темы */}
      <div className="p-3 rounded-xl bg-elevated/60 border border-line space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">Конструктор своей темы</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                updateCustomTheme({
                  baseMode: 'dark',
                  bgBase: '#18070d',
                  bgCard: '#2b0e18',
                  accent: '#be183c',
                })
              }
              className="text-[11px] px-2 py-1 rounded bg-card border border-line hover:border-accent text-muted hover:text-ink"
            >
              Тёмный бургунди
            </button>
            <button
              type="button"
              onClick={() =>
                updateCustomTheme({
                  baseMode: 'light',
                  bgBase: '#f7f2f3',
                  bgCard: '#ffffff',
                  accent: '#9f1239',
                })
              }
              className="text-[11px] px-2 py-1 rounded bg-card border border-line hover:border-accent text-muted hover:text-ink"
            >
              Светлый бургунди
            </button>
            <button
              type="button"
              onClick={resetCustomTheme}
              title="Сбросить цвета"
              className="p-1 rounded bg-card border border-line text-muted hover:text-ink"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <label className="flex items-center gap-2 p-2 rounded-lg bg-card border border-line cursor-pointer">
            <input
              type="color"
              value={customTheme.accent}
              onChange={(e) => updateCustomTheme({ accent: e.target.value })}
              className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
            />
            <span className="text-xs text-ink truncate">Акцент</span>
          </label>
          <label className="flex items-center gap-2 p-2 rounded-lg bg-card border border-line cursor-pointer">
            <input
              type="color"
              value={customTheme.bgBase}
              onChange={(e) => updateCustomTheme({ bgBase: e.target.value })}
              className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
            />
            <span className="text-xs text-ink truncate">Фон</span>
          </label>
          <label className="flex items-center gap-2 p-2 rounded-lg bg-card border border-line cursor-pointer">
            <input
              type="color"
              value={customTheme.bgCard}
              onChange={(e) => updateCustomTheme({ bgCard: e.target.value })}
              className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
            />
            <span className="text-xs text-ink truncate">Карточки</span>
          </label>
        </div>
      </div>
    </div>
  );
}
