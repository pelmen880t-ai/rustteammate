'use strict';
/**
 * Автономная серверная Fallback-страница (нулевая зависимость от React/Vite бандла).
 * Отдаётся автоматически, если frontend/dist не собран или повреждён, а также доступна
 * напрямую по адресу /fallback для диагностики белого экрана, сброса Service Worker,
 * просмотра логов ошибок и экстренного управления сервером.
 */

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function renderFallbackPage({ bundle, state, discordStatus, logs, port }) {
  const isReady = bundle && bundle.ready;
  const statusBadge = isReady
    ? '<span class="badge ok">Бандл готов</span>'
    : '<span class="badge err">Бандл не готов — включён Fallback</span>';

  const assetRows = (bundle?.assets || [])
    .map(
      (a) => `
      <tr>
        <td><code>${esc(a.path)}</code></td>
        <td>${a.exists ? '<span class="ok-txt">✓ На месте</span>' : '<span class="err-txt">✕ Отсутствует</span>'}</td>
        <td>${a.size ? (a.size / 1024).toFixed(1) + ' KB' : '0 KB'}</td>
      </tr>`
    )
    .join('');

  const logRows = (logs || [])
    .slice(0, 25)
    .map(
      (l) => `
      <div class="log-item ${esc(l.level)}">
        <div class="log-head">
          <b>[${esc(l.level.toUpperCase())}] [${esc(l.scope)}]</b>
          <span>${new Date(l.time).toLocaleTimeString('ru-RU')}</span>
        </div>
        <div>${esc(l.message)}</div>
        ${l.details ? `<pre>${esc(JSON.stringify(l.details, null, 2))}</pre>` : ''}
      </div>`
    )
    .join('');

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Rust+ Companion — Диагностика и Fallback</title>
  <style>
    :root {
      --bg: #12080b; --card: #241017; --elev: #331620; --line: #4e2130;
      --ink: #faf1f3; --muted: #ba99a3; --acc: #be183c; --acc2: #e11d48;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg); color: var(--ink); line-height: 1.5; padding: 20px;
    }
    .wrap { max-width: 980px; margin: 0 auto; display: grid; gap: 16px; }
    .card {
      background: var(--card); border: 1px solid var(--line);
      border-radius: 16px; padding: 18px;
    }
    h1 { margin: 0 0 6px; font-size: 20px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    h2 { margin: 0 0 10px; font-size: 15px; color: var(--ink); }
    p { margin: 4px 0; color: var(--muted); font-size: 13px; }
    code, pre { font-family: Consolas, monospace; font-size: 12px; }
    pre {
      background: #14070a; border: 1px solid var(--line); border-radius: 10px;
      padding: 10px; overflow-x: auto; color: #fda4af; margin: 6px 0 0;
    }
    .badge {
      font-size: 11px; padding: 3px 10px; border-radius: 999px; font-weight: 700;
    }
    .badge.ok { background: rgba(34,197,94,0.18); color: #4ade80; border: 1px solid rgba(34,197,94,0.4); }
    .badge.err { background: rgba(239,68,68,0.2); color: #fca5a5; border: 1px solid rgba(239,68,68,0.5); }
    .btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    button, a.btn {
      cursor: pointer; border: 1px solid var(--line); background: var(--elev);
      color: var(--ink); padding: 9px 14px; border-radius: 10px; font-size: 13px;
      font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 6px;
    }
    button.primary, a.btn.primary { background: var(--acc); border-color: var(--acc2); color: #fff; }
    button:hover, a.btn:hover { filter: brightness(1.12); }
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .stat { background: var(--elev); border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; }
    .stat .k { font-size: 11px; color: var(--muted); }
    .stat .v { font-size: 14px; font-weight: 700; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
    th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--line); }
    .ok-txt { color: #4ade80; font-weight: 600; }
    .err-txt { color: #f87171; font-weight: 600; }
    .log-list { display: grid; gap: 8px; max-height: 360px; overflow-y: auto; }
    .log-item { background: var(--elev); border: 1px solid var(--line); border-radius: 10px; padding: 9px 11px; font-size: 12px; }
    .log-item.error, .log-item.client { border-color: rgba(239,68,68,0.6); }
    .log-head { display: flex; justify-content: space-between; color: var(--muted); font-size: 11px; margin-bottom: 3px; }
    .chat-row { display: flex; gap: 8px; margin-top: 10px; }
    input {
      flex: 1; background: var(--elev); border: 1px solid var(--line);
      color: var(--ink); padding: 9px 12px; border-radius: 10px; font-size: 13px;
    }
    #toast { font-size: 12px; color: #4ade80; margin-top: 8px; min-height: 18px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>🦀 Rust+ Companion — Резервная панель (Fallback) ${statusBadge}</h1>
      <p>
        ${
          isReady
            ? 'Фронтенд-бандл полностью собран и проверен. Если вы видели белый экран — нажмите «Сбросить кэш и Service Worker», чтобы очистить старый кэш браузера.'
            : `Причина активации Fallback: <b>${esc(bundle?.reason || 'Бандл не собран')}</b>. Страница автоматически обновится, как только сборка будет готова.`
        }
      </p>
      <div class="btns">
        <button class="primary" onclick="resetSwAndOpen()">🔄 Сбросить кэш / Service Worker и открыть приложение</button>
        ${isReady ? '<a class="btn" href="/?nocache=' + Date.now() + '">Открыть основной интерфейс →</a>' : ''}
        <button onclick="location.reload()">Проверить снова</button>
      </div>
      <div id="toast"></div>
    </div>

    <div class="card">
      <h2>Состояние локального сервера</h2>
      <div class="grid2">
        <div class="stat">
          <div class="k">Активный порт HTTP / WS</div>
          <div class="v">http://localhost:${esc(port)}</div>
        </div>
        <div class="stat">
          <div class="k">Статус Rust+ и сервер</div>
          <div class="v">Rust+: ${esc(state?.status || 'disconnected')} (${esc(state?.info?.name || 'не выбран')})</div>
        </div>
        <div class="stat">
          <div class="k">Discord-мост (discord.js / Webhook)</div>
          <div class="v">Бот: ${esc(discordStatus?.botStatus || 'disabled')} | Webhook: ${discordStatus?.webhookConfigured ? 'Настроен' : 'Нет'}</div>
        </div>
        <div class="stat">
          <div class="k">Онлайн сервера</div>
          <div class="v">${state?.info ? `${state.info.players} / ${state.info.maxPlayers}` : '—'}</div>
        </div>
      </div>

      <form class="chat-row" onsubmit="sendQuickChat(event)">
        <input id="chatMsg" placeholder="Экстренная отправка в Team Chat / Discord (например !oil или сообщение)..." maxlength="128" />
        <button type="submit" class="primary">Отправить в чат</button>
      </form>
    </div>

    <div class="card">
      <h2>Проверка готовности бандла (<code>${esc(bundle?.distDir)}</code>)</h2>
      ${
        !isReady
          ? '<pre>cd frontend\nnpm run build</pre>'
          : ''
      }
      <table>
        <thead><tr><th>Файл ассета</th><th>Статус</th><th>Размер</th></tr></thead>
        <tbody>
          <tr>
            <td><code>/index.html</code></td>
            <td>${bundle?.htmlExists ? '<span class="ok-txt">✓ На месте</span>' : '<span class="err-txt">✕ Отсутствует</span>'}</td>
            <td>${bundle?.htmlSize ? (bundle.htmlSize / 1024).toFixed(1) + ' KB' : '0 KB'}</td>
          </tr>
          ${assetRows || '<tr><td colspan="3">Ассеты не обнаружены</td></tr>'}
        </tbody>
      </table>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <h2 style="margin:0;">Журнал ошибок сервера и браузера (${(logs || []).length})</h2>
        <button onclick="clearLogs()">Очистить логи</button>
      </div>
      <div class="log-list">
        ${logRows || '<p>Ошибок не зафиксировано.</p>'}
      </div>
    </div>
  </div>

  <script>
    const toast = (msg) => { document.getElementById('toast').textContent = msg; };

    async function resetSwAndOpen() {
      toast('Очищаю Service Worker и CacheStorage...');
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          for (const r of regs) await r.unregister();
        }
        if ('caches' in window) {
          const keys = await caches.keys();
          for (const k of keys) await caches.delete(k);
        }
      } catch (e) {}
      window.location.href = '/?fresh=' + Date.now();
    }

    async function sendQuickChat(e) {
      e.preventDefault();
      const input = document.getElementById('chatMsg');
      if (!input.value.trim()) return;
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: input.value.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) { input.value = ''; toast('Сообщение отправлено!'); }
      else toast('Ошибка: ' + (d.error || r.status));
    }

    async function clearLogs() {
      await fetch('/api/logs', { method: 'DELETE' });
      location.reload();
    }

    ${
      !isReady
        ? `setInterval(async () => {
             try {
               const r = await fetch('/api/bundle-status');
               const b = await r.json();
               if (b.ready) window.location.href = '/?ready=' + Date.now();
             } catch (_) {}
           }, 3000);`
        : ''
    }
  </script>
</body>
</html>`;
}

module.exports = { renderFallbackPage };
