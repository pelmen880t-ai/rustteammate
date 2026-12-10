# Rust+ Companion — Тактическое PWA-приложение для Rust

Полнофункциональное веб-приложение (**PWA**, адаптированное для смартфонов и ПК) — компаньон для игры **Rust** на базе **Node.js + Express + Socket.io + SQLite (`node:sqlite`)**, **React + Tailwind CSS**, протокола **Rust+ Companion API** (`@liamcottle/rustplus.js`), бесплатного **Steam Web API + UDP A2S_RULES + RustMaps API v4** и двустороннего моста **Discord (`discord.js`)**.

---

## Новые возможности

### 1. Система аккаунтов (Обычная регистрация + Вход через Steam OpenID + Сессия 30 дней)
- **Обычная регистрация и вход**: создание аккаунта по логину и/или email + паролю. Пароли хешируются на бэкенде через **`bcryptjs` (12 раундов)** и никогда не хранятся в открытом виде.
- **Вход через Steam (Steam OpenID 2.0)**: отдельная кнопка **«Войти через Steam»** на экране авторизации с серверной криптографической верификацией `check_authentication` и автоматической загрузкой `steamId`, никнейма и аватара через `ISteamUser/GetPlayerSummaries/v0002`.
- **Встроенная БД SQLite (`backend/data/app.sqlite`)**: хранит пользователей (`users`), активные сессии (`sessions`), избранные серверы (`user_favorites`) и персональные настройки/тему оформления (`user_data`).
- **Постоянная сессия на 30 дней**: подписанный JWT-токен сохраняется в защищённой **`HttpOnly` cookie `rc_session`** (`Max-Age=30 дней`, со скользящим продлением при каждом визите). При обновлении страницы и перезапуске браузера/сервера `GET /api/auth/me` автоматически восстанавливает аккаунт, тему и избранные серверы.
- **Полный выход (`«Выйти»`)**: кнопка в сайдбаре (ПК) и верхней шапке (смартфон) удаляет сессию из таблицы `sessions` в SQLite и очищает `HttpOnly` cookie.

### 2. Бесплатный мониторинг живых серверов Rust и реальных карт (без платных подписок)
- **Отказ от платного BattleMetrics API**: загрузка живых серверов переведена на бесплатную связку:
  1. **Steam Web API (`IGameServersService/GetServerList/v1`, AppID `252490`)** — реальный онлайн, макс. слоты, очередь, теги `oxide`/`carbon` и точное время вайпа (`born<timestamp>`).
  2. **Публичный манифест Facepunch** — точное определение официальных (`Official`) серверов.
  3. **Прямой UDP опрос `A2S_RULES` (`0x56`)** — получение реальных `world.size` и `world.seed` напрямую от игрового сервера Rust.
  4. **Бесплатный RustMaps API v4** — получение реального превью карты (`thumbnailUrl`) и рабочей ссылки на интерактивную карту (`url`) по `size` и `seed`.
- **Никаких mock-данных и выдуманных ссылок**: если у сервера кастомная карта или карта не найдена в базе RustMaps, честно отображается заглушка **«Карта недоступна»**.
- **Серверное CORS-проксирование**: все внешние запросы и картинки карт (`/api/map/proxy-image?url=...`) проксируются через бэкенд.

### 3. Карта Rust+, Team Chat ⇄ Discord, Smart Home и калькуляторы
- **Живое подключение Rust+**: интерактивная карта с игроками команды, торговыми автоматами и событиями (`Cargo Ship`, `Patrol Helicopter`, `Chinook`, `Locked Crate`, `Airdrop`), умные переключатели (`Smart Switches`), рейд-сирена (`Smart Alarms` + Web Push + Telegram) и парсер команд чата (`!oil`, `!lab`, `!crate`, `!timer`).
- **Двусторонняя синхронизация чата Rust ⇄ Discord** через `discord.js` и Discord Webhooks.
- **Тактические калькуляторы**: калькулятор рейдов (минимум серы), переработчик (`60% / 40% / 50%`) и калькулятор печей.

---

## Установка пакетов и настройка `.env`

Требуется **Node.js 22.5+** (в проекте уже настроен портативный Node.js с нативным модулем `node:sqlite`).

### 1. Установка пакетов

```bash
cd backend
npm install express socket.io cors dotenv cookie-parser bcryptjs jsonwebtoken @liamcottle/rustplus.js discord.js web-push

cd ../frontend
npm install
npm run build
```

### 2. Конфигурация `backend/.env`

Скопируйте `backend/.env.example` в `backend/.env` и заполните ключи:

```env
PORT=3003
BASE_URL=http://localhost:3003
SESSION_SECRET=замените_на_длинную_случайную_строку_от_32_символов

# Бесплатный ключ Steam Web API (для входа через Steam и списка серверов Rust)
STEAM_API_KEY=ваш_ключ_steam

# Бесплатный ключ RustMaps API (для превью и интерактивных карт серверов)
RUSTMAPS_API_KEY=ваш_ключ_rustmaps
```

> **При переносе на свой домен** достаточно поменять одну строку `BASE_URL=https://ваш-домен.ru` в `backend/.env` — редирект Steam OpenID (`/api/auth/steam/callback`) автоматически переключится на новый домен.

### 3. Как получить бесплатные ключи за 1 минуту

1. **`STEAM_API_KEY` (бесплатно)**:
   - Откройте [https://steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey) и войдите в Steam.
   - В поле **Domain Name** укажите `localhost` (или ваш домен), поставьте галочку и нажмите **Register**.
   - Скопируйте ключ в `STEAM_API_KEY` в `backend/.env` (либо вставьте прямо в интерфейсе приложения во вкладке **«Серверы»** / **«Настройки»**).
2. **`RUSTMAPS_API_KEY` (бесплатно)**:
   - Откройте [https://rustmaps.com/user/profile](https://rustmaps.com/user/profile) и войдите через Steam.
   - Нажмите кнопку генерации бесплатного **API Key** и скопируйте его в `RUSTMAPS_API_KEY` в `backend/.env` (или в интерфейсе приложения).

---

## Запуск

- **Быстрый запуск на Windows**: запустите `start.bat` (откроется **http://localhost:3003**).
- **Ручной запуск**:
  ```bash
  cd backend
  npm start
  ```
