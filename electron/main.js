'use strict';

// Mirvella — main process (протокол app://, оболочка, данные, обновления).

const { app, BrowserWindow, protocol, session, shell, dialog, Menu, ipcMain, screen, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const settings = require('./settings');
const paths = require('./paths');
const release = require('./release');
const updates = require('./updates');
const { EXPORT_DIR_NAME, ensureMirrorDir, resolveMirrorDir, isInsideMirror } = require('./mirror-path');

const APP_SCHEME = 'app';
// Origin app://kallisto сохранён намеренно: от него зависят IndexedDB и
// автообновление с 1.x. Меняется только отображаемое имя.
const APP_HOST = 'kallisto';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const APP_ROOT = path.resolve(__dirname, '..');
const USER_DATA_OVERRIDE = process.env.MIRVELLA_USER_DATA_DIR || process.env.KALLISTO_USER_DATA_DIR || '';
const USER_DATA_DIR = USER_DATA_OVERRIDE
  ? path.resolve(USER_DATA_OVERRIDE)
  : path.join(app.getPath('appData'), 'Mirvella');
// Один раз переносим профиль из соседнего Kallisto (1.2.5 и раньше). При
// переопределённом каталоге (тесты, переносимый запуск) берём Kallisto рядом
// с ним, чтобы не забрать настоящий профиль пользователя из %APPDATA%.
const LEGACY_USER_DATA_DIR = USER_DATA_OVERRIDE
  ? path.join(path.dirname(USER_DATA_DIR), 'Kallisto')
  : path.join(app.getPath('appData'), 'Kallisto');
paths.migrateLegacyProfile(LEGACY_USER_DATA_DIR, USER_DATA_DIR);
const LOGS_DIR = paths.logsDir(USER_DATA_DIR);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip'
};

// Переезжает из app-server.ps1: карта MIME для внутреннего протокола app://.
// .zip добавлен — понадобится для архивов .wbpack (Этап 4).

// Привилегии схемы задаются до app.ready — иначе протокол не зарегистрируется.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true
    }
  }
]);

// Профиль всегда в %APPDATA%\Mirvella — независимо от имени файла сборки.
// MIRVELLA_USER_DATA_DIR (и старое KALLISTO_USER_DATA_DIR) переопределяет путь профиля: это нужно автотестам и
// смоу-прогонам, чтобы не трогать профиль пользователя (APPDATA на Windows
// системный путь игнорирует — app.getPath('appData') смотрит в оболочку).
app.setPath('userData', USER_DATA_DIR);
/** Превращает URL-путь в путь внутри приложения; защищает от выхода за APP_ROOT. */
function resolveAppFile(urlPath) {
  let decoded = String(urlPath || '/');
  const queryAt = decoded.search(/[?#]/);
  if (queryAt !== -1) decoded = decoded.slice(0, queryAt);
  try { decoded = decodeURIComponent(decoded); } catch (error) { /* оставляем как есть */ }
  const relative = decoded.replace(/^\/+/, '') || 'manager.html';
  const target = path.resolve(APP_ROOT, relative);
  const rootWithSep = APP_ROOT.endsWith(path.sep) ? APP_ROOT : APP_ROOT + path.sep;
  if (target !== APP_ROOT && !target.startsWith(rootWithSep)) return null;
  return target;
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    let target = resolveAppFile(url.pathname);
    if (!target) return new Response('Forbidden', { status: 403 });

    let stat = fs.existsSync(target) ? fs.statSync(target) : null;
    if (stat && stat.isDirectory()) {
      target = path.join(target, 'index.html');
      stat = fs.existsSync(target) ? fs.statSync(target) : null;
    }
    if (!stat && !path.extname(target)) {
      target += '.html';
      stat = fs.existsSync(target) ? fs.statSync(target) : null;
    }
    if (!stat || !stat.isFile()) return new Response('Not found', { status: 404 });

    const body = await fs.promises.readFile(target);
    const type = MIME_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream';
    return new Response(body, { status: 200, headers: { 'content-type': type } });
  });
}

// ==================== Настройки и геометрия окна (Этап 1.3) ====================

let appSettings = settings.getSettings(USER_DATA_DIR);

function persistSettings(patch) {
  appSettings = settings.setSettings(USER_DATA_DIR, patch);
}

/**
 * Оформление системной рамки окна под тему доски.
 *
 * Заголовок окна и полоса меню («Файл», «Справка») рисуются Windows, а не
 * страницей, поэтому CSS на них не действует: при тёмной теме доски над ней
 * оставалась белая полоса. Electron умеет перекрашивать рамку в тёмный вариант —
 * для этого достаточно переключить nativeTheme. Без вызова остаётся вариант
 * системы (обычно светлый).
 */
function applyNativeTheme() {
  const choice = appSettings.theme;
  nativeTheme.themeSource = choice === 'light' || choice === 'dark' ? choice : 'system';
}

/** Фон окна до отрисовки страницы: по сохранённой или системной теме. */
function windowBackgroundColor() {
  const choice = appSettings.theme;
  const dark = choice === 'dark' || (choice !== 'light' && nativeTheme.shouldUseDarkColors);
  return dark ? '#1F1D19' : '#F6F1E7';
}

function screenBounds() {
  const workarea = screen.getPrimaryDisplay().workArea;
  return { x: workarea.x, y: workarea.y, width: workarea.width, height: workarea.height };
}

function applyGeometry(geo) {
  if (geo.maximized) {
    return { width: Number(geo.width) || 1440, height: Number(geo.height) || 900, maximized: true, show: false };
  }
  const b = screenBounds();
  const w = Math.min(Number(geo.width) || 1440, 3840);
  const h = Math.min(Number(geo.height) || 900, 2160);
  const x = geo.x != null ? Math.max(b.x - 200, Math.min(Number(geo.x), b.x + b.width - 100)) : b.x;
  const y = geo.y != null ? Math.max(b.y - 200, Math.min(Number(geo.y), b.y + b.height - 100)) : b.y;
  return { width: w, height: h, x, y, show: false };
}

function captureGeometry(win) {
  const b = win.getBounds();
  const maximized = win.isMaximized();
  const minimized = win.isMinimized();
  return {
    x: maximized || minimized ? null : b.x,
    y: maximized || minimized ? null : b.y,
    width: maximized ? 1440 : b.width,
    height: maximized ? 900 : b.height,
    maximized: !!maximized
  };
}

let saveTimer = null;
function scheduleSave(win) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { persistSettings({ window: captureGeometry(win) }); } catch (error) { /* не критично */ }
  }, 250);
}

// ==================== Нативное меню (Этап 1.4) ====================

const MENU_I18N = {
  ru: {
    File: 'Файл', Help: 'Справка',
    ExportArchive: 'Экспорт архива', ImportArchive: 'Импорт архива',
    CheckUpdates: 'Проверить обновления', OpenDataFolder: 'Открыть папку данных', Exit: 'Выход',
    Guide: 'Руководство', ProjectFolder: 'Папка проекта', Logs: 'Журнал', About: 'О программе'
  },
  uk: {
    File: 'Файл', Help: 'Довідка',
    ExportArchive: 'Експорт архіву', ImportArchive: 'Імпорт архіву',
    CheckUpdates: 'Перевірити оновлення', OpenDataFolder: 'Відкрити папку даних', Exit: 'Вихід',
    Guide: 'Довідка', ProjectFolder: 'Тека проєкту', Logs: 'Журнал', About: 'Про програму'
  },
  en: {
    File: 'File', Help: 'Help',
    ExportArchive: 'Export archive', ImportArchive: 'Import archive',
    CheckUpdates: 'Check for updates', OpenDataFolder: 'Open data folder', Exit: 'Exit',
    Guide: 'Guide', ProjectFolder: 'Project folder', Logs: 'Logs', About: 'About'
  }
};

function i18nFor() {
  const lang = appSettings.language || 'ru';
  return MENU_I18N[lang] || MENU_I18N.ru;
}

/** Отправляет действие меню в renderer (Этап 1: тема; Этапы 3–4: доска/архивы). */
function sendMenu(action, extra) {
  const [win] = BrowserWindow.getAllWindows();
  if (win) win.webContents.send('mirvella', Object.assign({ action }, extra || {}));
}

function zoomWindow(delta) {
  const [win] = BrowserWindow.getAllWindows();
  if (!win || !win.webContents) return;
  const factor = Math.min(5, Math.max(0.2, (win.webContents.getZoomFactor() || 1) + delta));
  win.webContents.setZoomFactor(factor);
}

/** Возвращает масштаб окна к 100 % (пункт меню «Сбросить»). */
function resetZoomWindow() {
  const [win] = BrowserWindow.getAllWindows();
  if (!win || !win.webContents) return;
  win.webContents.setZoomFactor(1);
}

/**
 * Открывает папку в проводнике.
 *
 * shell.openPath возвращает Promise, а не строку с ошибкой. Раньше результат
 * использовался сразу, поэтому условие `if (err)` срабатывало всегда, и поверх
 * проводника появлялось окно с текстом «[object Promise]».
 */
async function openFolder(folder, fallbackMessage) {
  if (!folder) {
    if (fallbackMessage) dialog.showMessageBox({ type: 'info', title: 'Mirvella', message: fallbackMessage });
    return;
  }
  if (!fs.existsSync(folder)) {
    try { fs.mkdirSync(folder, { recursive: true }); } catch (error) { /* не критично */ }
  }
  let err = '';
  try {
    err = await shell.openPath(folder);
  } catch (error) {
    err = error && error.message ? error.message : String(error);
  }
  if (err) {
    dialog.showMessageBox({ type: 'warning', title: 'Mirvella', message: `${fallbackMessage || folder}\n\n${err}` });
  }
}

function buildMenu() {
  const I = i18nFor();

  const template = [
    {
      label: I.File,
      submenu: [
        { label: I.ExportArchive, click: () => dispatchMenu('export-archive') },
        { label: I.ImportArchive, click: () => dispatchMenu('import-archive') },
        { type: 'separator' },
        {
          label: I.CheckUpdates,
          click: () => dispatchMenu('check-updates')
        },
        { label: I.OpenDataFolder, click: () => dispatchMenu('open-data-folder') },
        { type: 'separator' },
        { label: I.Exit, click: () => dispatchMenu('exit') }
      ]
    },
    {
      label: I.Help,
      submenu: [
        { label: I.Guide, accelerator: 'F1', click: () => dispatchMenu('help') },
        { type: 'separator' },
        { label: I.ProjectFolder, click: () => dispatchMenu('project-folder') },
        { label: I.Logs, click: () => dispatchMenu('logs') },
        { type: 'separator' },
        { label: I.About, click: () => dispatchMenu('about') }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const APP_DATA_HINT = 'Папка профиля: %APPDATA%\\Mirvella';
const PROJECT_HINT = 'Папка с исходным кодом приложения.';
const LOGS_HINT = 'Папка с журналами приложения.';

// Единый диспетчер действий меню (Этап 9: кастомная рамка).
//
// Системного меню в frameless-окне нет, поэтому действия вызывает и нативное
// меню (для Alt/запуска), и кастомная кнопка «⋮» в рамке — через один и тот же
// вызов. Рендерер-действия («Новая доска», «О программе», «Тема») идут через
// sendMenu (уже обрабатываются в renderer), системные («Папки», «Выод») —
// напрямую.
function dispatchMenu(action) {
  switch (action) {
    case 'new-board': return sendMenu('new-board');
    case 'export-archive': return sendMenu('export-archive');
    case 'import-archive': return sendMenu('import-archive');
    case 'check-updates': {
      // «О программе» сама проверяет версию при открытии (MirvellaHost.updates),
      // поэтому меню только открывает диалог — без внешних ссылок и окон.
      sendMenu('about');
      return;
    }
    case 'open-data-folder': return openFolder(USER_DATA_DIR, APP_DATA_HINT);
    case 'exit': return app.quit();
    case 'zoom-in': return zoomWindow(0.1);
    case 'zoom-out': return zoomWindow(-0.1);
    case 'zoom-reset': return resetZoomWindow();
    case 'theme-toggle': return sendMenu('theme-toggle');
    case 'project-folder': return openFolder(APP_ROOT, PROJECT_HINT);
    case 'logs': return openFolder(LOGS_DIR, LOGS_HINT);
    case 'help': return sendMenu('help');
    case 'about': return sendMenu('about');
    // Управление окном: кнопки рамки зовут эти действия напрямую, но и через
    // диспетчер они должны работать — иначе пункт молча ничего не делает.
    case 'minimize': return minimizeWindow();
    case 'maximize': return toggleMaximizeWindow();
    case 'close': return closeWindow();
    default: return;
  }
}

// Кастомная рамка (Этап 9): кнопка «⋮» в рамке шлёт то же действие, что и
// нативное меню — тот же диспетчер.
ipcMain.on('mirvella:menu-action', (event, action) => {
  dispatchMenu(action);
});

// ==================== Окно (Этап 0.3 + 1.3) ====================

function createWindow() {
  const opts = applyGeometry(appSettings.window);
  const win = new BrowserWindow({
    ...opts,
    // Кастомная рамка: рамку и полоса меню рисует сама страница, поэтому
    // системная рамка Windows отключена (`frame: false`). Цвет рамки страницы
    // привязан к теме доски, поэтому нет светлых/белых полосы как у системы.
    frame: false,
    // Frameless-окно остаётся изменяемым за края/углы: `draggableBorder`
    // включает рамку перетаскивания размера без системного заголовка.
    draggableBorder: true,
    backgroundColor: windowBackgroundColor(),
    title: 'Mirvella',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  win.once('ready-to-show', () => win.show());
  win.loadURL(`${APP_ORIGIN}/manager.html`);

  // Профиль (язык/тема/масштаб) — источник истины на старте (Этап 2). Отправляем
  // после dom-content-loaded, когда renderer уже зарегистрировал onHostMessage.
  win.webContents.once('dom-content-loaded', () => {
    win.webContents.send('mirvella', {
      action: 'profile',
      profile: {
        language: appSettings.language,
        theme: appSettings.theme || null,
        interfaceScale: appSettings.interfaceScale
      }
    });
    // Состояние окна для рамки: кнопка «развернуть» сразу знает, развёрнуто
    // ли окно (например, оно было развёрнуто в прошлой сессии).
    sendWindowState(win);
  });

  // Сохранение геометрии при изменениях и при закрытии.
  win.on('resize', () => scheduleSave(win));
  win.on('move', () => scheduleSave(win));
  win.on('maximize', () => { scheduleSave(win); sendWindowState(win); });
  win.on('unmaximize', () => { scheduleSave(win); sendWindowState(win); });

  // Выход из полноэкранного режима (Esc, F11, кнопка в углу) должен выключать и
  // режим презентации: иначе панели остались бы скрытыми без понятного выхода.
  win.on('leave-full-screen', () => {
    if (win.isDestroyed()) return;
    win.setMenuBarVisibility(true);
    win.webContents.send('mirvella', { action: 'presentation-exit' });
  });
  // Закрытие окна: сначала финальная выгрузка зеркала, потом само закрытие.
  // Пока renderer не подтвердил выгрузку, окно остаётся живым — иначе последние
  // правки доски ушли бы в никуда: процесс закрывается, а зеркало отстаёт.
  let closeApproved = false;
  win.on('close', (event) => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    try { persistSettings({ window: captureGeometry(win) }); } catch (error) { /* не критично при закрытии */ }
    if (closeApproved) return;
    event.preventDefault();
    void requestBackupFlush(win).then(() => {
      closeApproved = true;
      if (!win.isDestroyed()) win.close();
    });
  });

  return win;
}

// ==================== Финальная выгрузка зеркала перед закрытием (Этап 3) ====================

// Сколько ждём подтверждения от renderer, прежде чем закрыться всё равно.
const FLUSH_TIMEOUT_MS = 5000;
// Ожидающие подтверждения: по id webContents — функция, которая его завершит.
const flushWaiters = new Map();

/** Renderer сообщил, что финальная выгрузка закончена. */
ipcMain.on('backup:flushed', (event) => {
  const senderId = event.sender ? event.sender.id : -1;
  const waiter = flushWaiters.get(senderId);
  if (!waiter) return;
  flushWaiters.delete(senderId);
  waiter(true);
});

/**
 * Просит renderer дописать очереди и сделать финальный проход выгрузки.
 * Возвращает true, если renderer подтвердил, и false, если не ответил вовремя.
 */
function requestBackupFlush(win) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) { resolve(false); return; }
    const contents = win.webContents;
    if (!contents || contents.isDestroyed()) { resolve(false); return; }
    const timer = setTimeout(() => {
      if (!flushWaiters.has(contents.id)) return;
      flushWaiters.delete(contents.id);
      resolve(false);
    }, FLUSH_TIMEOUT_MS);
    flushWaiters.set(contents.id, (ok) => {
      clearTimeout(timer);
      resolve(ok);
    });
    contents.send('host:flush-backup');
  });
}

// ==================== IPC: renderer → main ====================

// Сведения о хосте для preload. В sandbox-прелоаде `app` недоступен, поэтому
// версию и папку профиля отдаём синхронным IPC-запросом.
ipcMain.on('host:info', (event) => {
  event.returnValue = {
    version: app.getVersion(),
    userData: USER_DATA_DIR,
    origin: APP_ORIGIN,
    scheme: APP_SCHEME,
    updatesUrl: release.UPDATES_URL || '',
    releasesUrl: release.RELEASES_PAGE_URL || ''
  };
});

ipcMain.on('host:open-external', (event, url) => {
  const target = String(url || '');
  if (!/^https?:\/\//i.test(target)) return;
  shell.openExternal(target);
});

ipcMain.on('host:set-zoom', (event, delta) => {
  zoomWindow(Number(delta) || 0);
});

// Управление окном из кастомной рамки (Этап 9: frameless-окно).
// Системных кнопок нет — рамка страницы шлет сюда действия.

/** Окно приложения (первое и единственное в этом процессе). */
function activeWindow() {
  const [win] = BrowserWindow.getAllWindows();
  return win && !win.isDestroyed() ? win : null;
}

function minimizeWindow() {
  const win = activeWindow();
  if (win) win.minimize();
}

function toggleMaximizeWindow() {
  const win = activeWindow();
  if (win) {
    win.isMaximized() ? win.unmaximize() : win.maximize();
  }
}

function closeWindow() {
  const win = activeWindow();
  // win.close() снова триггерит win.on('close') → финальная выгрузка зеркала.
  if (win) win.close();
}

/**
 * Состояние окна для рамки: кнопка «развернуть» показывает другую иконку
 * и подпись, когда окно развёрнуто.
 */
function sendWindowState(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('mirvella', { action: 'window-state', maximized: win.isMaximized() });
}

ipcMain.on('mirvella:minimize', () => {
  minimizeWindow();
});
ipcMain.on('mirvella:toggle-maximize', () => {
  toggleMaximizeWindow();
});
ipcMain.on('mirvella:close', () => {
  closeWindow();
});

// Режим презентации: доска на весь экран.
//
// Раньше рендерер звал HTML-полный экран (requestFullscreen), а в Electron он
// растягивает содержимое только внутри окна: системная панель задач и полоса
// меню оставались на месте. Полноэкранный режим ставит главный процесс — тогда
// окно действительно покрывает экран целиком.
ipcMain.on('host:set-presentation', (event, flag) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const on = flag === true;
  // В полноэкранном режиме полоса меню не нужна: она перекрывала бы доску.
  win.setMenuBarVisibility(!on);
  win.setFullScreen(on);
});

// Настройки → профиль (Этап 2: тема/язык/масштаб из интерфейса в settings.json).
const PROFILE_KEYS = new Set(['theme', 'language', 'interfaceScale']);
function normalizeSetting(key, value) {
  if (key === 'theme') return value === 'light' || value === 'dark' ? value : null;
  if (key === 'language') return ['uk', 'en', 'ru'].includes(value) ? value : null;
  if (key === 'interfaceScale') {
    const level = Number(value);
    return Number.isInteger(level) && level >= 1 && level <= 4 ? level : null;
  }
  return null;
}
ipcMain.on('host:set-setting', (event, { key, value }) => {
  // Папка зеркала Folders (Этап 3): путь выбирает диалог, сюда пишем по результату.
  if (key === 'foldersPath') {
    const normalized = (typeof value === 'string' && value.trim()) ? value.trim() : null;
    try {
      persistSettings({ foldersPath: normalized });
      paths.log(USER_DATA_DIR, `setSetting foldersPath=${normalized}`);
    } catch (error) { /* не критично */ }
    return;
  }
  // Папка обновлений (Этап 6): путь выбирает диалог «О программе», сюда пишем
  // по результату. Пустое значение очищает настройку.
  if (key === 'downloadsUrl') {
    const normalized = (typeof value === 'string' && value.trim()) ? value.trim() : null;
    try {
      persistSettings({ downloadsUrl: normalized });
      paths.log(USER_DATA_DIR, `setSetting downloadsUrl=${normalized}`);
    } catch (error) { /* не критично */ }
    return;
  }
  // Автообновление при входе: если включено, окно новой версии сразу
  // запускает скачивание, установку и перезапуск приложения.
  if (key === 'autoUpdate') {
    try {
      persistSettings({ autoUpdate: value === true });
      paths.log(USER_DATA_DIR, `setSetting autoUpdate=${value === true}`);
    } catch (error) { /* не критично */ }
    return;
  }
  // Токен GitHub для приватного репозитория релизов (Этап 6). Пустое значение
  // очищает настройку: публичный репозиторий работает и без токена.
  if (key === 'githubToken') {
    const normalized = (typeof value === 'string' && value.trim()) ? value.trim() : null;
    try {
      persistSettings({ githubToken: normalized });
      paths.log(USER_DATA_DIR, `setSetting githubToken=${normalized ? 'задан' : 'очищен'}`);
    } catch (error) { /* не критично */ }
    return;
  }
  if (!key || !PROFILE_KEYS.has(key)) return;
  const normalized = normalizeSetting(key, value);
  if (normalized == null) return;
  try {
    persistSettings({ [key]: normalized });
    if (key === 'theme') applyNativeTheme();
    paths.log(USER_DATA_DIR, `setSetting ${key}=${normalized}`);
  } catch (error) { /* не критично */ }
});

// Прочитать настройку из settings.json (Этап 3: путь зеркала и др.).
ipcMain.handle('host:get-setting', (event, key) => {
  const s = settings.getSettings(USER_DATA_DIR);
  return s[key];
});

/**
 * Папка, которую диалог выбора показывает по умолчанию (ТЗ §6.2):
 * `Документы\Whiteboard`. Если её ещё нет — открываем `Документы`,
 * чтобы пользователь увидел знакомое место и мог завести подпапку.
 */
function defaultMirrorDir() {
  let documents = '';
  try { documents = app.getPath('documents'); } catch (error) { documents = ''; }
  if (!documents) return undefined;
  const preferred = path.join(documents, 'Whiteboard');
  try {
    if (fs.statSync(preferred).isDirectory()) return preferred;
  } catch (error) { /* папки ещё нет — откроем Документы */ }
  return documents;
}

// Выбрать папку зеркала системным диалогом (Этап 3). Возвращает путь или null.
ipcMain.handle('backup:pick-folder', async (event) => {
  const [win] = BrowserWindow.getAllWindows();
  try {
    const result = await dialog.showOpenDialog(win, {
      title: 'Выберите папку для зеркала Mirvella',
      defaultPath: defaultMirrorDir(),
      properties: ['openDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  } catch (error) {
    paths.log(USER_DATA_DIR, `pick-folder error: ${error && error.message ? error.message : error}`);
    return null;
  }
});

// Транспорт к папке Folders (Этап 3): main делает fs над выбранным зеркалом.
function ensureParent(file) {
  const parent = path.dirname(file);
  fs.mkdirSync(parent, { recursive: true });
}
ipcMain.handle('backup:fs', async (event, p) => {
  const op = p && p.op;
  const s = settings.getSettings(USER_DATA_DIR);
  if (op === 'resolveRoot') {
    if (!s.foldersPath) throw new Error('Папка зеркала не выбрана');
    // Папка зеркала создаётся здесь: на чистой машине подпапки `Folders` ещё
    // нет, а проверка существования зеркала идёт до первой записи — без
    // создания зеркало навсегда осталось бы в статусе «приостановлена».
    return ensureMirrorDir(s.foldersPath);
  }
  const root = s.foldersPath;
  if (!root) throw new Error('Папка зеркала не выбрана');

  // Рендерер не должен выходить за пределы зеркала: ТЗ §1.2 — «fs.* (только в
  // выбранной папке)». Все адреса из IPC проверяем на принадлежность корню,
  // иначе renderer смог бы читать и удалять что угодно на диске.
  const mirrorRoot = path.resolve(resolveMirrorDir(root));
  const checked = (value) => {
    const target = path.resolve(String(value == null ? '' : value));
    if (!isInsideMirror(mirrorRoot, target)) {
      throw new Error('Путь вне папки зеркала запрещён');
    }
    return target;
  };

  switch (op) {
    case 'readText': {
      try { return fs.readFileSync(checked(p.entry), 'utf8'); } catch (error) { return null; }
    }
    case 'writeText': {
      const target = checked(p.entry);
      ensureParent(target);
      fs.writeFileSync(target, p.text, 'utf8');
      return true;
    }
    case 'readBinary': {
      try { return fs.readFileSync(checked(p.entry)); } catch (error) { return null; }
    }
    case 'writeBinary': {
      const target = checked(p.entry);
      ensureParent(target);
      const buf = Buffer.isBuffer(p.bytes) ? p.bytes : Buffer.from(p.bytes);
      fs.writeFileSync(target, buf);
      return true;
    }
    case 'stat': {
      // Возвращаем обычный объект, а не fs.Stats: по IPC объект сериализуется
      // в структурный клон, и методы (isDirectory, isFile) теряются. Рендерер
      // проверял stat.isDirectory() — вызов падал, зеркало всегда считалось
      // недоступным (статус «приостановлена»), и в папку не выгружалось ничего.
      try {
        const stat = fs.statSync(checked(p.entry));
        return {
          isDirectory: stat.isDirectory(),
          isFile: stat.isFile(),
          size: stat.size,
          mtimeMs: stat.mtimeMs
        };
      } catch (error) { return null; }
    }
    case 'listEntries': {
      const out = [];
      let entries;
      let dirPath;
      try {
        dirPath = checked(p.dir);
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch (error) { return out; }
      for (const d of entries) {
        if (d.isDirectory()) out.push({ kind: 'directory', name: d.name });
        else if (d.isFile()) {
          const item = { kind: 'file', name: d.name };
          // Размер и время правки нужны зеркалу: неизменившиеся доски
          // (по 7–27 МБ JSON) не читаются и не разбираются заново.
          try {
            const stat = fs.statSync(path.join(dirPath, d.name));
            item.size = stat.size;
            item.lastModified = stat.mtimeMs;
          } catch (error) { /* метаданные недоступны — файл прочитают */ }
          out.push(item);
        }
      }
      return out;
    }
    case 'openDir': {
      const target = checked(path.join(String(p.dir || ''), String(p.name || '')));
      // Без create папку не создаём: mkdirSync бросил бы EEXIST на уже
      // существующей папке, и удаление устаревших файлов доски не дошло бы
      // до конца (файл с прежним именем оставался бы в зеркале навсегда).
      if (p.create === false) {
        if (!fs.existsSync(target)) return null;
        return target;
      }
      fs.mkdirSync(target, { recursive: true });
      return target;
    }
    case 'removeEntry': {
      try { fs.rmSync(checked(p.entry), { recursive: false, force: false }); } catch (error) { /* не критично */ }
      return true;
    }
    case 'removeDir': {
      const target = checked(path.join(String(p.dir || ''), String(p.name || '')));
      if (path.resolve(target) === mirrorRoot) throw new Error('Нельзя удалить саму папку зеркала');
      try { fs.rmSync(target, { recursive: true, force: false }); } catch (error) { /* не критично */ }
      return true;
    }
    default:
      throw new Error('Неизвестная операция транспорта ' + op);
  }
});

// ==================== Архив .wbpack (Этап 4) ====================
// Сборка и разбор ZIP — в main-процессе, где доступен Node и zlib.
// exportArchive(files): рендерер собрал файлы, main делает диалог + ZIP + запись.
// importArchive(): main делает диалог + разбор, рендерер сливает в проект.
const zip = require('./zip');

ipcMain.handle('archive:export', async (event, files) => {
  const [win] = BrowserWindow.getAllWindows();
  try {
    const result = await dialog.showSaveDialog(win, {
      title: 'Сохранить архив Mirvella',
      defaultPath: 'Mirvella.wbpack',
      filters: [{ name: 'Архив Mirvella', extensions: ['wbpack'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const normalized = (Array.isArray(files) ? files : []).map((file) => ({
      name: String(file.name || ''),
      data: Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data)
    }));
    const buffer = zip.createZip(normalized);
    ensureParent(result.filePath);
    fs.writeFileSync(result.filePath, buffer);
    return { path: result.filePath, size: buffer.length };
  } catch (error) {
    paths.log(USER_DATA_DIR, `archive:export error: ${error && error.message ? error.message : error}`);
    return null;
  }
});

ipcMain.handle('archive:import', async (event) => {
  const [win] = BrowserWindow.getAllWindows();
  try {
    const result = await dialog.showOpenDialog(win, {
      title: 'Открыть архив Mirvella',
      properties: ['openFile'],
      filters: [{ name: 'Архив Mirvella', extensions: ['wbpack'] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    const buffer = fs.readFileSync(result.filePaths[0]);
    const files = zip.extractZip(buffer);
    return { files };
  } catch (error) {
    paths.log(USER_DATA_DIR, `archive:import error: ${error && error.message ? error.message : error}`);
    return null;
  }
});

// ==================== Автообновление (Этап 6) ====================
//
// Диалог «О программе» просит главный процесс: проверить последний релиз
// GitHub, скачать Mirvella-Setup-<version>.exe и запустить его поверх старой
// версии. Вся сетевая логика — в electron/updates.js; здесь только связка с
// профилем (токен из settings.json), папкой загрузок и окном.
//
//   updates:check           → { ok, available, currentVersion, latestVersion, asset… }
//   updates:download        → { ok, path, size } (прогресс — канал updates:progress)
//   updates:install         → { ok } (запуск инсталлятора + закрытие приложения)
//   updates:cancel-download → отмена текущей загрузки

// Папка загрузок установщика: %APPDATA%\Mirvella\updates.
const UPDATES_DIR = path.join(USER_DATA_DIR, 'updates');

// Хосты, которым доверяем при скачивании установщика (renderer — не доверяем).
const UPDATE_ASSET_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'raw.githubusercontent.com'
]);

// Состояние текущей загрузки (одновременно — одна): имя ассета и отмена.
let updateDownload = null;

/**
 * Токен GitHub: сначала переменная окружения (MIRVELLA_GITHUB_TOKEN или KALLISTO_GITHUB_TOKEN — старые установки, или
 * GITHUB_TOKEN), затем settings.json. Пустой репозиторий публичный — работает
 * и без токена; приватный без токена gives 404 из API.
 */
function resolveGithubToken() {
  const fromEnv = String(process.env.MIRVELLA_GITHUB_TOKEN || process.env.KALLISTO_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const s = settings.getSettings(USER_DATA_DIR);
    return typeof s.githubToken === 'string' ? s.githubToken.trim() : '';
  } catch (error) {
    return '';
  }
}

/** Код ошибки для renderer: словарные ключи «О программы» переводят сами. */
function updateErrorCode(error) {
  const code = error && error.code;
  if (code === 'notfound' || code === 'timeout' || code === 'http' || code === 'parse'
    || code === 'cancelled' || code === 'checksum' || code === 'busy') return code;
  if (code === 'redirect' || code === 'network') return 'offline';
  return 'unknown';
}

/** Номер сборки текущего приложения (поле mirvellaBuild, у старых сборок kallistoBuild). */
function currentAppBuild() {
  try {
    const pkg = require(path.join(APP_ROOT, 'package.json'));
    return updates.parseBuild(pkg.mirvellaBuild ?? pkg.kallistoBuild);
  } catch (error) {
    return 0;
  }
}

ipcMain.handle('updates:check', async () => {
  const currentVersion = app.getVersion();
  const currentBuild = currentAppBuild();
  const token = resolveGithubToken();
  paths.log(USER_DATA_DIR, `updates:check token=${token ? 'да' : 'нет'} build=${currentBuild}`);
  try {
    const releaseData = await updates.fetchLatestRelease(release.LATEST_RELEASE_API, token);
    const latestVersion = updates.versionFromRelease(releaseData);
    // versionFromRelease возвращает массив [major, minor, patch]. Сравниваем и
    // ищем установщик по строке «1.1.9»: раньше в compareVersions попадал сам
    // массив, String([1,1,9]) === "1,1,9" не парсился, available всегда
    // получалось false — «новая версия» не появлялась даже после релиза.
    const latestVersionText = latestVersion ? latestVersion.join('.') : null;
    const latestBuild = updates.releaseBuild(releaseData);
    const asset = updates.pickInstallerAsset(releaseData, latestVersionText);
    const available = latestVersionText
      ? updates.isUpdateAvailable(latestVersionText, currentVersion, latestBuild, currentBuild)
      : false;
    paths.log(USER_DATA_DIR, `updates:check latest=${latestVersionText || '?'} build=${latestBuild} available=${available}`);
    return {
      ok: true,
      currentVersion,
      currentBuild,
      latestVersion: latestVersionText,
      latestBuild,
      available,
      releaseName: typeof releaseData.name === 'string' ? releaseData.name : '',
      releaseUrl: typeof releaseData.html_url === 'string' ? releaseData.html_url : '',
      publishedAt: typeof releaseData.published_at === 'string' ? releaseData.published_at : '',
      // Описание релиза для окна «Что нового»: body нужен для меток сборки,
      // body_html — готовый HTML GitHub (очищается в about.js перед вставкой).
      releaseBody: typeof releaseData.body === 'string' ? releaseData.body : '',
      releaseBodyHtml: typeof releaseData.body_html === 'string' ? releaseData.body_html : '',
      asset: asset ? {
        name: asset.name,
        url: asset.browser_download_url || '',
        size: Number(asset.size) || 0
      } : null
    };
  } catch (error) {
    paths.log(USER_DATA_DIR, `updates:check error: ${error && error.message ? error.message : error}`);
    return { ok: false, code: updateErrorCode(error), status: error && error.status, currentVersion };
  }
});

ipcMain.handle('updates:download', async (event, payload) => {
  const request = payload && typeof payload === 'object' ? payload : {};
  const assetName = updates.safeInstallerName(request.assetName);
  const assetUrl = typeof request.assetUrl === 'string' ? request.assetUrl.trim() : '';
  if (!assetName || !assetUrl) return { ok: false, code: 'unknown' };

  // Адрес должен вести на GitHub: произвольный https из renderer не принимаем.
  let parsed;
  try { parsed = new URL(assetUrl); } catch (error) { return { ok: false, code: 'unknown' }; }
  if (parsed.protocol !== 'https:' || !UPDATE_ASSET_HOSTS.has(parsed.hostname)) {
    return { ok: false, code: 'unknown' };
  }

  try { fs.mkdirSync(UPDATES_DIR, { recursive: true }); } catch (error) { /* упадёт на записи */ }
  const destPath = path.join(UPDATES_DIR, assetName);

  // Уже скачан — не повторяем: повторный запуск не должен заново тянуть 130 МБ.
  const expectedSize = Number(request.size) || 0;
  try {
    const stat = fs.statSync(destPath);
    if (stat.isFile() && (!expectedSize || stat.size === expectedSize)) {
      return { ok: true, path: destPath, size: stat.size, cached: true };
    }
  } catch (error) { /* файла нет — качаем */ }

  if (updateDownload && !updateDownload.done) return { ok: false, code: 'busy' };

  let cancelled = false;
  updateDownload = { assetName, done: false, cancel: () => { cancelled = true; } };
  const sender = event.sender;
  const token = resolveGithubToken();

  try {
    const result = await updates.downloadFile(assetUrl, destPath, {
      token: token || undefined,
      shouldAbort: () => cancelled,
      onProgress: (progress) => {
        if (sender && !sender.isDestroyed()) {
          sender.send('updates:progress', {
            assetName,
            received: progress.received,
            total: progress.total
          });
        }
      }
    });
    updateDownload.done = true;

    // Сверяем с .sha256-сайдкаром релиза, если он есть. Сайдкар — отдельный
    // ассет с тем же именем плюс «.sha256»; адреса загрузок GitHub построены
    // по именам ассетов, поэтому достаточно достроить суффикс. Нет сайдкара
    // или сетевая ошибка при его чтении — установку не блокируем.
    try {
      const shaRes = await updates.httpsGet(assetUrl + '.sha256', {
        token: token || undefined,
        timeoutMs: updates.CHECK_TIMEOUT_MS
      });
      const chunks = [];
      for await (const chunk of shaRes) chunks.push(chunk);
      await updates.verifyChecksum(destPath, Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      if (error && error.code === 'checksum') {
        // Битый файл удаляем: следующий запуск скачает его заново.
        try { fs.rmSync(destPath, { force: true }); } catch (e) { /* не критично */ }
        paths.log(USER_DATA_DIR, `updates:download checksum mismatch ${assetName}`);
        return { ok: false, code: 'checksum' };
      }
    }

    paths.log(USER_DATA_DIR, `updates:download ok ${assetName} (${result.size} байт)`);
    return { ok: true, path: destPath, size: result.size };
  } catch (error) {
    updateDownload.done = true;
    paths.log(USER_DATA_DIR, `updates:download error: ${error && error.message ? error.message : error}`);
    return { ok: false, code: updateErrorCode(error), status: error && error.status };
  } finally {
    updateDownload = null;
  }
});

ipcMain.handle('updates:install', async (event, payload) => {
  const request = payload && typeof payload === 'object' ? payload : {};
  const installerPath = typeof request.path === 'string' ? request.path.trim() : '';
  if (!installerPath || !updates.isInstallerInDir(installerPath, UPDATES_DIR)) {
    return { ok: false, code: 'unknown' };
  }
  try {
    if (!fs.statSync(installerPath).isFile()) return { ok: false, code: 'unknown' };
  } catch (error) {
    return { ok: false, code: 'missing' };
  }

  try {
    // Флаги инсталлятора — по образцу electron-updater (NsisUpdater.doInstall):
    //   --updated   — это обновление: инсталлятор не спрашивает про запущенное
    //                 приложение (терпеливо ждёт и закрывает само) и при
    //                 перезапуске программы передаёт ей аргумент --updated;
    //   /S          — тихая установка без мастера;
    //   --force-run — в тихом режиме автоматически запустить программу после
    //                 установки (assisted-ветка installSection.nsh:
    //                 isForceRun && Silent → doStartApp);
    //   /D=<папка>  — обновлять текущую копию на месте, а не ставить в папку
    //                 по умолчанию; обязательно ПОСЛЕДНИЙ аргумент (NSIS),
    //                 пути с пробелами разбирает GetDParameter (multiUser.nsh).
    const installArgs = ['--updated', '/S', '--force-run'];
    if (app.isPackaged) {
      const appDir = path.dirname(app.getPath('exe'));
      if (appDir) installArgs.push('/D=' + appDir);
    }
    await updates.launchInstaller(installerPath, installArgs);
    paths.log(USER_DATA_DIR, `updates:install запущен ${installerPath} [${installArgs.join(' ')}]`);
  } catch (error) {
    paths.log(USER_DATA_DIR, `updates:install error: ${error && error.message ? error.message : error}`);
    return { ok: false, code: 'spawn' };
  }

  // Закрываем приложение: инсталлятор заменит файлы. Небольшая задержка даёт
  // мастеру установщика появиться первым; win.close() перед этим дождётся
  // финальной выгрузки зеркала (обработчик close в createWindow).
  setTimeout(() => {
    const win = activeWindow();
    if (win) win.close();
    else app.quit();
  }, 300);

  return { ok: true };
});

ipcMain.on('updates:cancel-download', () => {
  if (updateDownload && typeof updateDownload.cancel === 'function') updateDownload.cancel();
});

// ==================== Печать документа (Export → «Print») ====================
// В приложении window.open запрещён (setWindowOpenHandler → deny), поэтому
// печать делает main: собирает документ в отдельном окне и вызывает системный
// диалог печати. Окно видимое — иначе диалог печати некому показать поверх.
//
// printHtml({ html, title, pageSize }) → { ok, reason }.
//   html     — готовый HTML документа (страницы или одна картинка);
//   title    — заголовок окна-превью;
//   pageSize — стандартное имя формата бумаги ('A3'/'A4'/'A5') или null.
ipcMain.handle('host:print-html', async (event, payload) => {
    const html = String(payload?.html || '');
    if (!html) return { ok: false, reason: 'empty-document' };
    const [parent] = BrowserWindow.getAllWindows();
    let dir = '';
    let win = null;
    let settled = false;
    try {
        dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'mirvella-print-'));
        const file = path.join(dir, 'print.html');
        fs.writeFileSync(file, html, 'utf8');
        win = new BrowserWindow({
            width: 860,
            height: 1000,
            title: String(payload?.title || 'Mirvella'),
            parent: parent || undefined,
            show: false,
            backgroundColor: '#e9eaee',
            autoHideMenuBar: true,
            webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
        });
        await win.loadFile(file);
        // Ждём картинки: иначе на печать уйдут пустые листы.
        await win.webContents.executeJavaScript(
            'Promise.all(Array.from(document.images).map((img) => (img.complete'
            + ' ? Promise.resolve()'
            + ' : new Promise((resolve) => {'
            + ' img.addEventListener("load", resolve, { once: true });'
            + ' img.addEventListener("error", resolve, { once: true });'
            + ' })))).then(() => true)'
        );
        win.show();
        win.focus();
        const options = {
            silent: false,
            printBackground: true,
            margins: { marginType: 'none' }
        };
        const pageSize = normalizePrintPageSize(payload?.pageSize);
        if (pageSize) options.pageSize = pageSize;
        else options.usePrinterDefaultPageSize = true;
        const result = await new Promise((resolve) => {
            const done = (value) => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            // Пользователь может закрыть окно-превью — тогда печать отменена.
            win.once('closed', () => done({ ok: false, reason: 'closed' }));
            try {
                win.webContents.print(options, (success, failureReason) => {
                    done({
                        ok: !!success,
                        reason: success ? '' : String(failureReason || 'unknown')
                    });
                });
            } catch (error) {
                done({
                    ok: false,
                    reason: String(error && error.message ? error.message : error)
                });
            }
        });
        return result;
    } catch (error) {
        paths.log(USER_DATA_DIR, `host:print-html error: ${error && error.message ? error.message : error}`);
        return { ok: false, reason: String(error && error.message ? error.message : error) };
    } finally {
        if (win && !win.isDestroyed()) win.destroy();
        if (dir) {
            try { fs.rmSync(dir, { recursive: true, force: true }); } catch (error) { /* не критично */ }
        }
    }
});

/** Имя формата бумаги для системного диалога печати (только стандартные имена). */
function normalizePrintPageSize(value) {
    if (typeof value !== 'string') return null;
    const name = value.trim().toUpperCase();
    const known = ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'LEGAL', 'LETTER', 'TABLOID'];
    if (!known.includes(name)) return null;
    return name.length === 1 ? name : name.charAt(0) + name.slice(1).toLowerCase();
}

/** Одноразова GPU-діагностика при запуску: синхронно — стан фіч, асинхронно — повна інформація. */
function logGpuDiagnostics() {
  try {
    paths.log(USER_DATA_DIR, `gpu featureStatus ${JSON.stringify(app.getGPUFeatureStatus())}`);
  } catch (error) {
    paths.log(USER_DATA_DIR, `gpu featureStatus error ${error && error.message ? error.message : error}`);
  }

  try {
    app.getGPUInfo('complete').then(info => {
      try {
        const summary = {};
        if (info && info.featureStatus) summary.featureStatus = info.featureStatus;
        if (Array.isArray(info && info.gpuDevice)) {
          summary.adapters = info.gpuDevice.map(device => ({
            vendorId: device.vendorId,
            deviceId: device.deviceId,
            deviceString: device.deviceString,
            driverVendor: device.driverVendor,
            driverVersion: device.driverVersion
          }));
        }
        if (info && info.auxAttributes) summary.auxAttributes = info.auxAttributes;
        paths.log(USER_DATA_DIR, `gpu info ${JSON.stringify(summary)}`);
      } catch (error) {
        paths.log(USER_DATA_DIR, `gpu info error ${error && error.message ? error.message : error}`);
      }
    }).catch(error => {
      paths.log(USER_DATA_DIR, `gpu info error ${error && error.message ? error.message : error}`);
    });
  } catch (error) {
    paths.log(USER_DATA_DIR, `gpu info error ${error && error.message ? error.message : error}`);
  }
}

// ==================== Запуск ====================

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    registerAppProtocol();

    // Раскладка профиля на диске (Этап 2.3): profile/, backups/, logs/.
    paths.ensureProfileDirs(USER_DATA_DIR);
    paths.log(USER_DATA_DIR, `startup v${app.getVersion()} userData=${USER_DATA_DIR}`);

    // Одноразова GPU-діагностика (неблокує createWindow).
    logGpuDiagnostics();

    // Оформление системной рамки и полосы меню под тему доски — до создания окна,
    // чтобы при запуске не мелькала светлая полоса.
    applyNativeTheme();

    // Строим меню после загрузки настроек.
    buildMenu();

    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

    app.on('web-contents-created', (_event, contents) => {
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/i.test(url)) shell.openExternal(url);
        return { action: 'deny' };
      });
    });

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());
}
