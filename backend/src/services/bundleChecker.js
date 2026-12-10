'use strict';
/**
 * Проверка готовности фронтенд-бандла (frontend/dist).
 * Проверяет:
 *  1) существование директории dist и непустого index.html;
 *  2) все подключённые в index.html модули <script src="..."> и стили <link rel="stylesheet" href="...">
 *     реально существуют на диске и имеют ненулевой размер;
 *  3) наличие PWA-файлов (sw.js, manifest.webmanifest).
 */
const fs = require('fs');
const path = require('path');

function checkBundleReadiness(distDir) {
  const report = {
    ready: false,
    distDir,
    checkedAt: Date.now(),
    distExists: false,
    htmlExists: false,
    htmlSize: 0,
    buildTime: null,
    assets: [],
    missingAssets: [],
    pwaFiles: [],
    reason: null,
  };

  if (!distDir || !fs.existsSync(distDir)) {
    report.reason = 'Директория сборки frontend/dist не найдена. Выполните: cd frontend && npm run build';
    return report;
  }
  report.distExists = true;

  const indexFile = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexFile)) {
    report.reason = 'Файл frontend/dist/index.html отсутствует. Сборка фронтенда не завершена.';
    return report;
  }

  let stat;
  let html;
  try {
    stat = fs.statSync(indexFile);
    html = fs.readFileSync(indexFile, 'utf8');
  } catch (e) {
    report.reason = `Ошибка чтения index.html: ${e.message}`;
    return report;
  }

  report.htmlExists = true;
  report.htmlSize = stat.size;
  report.buildTime = stat.mtimeMs;

  if (stat.size < 100 || !html.includes('id="root"')) {
    report.reason = 'Файл index.html повреждён или пуст (отсутствует контейнер #root).';
    return report;
  }

  // Извлекаем все локальные JS и CSS бандлы из index.html
  const refs = new Set();
  const scriptRegex = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  const linkRegex = /<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi;
  const linkRegexAlt = /<link\b[^>]*\bhref=["']([^"']+\.css(?:\?[^"']*)?)["'][^>]*>/gi;

  for (const rx of [scriptRegex, linkRegex, linkRegexAlt]) {
    let m;
    while ((m = rx.exec(html)) !== null) {
      const ref = m[1].split('?')[0].split('#')[0];
      if (ref && !/^https?:\/\//i.test(ref)) {
        refs.add(ref.replace(/^\//, ''));
      }
    }
  }

  if (refs.size === 0) {
    report.reason = 'В dist/index.html не найдено ни одного подключённого JS-бандла (возможно, это исходный шаблон до vite build).';
    return report;
  }

  for (const relPath of refs) {
    const full = path.resolve(distDir, relPath);
    // Защита от выхода за пределы distDir
    if (!full.startsWith(path.resolve(distDir))) continue;
    let exists = false;
    let size = 0;
    try {
      if (fs.existsSync(full)) {
        const st = fs.statSync(full);
        exists = st.isFile() && st.size > 0;
        size = st.size;
      }
    } catch (_) {}

    const item = { path: '/' + relPath.replace(/\\/g, '/'), exists, size };
    report.assets.push(item);
    if (!exists) report.missingAssets.push(item.path);
  }

  for (const pwa of ['manifest.webmanifest', 'sw.js', 'icon.svg']) {
    const full = path.join(distDir, pwa);
    report.pwaFiles.push({
      path: '/' + pwa,
      exists: fs.existsSync(full),
    });
  }

  if (report.missingAssets.length > 0) {
    report.reason = `Отсутствуют или пусты файлы бандла: ${report.missingAssets.join(', ')}`;
    return report;
  }

  report.ready = true;
  return report;
}

module.exports = { checkBundleReadiness };
