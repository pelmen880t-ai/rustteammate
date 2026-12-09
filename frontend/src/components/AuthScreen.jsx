import React, { useEffect, useState } from 'react';
import { UserPlus, LogIn, Mail, User, Lock, AlertCircle, Sun, Moon } from 'lucide-react';
import { api, setSessionToken } from '../lib/api';
import { useTheme } from '../lib/theme';

function SteamIcon({ className = 'w-5 h-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.455 1.012zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.252 0-2.265-1.014-2.265-2.265z" />
    </svg>
  );
}

export default function AuthScreen({ onAuthenticated }) {
  const { isLight, toggleLightDark } = useTheme();
  const [tab, setTab] = useState('login'); // 'login' | 'register'

  const [loginValue, setLoginValue] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('authError');
    if (authErr) {
      setError(authErr);
      params.delete('authError');
      const nextUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : '');
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (tab === 'register') {
      if (!username.trim() && !email.trim()) {
        return setError('Укажите логин или email');
      }
      if (password.length < 6) {
        return setError('Пароль должен содержать минимум 6 символов');
      }
      if (password !== confirmPassword) {
        return setError('Пароли не совпадают');
      }
    }

    setBusy(true);
    try {
      const endpoint = tab === 'register' ? '/auth/register' : '/auth/login';
      const body =
        tab === 'register'
          ? { username: username.trim(), email: email.trim(), password }
          : { login: loginValue.trim(), password };

      const res = await api(endpoint, { method: 'POST', body });
      if (res.token) setSessionToken(res.token);
      onAuthenticated?.(res);
    } catch (err) {
      setError(err.message || 'Ошибка авторизации');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-base text-ink flex flex-col justify-center items-center p-4 relative">
      {/* Переключатель светлой/тёмной темы в углу */}
      <button
        type="button"
        onClick={toggleLightDark}
        title={isLight ? 'Включить тёмную тему (Бургунди)' : 'Включить светлую тему'}
        className="absolute top-4 right-4 p-2.5 rounded-xl bg-card border border-line text-ink hover:border-accent transition"
      >
        {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
      </button>

      <div className="w-full max-w-md rounded-2xl bg-card border border-line shadow-2xl p-6 sm:p-7 space-y-5">
        {/* Логотип и заголовок */}
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="Rust+ Companion" className="w-11 h-11 rounded-xl shadow" />
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-ink">RUST+ COMPANION</h1>
            <p className="text-xs text-muted">
              Войдите в аккаунт — сессия сохраняется на 30 дней
            </p>
          </div>
        </div>

        {/* Кнопка входа через Steam OpenID */}
        <a
          href="/api/auth/steam"
          className="w-full py-3 px-4 rounded-xl bg-[#171d25] hover:bg-[#1f2833] text-white border border-white/15 font-bold text-sm flex items-center justify-center gap-2.5 shadow-lg transition"
        >
          <SteamIcon className="w-5 h-5 text-[#66c0f4]" />
          Войти через Steam
        </a>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-line" />
          <span className="shrink-0 mx-3 text-[11px] uppercase tracking-wider text-muted font-semibold">
            или по логину / email
          </span>
          <div className="flex-grow border-t border-line" />
        </div>

        {/* Переключатель Вход / Регистрация */}
        <div className="p-1 rounded-xl bg-elevated border border-line grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError('');
            }}
            className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'login'
                ? 'bg-accent text-accent-fg shadow'
                : 'text-muted hover:text-ink'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" />
            Вход
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setError('');
            }}
            className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'register'
                ? 'bg-accent text-accent-fg shadow'
                : 'text-muted hover:text-ink'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Регистрация
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 flex items-start gap-2 text-xs text-red-200">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Форма */}
        <form onSubmit={handleSubmit} className="space-y-3.5">
          {tab === 'login' ? (
            <div>
              <label className="block text-xs font-semibold text-muted mb-1">
                Логин или Email
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={loginValue}
                  onChange={(e) => setLoginValue(e.target.value)}
                  placeholder="Введите логин или email"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
                />
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-muted mb-1">
                  Логин (никнейм)
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Латиница и цифры (от 3 символов)"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">
                  Email (необязательно, если указан логин)
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="player@mail.com"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-muted mb-1">Пароль</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={6}
                autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Минимум 6 символов"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>
          </div>

          {tab === 'register' && (
            <div>
              <label className="block text-xs font-semibold text-muted mb-1">
                Повторите пароль
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Повторите пароль"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm bg-elevated border border-line text-ink placeholder:text-muted focus:outline-none focus:border-accent"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 rounded-xl text-sm font-extrabold bg-accent hover:bg-accent-strong text-accent-fg shadow-lg transition disabled:opacity-50"
          >
            {busy
              ? 'Подождите...'
              : tab === 'register'
              ? 'Создать аккаунт и войти'
              : 'Войти'}
          </button>
        </form>
      </div>
    </div>
  );
}
