'use strict';

// Kallisto — preload (Этап 1: узкий хост-интерфейс для renderer).
//
// Renderer работает в sandbox с contextIsolation и без nodeIntegration, поэтому
// наружу отдаётся только минимальный API. Всё, что требует Node/системы
// (открытие ссылок, зум, действия меню), идёт через IPC в main-процесс.
//
// Транспорт к папке Folders (pickFolder / fs.*) и архивы (export/importArchive)
// добавятся на Этапах 3–4 — там же будет VFS-обёртка над этим IPC.

const { contextBridge, ipcRenderer } = require('electron');

const APP_SCHEME = 'app';
const APP_ORIGIN = 'app://kallisto';

// В sandbox-прелоаде главный процесс недоступен: модуль `electron` отдаёт
// только API рендерера, и `app` в нём не определён (проверено на Electron
// 45.4.1: app.getVersion() бросает TypeError). Поэтому сведения о хосте —
// версия и папка профиля — берём синхронным IPC-запросом из main-процесса.
// Раньше здесь стоял app.getVersion(), из-за чего объявление KallistoHost
// падало до exposeInMainWorld и хост-API в рендерере вообще не появлялся.
const HOST_INFO = ipcRenderer.sendSync('host:info') || {};

contextBridge.exposeInMainWorld('KallistoHost', {
    isDesktop: true,
    scheme: APP_SCHEME,
    origin: APP_ORIGIN,
    version: HOST_INFO.version || '',
    // Ссылка на облако с релизами (electron/release.js). Пустая — не задана.
    updatesUrl: HOST_INFO.updatesUrl || '',
    // Страница релизов GitHub (electron/release.js) — запасной путь обновления.
    releasesUrl: HOST_INFO.releasesUrl || '',

    // Полная справка о хосте.
    info: () => ({
        version: HOST_INFO.version || '',
        updatesUrl: HOST_INFO.updatesUrl || '',
        releasesUrl: HOST_INFO.releasesUrl || '',
        isDesktop: true,
        scheme: APP_SCHEME,
        origin: APP_ORIGIN,
        userData: HOST_INFO.userData || ''
    }),

    // Автообновление (Этап 6): проверка последнего релиза GitHub, загрузка
    // установщика с прогрессом и запуск инсталлятора. Вся логика — в main.
    updates: {
        // Проверить последний релиз: { ok, available, currentVersion,
        // latestVersion, releaseName, releaseUrl, asset: {name,url,size}|null }.
        check: () => ipcRenderer.invoke('updates:check'),
        // Скачать установщик: { ok, path, size } (прогресс — onProgress).
        download: (asset) => ipcRenderer.invoke('updates:download', asset || {}),
        // Запустить инсталлятор и закрыть приложение: { ok }.
        install: (path) => ipcRenderer.invoke('updates:install', { path: path || '' }),
        // Отменить текущую загрузку (прогресс придёт последним сообщением).
        cancelDownload: () => ipcRenderer.send('updates:cancel-download'),
        // Подписка на прогресс загрузки ({ assetName, received, total }).
        onProgress: (cb) => {
            if (typeof cb !== 'function') return () => {};
            const listener = (event, payload) => {
                try { cb(payload || {}); } catch (error) { console.error('[KallistoHost]', error); }
            };
            ipcRenderer.on('updates:progress', listener);
            return () => ipcRenderer.removeListener('updates:progress', listener);
        }
    },

    // Папка профиля (%APPDATA%\Kallisto).
    dataDir: () => HOST_INFO.userData || '',

    // Открыть внешнюю ссылку в браузере.
    openExternal: (url) => {
        if (typeof url === 'string' && url) ipcRenderer.send('host:open-external', url);
    },

    // Изменить зум страницы на дельту (main применяет к активному окну).
    setZoom: (delta) => {
        ipcRenderer.send('host:set-zoom', Number(delta) || 0);
    },

    // Режим презентации: полноэкранное окно ставит main, а не HTML-полный экран
    // (в Electron HTML-полный экран оставлял панель задач и полосу меню).
    setPresentation: (on) => {
        ipcRenderer.send('host:set-presentation', on === true);
    },

    // Кастомная рамка (Этап 9): системных кнопок нет — рамка шлет сюда действия.
    minimizeWindow: () => { ipcRenderer.send('kallisto:minimize'); },
    toggleMaximizeWindow: () => { ipcRenderer.send('kallisto:toggle-maximize'); },
    closeWindow: () => { ipcRenderer.send('kallisto:close'); },

    // Кастомное меню «⋮» в рамке: то же действие, что и нативное меню.
    menu: (action) => { if (typeof action === 'string') ipcRenderer.send('kallisto:menu-action', action); },

    // Сохранить настройку профиля (тема/язык/масштаб) в settings.json (Этап 2).
    setSetting: (key, value) => {
        if (key && value !== undefined) ipcRenderer.send('host:set-setting', { key, value });
    },

    // Приём сообщений от main (действия нативного меню). Возвращает отписку.
    onHostMessage: (cb) => {
        if (typeof cb !== 'function') return () => {};
        const listener = (event, payload) => {
            try { cb(payload || {}); } catch (error) { console.error('[KallistoHost]', error); }
        };
        ipcRenderer.on('kallisto', listener);
        return () => ipcRenderer.removeListener('kallisto', listener);
    },

    // Зеркало Folders (Этап 3): транспорт к папке через IPC. main делает fs.
    backupFS: (payload) => ipcRenderer.invoke('backup:fs', payload),

    // Выбрать папку зеркала системным диалогом (main). Возвращает путь или null.
    pickFolder: () => ipcRenderer.invoke('backup:pick-folder'),

    // Прочитать настройку из settings.json (путь зеркала и др.).
    getSetting: (key) => ipcRenderer.invoke('host:get-setting', key),

    // Финальная выгрузка зеркала перед закрытием (Этап 3): main просит renderer
    // дописать очереди и сделать последний проход выгрузки. Ответ — backupFlushed.
    onFlushBackup: (cb) => {
        if (typeof cb !== 'function') return () => {};
        const listener = () => {
            try { cb(); } catch (error) { console.error('[KallistoHost]', error); }
        };
        ipcRenderer.on('host:flush-backup', listener);
        return () => ipcRenderer.removeListener('host:flush-backup', listener);
    },

    // Подтверждение: финальная выгрузка закончена, окно можно закрывать.
    flushBackupDone: () => ipcRenderer.send('backup:flushed'),

    // Экспорт/Импорт архива .wbpack (Этап 4): main делает диалог и ZIP.
    // exportArchive(files) — сбор в рендерере, диалог + ZIP + запись в main.
    // importArchive() — выбор файла + разбор в main, рендерер сливает в проект.
    exportArchive: (files) => ipcRenderer.invoke('archive:export', files),
    importArchive: () => ipcRenderer.invoke('archive:import'),

    // Печать документа (Export → «Print»): main собирает окно-превью и
    // показывает системный диалог печати. В приложении window.open запрещён,
    // поэтому печать идёт только через хост.
    printHtml: (payload) => ipcRenderer.invoke('host:print-html', payload)
});
