// local-backup.js — двусторонняя синхронизация с папкой Folders
// Работает через File System Access API (Chrome/Edge). Сервер не нужен.
// localStorage остаётся основным хранилищем, файлы — параллельная копия.
// При подключении папки сначала импортируются доски, которых нет локально
// (например, проект перенесли на другой компьютер), и только потом выгружаются свои.

(function () {
    'use strict';

    const PROJECTS_KEY = 'whiteboard-projects';
    const EXPORT_DIR_NAME = 'Folders';
    const STATE_FILE_NAME = '_backup-state.json';
    const MANIFEST_FILE_NAME = '_manifest.json';
    const FORMAT = 'whiteboard-local-backup';
    const FORMAT_VERSION = 1;
    const BOARD_FORMAT = 'whiteboard-board';
    // Версия схемы состояния. 2 — содержимое читается из IndexedDB,
    // поэтому после обновления нужен один полный проход по всем доскам.
    // 3 — добавлен installId: чужое состояние (папка с другого компьютера)
    // больше не даёт права удалять файлы, которые создала не эта копия браузера.
    // 4 — учёт медиа (media/) и сборщик мусора для брошенных файлов.
    // 5 — медиа теперь пишет и браузерная версия (Этап 7.1). После обновления
    // нужен один полный проход по доскам, чтобы выписать медиа всех досок, а не
    // только тех, что изменились за последний цикл синхронизации.
    const STATE_SCHEMA = 5;
    // Файл доски считается неизменившимся, если его mtime не позже времени
    // записи состояния папки (файлы пишутся до состояния). Допуск покрывает
    // грубую точность времени FAT и сетевых дисков.
    const STATE_MTIME_SLACK_MS = 5000;
    const INTERVAL_MS = 30000;
    const PULL_INTERVAL_MS = 5 * 60 * 1000;
    // Сколько хранить отметку об удалённой доске: если файл каким-то образом
    // остался в папке, он не должен воскресить доску в течение месяца.
    const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    // Медиа: папка `media/`, запись один раз, сборщик мусора для брошенных старше 30 дней.
    const MEDIA_DIR_NAME = 'media';
    const MEDIA_ORPHAN_AGE_MS = 30 * 24 * 60 * 60 * 1000;
    const INSTALL_KEY = 'whiteboard-local-backup-install-id';
    // Надгробия и список известных досок живут в localStorage этой машины:
    // файл состояния в папке могут перезаписать с другого компьютера,
    // а локальные удаления должны оставаться в силе.
    const DELETED_KEY = 'whiteboard-local-backup-deleted-boards';
    const KNOWN_KEY = 'whiteboard-local-backup-known-boards';

    // IndexedDB нужен только для того, чтобы браузер запомнил выбранную папку
    const DB_NAME = 'whiteboard-local-backup';
    const DB_VERSION = 1;
    const HANDLE_STORE = 'handles';
    const ROOT_HANDLE_KEY = 'project-root';

    // Режим работы: браузер (File System Access API) или Electron (IPC в main).
    // Единое ядро, разный транспорт к папке (Этап 3). Должно быть до status.
    const DESKTOP = !!(window.KallistoHost && window.KallistoHost.isDesktop);

    const status = {
        supported: DESKTOP || typeof window.showDirectoryPicker === 'function',
        state: 'idle', // idle | needs-permission | active | busy | paused | error | unsupported
        message: '',
        rootName: '',
        lastExportAt: 0,
        imported: null // { added, updated } после последнего импорта из папки
    };

    let rootHandle = null;
    let timerId = null;
    let startTimerId = null;
    // Флаги отложенного прохода: несколько событий (таймер, сохранение доски,
    // возврат на вкладку) сливаются в один проход, причём запрос на импорт из
    // папки не теряется, если следующее событие пришло без pull.
    let scheduledExportPull = false;
    let scheduledExportForce = false;
    let running = false;
    let rerun = false;
    let pendingPull = false;
    let connecting = false;
    // Системный диалог выбора папки открыт и ещё не ответил. Отдельный флаг нужен
    // потому, что connect() держит connecting=false уже после выбора: иначе долгая
    // первая выгрузка выглядела бы как «кнопка не работает».
    let pickerPending = false;
    let lastProjectsRaw = null;
    let lastPullAt = 0;
    let dbPromise = null;
    let idbBroken = false;
    const listeners = new Set();

    // В Electron папкой управляет rootPath (строка), в браузере — rootHandle (DirectoryHandle).
    let rootPath = null;

    // Доступ к папке без потери синхронизации при потере папки (Этап 3.4).
    function hasRoot() { return DESKTOP ? !!rootPath : !!rootHandle; }
    async function rootWritable() {
        if (DESKTOP) return true;
        if (rootHandle && typeof rootHandle.queryPermission === 'function') {
            try { return (await rootHandle.queryPermission({ mode: 'readwrite' })) === 'granted'; }
            catch (error) { return false; }
        }
        return true;
    }
    /** Папка исчезла на диске (Electron) — не пишем в несущее место и не затираем чужое. */
    async function rootExists() {
        try { return await WBBackupFS.rootExists(); } catch (error) { return false; }
    }
    function basename(value) {
        return String(value == null ? '' : value).replace(/[\\/]+$/, '').split(/[/\\]/).pop() || '';
    }

    /**
     * Проверка «это папка». В Electron stat приходит по IPC как обычный объект
     * с флагом isDirectory, в браузере — как объект File с методом isDirectory().
     * Раньше проверялся только метод, поэтому в desktop-версии зеркало всегда
     * считалось недоступным и ничего не выгружалось.
     */
    function isDirectoryStat(stat) {
        if (!stat) return false;
        if (typeof stat.isDirectory === 'function') {
            try { return stat.isDirectory(); } catch (error) { return false; }
        }
        return stat.isDirectory === true;
    }

    // ==================== Транспорт: WBBackupFS ====================
    // Все файловые операции идут через WBBackupFS. Браузер — File System Access
    // API (как в local-backup.js, поведение без изменений); Electron — IPC в
    // main-процесс, где Node работает с выбранной папкой (Этап 3.1).
    const WBBackupFS = (function () {
        function join(base, name) {
            return String(base).replace(/[\\/]+$/, '') + '/' + name;
        }
        function ipc(payload) {
            const host = window.KallistoHost;
            if (!host || typeof host.backupFS !== 'function') {
                throw new Error('KallistoHost.backupFS недоступен');
            }
            return host.backupFS(payload);
        }

        // ----- Electron: всё через IPC, main делает fs -----
        const desktopFS = {
            async resolveRoot() { return await ipc({ op: 'resolveRoot' }); },
            async readText(dir, name) { return await ipc({ op: 'readText', entry: join(dir, name) }); },
            async writeText(dir, name, text) { return await ipc({ op: 'writeText', entry: join(dir, name), text }); },
            async readBinary(dir, name) { return await ipc({ op: 'readBinary', entry: join(dir, name) }); },
            async writeBinary(dir, name, bytes) { return await ipc({ op: 'writeBinary', entry: join(dir, name), bytes }); },
            async stat(dir, name) { return await ipc({ op: 'stat', entry: join(dir, name) }); },
            async listEntries(dir) { return await ipc({ op: 'listEntries', dir }); },
            async openDir(dir, name, create) { return await ipc({ op: 'openDir', dir, name, create: create ? 1 : 0 }); },
            async removeEntry(dir, name) { return await ipc({ op: 'removeEntry', entry: join(dir, name) }); },
            async removeDir(dir, name, recursive) { return await ipc({ op: 'removeDir', dir, name, recursive: recursive ? 1 : 0 }); },
            async listNames(dir) {
                const entries = await ipc({ op: 'listEntries', dir });
                const names = new Set();
                if (entries) for (const entry of entries) if (entry && entry.name) names.add(entry.name);
                return names;
            },
            async rootExists() {
                try {
                    const root = await ipc({ op: 'resolveRoot' });
                    if (!root) return false;
                    const stat = await ipc({ op: 'stat', entry: root });
                    return isDirectoryStat(stat);
                } catch (error) { return false; }
            }
        };

        // ----- Браузер: File System Access API (старая реализация, без изменений) -----
        const browserFS = {
            async resolveRoot() {
                const name = String((rootHandle && rootHandle.name) || '').trim().toLowerCase();
                if (name === EXPORT_DIR_NAME.toLowerCase()) return rootHandle;
                return rootHandle.getDirectoryHandle(EXPORT_DIR_NAME, { create: true });
            },
            async readText(dir, name) {
                try {
                    const file = await (await dir.getFileHandle(name)).getFile();
                    return await file.text();
                } catch (error) { return null; }
            },
            async writeText(dir, name, text) {
                const fileHandle = await dir.getFileHandle(name, { create: true });
                const writable = await fileHandle.createWritable();
                try {
                    await writable.write(text);
                    await writable.close();
                } catch (error) {
                    try { await writable.abort(); } catch (abortError) { /* поток уже закрыт */ }
                    throw error;
                }
            },
            async listNames(dir) {
                const names = new Set();
                try { for await (const name of dir.keys()) names.add(name); } catch (error) { /* keys() нет — перезапишем */ }
                return names;
            },
            async listEntries(dir) {
                const entries = [];
                try {
                    for await (const entry of dir.values()) {
                        if (!entry || (entry.kind !== 'file' && entry.kind !== 'directory')) continue;
                        const item = { kind: entry.kind, name: entry.name };
                        // size/lastModified — только метаданные: так зеркало
                        // пропускает неизменившиеся файлы, не читая их целиком.
                        if (entry.kind === 'file' && typeof entry.getFile === 'function') {
                            try {
                                const file = await entry.getFile();
                                if (Number.isFinite(file.size)) item.size = file.size;
                                if (Number.isFinite(file.lastModified)) item.lastModified = file.lastModified;
                            } catch (error) { /* метаданные недоступны — файл прочитают */ }
                        }
                        entries.push(item);
                    }
                } catch (error) { /* перечисление не поддерживается — читай по имени */ }
                return entries;
            },
            async openDir(dir, name, create) { return await dir.getDirectoryHandle(name, { create: create !== false }); },
            async removeEntry(dir, name) { await dir.removeEntry(name); },
            async removeDir(dir, name, recursive) { await dir.removeEntry(name, { recursive: recursive !== false }); },
            async readBinary(dir, name) {
                try {
                    const file = await (await dir.getFileHandle(name)).getFile();
                    return new Uint8Array(await file.arrayBuffer());
                } catch (error) { return null; }
            },
            async writeBinary(dir, name, bytes) {
                const fileHandle = await dir.getFileHandle(name, { create: true });
                const writable = await fileHandle.createWritable();
                try {
                    await writable.write(bytes);
                    await writable.close();
                } catch (error) {
                    try { await writable.abort(); } catch (abortError) { /* поток уже закрыт */ }
                    throw error;
                }
            },
            async stat(dir, name) {
                try { return { size: (await (await dir.getFileHandle(name)).getFile()).size }; }
                catch (error) { return null; }
            },
            async rootExists() { return !!rootHandle; }
        };

        return DESKTOP ? desktopFS : browserFS;
    })();

    // Перед закрытием (Electron) main просит renderer дописать очереди и сделать
    // финальный проход выгрузки, чтобы в папке не потерялись последние доски.
    // Запрос приходит из main по IPC, а preload пробрасывает его сюда: DOM-события
    // не пересекают границу контекстов, поэтому в desktop-режиме нужен мост хоста.
    window.addEventListener('host:flush-backup', () => { void flushForShutdown(); });
    const flushHost = window.KallistoHost;
    if (flushHost && typeof flushHost.onFlushBackup === 'function') {
        flushHost.onFlushBackup(() => { void flushForShutdown(); });
    }

    /** Сообщает хосту, что финальная выгрузка закончена (desktop). */
    function notifyFlushDone() {
        const host = window.KallistoHost;
        if (!host || typeof host.flushBackupDone !== 'function') return;
        try { host.flushBackupDone(); } catch (error) { /* не критично */ }
    }

    /** Ждёт окончания текущего прохода выгрузки, если он уже идёт. */
    async function waitForExportIdle(timeoutMs = 5000) {
        const deadline = Date.now() + timeoutMs;
        while (running && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    }

    /**
     * Финальный проход перед закрытием (ТЗ §5.5): сначала дописываем несохранённые
     * правки текущей доски, потом очередь записи в IndexedDB, и только после этого
     * выгружаем зеркало. Порядок важен: зеркало читает содержимое доски из базы,
     * поэтому выгрузка раньше сброса очереди ушла бы в папку без последних правок.
     */
    async function flushForShutdown() {
        try {
            // 1. Несохранённые правки доски (страница холста; на рабочем столе
            //    этой функции нет — там доска не открыта).
            if (typeof window.flushBoardSave === 'function') {
                try { await window.flushBoardSave('shutdown'); }
                catch (error) { console.warn('[LocalBackup] не удалось дописать доску', error); }
            }
            // 2. Очередь записи в IndexedDB.
            if (window.WBStorage && window.WBStorage.flushBoardWrites) {
                try { await window.WBStorage.flushBoardWrites(); } catch (error) { /* не критично */ }
            }
            // 3. Если сейчас идёт обычный проход, дождаться его: принудительный
            //    проход во время него лишь отложился бы на следующий цикл.
            await waitForExportIdle();
            // 4. Финальная выгрузка зеркала.
            if (hasRoot()) {
                try { await runExport(false); } catch (error) { /* не критично */ }
            }
        } finally {
            // Подтверждение отправляем всегда: иначе main будет ждать до таймаута.
            notifyFlushDone();
        }
    }

    /** Постоянный id этой копии браузера: по нему отличаем своё состояние папки от чужого. */
    const INSTALL_ID = (function () {
        try {
            const stored = localStorage.getItem(INSTALL_KEY);
            if (stored) return stored;
            const generated = 'ins-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
            localStorage.setItem(INSTALL_KEY, generated);
            return generated;
        } catch (error) {
            // Без localStorage состояние каждый раз будет считаться чужим — удаления просто не будет.
            return 'ins-temp-' + Math.random().toString(36).slice(2, 10);
        }
    })();

    // ==================== IndexedDB (хранение handle папки) ====================

    function openDb() {
        if (idbBroken) return Promise.reject(new Error('IndexedDB недоступна'));
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            let request;
            try {
                request = indexedDB.open(DB_NAME, DB_VERSION);
            } catch (error) {
                idbBroken = true;
                reject(error);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(HANDLE_STORE)) db.createObjectStore(HANDLE_STORE);
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => {
                idbBroken = true;
                reject(request.error || new Error('IndexedDB: ошибка открытия'));
            };
        });
        return dbPromise;
    }

    function idbRequest(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IndexedDB: ошибка запроса'));
        });
    }

    async function idbGet(key) {
        const db = await openDb();
        const tx = db.transaction(HANDLE_STORE, 'readonly');
        return idbRequest(tx.objectStore(HANDLE_STORE).get(key));
    }

    async function idbSet(key, value) {
        const db = await openDb();
        const tx = db.transaction(HANDLE_STORE, 'readwrite');
        await idbRequest(tx.objectStore(HANDLE_STORE).put(value, key));
    }

    async function idbDelete(key) {
        const db = await openDb();
        const tx = db.transaction(HANDLE_STORE, 'readwrite');
        await idbRequest(tx.objectStore(HANDLE_STORE).delete(key));
    }

    async function loadSavedHandle() {
        try {
            const handle = await idbGet(ROOT_HANDLE_KEY);
            return handle && typeof handle.queryPermission === 'function' ? handle : null;
        } catch (error) {
            return null;
        }
    }

    async function saveHandle(handle) {
        try {
            await idbSet(ROOT_HANDLE_KEY, handle);
        } catch (error) {
            // Без IndexedDB доступ проживёт только до перезагрузки страницы
            console.warn('[LocalBackup] не удалось запомнить папку', error);
        }
    }

    // ==================== Служебные утилиты ====================

    /** Отдаёт управление браузеру, чтобы длинная выгрузка не подвешивала кадры */
    function waitForIdle(timeout = 120) {
        return new Promise((resolve) => {
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(() => resolve(), { timeout });
            } else {
                setTimeout(resolve, 0);
            }
        });
    }

    /** Чистит имя для Windows/macOS: запрещённые символы, точки, зарезервированные имена */
    function sanitizeSegment(value, maxLength = 96) {
        let text = String(value == null ? '' : value)
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
            .replace(/\s+/g, ' ')
            .replace(/^[\s.]+|[\s.]+$/g, '');
        if (text.length > maxLength) text = text.slice(0, maxLength).replace(/[\s.]+$/g, '');
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(text)) text = '_' + text;
        return text;
    }

    function makeUniqueName(value, used, fallback) {
        const base = sanitizeSegment(value) || fallback;
        let candidate = base;
        let counter = 2;
        while (used.has(candidate.toLowerCase())) {
            candidate = `${base} (${counter})`;
            counter++;
        }
        used.add(candidate.toLowerCase());
        return candidate;
    }

    function makeUniqueFileName(title, used) {
        const base = sanitizeSegment(title) || t('Доска');
        let candidate = base;
        let counter = 2;
        while (used.has(candidate.toLowerCase())) {
            candidate = `${base} (${counter})`;
            counter++;
        }
        used.add(candidate.toLowerCase());
        return candidate + '.json';
    }

    function describeError(error) {
        if (!error) return 'неизвестная ошибка';
        if (error.name === 'QuotaExceededError') return 'не хватает места на диске';
        if (error.name === 'NotAllowedError') return 'доступ запрещён';
        if (error.name === 'NotFoundError') return 'папка не найдена';
        return error.message || error.name || String(error);
    }

    // ==================== Файловые операции ====================

    // Все файловые операции — через транспорт (WBBackupFS): браузерный FSAA
    // или Electron через IPC. Логика одна, доступ к папке — два способа (Этап 3.1).
    async function readText(dir, name) {
        try {
            return await WBBackupFS.readText(dir, name);
        } catch (error) {
            return null;
        }
    }

    async function writeText(dir, name, text) {
        await WBBackupFS.writeText(dir, name, text);
    }

    async function listNames(dir) {
        try {
            return new Set(await WBBackupFS.listNames(dir));
        } catch (error) {
            // при сбое просто перезапишем файлы
        }
        return new Set();
    }

    async function readState(root) {
        const text = await readText(root, STATE_FILE_NAME);
        if (!text) return null;
        try {
            const parsed = JSON.parse(text);
            return parsed && parsed.format === FORMAT ? parsed : null;
        } catch (error) {
            return null;
        }
    }

    /**
     * Папка выгрузки. Обычно это <корень проекта>/Folders, но если пользователь
     * выбрал саму папку Folders (частый случай при переносе проекта на другой
     * компьютер), не создаём внутри неё вторую Folders.
     */
    async function getExportDir() {
        return await WBBackupFS.resolveRoot();
    }

    // ==================== Импорт из папки (слияние) ====================

    function parseBoardDocument(text) {
        if (!text) return null;
        let parsed = null;
        try {
            parsed = JSON.parse(text);
        } catch (error) {
            return null;
        }
        if (!parsed || parsed.format !== BOARD_FORMAT) return null;
        if (!parsed.board || !parsed.board.id) return null;
        return parsed;
    }

    /**
     * Читает файлы досок из подпапок Folders. Манифест не обязателен:
     * так подхватываются папки, собранные вручную или другой версией проекта.
     *
     * Неизменившиеся доски не читаются. `_backup-state.json` хранит путь, rev и
     * updatedAt выгруженных досок, а mtime файла не позже времени записи
     * состояния. Если локальная доска не старше дисковой и её содержимое есть
     * в базе — JSON (десятки мегабайт) остаётся на диске. Любое сомнение —
     * читаем файл и отдаём в слияние, как раньше.
     *
     * Возвращает { entries, paths }: entries — только изменившиеся документы,
     * paths — id → путь для всех увиденных досок (нужен уборке переименований).
     */
    async function collectDiskBoards(dir, options) {
        const entries = [];
        const paths = new Map();
        const seen = new Set();
        const state = options && options.state;
        const localMeta = options && options.localMeta;

        // Состояние папки: путь → { boardId, info }. Оно описывает файлы,
        // которые записала эта или другая машина, поэтому пригодно для сверки.
        const stateByPath = new Map();
        let stateTime = 0;
        if (state && state.boards && typeof state.boards === 'object') {
            stateTime = Date.parse(state.exportedAt || '') || 0;
            for (const [boardId, info] of Object.entries(state.boards)) {
                if (info && info.path) stateByPath.set(String(info.path), { boardId: String(boardId), info });
            }
        }

        let folders = [];
        try {
            folders = await WBBackupFS.listEntries(dir);
        } catch (error) {
            console.warn('[LocalBackup] не удалось прочитать папку Folders', error);
            return { entries, paths };
        }

        for (const folderEntry of folders) {
            if (folderEntry.kind !== 'directory') continue;
            const folderName = String(folderEntry.name || '');
            try {
                const sub = await WBBackupFS.openDir(dir, folderEntry.name, false);
                if (!sub) continue;
                const files = await WBBackupFS.listEntries(sub);
                for (const fileEntry of files) {
                    if (fileEntry.kind !== 'file') continue;
                    if (!/\.json$/i.test(fileEntry.name)) continue;

                    const filePath = folderName + '/' + fileEntry.name;
                    if (await diskFileUnchanged(filePath, fileEntry, stateByPath, stateTime, localMeta)) {
                        const cached = stateByPath.get(filePath);
                        if (cached && !seen.has(cached.boardId)) {
                            seen.add(cached.boardId);
                            paths.set(cached.boardId, filePath);
                        }
                        continue;
                    }

                    const text = await WBBackupFS.readText(sub, fileEntry.name);
                    const parsed = parseBoardDocument(text);
                    if (!parsed) continue;

                    const boardId = String(parsed.board.id).trim();
                    if (!boardId || seen.has(boardId)) continue;
                    seen.add(boardId);
                    paths.set(boardId, filePath);

                    entries.push({
                        boardId,
                        path: filePath,
                        folderId: String((parsed.folder && parsed.folder.id) || '').trim(),
                        folderName: String((parsed.folder && parsed.folder.name) || folderName).trim() || folderName,
                        board: parsed.board,
                        data: parsed.data && Array.isArray(parsed.data.layers) ? parsed.data : null
                    });
                    await waitForIdle(60);
                }
            } catch (error) {
                console.warn('[LocalBackup] не удалось прочитать папку досок', folderName, error);
            }
            // Паузу между папками не берём: когда файлы пропущены по mtime,
            // чтения нет и отдавать кадр не нужно. Иначе браузер, у которого
            // холст постоянно занят, ждёт полный таймаут requestIdleCallback
            // на каждой папке — проход растягивался на секунды впустую.
        }

        return { entries, paths };
    }

    /**
     * Можно ли не читать JSON доски с диска. Требуем одновременно:
     *  - файл не новее записи состояния папки (его точно записал экспорт);
     *  - локальная доска не старше дисковой (иначе на диске более свежая копия);
     *  - содержимое локальной доски действительно есть в IndexedDB.
     */
    async function diskFileUnchanged(filePath, fileEntry, stateByPath, stateTime, localMeta) {
        if (!stateTime || !localMeta) return false;
        const mtime = Number(fileEntry.lastModified);
        if (!Number.isFinite(mtime) || mtime > stateTime + STATE_MTIME_SLACK_MS) return false;
        const cached = stateByPath.get(filePath);
        if (!cached) return false;
        const info = cached.info || {};
        const diskTime = Math.max(Number(info.rev) || 0, Number(info.updatedAt) || 0);
        const local = localMeta.get(cached.boardId);
        if (!local) return false;
        const localTime = Math.max(Number(local.rev) || 0, Number(local.updatedAt) || 0);
        if (diskTime > localTime) return false;
        return await boardRecordExists(cached.boardId);
    }

    /** Есть ли содержимое доски в IndexedDB — по ключу, без чтения слоёв. */
    async function boardRecordExists(boardId) {
        const host = window.WBStorage;
        if (!host || !host.available || typeof host.boardExists !== 'function') return true;
        try {
            return await host.boardExists(boardId);
        } catch (error) {
            // Ошибка чтения — считаем, что данные на месте: файл не трогаем.
            return true;
        }
    }

    /**
     * Метаданные локальных досок (id → rev/updatedAt) без чтения содержимого.
     * null — оглавление не разобралось: сравнивать ревизии нельзя, читаем файлы.
     */
    function localBoardsMeta() {
        const meta = new Map();
        let raw = null;
        try {
            raw = Storage.prototype.getItem.call(localStorage, PROJECTS_KEY);
        } catch (error) {
            return null;
        }
        if (!raw) return meta;
        try {
            const parsed = JSON.parse(raw);
            const folders = Array.isArray(parsed)
                ? parsed
                : (parsed && Array.isArray(parsed.projects) ? parsed.projects : []);
            for (const folder of folders) {
                const boards = folder && Array.isArray(folder.boards) ? folder.boards : [];
                for (const board of boards) {
                    const id = String((board && board.id) || '').trim();
                    if (!id) continue;
                    meta.set(id, {
                        updatedAt: Number(board.updatedAt) || 0,
                        rev: Number(board.rev) || 0
                    });
                }
            }
        } catch (error) {
            return null;
        }
        return meta;
    }

    /** Чтение/запись небольшого JSON-значения в localStorage (без падений). */
    function readLocalJson(key, fallback) {
        try {
            const raw = Storage.prototype.getItem.call(localStorage, key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed === null || parsed === undefined ? fallback : parsed;
        } catch (error) {
            return fallback;
        }
    }

    function writeLocalJson(key, value) {
        try {
            Storage.prototype.setItem.call(localStorage, key, JSON.stringify(value));
        } catch (error) {
            // Нет места в localStorage — переживём: надгробия просто не сохранятся.
        }
    }

    /**
     * id досок, которые сейчас есть в оглавлении этого браузера.
     * `null` — оглавление не прочиталось: любые выводы об удалениях запрещены.
     */
    function localBoardIds() {
        const ids = new Set();
        let raw = null;
        try {
            raw = Storage.prototype.getItem.call(localStorage, PROJECTS_KEY);
        } catch (error) {
            return null;
        }
        if (!raw) return ids;
        try {
            const parsed = JSON.parse(raw);
            const folders = Array.isArray(parsed)
                ? parsed
                : (parsed && Array.isArray(parsed.projects) ? parsed.projects : []);
            for (const folder of folders) {
                const boards = folder && Array.isArray(folder.boards) ? folder.boards : [];
                for (const board of boards) {
                    const id = String((board && board.id) || '').trim();
                    if (id) ids.add(id);
                }
            }
        } catch (error) {
            // Битое оглавление: не трогаем надгробия, иначе все доски разом
            // были бы помечены удалёнными.
            return null;
        }
        return ids;
    }

    /**
     * Доски, которые этот браузер удалил сам, не должны возвращаться из папки.
     * Надгробия хранятся локально (id → время удаления, 30 дней) и не зависят
     * от `_backup-state.json`, который может перезаписать другая машина.
     */
    function localTombstones() {
        const stored = readLocalJson(DELETED_KEY, {});
        const result = {};
        if (!stored || typeof stored !== 'object') return result;
        const now = Date.now();
        for (const [boardId, timestamp] of Object.entries(stored)) {
            const value = Number(timestamp) || 0;
            if (value && now - value <= TOMBSTONE_TTL_MS) result[boardId] = value;
        }
        return result;
    }

    /**
     * Сверяет «известные» доски с текущим оглавлением: пропавшие помечает
     * надгробием, вернувшиеся — снимает с учёта. Вызывается до чтения папки,
     * чтобы удаление успело сработать даже в том же проходе.
     */
    function trackLocalDeletions() {
        const current = localBoardIds();
        if (!current) return localTombstones();
        const known = readLocalJson(KNOWN_KEY, []);
        const deleted = localTombstones();
        let changed = false;

        if (Array.isArray(known)) {
            for (const boardId of known) {
                if (typeof boardId !== 'string' || !boardId) continue;
                if (!current.has(boardId) && !deleted[boardId]) {
                    deleted[boardId] = Date.now();
                    changed = true;
                }
            }
        }
        for (const boardId of current) {
            if (deleted[boardId]) {
                delete deleted[boardId];
                changed = true;
            }
        }

        if (changed) writeLocalJson(DELETED_KEY, deleted);
        writeLocalJson(KNOWN_KEY, [...current]);
        return deleted;
    }

    /** Запоминает текущий состав досок (после импорта из папки). */
    function rememberKnownBoards() {
        const current = localBoardIds();
        if (!current) return;
        writeLocalJson(KNOWN_KEY, [...current]);
    }

    /**
     * Дополнительная страховка по файлу состояния: если доска есть в списке
     * прошлой выгрузки этой машины, но пропала из localStorage — её только что
     * удалили, а файл ещё не успел исчезнуть с диска (выгрузка идёт после импорта).
     *
     * Чужое состояние (installId другой) не учитываем: файлы в папке могли
     * создать на другом компьютере, и его удаления к нам не относятся.
     */
    async function readDiskGuard(dir) {
        const state = await readState(dir);
        if (!state || !state.installId || state.installId !== INSTALL_ID) {
            return { own: false, exported: {}, state };
        }
        return {
            own: true,
            exported: state.boards && typeof state.boards === 'object' ? state.boards : {},
            state
        };
    }

    function diskBoardTime(board) {
        return Math.max(
            Number(board && board.updatedAtMs) || 0,
            Number(board && board.rev) || 0,
            Date.parse((board && board.updatedAt) || '') || 0
        );
    }

    /**
     * Переносит доски из папки в localStorage/IndexedDB.
     * Возвращает отчёт и карту «id доски → путь файла»: выгрузка удалит файл,
     * если эта доска теперь пишется под другим именем.
     */
    async function pullFromDisk(dir) {
        const result = { added: 0, updated: 0, skipped: 0, folders: 0, diskPaths: new Map() };
        const manager = window.ProjectManager;
        if (!manager || typeof manager.mergeImported !== 'function') return result;

        const guard = await readDiskGuard(dir);
        const scan = await collectDiskBoards(dir, {
            state: guard.state,
            localMeta: localBoardsMeta()
        });
        const entries = scan.entries;
        // Пути нужны даже когда читать нечего: по ним выгрузка убирает файлы
        // переименованных и удалённых досок.
        result.diskPaths = scan.paths;

        const local = localBoardIds() || new Set();
        const localDeleted = localTombstones();
        const fresh = [];

        for (const entry of entries) {
            if (!local.has(entry.boardId)) {
                // Доска была в нашей прошлой выгрузке, но её нет локально —
                // значит её удалили здесь. Файл ещё лежит в папке: пропускаем.
                if (guard.own && guard.exported[entry.boardId]) {
                    result.skipped++;
                    continue;
                }
                const deletedAt = Number(localDeleted[entry.boardId]) || 0;
                if (deletedAt && deletedAt >= diskBoardTime(entry.board)) {
                    result.skipped++;
                    continue;
                }
            }
            fresh.push(entry);
        }

        if (fresh.length) {
            const report = await manager.mergeImported(fresh);
            result.added = Number(report && report.added) || 0;
            result.updated = Number(report && report.updated) || 0;
            result.skipped += Number(report && report.skipped) || 0;
            result.folders = Number(report && report.folders) || 0;
        }
        // Медиа (Этап 7.1): записываем media/ из папки в whiteboard-media, чтобы
        // переезд с браузерной версии не терял видео. Ошибки не критичны — доски
        // уже импортированы, а медиа допишется при следующем проходе.
        try {
            result.media = await importMediaFromDisk(dir);
        } catch (error) {
            console.warn('[LocalBackup] не удалось импортировать медиа из папки', error);
        }
        return result;
    }

    // ==================== Формирование JSON ====================

    function countObjects(data) {
        let objectCount = 0;
        if (data && Array.isArray(data.layers)) {
            for (const layer of data.layers) {
                if (layer && Array.isArray(layer.objects)) objectCount += layer.objects.length;
            }
        }
        return objectCount;
    }

    // ==================== Медиа в зеркале (Этап 3.3; браузер с Этапа 7.1) ====================
    // Запись один раз по mediaId, сверка по имени и размеру, сборщик мусора для брошенных
    // старше 30 дней. С Этапа 7.1 медиа пишет и браузерная версия, чтобы видео переносилось
    // с браузерной версии на Kallisto через папку Folders.

    const MIME_EXTENSIONS = {
        'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif',
        'image/webm': 'webm', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
        'image/tiff': 'tiff', 'image/x-icon': 'ico', 'image/heic': 'heic',
        'video/mp4': 'mp4', 'video/m4v': 'm4v', 'video/mov': 'mov', 'video/webm': 'webm',
        'video/ogv': 'ogv', 'video/ogg': 'ogg', 'video/mkv': 'mkv', 'video/avi': 'avi',
        'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg',
        'audio/flac': 'flac', 'application/pdf': 'pdf'
    };

    function mediaExtension(record) {
        let ext = '';
        if (record && record.type) {
            ext = MIME_EXTENSIONS[String(record.type).trim().toLowerCase()] || '';
        }
        if (!ext && record && record.name) {
            const dot = String(record.name).lastIndexOf('.');
            ext = dot === -1 ? '' : String(record.name).slice(dot + 1).toLowerCase();
        }
        return ext;
    }

    function mediaFileName(record) {
        const id = String((record && record.id) || '');
        const ext = mediaExtension(record);
        return ext ? id + '.' + ext : id;
    }

    // Собирает mediaId всех объектов доски: данные лежат в IndexedDB, поэтому
    // их берём из уже прочитанного для выгрузки data (Этап 3.3).
    function collectMediaIdsFromData(data) {
        const ids = [];
        if (!data || !Array.isArray(data.layers)) return ids;
        for (const layer of data.layers) {
            if (!layer || !Array.isArray(layer.objects)) continue;
            for (const object of layer.objects) {
                if (object && object.mediaId) {
                    const id = String(object.mediaId);
                    if (id && ids.indexOf(id) === -1) ids.push(id);
                }
            }
        }
        return ids;
    }

    let mediaDbPromise = null;
    function openMediaDb() {
        if (mediaDbPromise) return mediaDbPromise;
        mediaDbPromise = new Promise((resolve, reject) => {
            let request;
            try { request = indexedDB.open('whiteboard-media', 1); }
            catch (error) { reject(error); return; }
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IndexedDB недоступна'));
        });
        return mediaDbPromise;
    }

    /** Читает запись медиа из IndexedDB (whiteboard-media → media). */
    function readMediaRecord(mediaId) {
        return openMediaDb().then(db => new Promise((resolve, reject) => {
            const tx = db.transaction('media', 'readonly');
            const request = tx.objectStore('media').get(mediaId);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
        }));
    }

    /**
     * Пишет медиа в media/: один раз по имени и размеру (большие видео не
     * переписываются каждый цикл). Сираты — файлы, на которые не ссылает ни
     * одна доска — удаляются через 30 дней (сверка по метке в состоянии папки).
     * referencedIds — Set(mediaId), на которые ссылается хотя бы одна доска.
     * mediaState — прошлый учёт медиа из состояния папки.
     *
     * Удалять можно только то, что записала эта копия браузера. Поэтому у
     * каждой записи учёта есть владелец (owner): чужие файлы — из состояния
     * другой машины — остаются на диске, даже если их больше никто не
     * упоминает. Иначе зеркало на двух машинах вытирало бы данные друг друга.
     */
    async function mirrorMedia(root, referencedIds, mediaState, options) {
        const settings = options || {};
        // Состояние из папки другого компьютера (installId не совпадает) —
        // чужое: его записи очищать нельзя.
        const stateInstallId = settings.stateInstallId || '';
        const canDelete = settings.canDelete !== false;
        const mediaRoot = await WBBackupFS.openDir(root, MEDIA_DIR_NAME, true);
        const now = Date.now();
        const nextMedia = {};
        let changed = false;

        // Кто записал файл: у новых записей владелец указан явно. У записей
        // старой схемы владельца нет — ими владеет тот, кто записал состояние.
        const ownerOf = (prior) => {
            if (!prior) return '';
            if (prior.owner) return String(prior.owner);
            return stateInstallId === INSTALL_ID ? INSTALL_ID : '';
        };

        for (const mediaId of referencedIds) {
            let record = null;
            try { record = await readMediaRecord(mediaId); } catch (error) { record = null; }
            if (!record || !record.blob) continue;
            const name = mediaFileName(record);
            if (!name) continue;
            const size = Number(record.size) || 0;
            const existing = await WBBackupFS.stat(mediaRoot, name);
            const knownSize = mediaState && mediaState[name] ? Number(mediaState[name].size) : -1;
            // Файл на месте и размер совпадает с прошлым разом — не переписываем.
            if (existing && Number(existing.size) === size && knownSize === size) {
                const prior = mediaState && mediaState[name] ? mediaState[name] : null;
                const owner = ownerOf(prior);
                const kept = { size, lastReferencedAt: now };
                if (owner) kept.owner = owner;
                nextMedia[name] = kept;
                continue;
            }
            let bytes = null;
            try {
                const buf = await record.blob.arrayBuffer();
                bytes = new Uint8Array(buf);
            } catch (error) {
                console.warn('[LocalBackup] не удалось прочитать медиа', mediaId, error);
                continue;
            }
            if (!bytes) continue;
            try {
                await WBBackupFS.writeBinary(mediaRoot, name, bytes);
                changed = true;
            } catch (error) {
                console.warn('[LocalBackup] не удалось записать медиа', name, error);
                continue;
            }
            nextMedia[name] = { size, lastReferencedAt: now, owner: INSTALL_ID };
            await waitForIdle(60);
        }

        // Сборщик мусора: файлы, которых нет в учёте текущих досок.
        let cleaned = false;
        let mediaEntries = [];
        try { mediaEntries = await WBBackupFS.listEntries(mediaRoot); } catch (error) { mediaEntries = []; }
        for (const entry of mediaEntries) {
            if (entry.kind !== 'file') continue;
            const name = entry.name;
            if (nextMedia[name]) continue;
            const prior = mediaState && mediaState[name] ? mediaState[name] : null;
            // Неизвестный файл (не наш) — не трогаем, защита от чужого/ручного.
            if (!prior) continue;
            const owner = ownerOf(prior);
            const carried = { size: Number(prior.size || 0), lastReferencedAt: prior.lastReferencedAt };
            if (owner) carried.owner = owner;
            // Файл записала другая машина — удалять нельзя, но учёт ведём дальше.
            if (!canDelete || owner !== INSTALL_ID) {
                nextMedia[name] = carried;
                continue;
            }
            const age = now - Number(prior.lastReferencedAt || 0);
            if (age > MEDIA_ORPHAN_AGE_MS) {
                try { await WBBackupFS.removeEntry(mediaRoot, name); cleaned = true; }
                catch (error) { /* не критично */ }
            } else {
                // Ещё не набрали 30 дней — держим и ведём учёт дальше.
                nextMedia[name] = carried;
            }        }

        return { changed: changed || cleaned, nextMedia };
    }

    /**
     * Записывает медиа из media/ папки Folders в whiteboard-media (Этап 7.1: переезд
     * с браузерной версии через «Импортировать из папки»). Имя файла — <mediaId>.<ext>,
     * тип по расширению. Папки media/ может ещё не быть — тогда импортировать нечего.
     * Возвращает число записанных медиа.
     */
    async function importMediaFromDisk(dir) {
        let mediaDir = null;
        try { mediaDir = await WBBackupFS.openDir(dir, MEDIA_DIR_NAME, false); }
        catch (error) { return 0; }
        let entries = [];
        try { entries = await WBBackupFS.listEntries(mediaDir); } catch (error) { return 0; }

        let count = 0;
        for (const entry of entries) {
            if (entry.kind !== 'file') continue;
            const name = entry.name;
            const dot = name.lastIndexOf('.');
            const mediaId = dot === -1 ? name : name.slice(0, dot);
            const ext = dot === -1 ? '' : name.slice(dot + 1);
            if (!mediaId) continue;

            // Файл уже в базе того же размера — не читаем мегабайты с диска и не
            // перезаписываем блоб. Раньше media/ переимпортировалась целиком
            // на каждом возврате на вкладку, и это было дороже самих досок.
            const diskSize = Number(entry.size);
            if (Number.isFinite(diskSize) && diskSize >= 0) {
                let existing = null;
                try { existing = await readMediaRecord(mediaId); } catch (error) { existing = null; }
                if (existing && existing.blob && Number(existing.size) === diskSize) continue;
            }

            let bytes = null;
            try { bytes = await WBBackupFS.readBinary(mediaDir, name); } catch (error) { continue; }
            if (!bytes) continue;
            const type = extensionToMime(ext);
            try {
                await writeMediaBlob(mediaId, new Blob([bytes], { type }), { name, type, size: bytes.length });
                count++;
            } catch (error) {
                console.warn('[LocalBackup] не удалось записать медиа при импорте', name, error);
            }
            await waitForIdle(60);
        }
        return count;
    }

    function serializeBoard(board, folder, dirName, data) {
        // data приходит из IndexedDB; board.data остаётся только как fallback
        // для старых досок, которые ещё не мигрировали.
        const boardData = data === undefined ? (board.data || null) : data;
        const updatedAt = Number(board.updatedAt || 0);
        const layerCount = boardData && Array.isArray(boardData.layers) ? boardData.layers.length : 0;
        return JSON.stringify({
            format: BOARD_FORMAT,
            version: 1,
            exportedAt: new Date().toISOString(),
            folder: { id: folder.id || '', name: folder.name || '', dir: dirName },
            board: {
                id: board.id || '',
                title: board.title || '',
                updatedAtMs: updatedAt,
                updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
                // rev растёт и при переименовании: по нему импорт понимает,
                // что доску меняли, даже если updatedAt не двигался.
                rev: Number(board.rev || 0),
                format: board.format === 'document' ? 'document' : 'infinite',
                pageSize: board.pageSize || 'A4',
                pageCount: Number(board.pageCount) || 1,
                pageMargins: board.pageMargins !== false,
                lastUsedAt: Number(board.lastUsedAt || 0),
                layerCount,
                objectCount: countObjects(boardData)
            },
            data: boardData
        });
    }

    function buildManifest(plan) {
        return {
            format: FORMAT,
            version: FORMAT_VERSION,
            exportedAt: new Date().toISOString(),
            source: 'localStorage:whiteboard-projects',
            intervalSeconds: INTERVAL_MS / 1000,
            folders: plan.map((entry) => ({
                id: entry.folder.id || '',
                name: entry.folder.name || '',
                dir: entry.dirName,
                boards: entry.items.map((item) => ({
                    id: item.board.id || '',
                    title: item.board.title || '',
                    file: item.fileName,
                    path: item.path,
                    updatedAtMs: Number(item.board.updatedAt || 0),
                    rev: Number(item.board.rev || 0),
                    hasData: item.hasData !== undefined ? Boolean(item.hasData) : Boolean(item.board.data),
                    layerCount: item.layerCount || 0,
                    objectCount: item.objectCount !== undefined ? item.objectCount : countObjects(item.board.data)
                }))
            }))
        };
    }

    // ==================== Архив .wbpack (Этап 4, только Electron) ====================
    // Архив передаётся одним файлом (другому человеку, в облако, по почте).
    // Собирается и разбирается в main-процессе, где доступен Node и zlib.

    const ARCHIVE_FORMAT = 'whiteboard-archive';
    // Версия формата архива. Меняется только при несовместимых изменениях структуры,
    // поэтому импорт отказывает при несовпадении (Этап 4.3).
    const ARCHIVE_SCHEMA = 1;
    const ARCHIVE_MANIFEST_FILE = 'manifest.json';
    const ARCHIVE_PROJECTS_FILE = 'projects.json';
    const ARCHIVE_BOARDS_DIR = 'boards';
    const ARCHIVE_MEDIA_DIR = 'media';
    const ARCHIVE_SETTINGS_FILE = 'settings.json';

    // Расширение → MIME (запасной вариант, если в манифесте нет типа).
    const EXTENSION_MIME = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
        webm: 'image/webm', svg: 'image/svg+xml', bmp: 'image/bmp',
        mp4: 'video/mp4', m4v: 'video/m4v', mov: 'video/mov', ogv: 'video/ogv',
        ogg: 'video/ogg', mkv: 'video/mkv', avi: 'video/avi',
        mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', pdf: 'application/pdf'
    };

    /** Приводит значение к Uint8Array: текст — в utf8, буфер/массив — копией.
     * Работает в песочнице рендерера (nodeIntegration: false) — только web-глобалы. */
    function archiveToBytes(value) {
        if (value == null) return new Uint8Array(0);
        if (value instanceof Uint8Array) return value;
        if (value instanceof ArrayBuffer) return new Uint8Array(value);
        if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        if (typeof value === 'string') return new TextEncoder().encode(value);
        if (value && value.buffer) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        return new TextEncoder().encode(String(value));
    }

    /** Читает содержимое файла архива как текст (UTF-8). */
    function archiveText(file) {
        if (!file || !file.data) return null;
        const bytes = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data || []);
        try { return new TextDecoder('utf-8').decode(bytes); }
        catch (error) { return null; }
    }

    /** Читает JSON из файла архива (или null, если не разобрался). */
    function archiveJson(file) {
        const text = archiveText(file);
        if (!text) return null;
        try { return JSON.parse(text); } catch (error) { return null; }
    }

    /** Расширение → MIME для восстановления типа медиа при импорте. */
    function extensionToMime(ext) {
        return EXTENSION_MIME[String(ext || '').toLowerCase()] || '';
    }

    /**
     * Собирает все файлы архива .wbpack в память. Возвращает { format, schema, files }.
     * Файлы: manifest.json, projects.json, boards/<id>.json, media/<name>, settings.json.
     * Медиа и содержимое досок читаются из IndexedDB (основной источник данных).
     */
    async function buildArchiveFiles() {
        const projects = readLocalJson(PROJECTS_KEY, null);
        const folders = Array.isArray(projects && projects.projects) ? projects.projects : [];
        const files = [];
        const usedDirs = new Set();
        const mediaMeta = {};
        const referencedMediaIds = new Set();

        // Оглавление — то же, что живёт в localStorage (папки и доски).
        files.push({ name: ARCHIVE_PROJECTS_FILE, data: archiveToBytes(JSON.stringify(projects || {}, null, 2)) });

        // Доски: содержимое из IndexedDB, параллельно собираем список медиа.
        for (const folder of folders) {
            if (!folder) continue;
            const dirName = makeUniqueName(folder.name, usedDirs, t('Папка'));
            for (const board of Array.isArray(folder.boards) ? folder.boards : []) {
                if (!board) continue;
                const boardId = String(board.id || '');
                if (!boardId) continue;
                const data = await getBoardDataForExport(board);
                const text = serializeBoard(board, folder, dirName, data);
                files.push({ name: ARCHIVE_BOARDS_DIR + '/' + boardId + '.json', data: archiveToBytes(text) });
                for (const mediaId of collectMediaIdsFromData(data)) referencedMediaIds.add(mediaId);
            }
            await waitForIdle(60);
        }

        // Медиа: бинарные вложения по имени <mediaId>.<ext>.
        for (const mediaId of referencedMediaIds) {
            let record = null;
            try { record = await readMediaRecord(mediaId); } catch (error) { record = null; }
            if (!record || !record.blob) continue;
            const name = mediaFileName(record);
            if (!name) continue;
            let bytes;
            try { bytes = new Uint8Array(await record.blob.arrayBuffer()); }
            catch (error) { console.warn('[LocalBackup] не удалось прочитать медиа для архива', name, error); continue; }
            files.push({ name: ARCHIVE_MEDIA_DIR + '/' + name, data: bytes });
            mediaMeta[name] = { type: record.type || '', size: bytes.length };
        }

        // Настройки без путей: язык, тема, масштаб.
        let settings = {};
        const host = window.KallistoHost;
        if (host && typeof host.getSetting === 'function') {
            try {
                settings = {
                    theme: await host.getSetting('theme'),
                    language: await host.getSetting('language'),
                    interfaceScale: await host.getSetting('interfaceScale')
                };
            } catch (error) { /* не критично */ }
        }
        files.push({ name: ARCHIVE_SETTINGS_FILE, data: archiveToBytes(JSON.stringify(settings, null, 2)) });

        // Манифест: версия схемы, счётчики, метаданные медиа.
        let boardCount = 0;
        for (const folder of folders) { if (folder && Array.isArray(folder.boards)) boardCount += folder.boards.length; }
        const manifest = {
            format: ARCHIVE_FORMAT,
            schema: ARCHIVE_SCHEMA,
            exportedAt: new Date().toISOString(),
            folders: folders.length,
            boards: boardCount,
            media: mediaMeta
        };
        files.push({ name: ARCHIVE_MANIFEST_FILE, data: archiveToBytes(JSON.stringify(manifest, null, 2)) });

        return { format: ARCHIVE_FORMAT, schema: ARCHIVE_SCHEMA, manifest, files };
    }

    /**
     * Пишет запись медиа в whiteboard-media (Этап 4: импорт из архива). Тот же
     * формат, что и запись видео в app.js: { id, name, type, size, blob, savedAt }.
     */
    function writeMediaBlob(mediaId, blob, meta) {
        return openMediaDb().then(db => new Promise((resolve, reject) => {
            const tx = db.transaction('media', 'readwrite');
            tx.objectStore('media').put({
                id: mediaId,
                name: (meta && meta.name) || (blob && blob.name) || '',
                type: (meta && meta.type) || (blob && blob.type) || '',
                size: (meta && meta.size) || (blob && blob.size) || 0,
                blob: blob || null,
                savedAt: Date.now()
            }, mediaId);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('Не удалось записать медиа в IndexedDB'));
            tx.onabort = () => reject(tx.error || new Error('Запись медиа отменена'));
        }));
    }

    /**
     * Импортирует архив .wbpack: проверка схемы, слияние досок, запись медиа,
     * настройки. Отказывает при несовместимой схеме (Этап 4.3). Отчёт — как у
     * mergeImported: добавлено / обновлено / пропущено + число медиа.
     */
    async function importArchive(archive) {
        if (!archive || archive.format !== ARCHIVE_FORMAT) {
            throw new Error('Этот архив не подходит под формат Kallisto');
        }
        if (Number(archive.schema) !== ARCHIVE_SCHEMA) {
            throw new Error('Совместимость архива не поддерживается: схема ' + archive.schema + ', эта версия ожидает ' + ARCHIVE_SCHEMA);
        }

        const files = Array.isArray(archive.files) ? archive.files : [];
        const manifest = archive.manifest || {};
        const mediaMeta = (manifest && manifest.media) || {};

        let settings = null;
        const boardFiles = [];
        const mediaFiles = [];
        for (const file of files) {
            const name = String(file && file.name || '');
            if (name === ARCHIVE_MANIFEST_FILE) continue;
            else if (name === ARCHIVE_PROJECTS_FILE) continue;
            else if (name === ARCHIVE_SETTINGS_FILE) { settings = archiveJson(file); }
            else if (name.slice(0, ARCHIVE_BOARDS_DIR.length + 1) === ARCHIVE_BOARDS_DIR + '/') { boardFiles.push(file); }
            else if (name.slice(0, ARCHIVE_MEDIA_DIR.length + 1) === ARCHIVE_MEDIA_DIR + '/') { mediaFiles.push(file); }
        }

        // Слияние досок по существующей логике ( как импорт из папки Folders).
        const entries = [];
        const seen = new Set();
        for (const file of boardFiles) {
            const parsed = parseBoardDocument(archiveText(file));
            if (!parsed) continue;
            const boardId = String(parsed.board.id).trim();
            if (!boardId || seen.has(boardId)) continue;
            seen.add(boardId);
            entries.push({
                boardId,
                path: file.name,
                folderId: String((parsed.folder && parsed.folder.id) || '').trim(),
                folderName: String((parsed.folder && parsed.folder.name) || '').trim(),
                board: parsed.board,
                data: parsed.data && Array.isArray(parsed.data.layers) ? parsed.data : null
            });
        }

        const report = { added: 0, updated: 0, skipped: 0, folders: 0, media: 0 };
        const manager = window.ProjectManager;
        if (manager && typeof manager.mergeImported === 'function' && entries.length) {
            const merged = await manager.mergeImported(entries);
            report.added = Number(merged && merged.added) || 0;
            report.updated = Number(merged && merged.updated) || 0;
            report.skipped = Number(merged && merged.skipped) || 0;
            report.folders = Number(merged && merged.folders) || 0;
        }

        // Медиа: имя файла — <mediaId>.<ext>, тип из манифеста (или по расширению).
        for (const file of mediaFiles) {
            const name = String(file.name || '').replace(/^media\//, '');
            const dot = name.lastIndexOf('.');
            const mediaId = dot === -1 ? name : name.slice(0, dot);
            const ext = dot === -1 ? '' : name.slice(dot + 1);
            if (!mediaId) continue;
            const meta = mediaMeta[name] || {};
            const type = meta.type || extensionToMime(ext);
            const bytes = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data || []);
            const blob = type ? new Blob([bytes], { type }) : new Blob([bytes]);
            try {
                await writeMediaBlob(mediaId, blob, { name, type, size: bytes.length });
                report.media++;
            } catch (error) {
                console.warn('[LocalBackup] не удалось записать медиа при импорте', name, error);
            }
        }

        // Настройки (язык, тема, масштаб) — только если есть хост.
        if (settings && window.KallistoHost) {
            try {
                if (settings.theme !== undefined) await window.KallistoHost.setSetting('theme', settings.theme);
                if (settings.language !== undefined) await window.KallistoHost.setSetting('language', settings.language);
                if (settings.interfaceScale !== undefined) await window.KallistoHost.setSetting('interfaceScale', settings.interfaceScale);
            } catch (error) { console.warn('[LocalBackup] не применил настройки из архива', error); }
        }

        return report;
    }

    // Действия меню «Экспорт/Импорт архива» (Этап 4): диалог и ZIP — в main,
    // сбор и слияние данных — здесь, где доступен IndexedDB.
    async function handleExportArchive() {
        const host = window.KallistoHost;
        if (!host || typeof host.exportArchive !== 'function') {
            setStatus('error', 'Экспорт архива доступен только в настольной версии');
            return { ok: false, reason: 'unsupported' };
        }
        setStatus('busy', 'Собираю проект в архив…');
        try {
            const archive = await buildArchiveFiles();
            setStatus('busy', 'Выберите папку для сохранения архива…');
            const result = await host.exportArchive(archive.files);
            if (!result) { setStatus('idle'); return { ok: false, cancelled: true }; }
            status.lastExportAt = Date.now();
            setStatus('idle', 'Архив сохранён: ' + String(result.path).split(/[\\/]/).pop());
            return { ok: true, path: result.path, files: archive.files.length };
        } catch (error) {
            console.error('[LocalBackup] ошибка экспорта архива', error);
            setStatus('error', 'Не удалось сохранить архив: ' + describeError(error));
            return { ok: false, reason: describeError(error) };
        }
    }

    async function handleImportArchive() {
        const host = window.KallistoHost;
        if (!host || typeof host.importArchive !== 'function') {
            setStatus('error', 'Импорт архива доступен только в настольной версии');
            return { ok: false, reason: 'unsupported' };
        }
        setStatus('busy', 'Выберите архив .wbpack для импорта…');
        try {
            const source = await host.importArchive();
            if (!source) { setStatus('idle'); return { ok: false, cancelled: true }; }
            // main отдаёт только распакованные файлы. Формат и схему берём из
            // манифеста внутри архива: иначе чужой или устаревший архив был бы
            // принят по умолчанию, а проверка совместимости не работала бы.
            const files = Array.isArray(source.files) ? source.files : [];
            let manifest = null;
            for (const file of files) {
                if (String(file && file.name || '') === ARCHIVE_MANIFEST_FILE) {
                    manifest = archiveJson(file);
                    break;
                }
            }
            if (!manifest) {
                throw new Error('В архиве нет manifest.json — это не архив Kallisto');
            }
            const report = await importArchive({
                format: manifest.format,
                schema: manifest.schema,
                manifest,
                files
            });
            status.imported = report;
            setStatus('idle', 'Импорт: добавлено ' + report.added + ', обновлено ' + report.updated + ', медиа ' + report.media);
            return { ok: true, report };
        } catch (error) {
            console.error('[LocalBackup] ошибка импорта архива', error);
            setStatus('error', (error && error.message) || 'Не удалось импортировать архив');
            return { ok: false, reason: (error && error.message) || 'error' };
        }
    }

    // Приём действий меню (Этап 4: архивы).
    if (window.KallistoHost && typeof window.KallistoHost.onHostMessage === 'function') {
        window.KallistoHost.onHostMessage((message) => {
            const action = (message && message.action) || '';
            if (action === 'export-archive') void handleExportArchive();
            else if (action === 'import-archive') void handleImportArchive();
        });
    }

    // ==================== Зеркалирование ====================

    function sameSet(left, right) {
        if (left.size !== right.size) return false;
        for (const value of left) if (!right.has(value)) return false;
        return true;
    }

    /**
     * Содержимое доски для выгрузки: IndexedDB — основной источник,
     * board.data — резерв для старых/не мигрировавших данных.
     */
    async function getBoardDataForExport(board) {
        const boardId = String(board && board.id || '');
        if (boardId && window.WBStorage && window.WBStorage.available) {
            const record = await window.WBStorage.readBoard(boardId);
            if (record.found) return record.data || null;
        }
        return board ? (board.data || null) : null;
    }

    /**
     * Приводит папку Folders в соответствие с localStorage.
     * Перезаписывает только изменившиеся доски, между файлами отдаёт управление браузеру.
     */
    async function mirrorToDisk(folders, force, options) {
        const settings = options || {};
        const root = await getExportDir();
        const previous = await readState(root);
        // После перехода на IndexedDB старые файлы могли быть записаны из
        // устаревшей копии localStorage — один раз перезаписываем всё.
        if (!previous || Number(previous.schema || 0) < STATE_SCHEMA) force = true;
        const previousBoards = previous && previous.boards ? previous.boards : {};
        const previousFiles = new Set(previous && Array.isArray(previous.files) ? previous.files : []);
        const previousDirs = new Set(previous && Array.isArray(previous.dirs) ? previous.dirs : []);
        // Удалять можно только то, что записала эта копия браузера. Состояние
        // из папки другого компьютера (installId не совпадает) — чужое: файлы
        // в нём могли быть созданы не нами, поэтому зеркальная чистка отключается.
        const canClean = Boolean(previous && previous.installId && previous.installId === INSTALL_ID);

        // 1. Планируем структуру: папка → доска → имя файла
        const usedDirNames = new Set();
        const desiredDirs = [];
        const desiredFiles = new Set();
        const plan = [];

        for (const folder of folders) {
            if (!folder) continue;
            const dirName = makeUniqueName(folder.name, usedDirNames, t('Папка'));
            const boards = Array.isArray(folder.boards) ? folder.boards : [];
            const usedFileNames = new Set();
            const items = [];

            for (const board of boards) {
                if (!board) continue;
                const fileName = makeUniqueFileName(board.title, usedFileNames);
                const path = dirName + '/' + fileName;
                desiredFiles.add(path);
                items.push({
                    board,
                    fileName,
                    path,
                    previous: previousBoards[String(board.id || '')] || null
                });
            }

            desiredDirs.push(dirName);
            plan.push({ folder, dirName, items });
        }

        // 2. Пишем только изменившиеся доски
        let changed = false;
        const nextBoards = {};

        for (const entry of plan) {
            const dir = await WBBackupFS.openDir(root, entry.dirName, true);
            const existingNames = await listNames(dir);
            let folderWrote = false;

            for (const item of entry.items) {
                const boardId = String(item.board.id || '');
                if (!boardId) continue;

                const previousBoard = item.previous;
                const currentRev = Number(item.board.rev || 0);
                const previousRev = previousBoard ? Number(previousBoard.rev || 0) : -1;
                const sameRev = !currentRev || !previousRev ? true : currentRev === previousRev;
                const unchanged = !force
                    && previousBoard
                    && previousBoard.path === item.path
                    && Number(previousBoard.updatedAt || 0) === Number(item.board.updatedAt || 0)
                    && sameRev
                    && existingNames.has(item.fileName);

                let bytes = 0;
                let mediaIds = [];

                if (unchanged) {
                    bytes = Number(previousBoard.bytes || 0);
                    item.hasData = previousBoard.hasData !== undefined
                        ? Boolean(previousBoard.hasData)
                        : Boolean(item.board.data);
                    item.layerCount = Number(previousBoard.layerCount || 0);
                    item.objectCount = Number(previousBoard.objectCount || 0);
                    // Данные не читали — берём учёте медиа из прошлого состояния.
                    mediaIds = Array.isArray(previousBoard.media) ? previousBoard.media.map(String) : [];
                } else {
                    const data = await getBoardDataForExport(item.board);
                    const text = serializeBoard(item.board, entry.folder, entry.dirName, data);
                    await writeText(dir, item.fileName, text);
                    bytes = text.length;
                    item.hasData = Boolean(data);
                    item.layerCount = data && Array.isArray(data.layers) ? data.layers.length : 0;
                    item.objectCount = countObjects(data);
                    // Свежие mediaId — из прочитанного data (Этап 3.3; с Этапа 7.1 и браузер).
                    mediaIds = collectMediaIdsFromData(data);
                    changed = true;
                    folderWrote = true;
                    await waitForIdle(120);
                }

                const boardState = {
                    path: item.path,
                    updatedAt: Number(item.board.updatedAt || 0),
                    rev: currentRev,
                    bytes,
                    hasData: item.hasData,
                    layerCount: item.layerCount,
                    objectCount: item.objectCount,
                    exportedAt: unchanged ? Number(previousBoard.exportedAt || 0) : Date.now()
                };
                // Учёт mediaId доски — в состоянии папки (Этап 3.3; с Этапа 7.1 и для
                // браузерной версии). Поле media добавлено в схему (STATE_SCHEMA 5),
                // поэтому старые файлы без него переживаются, новые несут его всегда.
                boardState.media = mediaIds;
                nextBoards[boardId] = boardState;
            }

            // Отдаём кадр только если в этой папке что-то писали. При обычном
            // проходе без изменений ждать requestIdleCallback незачем: холст
            // постоянно занят, и каждый такой вызов — полный таймаут впустую.
            if (folderWrote) await waitForIdle(120);
        }

        // Медиа (Этап 3.3; с Этапа 7.1 и для браузерной версии): пишем по mediaId,
        // убираем брошенных старше 30 дней. Пишем всегда, даже когда ссылок нет:
        // иначе брошенный файл, оставшийся после удалённой доски, нечем почистить.
        let mediaResult = { changed: false, nextMedia: {} };
        const referencedMediaIds = new Set();
        for (const key of Object.keys(nextBoards)) {
            for (const mediaId of nextBoards[key].media || []) referencedMediaIds.add(mediaId);
        }
        try {
            mediaResult = await mirrorMedia(root, referencedMediaIds, (previous && previous.media) || {}, {
                stateInstallId: (previous && previous.installId) || '',
                // Чистить медиа можно только когда состояние папки записала
                // эта же машина: иначе учёт принадлежит другому компьютеру.
                canDelete: canClean
            });
        } catch (error) {
            console.warn('[LocalBackup] ошибка зеркала медиа', error);
        }

        // 3. Удаляем только то, что создавала эта выгрузка (зеркальный режим)
        let cleaned = false;

        if (canClean) {
            for (const stalePath of previousFiles) {
                if (desiredFiles.has(stalePath)) continue;
                const slash = stalePath.lastIndexOf('/');
                const dirName = slash === -1 ? '' : stalePath.slice(0, slash);
                const fileName = slash === -1 ? stalePath : stalePath.slice(slash + 1);
                try {
                    const sub = await WBBackupFS.openDir(root, dirName, false);
                    if (sub) await WBBackupFS.removeEntry(sub, fileName);
                    cleaned = true;
                } catch (error) {
                    if (error && error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') {
                        console.warn('[LocalBackup] не удалось удалить устаревший файл', stalePath, error);
                    }
                }
                await waitForIdle(80);
            }

            for (const staleDir of previousDirs) {
                if (desiredDirs.includes(staleDir)) continue;
                try {
                    await WBBackupFS.removeDir(root, staleDir, true);
                    cleaned = true;
                } catch (error) {
                    if (error && error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') {
                        console.warn('[LocalBackup] не удалось удалить устаревшую папку', staleDir, error);
                    }
                }
                await waitForIdle(80);
            }
        }

        // 3a. Файлы, которые только что прочитаны из папки:
        //  - доска теперь пишется под другим именем (переименовали или появилась
        //    тёзка) — старый файл удаляем по точному совпадению id;
        //  - доска удалена здесь (есть локальное надгробие) — её файл надо убрать,
        //    даже если состояние папки было чужим и зеркальная чистка выключена.
        const diskPaths = settings.diskPaths instanceof Map ? settings.diskPaths : null;
        if (diskPaths) {
            const tombstones = localTombstones();
            for (const [boardId, oldPath] of diskPaths) {
                const next = nextBoards[boardId];
                if (next && next.path === oldPath) continue;
                if (!next && !tombstones[boardId]) continue;
                if (desiredFiles.has(oldPath)) continue;
                const slash = oldPath.lastIndexOf('/');
                const dirName = slash === -1 ? '' : oldPath.slice(0, slash);
                const fileName = slash === -1 ? oldPath : oldPath.slice(slash + 1);
                try {
                    const sub = await WBBackupFS.openDir(root, dirName, false);
                    if (sub) await WBBackupFS.removeEntry(sub, fileName);
                    cleaned = true;
                } catch (error) {
                    // Файл уже переименован/удалён кем-то ещё — не мешаем выгрузке.
                }
                await waitForIdle(60);
            }
        }

        // 4. Служебные файлы: состояние (для инкрементальной записи) и манифест
        const desiredFilesSet = new Set(desiredFiles);
        const desiredDirsSet = new Set(desiredDirs);
        const structureChanged = !previous
            || previous.installId !== INSTALL_ID
            || !sameSet(previousFiles, desiredFilesSet)
            || !sameSet(previousDirs, desiredDirsSet);

        if (changed || cleaned || structureChanged || mediaResult.changed) {
            const nextState = {
                format: FORMAT,
                version: FORMAT_VERSION,
                schema: STATE_SCHEMA,
                installId: INSTALL_ID,
                exportedAt: new Date().toISOString(),
                dirs: desiredDirs,
                files: [...desiredFiles],
                boards: nextBoards
            };
            // Учёт медиа в состоянии папки (Этап 3.3; с Этапа 7.1 и для браузерной
            // версии). Поле media уже в схеме (STATE_SCHEMA 5), поэтому старые файлы
            // без него переживаются, новые записи несут его всегда.
            nextState.media = mediaResult.nextMedia;
            await writeText(root, STATE_FILE_NAME, JSON.stringify(nextState));
        }

        // Манифест маленький, поэтому обновляем его при каждом проходе:
        // даже если файл состояния записался, а манифест в прошлый раз — нет.
        await writeText(root, MANIFEST_FILE_NAME, JSON.stringify(buildManifest(plan), null, 2));

        return { changed, cleaned };
    }

    // ==================== Публичный цикл выгрузки ====================

    function startTimer() {
        if (timerId) return;
        timerId = setInterval(() => {
            // В скрытой вкладке браузер душит таймеры, и отложенный тик
            // «выстреливает» ровно в момент возврата. Не начинаем проход вслепую:
            // работа вернётся через visibilitychange, когда страница уже видна.
            if (document.visibilityState === 'hidden') return;
            // Небольшая задержка вместо мгновенного старта: проход не должен
            // совпадать с кадром, в котором пользователь вернулся на вкладку.
            scheduleExport(800, false, false);
        }, INTERVAL_MS);
    }

    function stopTimer() {
        if (timerId) {
            clearInterval(timerId);
            timerId = null;
        }
    }

    function scheduleExport(delay = 1500, force = false, pull = false) {
        scheduledExportPull = scheduledExportPull || pull;
        scheduledExportForce = scheduledExportForce || force;
        if (startTimerId) clearTimeout(startTimerId);
        startTimerId = setTimeout(() => {
            startTimerId = null;
            // Скрытая вкладка: таймер мог проснуться при возврате. Откладываем
            // до visibilitychange, иначе чтение папки совпадёт с первым действием.
            if (document.visibilityState === 'hidden') return;
            const runPull = scheduledExportPull;
            const runForce = scheduledExportForce;
            scheduledExportPull = false;
            scheduledExportForce = false;
            runExport(runForce, { pull: runPull });
        }, delay);
    }

    /** Есть ли отложенный проход, который не должен потеряться при возврате. */
    function hasPendingExport() {
        return startTimerId !== null || scheduledExportPull || scheduledExportForce;
    }

    /** Отменяет отложенный проход (отключили папку — работать не с чем). */
    function cancelScheduledExport() {
        if (startTimerId) {
            clearTimeout(startTimerId);
            startTimerId = null;
        }
        scheduledExportPull = false;
        scheduledExportForce = false;
    }

    async function runExport(force, options) {
        const pull = Boolean(options && options.pull);
        if (!hasRoot()) {
            setStatus('idle');
            return false;
        }
        if (running) {
            rerun = true;
            pendingPull = pendingPull || pull;
            return false;
        }

        running = true;
        // Счётчик импорта относится к последнему чтению папки: обычная выгрузка
        // по таймеру его не сбрасывает, иначе подпись мигала бы каждые 30 секунд.
        if (pull) status.imported = null;
        let imported = null;
        try {
            // До чтения папки фиксируем локальные удаления: иначе только что
            // удалённая доска успела бы вернуться из ещё не перезаписанного файла.
            trackLocalDeletions();
            // Сначала дожидаемся миграции и сброса очереди записи,
            // чтобы выгрузить именно актуальные данные.
            if (window.WBStorage && window.WBStorage.ready) {
                try { await window.WBStorage.ready; } catch (error) { /* старый режим */ }
            }
            if (window.WBStorage && window.WBStorage.flushBoardWrites) {
                try { await window.WBStorage.flushBoardWrites(); } catch (error) { /* не блокируем выгрузку */ }
            }

            if (!(await rootWritable())) {
                setStatus('needs-permission', 'Браузер ждёт подтверждения доступа к папке');
                return false;
            }
            // Папка исчезла на диске (Electron: отключили USB, удалили) — не пишем в
            // пустое место и не затираем чужое. Приостанавливаем и повторим по таймеру.
            if (!(await rootExists())) {
                setStatus('paused', 'Папка недоступна — повторим через 30 с');
                return false;
            }

            // Импорт из папки: доски, которых нет в этом браузере, добавляются
            // к локальным — так проект переносится на другой компьютер и так
            // работает работа вдвоём через одну папку.
            let diskPaths = null;
            if (pull) {
                setStatus('busy', 'Чтение досок из папки');
                try {
                    const exportDir = await getExportDir();
                    const result = await pullFromDisk(exportDir);
                    diskPaths = result.diskPaths;
                    lastPullAt = Date.now();
                    if (result.added || result.updated) {
                        imported = result;
                        try {
                            window.dispatchEvent(new CustomEvent('wb:boards-imported', { detail: result }));
                        } catch (error) { /* событие не критично */ }
                    }
                } catch (error) {
                    console.error('[LocalBackup] не удалось импортировать доски из папки', error);
                }
                // Оглавление могло измениться после импорта — перечитываем его.
                lastProjectsRaw = null;
            }

            // Даём странице дорисовать кадр перед чтением/сериализацией
            await waitForIdle();
            // Прямой доступ к localStorage: на случай сторонних обёрток.
            const raw = Storage.prototype.getItem.call(localStorage, PROJECTS_KEY);
            if (!raw) {
                setStatus('active');
                return false;
            }

            // Если в localStorage ничего не менялось — выгрузка почти бесплатна
            if (!force && raw === lastProjectsRaw) {
                status.lastExportAt = Date.now();
                setStatus('active');
                render();
                return true;
            }

            setStatus('busy');
            await waitForIdle();

            const parsed = JSON.parse(raw);
            const folders = Array.isArray(parsed)
                ? parsed
                : (parsed && Array.isArray(parsed.projects) ? parsed.projects : []);

            await mirrorToDisk(folders, force, { diskPaths });
            // Состав досок мог измениться импортом — запоминаем его после прохода.
            rememberKnownBoards();

            lastProjectsRaw = raw;
            status.lastExportAt = Date.now();
            status.imported = imported ? { added: imported.added, updated: imported.updated } : null;
            setStatus('active');
            return true;
        } catch (error) {
            console.error('[LocalBackup] ошибка выгрузки', error);
            if (error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
                setStatus('needs-permission', 'Нет доступа к папке');
            } else if (error && error.name === 'NotFoundError') {
                await forgetHandle();
                setStatus('idle', 'Папка не найдена — подключите заново');
            } else {
                setStatus('error', describeError(error));
            }
            return false;
        } finally {
            running = false;
            render();
            if (rerun) {
                rerun = false;
                const nextPull = pendingPull;
                pendingPull = false;
                scheduleExport(500, false, nextPull);
            }
        }
    }

    async function connect() {
        if (DESKTOP) { await connectDesktop(); return; }
        // Второй клик во время открытого диалога раньше тонул в console.warn:
        // со стороны это «ничего не происходит». Теперь причина видна в интерфейсе.
        if (connecting || pickerPending) {
            const hint = 'Окно выбора папки уже открыто (возможно, за окном браузера) — нажмите Alt+Tab или перезагрузите страницу';
            console.warn('[LocalBackup] ' + hint);
            if (status.state !== 'active') setStatus('needs-permission', hint);
            return;
        }
        if (!status.supported) {
            const message = 'Браузер не поддерживает доступ к папкам — откройте проект в Chrome или Edge';
            console.warn('[LocalBackup] ' + message);
            setStatus('unsupported', message);
            return;
        }
        if (location.protocol === 'file:') {
            // Иначе диалог просто не появится, а промис будет висеть.
            const message = 'Синхронизация с папкой работает только через «Запустить доску.bat» — на file:// браузер не показывает выбор папки';
            console.warn('[LocalBackup] ' + message);
            setStatus('error', message);
            return;
        }
        connecting = true;
        try {
            let handle = null;

            // Уже сохранённая папка: спрашиваем только queryPermission(). Он не
            // показывает диалогов и НЕ расходует user activation клика.
            //
            // requestPermission() здесь вызывать нельзя: Chrome после него считает
            // активацию израсходованной, и следующий showDirectoryPicker() падает с
            // NotAllowedError ещё до появления окна — со стороны это выглядит как
            // «кнопка не работает, в консоли пусто».
            if (rootHandle) {
                let permission = 'prompt';
                try {
                    permission = await rootHandle.queryPermission({ mode: 'readwrite' });
                } catch (error) {
                    if (error && error.name === 'NotFoundError') {
                        await forgetHandle();
                    } else {
                        console.warn('[LocalBackup] не удалось проверить доступ к папке', error);
                    }
                    permission = 'prompt';
                }
                if (permission === 'granted') {
                    handle = rootHandle;
                } else {
                    console.warn(`[LocalBackup] доступ к сохранённой папке: ${permission} — открываем выбор папки`);
                }
            }

            if (!handle) {
                // В неактивном окне Chrome открывает пикер «в никуда»: диалог
                // уходит за окно (или не появляется), а промис висит вечно —
                // дальше кнопка молча перестаёт работать. Лучше не начинать.
                if (!document.hasFocus()) {
                    const hint = 'Окно браузера не в фокусе — кликните по нему и нажмите кнопку ещё раз';
                    console.warn('[LocalBackup] ' + hint);
                    setStatus('error', hint);
                    return;
                }
                const pickerStartedAt = performance.now();
                pickerPending = true;
                try {
                    // Системный выбор папки: никаких await до этого вызова.
                    // startIn не задаём: Chrome и так помнит последнюю папку для
                    // этого id, а недоступный «Документы» (OneDrive, сеть) может
                    // подвесить диалог.
                    handle = await window.showDirectoryPicker({
                        id: 'whiteboard-project-root',
                        mode: 'readwrite'
                    });
                    pickerPending = false;
                } catch (pickerError) {
                    pickerPending = false;
                    if (pickerError && pickerError.name === 'AbortError') {
                        // Настоящая отмена пользователем занимает заметное время.
                        // Мгновенный AbortError — блокировка браузера, а не отмена.
                        if (performance.now() - pickerStartedAt < 500) {
                            console.warn('[LocalBackup] браузер сразу закрыл выбор папки', {
                                focused: document.hasFocus(),
                                visibility: document.visibilityState,
                                secure: window.isSecureContext,
                                origin: location.origin
                            });
                            setStatus('error', document.hasFocus()
                                ? 'Браузер сразу закрыл окно выбора папки — проверьте разрешения сайта в настройках Chrome'
                                : 'Окно браузера не в фокусе — кликните по нему и повторите');
                            return;
                        }
                        setStatus(rootHandle ? 'needs-permission' : 'idle');
                        return;
                    }
                    throw pickerError;
                }
            }
            if (!handle) {
                setStatus('idle', 'Папка не выбрана');
                return;
            }

            rootHandle = handle;
            status.rootName = handle.name || '';
            lastProjectsRaw = null;
            setStatus('active');
            startTimer();
            render();

            // Кнопка свободна сразу после выбора папки: первый проход может идти
            // долго, и держать на нём connecting — это снова «кнопка не работает».
            connecting = false;

            // Запись handle в IndexedDB не должна подвешивать подключение:
            // без неё доступ проживёт до перезагрузки, это некритично.
            await Promise.race([
                saveHandle(handle),
                new Promise((resolve) => setTimeout(resolve, 4000))
            ]);

            // Первый проход сразу: сначала импорт чужих досок из папки,
            // затем выгрузка своих. Дальше — по таймеру.
            await runExport(false, { pull: true });
        } catch (error) {
            if (error && error.name === 'AbortError') {
                setStatus(rootHandle ? 'needs-permission' : 'idle');
                return;
            }
            if (error && error.name === 'NotAllowedError') {
                console.warn('[LocalBackup] браузер не дал открыть выбор папки', error);
                setStatus('needs-permission', 'Браузер не открыл выбор папки (нет отклика на клик или доступ запрещён) — нажмите кнопку ещё раз');
                return;
            }
            if (error && error.name === 'SecurityError') {
                console.warn('[LocalBackup] браузер заблокировал выбор папки', error);
                setStatus('error', 'Браузер заблокировал доступ к папкам — откройте проект в Chrome/Edge или через локальный сервер');
                return;
            }
            console.error('[LocalBackup] не удалось подключить папку', error);
            setStatus('error', describeError(error));
        } finally {
            connecting = false;
            render();
        }
    }

    async function forgetHandle() {
        rootHandle = null;
        lastProjectsRaw = null;
        status.rootName = '';
        stopTimer();
        cancelScheduledExport();
        try {
            await idbDelete(ROOT_HANDLE_KEY);
        } catch (error) {
            // не критично
        }
    }

    async function disconnect() {
        if (DESKTOP) { await disconnectDesktop(); return; }
        await forgetHandle();
        status.rootName = '';
        setStatus('idle', '');
        render();
    }

    // ==================== Подключение в Electron (Этап 3) ====================
    // Папку выбирает системный диалог (main), путь хранится в settings.json.
    // Транспорт — IPC (KallistoHost.backupFS). IndexedDB для handle не используется.

    async function initDesktop() {
        bindUi();
        render();

        if (window.WBStorage && window.WBStorage.ready) {
            try { await window.WBStorage.ready; } catch (error) { /* старый режим */ }
        }
        // Запоминаем состав досок до первой синхронизации.
        trackLocalDeletions();

        try {
            const foldersPath = await window.KallistoHost.getSetting('foldersPath');
            if (foldersPath) {
                rootPath = foldersPath;
                status.rootName = basename(foldersPath);
                lastProjectsRaw = null;
                setStatus('active');
                startTimer();
                // Один проход после загрузки: подхватываем доски из папки, дописываем свои.
                scheduleExport(1500, false, true);
                return;
            }
        } catch (error) {
            console.warn('[LocalBackup] не удалось прочитать foldersPath', error);
        }
        setStatus('idle');
    }

    async function connectDesktop() {
        if (connecting || pickerPending) {
            const hint = 'Окно выбора папки уже открыто (возможно, за окном окна) — нажмите Alt+Tab или перезагрузите страницу';
            console.warn('[LocalBackup] ' + hint);
            if (status.state !== 'active') setStatus('needs-permission', hint);
            return;
        }
        // Папка уже выбрана — просто запускаем синхронизацию.
        if (rootPath) {
            connecting = false;
            setStatus('active');
            startTimer();
            await runExport(false, { pull: true });
            return;
        }
        connecting = true;
        pickerPending = true;
        let picked = null;
        try {
            picked = await window.KallistoHost.pickFolder();
            pickerPending = false;
        } catch (error) {
            pickerPending = false;
            connecting = false;
            setStatus('needs-permission', 'Папка не выбрана — нажмите «Выбрать папку» ещё раз');
            return;
        }
        if (!picked) {
            connecting = false;
            setStatus('idle');
            return;
        }
        try {
            await window.KallistoHost.setSetting('foldersPath', picked);
        } catch (error) {
            console.warn('[LocalBackup] не удалось запомнить папку', error);
        }
        rootPath = picked;
        status.rootName = basename(picked);
        lastProjectsRaw = null;
        setStatus('active');
        startTimer();
        render();
        connecting = false;
        // Первый проход сразу: импорт чужих досок, затем выгрузка своих.
        await runExport(false, { pull: true });
    }

    async function disconnectDesktop() {
        rootPath = null;
        lastProjectsRaw = null;
        status.rootName = '';
        stopTimer();
        cancelScheduledExport();
        try {
            await window.KallistoHost.setSetting('foldersPath', null);
        } catch (error) {
            // не критично
        }
        setStatus('idle', '');
        render();
    }

    async function init() {
        if (DESKTOP) { await initDesktop(); return; }
        bindUi();
        render();

        // Не выгружаем, пока не закончилась миграция localStorage → IndexedDB.
        if (window.WBStorage && window.WBStorage.ready) {
            try { await window.WBStorage.ready; } catch (error) { /* старый режим */ }
        }

        if (!status.supported) {
            console.warn('[LocalBackup] File System Access API недоступен: нужен Chrome/Edge и защищённый контекст (file://, localhost или https)');
            setStatus('unsupported', 'Нужен Chrome или Edge: этот браузер не даёт доступ к папкам');
            return;
        }

        // На file:// Chrome не показывает системный выбор папки: промис
        // showDirectoryPicker() висит без окна и без ошибки. Синхронизация
        // возможна только на http-origin, который поднимает app-server.ps1.
        if (location.protocol === 'file:') {
            console.warn('[LocalBackup] страница открыта через file:// — выбор папки здесь не работает');
            setStatus('error', 'Синхронизация с папкой работает только через «Запустить доску.bat» — на file:// браузер не показывает выбор папки');
            return;
        }

        // Запоминаем состав досок до первой синхронизации: так удаление,
        // сделанное до подключения папки, тоже не воскреснет из файлов.
        trackLocalDeletions();

        const savedHandle = await loadSavedHandle();
        if (!savedHandle) {
            // Пока читалось сохранённое подключение, пользователь мог выбрать
            // папку — тогда его выбор важнее, и статус не трогаем.
            if (!rootHandle) setStatus('idle');
            return;
        }
        // То же со сохранённой папкой: подключение, сделанное пользователем
        // сейчас, затирать нельзя.
        if (rootHandle) return;

        rootHandle = savedHandle;

        status.rootName = rootHandle.name || '';
        let permission = 'prompt';
        try {
            permission = await rootHandle.queryPermission({ mode: 'readwrite' });
        } catch (error) {
            permission = 'prompt';
        }

        if (permission === 'granted') {
            setStatus('active');
            startTimer();
            // Один проход после загрузки: сначала подхватываем доски, появившиеся
            // в папке с другого компьютера, затем дописываем то, что изменилось здесь.
            scheduleExport(1500, false, true);
        } else {
            setStatus('needs-permission', 'Нажмите «Выбрать папку», чтобы продолжить синхронизацию');
        }
    }

    // ==================== Статус и UI ====================

    function snapshot() {
        return {
            supported: status.supported,
            state: status.state,
            message: status.message,
            rootName: status.rootName,
            lastExportAt: status.lastExportAt,
            imported: status.imported ? { ...status.imported } : null,
            intervalMs: INTERVAL_MS
        };
    }

    function setStatus(next, message = '') {
        const changed = status.state !== next || status.message !== message;
        status.state = next;
        status.message = message;
        if (changed) render();
        for (const listener of listeners) {
            try {
                listener(snapshot());
            } catch (error) {
                console.warn('[LocalBackup] ошибка слушателя', error);
            }
        }
    }

    function timeText() {
        if (!status.lastExportAt) return '';
        return new Date(status.lastExportAt).toLocaleTimeString(WBI18N.locale(), {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    }

    function render() {
        const widget = document.getElementById('backup-widget');
        const dot = document.getElementById('backup-dot');
        const label = document.getElementById('backup-label');
        const sub = document.getElementById('backup-sub');
        const connectBtn = document.getElementById('backup-connect-btn');
        const nowBtn = document.getElementById('backup-now-btn');
        const offBtn = document.getElementById('backup-disconnect-btn');
        const footer = document.getElementById('backup-status');

        const active = status.state === 'active' || status.state === 'busy';
        const time = timeText();

        if (widget) widget.dataset.state = status.state;
        if (dot) dot.dataset.state = status.state;

        if (label) {
            const labels = {
                idle: 'Синхронизация с папкой выключена',
                'needs-permission': 'Нужно разрешение на папку',
                active: 'Синхронизация с папкой: активна',
                busy: 'Синхронизация: сохранение…',
                paused: 'Синхронизация с папкой приостановлена',
                error: 'Синхронизация: ошибка',
                unsupported: 'Синхронизация не поддерживается'
            };
            label.textContent = t(labels[status.state] || 'Синхронизация');
        }

        if (sub) {
            sub.title = '';
            if (active) {
                const added = status.imported ? Number(status.imported.added) || 0 : 0;
                const updated = status.imported ? Number(status.imported.updated) || 0 : 0;
                sub.textContent = t('backup.every', {
                    seconds: INTERVAL_MS / 1000,
                    path: `${status.rootName || t('папка проекта')}\\Folders`,
                    time: time ? ' · ' + time : ''
                }) + (added || updated ? ` · +${added + updated}` : '');
                sub.title = added || updated
                    ? t('Добавлено из папки: {added}, обновлено: {updated}', { added, updated })
                    : '';
            } else if (status.state === 'paused') {
                sub.textContent = tr(status.message) || t('Папка недоступна — повторим автоматически');
            } else if (status.state === 'needs-permission') {
                sub.textContent = tr(status.message) || t('Доступ к папке Folders приостановлен');
            } else if (status.state === 'unsupported') {
                sub.textContent = t('Откройте проект в Chrome или Edge');
            } else if (status.state === 'error') {
                sub.textContent = tr(status.message) || t('Подробности в консоли');
            } else {
                sub.textContent = t('JSON · папка Folders в корне проекта');
            }
        }

        if (connectBtn) {
            connectBtn.hidden = active;
            connectBtn.textContent = status.state === 'needs-permission' ? t('Выбрать папку') : t('Подключить папку');
            connectBtn.disabled = !status.supported;
        }
        if (nowBtn) nowBtn.hidden = !active;
        if (offBtn) offBtn.hidden = !active;

        if (footer) {
            let text = t('Синхронизация: выкл');
            if (status.state === 'active') text = t('backup.activeTime', { time: time || t('ожидание') });
            else if (status.state === 'busy') text = t('Синхронизация: сохранение…');
            else if (status.state === 'paused') text = t('Синхронизация: приостановлена');
            else if (status.state === 'needs-permission') text = t('Синхронизация: нужно разрешение');
            else if (status.state === 'error') text = t('Синхронизация: ошибка');
            else if (status.state === 'unsupported') text = t('Синхронизация: не поддерживается');
            // Причина ошибки должна читаться без наведения: в статусбаре
            // подсказка в title почти не находится. Полный текст — в title.
            const reason = tr(status.message);
            if (reason && (status.state === 'error' || status.state === 'needs-permission')) {
                text += ' — ' + reason;
            }
            footer.textContent = text;
            footer.title = reason || t('Обмен JSON-файлами с папкой Folders: импорт и выгрузка каждые 30 секунд');
            footer.dataset.state = status.state;
        }
    }

    function bindUi() {
        const connectBtn = document.getElementById('backup-connect-btn');
        if (connectBtn) connectBtn.addEventListener('click', () => connect());

        const nowBtn = document.getElementById('backup-now-btn');
        if (nowBtn) nowBtn.addEventListener('click', () => runExport(false, { pull: true }));

        const offBtn = document.getElementById('backup-disconnect-btn');
        if (offBtn) {
            offBtn.addEventListener('click', async () => {
                const message = t('Отключить синхронизацию с папкой Folders? Данные в localStorage останутся на месте.');
                let confirmed = false;
                try {
                    if (window.WBDialog && typeof window.WBDialog.confirm === 'function') {
                        confirmed = await window.WBDialog.confirm({
                            title: t('Отключить синхронизацию'),
                            message,
                            confirmLabel: t('Отключить'),
                            danger: false
                        });
                    } else {
                        confirmed = confirm(message);
                    }
                } catch (error) {
                    console.warn('[LocalBackup] не удалось показать подтверждение', error);
                    confirmed = confirm(message);
                }
                if (confirmed) disconnect();
            });
        }

        const footer = document.getElementById('backup-status');
        if (footer) {
            const activate = () => {
                if (status.state === 'active' || status.state === 'busy') runExport(false, { pull: true });
                else connect();
            };
            footer.addEventListener('click', activate);
            footer.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    activate();
                }
            });
        }

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState !== 'visible') return;
            if (!hasRoot() || status.state !== 'active') return;
            // Возврат на вкладку — повод и забрать изменения из папки,
            // если её давно не читали (другая копия проекта могла дописать доски).
            const pull = Date.now() - lastPullAt >= PULL_INTERVAL_MS;
            if (!pull && !hasPendingExport() && Date.now() - status.lastExportAt < INTERVAL_MS) return;
            // Не запускаем проход в кадре возврата: сначала страница должна
            // дорисовать холст и принять первый ввод. Раньше именно здесь
            // чтение папки совпадало с первым действием и доска «тормозила».
            scheduleExport(1500, false, pull);
        });

        // После сохранения доски в IndexedDB выгружаем чуть быстрее,
        // чем раз в 30 секунд, но с задержкой, чтобы не писать на каждый штрих.
        window.addEventListener('wb:board-saved', () => {
            if (!hasRoot() || status.state !== 'active') return;
            scheduleExport(4000, false);
        });
    }

    // ==================== Снимки (Этап 5: страховка от ошибок) ===
    // Максимум снимков на доску — дальше удаляются самые старые.
    const MAX_SNAPSHOTS = 14;

    /**
     * Снимает сохранённый снимок доски. data — содержимое в схеме хранилища
     * (как в WBStorage.readBoard().data), meta — причина/название/число
     * объектов/превью. Прораживает до MAX_SNAPSHOTS. Возвращает {seq, ts} или
     * null, если снимать некуда (нет boardId или хранилища).
     */
    async function takeSnapshot(input) {
        const boardId = input && String(input.boardId || '');
        if (!boardId) return null;
        const data = input && input.data;
        if (!data || typeof data !== 'object') return null;
        const host = window.WBStorage;
        if (!host || typeof host.saveSnapshot !== 'function') return null;
        const meta = input.meta && typeof input.meta === 'object' ? input.meta : {};
        try {
            const saved = await host.saveSnapshot(boardId, data, meta);
            if (!saved) return null;
            await host.pruneSnapshots(boardId, MAX_SNAPSHOTS);
            return saved;
        } catch (error) {
            console.error('[LocalBackup] не удалось сохранить снимок', error);
            return null;
        }
    }

    /** Список снимков доски для UI — метаданные, от новых к старым. */
    async function listSnapshots(boardId) {
        const id = String(boardId || '');
        if (!id) return [];
        const host = window.WBStorage;
        if (!host || typeof host.listSnapshots !== 'function') return [];
        try {
            return await host.listSnapshots(id);
        } catch (error) {
            console.error('[LocalBackup] не удалось получить снимки', error);
            return [];
        }
    }

    /** Читает снимок с содержимым для восстановления в редакторе. */
    async function restoreSnapshot(boardId, seq) {
        const id = String(boardId || '');
        if (!id) return null;
        const host = window.WBStorage;
        if (!host || typeof host.readSnapshot !== 'function') return null;
        try {
            return await host.readSnapshot(id, Number(seq) || 0);
        } catch (error) {
            console.error('[LocalBackup] не удалось прочитать снимок', error);
            return null;
        }
    }

    window.LocalBackup = {
        init,
        connect,
        disconnect,
        exportNow: () => runExport(false),
        syncNow: () => runExport(false, { pull: true }),
        // Полный проход зеркала по готовому оглавлению. Публичный интерфейс —
        // для тестов и продуманного вызова из UI, минуя чтение localStorage.
        mirrorToDisk,
        // Импорт из папки Folders: доски + медиа из media/ в whiteboard-media.
        // То же, что делает syncNow(), но с готовой папкой — для тестов и UI.
        pullFromDisk,
        // Архив .wbpack (Этап 4): сбор и слияние — ядро, работает без диалогов,
        // поэтому тестируется напрямую. Диалог и ZIP берёт на себя main, а
        // меню вызывает handleExportArchive/handleImportArchive через onHostMessage.
        buildArchiveFiles,
        importArchive,
        // Снимки (Этап 5): снять, списать и прочитать снимок для отката.
        takeSnapshot,
        listSnapshots,
        restoreSnapshot,
        getStatus: snapshot,
        onStatusChange(listener) {
            if (typeof listener !== 'function') return () => {};
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        INTERVAL_MS
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { init(); });
    } else {
        init();
    }

    window.addEventListener('wb:languagechange', () => { render(); });
})();
