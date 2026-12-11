/*
 * Импорт медиа из папки Folders (Этап 7.1): переезд с браузерной версии через
 * «Импортировать из папки» не должен терять видео.
 *
 * Путь: runExport(pull) -> pullFromDisk -> collectDiskBoards (доски) +
 * importMediaFromDisk (медиа). Тест гоняет реальный local-backup-core.js в vm с
 * фейковой файловой системой (transport.backupFS), фейковым IndexedDB
 * (whiteboard-media, get + put) и фейковым ProjectManager (имитация mergeImported).
 *
 * Проверяем: медиа из media/ записываются в whiteboard-media по <mediaId>.<ext>
 * с типом по расширению (включая видео .mp4); доски при этом импортируются.
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
    let result;
    try { result = fn(); }
    catch (error) {
        failed++;
        console.log('  \u2717 ' + name + '\n      ' + error.message);
        return;
    }
    if (result && typeof result.then === 'function') {
        pending.push(result.then(() => {
            passed++;
            console.log('  \u2713 ' + name);
        }, (error) => {
            failed++;
            console.log('  \u2717 ' + name + '\n      ' + error.message);
        }));
    } else {
        passed++;
        console.log('  \u2713 ' + name);
    }
}

function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const CORE_PATH = path.join(__dirname, '..', 'local-backup-core.js');

// ---------- Fake in-memory filesystem (папки хранятся относительно ROOT) ----------
function makeFS() {
    const files = new Map();   // relpath (без ROOT/) -> Uint8Array
    const dirs = new Set(['']); // '' = ROOT

    function norm(p) {
        let s = String(p);
        if (s.startsWith('ROOT/')) s = s.slice(5);
        else if (s === 'ROOT') s = '';
        while (s.endsWith('/')) s = s.slice(0, -1);
        return s;
    }
    function ensureDir(p) {
        const np = norm(p);
        if (dirs.has(np)) return;
        dirs.add(np);
        const parts = np.split('/').filter(Boolean);
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
            acc = acc ? acc + '/' + parts[i] : parts[i];
            if (!dirs.has(acc)) dirs.add(acc);
        }
    }
    function splitEntry(entry) {
        const slash = String(entry).lastIndexOf('/');
        return { dir: slash === -1 ? '' : entry.slice(0, slash), name: slash === -1 ? entry : entry.slice(slash + 1) };
    }
    function joinPath(dir, name) {
        return dir ? (dir + '/' + name) : name;
    }

    const fsapi = {
        async resolveRoot() { return 'ROOT'; },
        async rootExists() { return dirs.has(''); },
        async openDir(dir, name, create) {
            const target = joinPath(norm(dir), name);
            if (create) ensureDir(target);
            else if (!dirs.has(target) && !files.has(target)) throw new Error('ENOENT ' + target);
            return target;
        },
        async readText(dir, name) {
            const p = joinPath(norm(dir), name);
            return files.has(p) ? Buffer.from(files.get(p)).toString('utf8') : null;
        },
        async writeText(dir, name, text) {
            const p = joinPath(norm(dir), name);
            ensureDir(norm(dir));
            files.set(p, new Uint8Array(Buffer.from(text, 'utf8')));
            return true;
        },
        async readBinary(dir, name) {
            const p = joinPath(norm(dir), name);
            return files.has(p) ? files.get(p) : null;
        },
        async writeBinary(dir, name, bytes) {
            const p = joinPath(norm(dir), name);
            ensureDir(norm(dir));
            files.set(p, new Uint8Array(bytes));
            return true;
        },
        async stat(dir, name) {
            const p = joinPath(norm(dir), name);
            if (files.has(p)) return { isDirectory: () => false, size: files.get(p).length };
            if (dirs.has(p)) return { isDirectory: () => true, size: 0 };
            return null;
        },
        async listEntries(dir) {
            const base = norm(dir);
            const prefix = base ? (base + '/') : '';
            const fileNames = new Set();
            const subDirs = new Set();
            for (const p of files.keys()) {
                if (!p.startsWith(prefix)) continue;
                const rest = p.slice(prefix.length);
                const slash = rest.indexOf('/');
                if (slash === -1) fileNames.add(rest);
                else subDirs.add(rest.slice(0, slash));
            }
            for (const d of dirs) {
                if (d === '') continue;
                if (!d.startsWith(prefix)) continue;
                const rest = d.slice(prefix.length);
                if (rest.indexOf('/') === -1) subDirs.add(rest);
            }
            const out = [];
            for (const n of fileNames) out.push({ kind: 'file', name: n });
            for (const n of subDirs) out.push({ kind: 'directory', name: n });
            return out;
        },
        async listNames(dir) {
            const entries = await fsapi.listEntries(dir);
            return new Set(entries.map((e) => e.name));
        },
        async removeEntry(dir, name) {
            const p = joinPath(norm(dir), name);
            if (files.has(p)) { files.delete(p); return true; }
            return false;
        },
        async removeDir(dir, name) {
            dirs.delete(joinPath(norm(dir), name));
            return true;
        }
    };
    fsapi.splitEntry = splitEntry;
    return { fsapi, files, dirs, splitEntry };
}

// ---------- Fake IndexedDB (whiteboard-media): get + put ----------
function makeMediaDb(records) {
    const store = records;
    const db = {
        transaction() {
            // Единый объект транзакции: put/get поднимают его же oncomplete/onerror,
            // как в реальном IndexedDB — иначе writeMediaBlob не дождёт завершения.
            const tx = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore() {
                    return {
                        get(id) {
                            const rec = store.get(String(id)) || null;
                            const req = { result: rec, error: null, onsuccess: null, onerror: null };
                            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); else if (req.onerror) req.onerror(); });
                            return req;
                        },
                        put(value) {
                            store.set(String(value && value.id), value);
                            queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
                            return { result: value };
                        }
                    };
                }
            };
            return tx;
        }
    };
    return {
        open() {
            const req = { result: db, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
            return req;
        }
    };
}

// ---------- Fake ProjectManager: имитация mergeImported ----------
function makeProjectManager(projects) {
    return {
        projects: projects,
        loadFromStorage() { return this.projects; },
        saveToStorage() {},
        async mergeImported(entries) {
            const report = { added: 0, updated: 0, skipped: 0, folders: 0 };
            const localIds = new Set();
            for (const folder of this.projects.projects || []) {
                for (const board of folder.boards || []) localIds.add(String(board.id));
            }
            const target = this.projects.projects[0] || (this.projects.projects[0] = { id: 'f0', name: 'Папка', boards: [] });
            for (const entry of entries) {
                const board = entry.board || {};
                const id = String(board.id || '');
                if (!id) { report.skipped++; continue; }
                const upd = Math.max(Number(board.updatedAtMs) || 0, Number(board.rev) || 0);
                if (!localIds.has(id)) {
                    report.added++;
                    localIds.add(id);
                    target.boards.push({ id, title: board.title || '', updatedAt: upd, rev: upd });
                } else {
                    report.skipped++;
                }
            }
            return report;
        }
    };
}

// ---------- Harness ----------
function loadCore({ fsapi, mediaRecords, projects }) {
    const localStorageStore = new Map();
    localStorageStore.set('whiteboard-projects', JSON.stringify(projects));
    const localStorageStub = {
        getItem: (k) => (localStorageStore.has(k) ? localStorageStore.get(k) : null),
        setItem: (k, v) => { localStorageStore.set(k, String(v)); },
        removeItem: (k) => { localStorageStore.delete(k); }
    };

    const { splitEntry } = fsapi;
    const KallistoHost = {
        isDesktop: true,
        settings: {},
        async getSetting(name) { return this.settings[name] || null; },
        async setSetting(name, value) { this.settings[name] = value; },
        backupFS: async (p) => {
            switch (p.op) {
                case 'resolveRoot': return fsapi.resolveRoot();
                case 'rootExists': return fsapi.rootExists();
                case 'readText': { const { dir, name } = splitEntry(p.entry); return fsapi.readText(dir, name); }
                case 'writeText': { const { dir, name } = splitEntry(p.entry); return fsapi.writeText(dir, name, p.text); }
                case 'readBinary': { const { dir, name } = splitEntry(p.entry); return fsapi.readBinary(dir, name); }
                case 'writeBinary': { const { dir, name } = splitEntry(p.entry); return fsapi.writeBinary(dir, name, p.bytes); }
                case 'stat': { const { dir, name } = splitEntry(p.entry); return fsapi.stat(dir, name); }
                case 'listEntries': return fsapi.listEntries(p.dir);
                case 'openDir': return fsapi.openDir(p.dir, p.name, !!p.create);
                case 'removeEntry': { const { dir, name } = splitEntry(p.entry); return fsapi.removeEntry(dir, name); }
                case 'removeDir': return fsapi.removeDir(p.dir, p.name, !!p.recursive);
                case 'listNames': return fsapi.listNames(p.dir);
            }
            return undefined;
        }
    };

    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
        requestIdleCallback: (cb) => setTimeout(() => cb({ timeout: () => {} }), 0),
        CustomEvent: class { constructor(n, init) { this.type = n; if (init) Object.assign(this, init); } },
        performance: { now: () => Date.now() },
        Blob,
        location: { protocol: 'app', origin: 'app://kallisto' },
        localStorage: localStorageStub,
        indexedDB: makeMediaDb(mediaRecords),
        Storage: class {
            getItem(k) { return localStorageStore.has(k) ? localStorageStore.get(k) : null; }
            setItem(k, v) { localStorageStore.set(k, String(v)); }
            removeItem(k) { localStorageStore.delete(k); }
            key(i) { return i < localStorageStore.size ? [...localStorageStore.keys()][i] : null; }
            get length() { return localStorageStore.size; }
            clear() { localStorageStore.clear(); }
        },
        window: null,
        document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
        addEventListener: () => {},
        t: (s) => s,
        ProjectManager: makeProjectManager(projects),
        KallistoHost
    };
    ctx.window = ctx;

    const src = fs.readFileSync(CORE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'local-backup-core.js' }).runInContext(ctx, { timeout: 10000 });
    return ctx;
}

// ---------- Helpers ----------
function boardJson(boardId, title, mediaIds) {
    const objects = (mediaIds || []).map((mediaId) => ({ type: 'image', mediaId }));
    return JSON.stringify({
        format: 'whiteboard-board',
        board: { id: boardId, title: title, rev: 1, updatedAt: '2026-01-01T00:00:00.000Z' },
        data: { layers: objects.length ? [{ objects }] : [] }
    });
}

function bytesOf(text) { return new Uint8Array(Buffer.from(text)); }

function run() {
    test('импорт медиа из Folders: видео .mp4 и картинка записаны в whiteboard-media', () => {
        const mediaRecords = new Map();
        const { fsapi, files } = makeFS();
        const projects = { projects: [] };
        const ctx = loadCore({ fsapi, mediaRecords, projects });

        // Папка Projects с доской (ссылается на видео), папка media с файлами.
        void fsapi.writeText('ROOT/Projects', 'Доска.json', boardJson('board-1', 'Доска', ['clip-1']));
        void fsapi.writeBinary('ROOT/media', 'clip-1.mp4', bytesOf('MP4VIDEO-BYTES-ABCDE'));
        void fsapi.writeBinary('ROOT/media', 'pic-7.png', bytesOf('PNGBYTES-12345'));

        return ctx.LocalBackup.pullFromDisk('ROOT').then((result) => {
            assert(result.added === 1, 'доска импортирована, добавлено ' + result.added);
            assert(result.media === 2, 'медиа импортировано 2 записи, записано ' + result.media);

            assert(mediaRecords.has('clip-1'), 'видео clip-1 записано в whiteboard-media');
            assert(mediaRecords.get('clip-1').type === 'video/mp4', 'тип clip-1 восстановлен как video/mp4, было ' + mediaRecords.get('clip-1').type);
            assert(mediaRecords.get('clip-1').size === 20, 'размер clip-1 совпадает, было ' + mediaRecords.get('clip-1').size);

            assert(mediaRecords.has('pic-7'), 'картинка pic-7 записана в whiteboard-media');
            assert(mediaRecords.get('pic-7').type === 'image/png', 'тип pic-7 восстановлен как image/png, было ' + mediaRecords.get('pic-7').type);
        });
    });

    test('импорт медиа: папки media/ ещё нет — без ошибки и без медиа', () => {
        const mediaRecords = new Map();
        const { fsapi } = makeFS();
        const projects = { projects: [] };
        const ctx = loadCore({ fsapi, mediaRecords, projects });

        void fsapi.writeText('ROOT/Projects', 'Доска.json', boardJson('board-2', 'Доска', []));

        return ctx.LocalBackup.pullFromDisk('ROOT').then((result) => {
            assert(result.added === 1, 'доска импортирована даже без media/');
            assert(result.media === 0, 'без папки media импортировано 0 медиа, записано ' + result.media);
            assert(mediaRecords.size === 0, 'whiteboard-media пуст');
        });
    });

    test('импорт медиа дважды: медиа не дублируются (put по id)', () => {
        const mediaRecords = new Map([['clip-1', { id: 'clip-1', type: 'video/mp4', size: 5, blob: null }]]);
        const { fsapi } = makeFS();
        const projects = { projects: [] };
        const ctx = loadCore({ fsapi, mediaRecords, projects });

        void fsapi.writeText('ROOT/Projects', 'Доска.json', boardJson('board-3', 'Доска', ['clip-1']));
        void fsapi.writeBinary('ROOT/media', 'clip-1.mp4', bytesOf('MP4VIDEO-BYTES-ABCDE'));

        return ctx.LocalBackup.pullFromDisk('ROOT').then(() => {
            return ctx.LocalBackup.pullFromDisk('ROOT').then(() => {
                assert(mediaRecords.has('clip-1'), 'clip-1 на месте после второго импорта');
                assert(mediaRecords.get('clip-1').size === 20, 'размер clip-1 не сломался при повторе, было ' + mediaRecords.get('clip-1').size);
            });
        });
    });

    Promise.all(pending).then(() => {
        console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
        if (failed > 0) process.exit(1);
    });
}

run();
