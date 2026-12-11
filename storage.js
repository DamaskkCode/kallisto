// storage.js — постоянное хранилище досок.
// В localStorage лежит только «оглавление» проекта (папки, доски, названия, время).
// Тяжёлое содержимое доски (слои, камера) хранится в IndexedDB: одна запись на доску.
// Подключается первым на обеих страницах — до manager.js / app.js / local-backup.js.

(function () {
    'use strict';

    const PROJECTS_KEY = 'whiteboard-projects';
    const SCHEMA_KEY = 'whiteboard-storage-version';
    const SCHEMA_VERSION = 2;

    const DB_NAME = 'whiteboard-storage';
    const DB_VERSION = 2;
    const BOARD_STORE = 'boards';
    // Снимки (Этап 5): составной ключ [boardId, seq] + индекс по boardId,
    // чтобы быстро списывать снимки конкретной доски.
    const SNAPSHOTS_STORE = 'snapshots';

    // Прямой доступ к localStorage: сторонние скрипты могли переопределить методы.
    const nativeGet = Storage.prototype.getItem;
    const nativeSet = Storage.prototype.setItem;
    const nativeRemove = Storage.prototype.removeItem;

    function lsGet(key) {
        try {
            return nativeGet.call(localStorage, key);
        } catch (error) {
            return null;
        }
    }

    function lsSet(key, value) {
        nativeSet.call(localStorage, key, value);
    }

    function lsRemove(key) {
        try {
            nativeRemove.call(localStorage, key);
        } catch (error) {
            // не критично
        }
    }

    let dbPromise = null;
    let available = false;
    // Monotonic seq для снимков: чтобы два снимка в одну миллисекунду не имели
    // одинаковый составной ключ [boardId, seq] и один не перезаписывал другой.
    let snapshotSeq = 0;

    // Диагностика хранилища доступна только вместе с app.js и ?wbperf=1.
    // В обычном режиме ветка сводится к одному чтению window.WBPerf.
    function perfTime(name, operation) {
        const api = window.WBPerf;
        return api && typeof api.time === 'function'
            ? api.time(name, operation)
            : operation();
    }

    function perfRecord(name, durationMs) {
        const api = window.WBPerf;
        if (api && typeof api.record === 'function') api.record(name, durationMs);
    }

    // ==================== IndexedDB ====================

    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            let request;
            try {
                request = indexedDB.open(DB_NAME, DB_VERSION);
            } catch (error) {
                reject(error);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(BOARD_STORE)) db.createObjectStore(BOARD_STORE);
                if (!db.objectStoreNames.contains(SNAPSHOTS_STORE)) {
                    const snapshotStore = db.createObjectStore(SNAPSHOTS_STORE, {
                        keyPath: ['boardId', 'seq']
                    });
                    if (!snapshotStore.indexNames.contains('boardId')) {
                        snapshotStore.createIndex('boardId', 'boardId', { unique: false });
                    }
                }
            };
            request.onsuccess = () => {
                available = true;
                resolve(request.result);
            };
            request.onerror = () => {
                reject(request.error || new Error('IndexedDB: ошибка открытия'));
            };
        });
        return dbPromise;
    }

    function requestResult(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IndexedDB: ошибка запроса'));
        });
    }

    function transactionDone(tx) {
        return new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('IndexedDB: ошибка транзакции'));
            tx.onabort = () => reject(tx.error || new Error('IndexedDB: транзакция прервана'));
        });
    }

    /** Читает запись доски. Бросает ошибку только при сбое IndexedDB. */
    async function readBoardImpl(boardId) {
        const id = String(boardId || '');
        if (!id) return { found: false, data: null, updatedAt: 0, rev: 0 };
        const db = await openDb();
        const tx = db.transaction(BOARD_STORE, 'readonly');
        const record = await requestResult(tx.objectStore(BOARD_STORE).get(id));
        if (!record || typeof record !== 'object') {
            return { found: false, data: null, updatedAt: 0, rev: 0 };
        }
        return {
            found: true,
            data: record.data || null,
            updatedAt: Number(record.updatedAt || 0),
            rev: Number(record.rev || 0)
        };
    }

    async function getBoardData(boardId) {
        const record = await readBoard(boardId);
        return record.found ? record.data : null;
    }

    function readBoard(boardId) {
        return perfTime('storage.readBoard', () => readBoardImpl(boardId));
    }

    /**
     * Есть ли запись доски в базе — без чтения содержимого.
     * count(key) отдаёт только ключ, тогда как readBoard() вытаскивает из базы
     * все слои доски (на больших досках это десятки мегабайт). Нужно сверке
     * зеркала Folders: «доска есть локально» проверяется на каждом проходе.
     */
    async function boardExists(boardId) {
        const id = String(boardId || '');
        if (!id) return false;
        try {
            const db = await openDb();
            const tx = db.transaction(BOARD_STORE, 'readonly');
            const count = await requestResult(tx.objectStore(BOARD_STORE).count(id));
            return Number(count) > 0;
        } catch (error) {
            // Ошибка чтения — не трогаем доску, как и раньше в readBoard-проверке.
            return true;
        }
    }

    async function writeRecord(record) {
        const db = await openDb();
        const tx = db.transaction(BOARD_STORE, 'readwrite');
        tx.objectStore(BOARD_STORE).put(record, record.id);
        await transactionDone(tx);
    }

    // ==================== Очередь записи ====================

    const pending = new Map(); // boardId → { record, resolve, reject }
    let flushTimer = null;
    let flushing = false;
    let flushAgain = false;

    function scheduleFlush(delay = 60) {
        if (flushTimer) return;
        flushTimer = setTimeout(() => {
            flushTimer = null;
            flushNow();
        }, delay);
    }

    /**
     * Ставит доску в очередь на запись в IndexedDB.
     * Частые вызовы для одной доски объединяются: сохраняется последняя версия.
     * @returns {Promise<boolean>} — true, когда запись реально попала на диск браузера
     */
    function saveBoard(boardId, data, updatedAt, rev) {
        const id = String(boardId || '');
        if (!id) return Promise.reject(new Error('Пустой ID доски'));

        return new Promise((resolve, reject) => {
            const queuedAt = performance.now();
            const previous = pending.get(id);
            if (previous) {
                // Более старая версия больше не нужна — считаем её сохранённой.
                perfRecord('storage.saveBoard.superseded', queuedAt - (previous.queuedAt || queuedAt));
                try { previous.resolve(true); } catch (error) { /* noop */ }
            }
            pending.set(id, {
                queuedAt,
                record: {
                    id,
                    updatedAt: Number(updatedAt || Date.now()),
                    rev: Number(rev || 0),
                    data: data || null
                },
                resolve,
                reject
            });
            scheduleFlush();
        });
    }

    async function flushNow() {
        if (flushing) {
            flushAgain = true;
            return;
        }
        if (!pending.size) return;

        flushing = true;
        const batch = [...pending.values()];
        pending.clear();

        try {
            const db = await openDb();
            const transactionStarted = performance.now();
            const tx = db.transaction(BOARD_STORE, 'readwrite');
            const store = tx.objectStore(BOARD_STORE);
            const putStarted = performance.now();
            for (const item of batch) store.put(item.record, item.record.id);
            perfRecord('storage.idb.putBatch', performance.now() - putStarted);
            await transactionDone(tx);
            perfRecord('storage.idb.transaction', performance.now() - transactionStarted);

            const completedAt = performance.now();
            for (const item of batch) {
                perfRecord('storage.saveBoard.lifetime', completedAt - (item.queuedAt || completedAt));
                item.resolve(true);
            }
            window.dispatchEvent(new CustomEvent('wb:board-saved', {
                detail: { ids: batch.map((item) => item.record.id) }
            }));
        } catch (error) {
            console.error('[WBStorage] не удалось сохранить доски в IndexedDB', error);
            const failedAt = performance.now();
            for (const item of batch) {
                perfRecord('storage.saveBoard.failedLifetime', failedAt - (item.queuedAt || failedAt));
                item.reject(error);
            }
        } finally {
            flushing = false;
            if (flushAgain || pending.size) {
                flushAgain = false;
                scheduleFlush(0);
            }
        }
    }

    /** Дожидается, пока очередь записи опустеет (для экспорта и ухода со страницы) */
    async function flushBoardWritesImpl() {
        if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
        }
        // Не обрываем ожидание по произвольному таймауту: если транзакция
        // IndexedDB идёт дольше двух секунд, flush обязан дождаться её,
        // иначе pagehide может уйти с незавершённой записью.
        while (pending.size || flushing) {
            if (!flushing && pending.size) flushNow();
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    }

    function flushBoardWrites() {
        return perfTime('storage.flushWait', flushBoardWritesImpl);
    }

    // ==================== Метаданные проекта ====================

    function normalizeProjectsDoc(doc) {
        if (Array.isArray(doc)) return { version: 1, created: Date.now(), projects: doc };
        if (doc && Array.isArray(doc.projects)) return doc;
        return null;
    }

    function getProjectsMeta() {
        const raw = lsGet(PROJECTS_KEY);
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (error) {
            console.error('[WBStorage] повреждён JSON метаданных проекта', error);
            return null;
        }
    }

    function saveProjectsMeta(doc) {
        lsSet(PROJECTS_KEY, JSON.stringify(doc));
    }

    // ==================== Миграция из localStorage ====================

    /**
     * Переносит тяжёлые data досок в IndexedDB.
     * localStorage чистится только после успешной записи всех досок.
     */
    async function migrateFromLocalStorage() {
        const raw = lsGet(PROJECTS_KEY);
        if (!raw) {
            try { lsSet(SCHEMA_KEY, String(SCHEMA_VERSION)); } catch (error) { /* не критично */ }
            return { migrated: 0, failed: 0 };
        }

        let doc;
        try {
            doc = JSON.parse(raw);
        } catch (error) {
            console.error('[WBStorage] не удалось разобрать whiteboard-projects', error);
            return { migrated: 0, failed: 0, error };
        }

        const normalized = normalizeProjectsDoc(doc);
        if (!normalized) return { migrated: 0, failed: 0 };

        let migrated = 0;
        let failed = 0;
        let compacted = false;

        for (const folder of normalized.projects) {
            if (!folder || !Array.isArray(folder.boards)) continue;
            for (const board of folder.boards) {
                if (!board || !board.id) continue;
                const boardId = String(board.id);
                const updatedAt = Number(board.updatedAt || 0);
                const legacyData = board.data && Array.isArray(board.data.layers) ? board.data : null;

                if (!legacyData) {
                    if (board.rev == null) board.rev = updatedAt;
                    continue;
                }

                try {
                    const existing = await readBoard(boardId);
                    if (!existing.found || existing.updatedAt <= updatedAt) {
                        await writeRecord({
                            id: boardId,
                            updatedAt,
                            rev: Number(board.rev || updatedAt || 0),
                            data: legacyData
                        });
                        migrated++;
                    }
                    board.data = null;
                    board.rev = Number(board.rev || updatedAt || 0);
                    compacted = true;
                } catch (error) {
                    failed++;
                    console.error('[WBStorage] миграция доски не удалась', boardId, error);
                }
            }
        }

        if (compacted && failed === 0) {
            try {
                lsSet(PROJECTS_KEY, JSON.stringify(doc));
                lsSet(SCHEMA_KEY, String(SCHEMA_VERSION));
            } catch (error) {
                console.error('[WBStorage] не удалось записать компактные метаданные', error);
            }
        } else if (failed === 0) {
            try { lsSet(SCHEMA_KEY, String(SCHEMA_VERSION)); } catch (error) { /* не критично */ }
        }

        if (migrated || failed) {
            console.log(`[WBStorage] миграция: перенесено ${migrated}, ошибок ${failed}`);
        }
        return { migrated, failed };
    }

    // ==================== Копирование и удаление ====================

    async function duplicateBoardData(sourceId, targetId, updatedAt) {
        const record = await readBoard(sourceId);
        if (!record.found) return false;
        const time = Number(updatedAt || Date.now());
        await writeRecord({
            id: String(targetId),
            updatedAt: time,
            rev: time,
            data: record.data || null
        });
        return true;
    }

    async function deleteBoardData(boardId) {
        const id = String(boardId || '');
        if (!id) return;
        pending.delete(id);
        const db = await openDb();
        const tx = db.transaction(BOARD_STORE, 'readwrite');
        tx.objectStore(BOARD_STORE).delete(id);
        await transactionDone(tx);
    }

    // ==================== Снимки (Этап 5: страховка от ошибок) ===

    /**
     * Кладёт снимок доски в хранилище. seq/ts — момент снятия (мс), meta —
     * причина, название, число объектов и превью. IndexedDB делает structured
     * clone содержимого, поэтому снимок полностью автономен от state.
     */
    async function saveSnapshot(boardId, data, meta) {
        const id = String(boardId || '');
        if (!id) return null;
        const ts = Date.now();
        const seq = Math.max(ts, snapshotSeq + 1);
        snapshotSeq = seq;
        const record = {
            boardId: id,
            seq,
            ts,
            format: 'whiteboard-snapshot',
            data: data || null,
            meta: meta && typeof meta === 'object' ? meta : {}
        };
        const db = await openDb();
        const tx = db.transaction(SNAPSHOTS_STORE, 'readwrite');
        tx.objectStore(SNAPSHOTS_STORE).put(record);
        await transactionDone(tx);
        return { boardId: id, seq, ts };
    }

    /** Список снимков доски — от новых к старым. Только метаданные, без содержимого. */
    async function listSnapshots(boardId) {
        const id = String(boardId || '');
        if (!id) return [];
        const db = await openDb();
        const tx = db.transaction(SNAPSHOTS_STORE, 'readonly');
        const store = tx.objectStore(SNAPSHOTS_STORE);
        const index = store.index && store.index('boardId');
        const records = index
            ? await requestResult(index.getAll(id))
            : await requestResult(store.getAll());
        const out = [];
        for (const record of records) {
            if (!record || String(record.boardId) !== id) continue;
            out.push({
                seq: Number(record.seq) || 0,
                ts: Number(record.ts) || 0,
                reason: (record.meta && record.meta.reason) || '',
                title: (record.meta && record.meta.title) || '',
                objectCount: (record.meta && Number(record.meta.objectCount)) || 0,
                thumbnail: (record.meta && record.meta.thumbnail) || null
            });
        }
        // От новых к старым.
        out.sort((a, b) => b.seq - a.seq);
        return out;
    }

    /** Читает снимок целиком — с содержимым доски для восстановления. */
    async function readSnapshot(boardId, seq) {
        const id = String(boardId || '');
        if (!id) return null;
        const db = await openDb();
        const tx = db.transaction(SNAPSHOTS_STORE, 'readonly');
        const record = await requestResult(
            tx.objectStore(SNAPSHOTS_STORE).get([id, Number(seq) || 0])
        );
        if (!record || typeof record !== 'object') return null;
        return {
            seq: Number(record.seq) || 0,
            ts: Number(record.ts) || 0,
            reason: (record.meta && record.meta.reason) || '',
            title: (record.meta && record.meta.title) || '',
            objectCount: (record.meta && Number(record.meta.objectCount)) || 0,
            thumbnail: (record.meta && record.meta.thumbnail) || null,
            data: record.data || null,
            meta: record.meta || {}
        };
    }

    /** Удаляет один снимок. */
    async function deleteSnapshot(boardId, seq) {
        const id = String(boardId || '');
        if (!id) return false;
        const db = await openDb();
        const tx = db.transaction(SNAPSHOTS_STORE, 'readwrite');
        tx.objectStore(SNAPSHOTS_STORE).delete([id, Number(seq) || 0]);
        await transactionDone(tx);
        return true;
    }

    /** Хранит не больше `max` снимков на доске — самые старые удаляются. */
    async function pruneSnapshots(boardId, max) {
        const id = String(boardId || '');
        if (!id) return 0;
        const keep = Number(max) || 14;
        if (keep <= 0) return 0;
        const all = await listSnapshots(id); // уже отсортированы: первые — новые
        let removed = 0;
        for (let i = keep; i < all.length; i++) {
            if (await deleteSnapshot(id, all[i].seq)) removed++;
        }
        return removed;
    }

    // ==================== Прочее ====================

    async function estimate() {
        if (navigator.storage && typeof navigator.storage.estimate === 'function') {
            try { return await navigator.storage.estimate(); } catch (error) { return null; }
        }
        return null;
    }

    function onSaved(listener) {
        if (typeof listener !== 'function') return () => {};
        const handler = (event) => listener(event.detail);
        window.addEventListener('wb:board-saved', handler);
        return () => window.removeEventListener('wb:board-saved', handler);
    }

    /**
     * Просит браузер не вытеснять IndexedDB при нехватке места.
     * Отказ не критичен: данные просто могут быть вытеснены, как и раньше.
     */
    async function requestPersistence() {
        try {
            if (!navigator.storage || typeof navigator.storage.persist !== 'function') return;
            if (typeof navigator.storage.persisted === 'function' && await navigator.storage.persisted()) return;
            await navigator.storage.persist();
        } catch (error) {
            // не критично
        }
    }

    // Запускаем открытие БД и миграцию сразу, не блокируя загрузку страницы.
    const ready = (async () => {
        try {
            await openDb();
            requestPersistence();
            return await migrateFromLocalStorage();
        } catch (error) {
            available = false;
            console.error('[WBStorage] IndexedDB недоступна — работаем в старом режиме', error);
            return { migrated: 0, failed: 0, error };
        }
    })();

    window.WBStorage = {
        PROJECTS_KEY,
        SCHEMA_KEY,
        SCHEMA_VERSION,
        ready,
        get available() { return available; },
        getProjectsMeta,
        saveProjectsMeta,
        readBoard,
        boardExists,
        getBoardData,
        saveBoard,
        flushBoardWrites,
        // Снимки (Этап 5): сохранение, список, чтение, удаление и прораживание.
        saveSnapshot,
        listSnapshots,
        readSnapshot,
        deleteSnapshot,
        pruneSnapshots,
        duplicateBoardData,
        deleteBoardData,
        estimate,
        onSaved
    };
})();
