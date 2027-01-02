'use strict';

// Mirvella — автообновление (Этап 6): проверка последнего релиза GitHub,
// выбор установщика, загрузка с прогрессом и запуск инсталлятора.
//
// Модуль намеренно НЕ требует electron: только node:https/node:fs/node:path/
// node:crypto/node:child_process. Поэтому его можно гонять тестами напрямую
// (require) и мокать сетевой слой через параметры.
//
// Поток обновления (electron/main.js + about.js):
//   1) fetchLatestRelease()  — GET releases/latest, сравнение версий;
//   2) downloadFile()        — потоковая загрузка Mirvella-Setup-<v>.exe
//                              в %APPDATA%\Mirvella\updates с прогрессом
//                              и отменой; затем verifyChecksum() по
//                              .sha256-сайдкару релиза;
//   3) launchInstaller()     — spawn(detached); установщик (шаблон
//                              electron-builder NSIS) сам спросит про
//                              запущенное приложение и дождётся его выхода.

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { createHash } = require('node:crypto');

const USER_AGENT = 'Mirvella-Updater';
const MAX_REDIRECTS = 5;
const CHECK_TIMEOUT_MS = 20000;
const DOWNLOAD_IDLE_TIMEOUT_MS = 60000;

// ==================== Версии ====================

/** «v1.1.8», «1.1.8», «1.1.8-beta.2» → [1, 1, 8]. Нечитаемый набор → null. */
function parseVersion(raw) {
    // versionFromRelease возвращает версию уже разобранным массивом — принимаем
    // и его: раньше compareVersions([1,1,9], «1.1.8») давал 0 (String([1,1,9])
    // === "1,1,9" не парсился), и «новая версия» не появлялась никогда.
    if (Array.isArray(raw)) {
        const parts = raw.slice(0, 3).map((part) => Number(part));
        if (parts.length === 3 && parts.every((part) => Number.isInteger(part) && part >= 0)) {
            return parts;
        }
        return null;
    }
    const match = String(raw == null ? '' : raw).trim().replace(/^v/i, '')
        .match(/^(\d+)\.(\d+)\.(\d+)/);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Сравнение версий: >0 если a новее b, <0 если старше, 0 если равны/сбой. */
function compareVersions(a, b) {
    const va = parseVersion(a);
    const vb = parseVersion(b);
    if (!va || !vb) return 0;
    for (let i = 0; i < 3; i++) {
        if (va[i] !== vb[i]) return va[i] > vb[i] ? 1 : -1;
    }
    return 0;
}

/** Номер сборки из значения («2», 2) → целое >= 1, иначе 0. */
function parseBuild(raw) {
    if (typeof raw === 'number') {
        return Number.isInteger(raw) && raw > 0 ? raw : 0;
    }
    const text = String(raw == null ? '' : raw).trim();
    if (!/^\d+$/.test(text)) return 0;
    const value = Number(text);
    return Number.isInteger(value) && value > 0 ? value : 0;
}

/**
 * Служебная метка в описании релиза: <!-- mirvella-build:2 -->.
 * Позволяет перевыпустить ту же версию с исправлениями и сообщить
 * установленному приложению, что сборка новее.
 */
function releaseMarker(release, key) {
    if (!release || typeof release !== 'object') return '';
    const body = typeof release.body === 'string' ? release.body : '';
    const pattern = new RegExp('<!--\\s*mirvella-' + key + '\\s*:\\s*([^\\s<>]+)\\s*-->', 'i');
    const match = body.match(pattern);
    return match ? match[1].trim() : '';
}

/** Номер сборки релиза из метки в описании; без метки — 0. */
function releaseBuild(release) {
    return parseBuild(releaseMarker(release, 'build'));
}

/** Доступно ли обновление: версия новее или та же версия с большим номером сборки. */
function isUpdateAvailable(latestVersion, currentVersion, latestBuild, currentBuild) {
    const comparison = compareVersions(latestVersion, currentVersion);
    if (comparison !== 0) return comparison > 0;
    const latest = parseBuild(latestBuild);
    const current = parseBuild(currentBuild);
    return latest > 0 && latest > current;
}

/** Версия релиза: метка mirvella-version, иначе tag_name («v1.1.8»), иначе name («Mirvella 1.1.8»). */
function versionFromRelease(release) {
    if (!release || typeof release !== 'object') return null;
    const fromMarker = parseVersion(releaseMarker(release, 'version'));
    if (fromMarker) return fromMarker;
    const fromTag = parseVersion(release.tag_name);
    if (fromTag) return fromTag;
    // В name версия может стоять после названия — ищем её в любом месте.
    const match = String(release.name == null ? '' : release.name)
        .match(/(\d+)\.(\d+)\.(\d+)/);
    if (match) return [Number(match[1]), Number(match[2]), Number(match[3])];
    return null;
}

// ==================== Выбор установщика ====================

/** Имя установщика из имени ассета: «Mirvella-Setup-1.1.8.exe» → «1.1.8». */
function assetVersion(assetName) {
    const match = String(assetName || '').match(/^Mirvella-Setup-(\d+(?:\.\d+)*)\.exe$/i);
    return match ? match[1] : null;
}

/**
 * Выбирает установщик среди ассетов релиза:
 *   1) точное совпадение «Mirvella-Setup-<version>.exe» (version — версия
 *      самого релиза, без префикса v);
 *   2) любой «Mirvella-Setup-<числа>.exe» с наивысшей версией в имени;
 *   3) первый .exe.
 * .blockmap и .sha256 отбрасываются: это не установщики.
 */
function pickInstallerAsset(release, version) {
    const assets = release && Array.isArray(release.assets) ? release.assets : [];
    const exes = assets.filter((asset) => asset
        && typeof asset.name === 'string'
        && /\.exe$/i.test(asset.name)
        && asset.state !== 'pending');

    if (!exes.length) return null;

    if (version) {
        const wanted = ('Mirvella-Setup-' + String(version).replace(/^v/i, '') + '.exe').toLowerCase();
        const exact = exes.find((asset) => asset.name.toLowerCase() === wanted);
        if (exact) return exact;
    }

    const named = exes
        .map((asset) => ({ asset, version: assetVersion(asset.name) }))
        .filter((item) => item.version)
        .sort((left, right) => compareVersions(right.version, left.version));
    if (named.length) return named[0].asset;

    return exes[0];
}

/** Имя файла установщика для записи: только «Mirvella-Setup-<числа>.exe». */
function safeInstallerName(assetName) {
    const name = String(assetName || '');
    return /^Mirvella-Setup-\d+(?:\.\d+)*\.exe$/i.test(name) ? name : '';
}

// ==================== HTTP (node:https) ====================

/**
 * GET по https с переходом по редиректам (301/302/307/308). Возвращает
 * Promise<res> — вызывающий ответственен за чтение тела. Заголовки:
 * User-Agent (GitHub его требует) и опциональный Bearer-токен.
 *
 * returnRedirects: true — вернуть 3xx-ответ вызывающему, а не следовать
 * редиректу (downloadFile проходит цепочку сам, чтобы на каждом шаге решать,
 * отправлять ли токен и сколько редиректов осталось).
 */
function httpsGet(urlString, options) {
    const opts = options || {};
    const limit = Number.isInteger(opts.maxRedirects) ? opts.maxRedirects : MAX_REDIRECTS;
    const returnRedirects = opts.returnRedirects === true;
    const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
        ? opts.timeoutMs
        : CHECK_TIMEOUT_MS;
    const headers = { 'User-Agent': USER_AGENT };
    if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
    if (opts.accept) headers.Accept = opts.accept;

    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            fn(value);
        };

        const request = (target, redirectsLeft) => {
            let parsed;
            try { parsed = new URL(target); } catch (error) {
                finish(reject, Object.assign(new Error('Некорректный адрес'), { code: 'network' }));
                return;
            }
            if (parsed.protocol !== 'https:') {
                finish(reject, Object.assign(new Error('Ожидался https'), { code: 'network' }));
                return;
            }

            const req = https.get(parsed, { headers }, (res) => {
                const status = res.statusCode || 0;
                if (status >= 300 && status < 400 && res.headers.location) {
                    if (returnRedirects) {
                        finish(resolve, res);
                        return;
                    }
                    res.resume();
                    if (redirectsLeft <= 0) {
                        finish(reject, Object.assign(new Error('Слишком много редиректов'), { code: 'redirect' }));
                        return;
                    }
                    let next;
                    try { next = new URL(res.headers.location, parsed).toString(); } catch (error) {
                        finish(reject, Object.assign(new Error('Некорректный Location'), { code: 'redirect' }));
                        return;
                    }
                    request(next, redirectsLeft - 1);
                    return;
                }
                finish(resolve, res);
            });

            req.on('error', (error) => {
                const code = error && error.code === 'ETIMEDOUT' ? 'timeout' : 'network';
                finish(reject, Object.assign(error, { code }));
            });
            req.setTimeout(timeoutMs, () => {
                req.destroy(Object.assign(new Error('Таймаут запроса'), { code: 'timeout' }));
            });
        };

        request(String(urlString), limit);
    });
}

/** JSON-ответ GET (для releases/latest). Ошибка — Error с .code/.status. */
async function requestJson(urlString, options) {
    const opts = Object.assign({ accept: 'application/vnd.github+json' }, options || {});
    const res = await httpsGet(urlString, opts);

    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    const status = res.statusCode || 0;

    if (status === 404) {
        throw Object.assign(new Error('Релиз не найден (404)'), { code: 'notfound', status });
    }
    if (status < 200 || status >= 300) {
        throw Object.assign(new Error('HTTP ' + status), { code: 'http', status });
    }

    try {
        return JSON.parse(text);
    } catch (error) {
        throw Object.assign(new Error('Ответ не разобран как JSON'), { code: 'parse', status });
    }
}

/**
 * Последний релиз GitHub. token — необязательный Bearer (приватный репозиторий).
 * full+json отдаёт и body (исходник с метками mirvella-version/build), и
 * body_html — готовое описание релиза как на странице GitHub для окна
 * «Что нового».
 */
function fetchLatestRelease(apiUrl, token) {
    return requestJson(apiUrl, {
        token: token || undefined,
        timeoutMs: CHECK_TIMEOUT_MS,
        accept: 'application/vnd.github.full+json'
    });
}

// ==================== Загрузка установщика ====================

/**
 * Скачивает ассет в destPath потоково, сообщая прогресс в onProgress
 * ({received, total}). Отмена: shouldAbort() → true обрывает поток,
 * временный файл удаляется, Promise отклоняется с code 'cancelled'.
 * Возвращает Promise<{path, size}>.
 */
function downloadFile(urlString, destPath, options) {
    const opts = options || {};
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const shouldAbort = typeof opts.shouldAbort === 'function' ? opts.shouldAbort : null;
    const token = opts.token || undefined;
    // get внедряется тестами; в бою — настоящий httpsGet.
    const get = typeof opts.get === 'function' ? opts.get : httpsGet;
    const tmpPath = destPath + '.part';

    // Токен отправляем только на исходный хост (github.com). После редиректа
    // GitHub отдаёт подписанный адрес на objects.githubusercontent.com —
    // туда Authorization не нужен, а лишний заголовок ломает подписанный
    // запрос (S3 отклоняет два механизма авторизации сразу).
    let initialHost = '';
    try { initialHost = new URL(String(urlString)).hostname; } catch (error) { /* разберёт httpsGet */ }

    return new Promise((resolve, reject) => {
        let settled = false;
        let cancelled = false;
        let received = 0;
        let total = 0;
        let lastReport = 0;
        let stream = null;
        let activeRes = null;

        const done = (fn, value) => {
            if (settled) return;
            settled = true;
            fn(value);
        };

        const removeTmp = () => {
            fs.rm(tmpPath, { force: true }, () => { /* файла может не быть */ });
        };

        const fail = (error) => {
            cancelled = true;
            if (activeRes && !activeRes.destroyed) {
                try { activeRes.destroy(); } catch (e) { /* уже мёртв */ }
            }
            if (stream) {
                if (stream.destroyed) removeTmp();
                else {
                    stream.once('close', removeTmp);
                    try { stream.destroy(); } catch (e) { removeTmp(); }
                }
            } else {
                removeTmp();
            }
            done(reject, error);
        };

        const start = (target, redirectsLeft) => {
            let sameHost = true;
            try { sameHost = new URL(target).hostname === initialHost; } catch (error) { /* пусть решает httpsGet */ }
            get(target, {
                token: sameHost ? token : undefined,
                timeoutMs: DOWNLOAD_IDLE_TIMEOUT_MS,
                // 3xx возвращается сюда: цепочку ведёт downloadFile сам.
                returnRedirects: true
            }).then((res) => {
                const status = res.statusCode || 0;
                if (status >= 300 && status < 400 && res.headers.location) {
                    res.resume();
                    if (redirectsLeft <= 0) {
                        fail(Object.assign(new Error('Слишком много редиректов'), { code: 'redirect' }));
                        return;
                    }
                    let next;
                    try { next = new URL(res.headers.location, target).toString(); } catch (error) {
                        fail(Object.assign(new Error('Некорректный Location'), { code: 'redirect' }));
                        return;
                    }
                    start(next, redirectsLeft - 1);
                    return;
                }
                if (status < 200 || status >= 300) {
                    res.resume();
                    fail(Object.assign(new Error('HTTP ' + status), { code: 'http', status }));
                    return;
                }

                activeRes = res;
                total = Number(res.headers['content-length']) || 0;
                received = 0;

                // Пишем во временный файл: прерванная загрузка не оставляет
                // «битый установщик» под конечным именем.
                try {
                    stream = fs.createWriteStream(tmpPath);
                } catch (error) {
                    fail(Object.assign(error, { code: 'disk' }));
                    return;
                }

                stream.on('error', (error) => fail(Object.assign(error, { code: error.code || 'disk' })));

                res.on('error', (error) => {
                    if (cancelled || settled) return;
                    const code = error && error.code === 'ETIMEDOUT' ? 'timeout' : 'network';
                    fail(Object.assign(error, { code }));
                });

                res.on('data', (chunk) => {
                    if (cancelled || settled) return;
                    received += chunk.length;
                    const now = Date.now();
                    if (onProgress && (now - lastReport >= 150)) {
                        lastReport = now;
                        try { onProgress({ received, total }); } catch (error) { /* слушатель не важен */ }
                    }
                    if (shouldAbort && shouldAbort()) {
                        fail(Object.assign(new Error('Загрузка отменена'), { code: 'cancelled' }));
                        return;
                    }
                    stream.write(chunk);
                });

                res.on('end', () => {
                    if (cancelled || settled) return;
                    if (onProgress) {
                        try { onProgress({ received, total: total || received }); } catch (error) { /* не важно */ }
                    }
                    stream.end(() => {
                        fs.rename(tmpPath, destPath, (error) => {
                            if (error) { fail(Object.assign(error, { code: 'disk' })); return; }
                            done(resolve, { path: destPath, size: received });
                        });
                    });
                });
            }).catch((error) => fail(error));
        };

        start(String(urlString), MAX_REDIRECTS);
    });
}

/** SHA-256 файла в шестнадцатеричном виде (потоково, большие файлы). */
function sha256File(filePath) {
    return new Promise((resolve, reject) => {
        const hash = createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('error', (error) => reject(error));
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

/**
 * Сверяет файл с .sha256-сайдкаром («<hex>  <имя файла>»). Пустой/нестандартный
 * текст — проверка пропускается (возвращает null). Несовпадение — Promise
 * отклоняется с code 'checksum'.
 */
async function verifyChecksum(filePath, sha256Text) {
    const text = String(sha256Text == null ? '' : sha256Text).trim();
    const match = text.match(/^([0-9a-fA-F]{64})\b/);
    if (!match) return null;
    const expected = match[1].toLowerCase();
    const actual = await sha256File(filePath);
    if (actual !== expected) {
        throw Object.assign(new Error('Контрольная сумма не совпала'), { code: 'checksum' });
    }
    return actual;
}

// ==================== Запуск установщика ====================

/**
 * Запускает установщик detached-процессом. args — аргументы командной строки
 * NSIS («--updated», «/S», «--force-run» и, последним, «/D=<папка>»; см.
 * обработчик updates:install в electron/main.js). Разрешается
 * после успешного старта ('spawn'); отклоняется при ошибке запуска (code 'spawn').
 */
function launchInstaller(installerPath, args) {
    const { spawn } = require('node:child_process');
    const launchArgs = Array.isArray(args) ? args.slice() : [];
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = spawn(installerPath, launchArgs, {
                detached: true,
                stdio: 'ignore',
                cwd: path.dirname(installerPath)
            });
        } catch (error) {
            reject(Object.assign(error, { code: 'spawn' }));
            return;
        }
        child.on('error', (error) => reject(Object.assign(error, { code: 'spawn' })));
        child.once('spawn', () => resolve(child));
        child.unref();
    });
}

/** Путь установщика лежит внутри dir (без «..» и абсолютных подмен). */
function isInstallerInDir(filePath, dir) {
    if (typeof filePath !== 'string' || !filePath) return false;
    if (!/\.exe$/i.test(filePath)) return false;
    const resolvedDir = path.resolve(dir);
    const resolvedFile = path.resolve(filePath);
    const relative = path.relative(resolvedDir, resolvedFile);
    return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}

module.exports = {
    CHECK_TIMEOUT_MS,
    DOWNLOAD_IDLE_TIMEOUT_MS,
    parseVersion,
    parseBuild,
    compareVersions,
    releaseBuild,
    isUpdateAvailable,
    versionFromRelease,
    assetVersion,
    pickInstallerAsset,
    safeInstallerName,
    httpsGet,
    requestJson,
    fetchLatestRelease,
    downloadFile,
    sha256File,
    verifyChecksum,
    launchInstaller,
    isInstallerInDir
};