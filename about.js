/* about.js — общий диалог «О программе» и окно новой версии для обеих страниц.
 *
 * Раньше у менеджера был свой диалог (manager.js + manager.html), а на холсте
 * chrome.js показывал запасной — с одним названием и версией. Теперь диалог
 * один на обе страницы: витрина возможностей доски, крупная версия и блок
 * «Обновления» с автоматической проверкой.
 *
 * Обновления работают в двух режимах:
 *   - Electron (MirvellaHost.updates): проверка, загрузка и запуск установщика
 *     идут через IPC; сюда добавлено описание релиза GitHub и переключатель
 *     «Автообновление при входе» (settings.json, поле autoUpdate);
 *   - браузер (локальный сервер 127.0.0.1:47832): версия читается из
 *     /api/version, релиз — напрямую с GitHub (CORS), а скачивание/установку
 *     делает отдельный update-helper.ps1 по /api/update/start; прогресс
 *     приходит через /api/update/status.
 *
 * При входе (chrome.js → window.WBAbout.checkOnEntry) один раз за запуск
 * проверяется последний релиз. Если версия новее и окно для неё ещё не
 * показывалось (или включено автообновление при входе), открывается окно
 * «Что нового» с заметками релиза; при включённом автообновлении внизу сразу
 * бежит полоса загрузки → установки → перезапуска.
 *
 * Тексты записаны по-русски: i18n.js переводит их автоматически (uk/en/ru),
 * поэтому msg()/t() нужен для динамических строк (версии, проценты, ошибки).
 */
(function () {
    'use strict';

    const FEATURES = [
        {
            title: 'Живое письмо',
            text: 'Плавные штрихи мышью, стилусом и пальцем: перо, маркер, ластик и лазерный указатель.'
        },
        {
            title: 'Страницы и форматы',
            text: 'Бесконечное полотно или документ A5/A4/A3. Страницы листаются как в тетради.'
        },
        {
            title: 'Картинки и видео',
            text: 'PNG и JPG из буфера, ролики YouTube прямо на доске.'
        },
        {
            title: 'Формулы и графики',
            text: 'LaTeX-формулы, единичная окружность и графики функций в один клик.'
        },
        {
            title: 'Экспорт в PDF',
            text: 'Доска, выделение или страницы в PDF и PNG, печать на принтере.'
        }
    ];

    const ICONS = {
        warning: '<path d="M12 4 3 20h18Z"/><path d="M12 10v4"/><path d="M12 17v.01"/>',
        arrow: '<path d="M7 17 17 7"/><path d="M9 7h8v8"/>',
        guide: '<path d="M4 6a3 3 0 0 1 3-3h12v15H7a3 3 0 0 0-3 3z"/><path d="M4 18a3 3 0 0 1 3-3h12"/><path d="M8 7h7M8 10h5"/>'
    };

    function icon(name, className) {
        return '<svg class="' + (className || 'about-icon') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
            (ICONS[name] || '') + '</svg>';
    }

    function host() {
        return window.MirvellaHost;
    }

    function appVersion() {
        const api = host();
        return (api && api.version) || updateState.currentVersion || '';
    }

    function core() {
        return window.WBUpdateCore || null;
    }

    // ==================== Автообновление ====================

    // Страница релизов на всякий случай: если хост не отдал releasesUrl.
    const FALLBACK_RELEASES_URL = 'https://github.com/DamaskkCode/mirvella/releases';
    const REPO_URL = 'https://github.com/DamaskkCode/mirvella';
    const LATEST_RELEASE_API = 'https://api.github.com/repos/DamaskkCode/mirvella/releases/latest';

    // Ключи браузерного режима (Electron хранит настройку в settings.json).
    const AUTO_UPDATE_KEY = 'whiteboard-auto-update';
    const ENTRY_SESSION_KEY = 'whiteboard-entry-update-checked';
    const SEEN_VERSION_KEY = 'whiteboard-update-seen';

    // Сообщения об ошибках (коды из electron/main.js и update-helper.ps1).
    const ERROR_KEYS = {
        offline: 'Не удалось связаться с GitHub. Проверьте подключение к интернету и попробуйте снова.',
        notfound: 'Релизы не найдены на GitHub. Попробуйте позже или откройте страницу релизов.',
        timeout: 'GitHub не ответил вовремя. Попробуйте ещё раз.',
        http: 'GitHub вернул ошибку {status}. Попробуйте ещё раз.',
        checksum: 'Контрольная сумма установщика не совпала — файл повреждён. Скачайте его заново.',
        cancelled: 'Загрузка отменена.',
        busy: 'Сейчас уже идёт загрузка. Дождитесь её окончания.',
        missing: 'Загруженный установщик не найден. Скачайте его заново.',
        spawn: 'Не удалось запустить установщик Windows.',
        install: 'Установщик завершился с ошибкой {status}. Скачайте установщик со страницы релизов.',
        unsupported: 'Автоматическая установка обновлений недоступна в этой сборке. Скачайте установщик со страницы релизов.',
        invalid: 'Ссылка на установщик выглядит некорректно. Откройте страницу релизов.',
        unknown: 'Не удалось выполнить действие. Попробуйте ещё раз.'
    };

    // Состояние блока обновлений. Живёт дольше диалога: загрузка продолжается,
    // даже если пользователь закрыл окно, а повторное открытие возвращает его
    // к текущей фазе.
    const updateState = {
        phase: 'idle',          // idle | unavailable | checking | up-to-date |
                                // available | error | downloading | downloaded |
                                // verifying | installing | restarting | done
        currentVersion: '',
        currentBuild: 0,
        latestVersion: '',
        latestBuild: 0,
        releaseName: '',
        releaseUrl: '',
        releaseBody: '',
        releaseBodyHtml: '',
        asset: null,            // { name, url, size }
        installed: true,        // браузер в исходниках: автоустановка недоступна
        errorCode: '',
        errorStatus: 0,
        received: 0,
        total: 0,
        installedPath: ''
    };

    const entryState = {
        started: false,
        active: false,
        autoUpdate: false
    };

    const ABOUT_PROGRESS_IDS = {
        container: 'about-updates-progress',
        fill: 'about-progress-fill',
        track: 'about-progress-track',
        text: 'about-progress-text',
        cancel: 'about-progress-cancel'
    };

    const ENTRY_PROGRESS_IDS = {
        container: 'update-progress',
        fill: 'update-progress-fill',
        track: 'update-progress-track',
        text: 'update-progress-text',
        cancel: 'update-progress-cancel'
    };

    // Узлы единого описания состояния обновлений: кнопка, подпись, статус,
    // сообщение и полоса прогресса. Один набор на оба окна («О программе»
    // и окно при входе) — рендерит paintUpdateDescription() через describeUpdate().
    const ABOUT_UPDATE_IDS = Object.assign({
        button: 'about-updates-button',
        label: 'about-updates-button-label',
        status: 'about-updates-status',
        message: 'about-updates-message'
    }, ABOUT_PROGRESS_IDS);

    const ENTRY_UPDATE_IDS = Object.assign({
        button: 'update-install',
        label: 'update-install-label',
        status: 'update-status',
        message: 'update-message'
    }, ENTRY_PROGRESS_IDS);

    let checkSeq = 0;               // защита от устаревших ответов проверки
    let progressUnsubscribe = null; // отписка от updates:progress
    let pollTimer = null;           // опрос /api/update/status
    let pollSeq = 0;
    let pollFailures = 0;
    let autoUpdateLoaded = false;
    let entryNotesKey = '';

    function msg(key, vars) {
        if (window.WBI18N && typeof window.WBI18N.t === 'function') return window.WBI18N.t(key, vars);
        return key;
    }

    // ==================== Бэкенды: Electron и браузер ====================

    // MirvellaHost.updates есть только в desktop-режиме (sandbox-preload).
    function desktopUpdateApi() {
        const api = host();
        if (!api || !api.isDesktop || !api.updates) return null;
        if (typeof api.updates.check !== 'function') return null;
        return api.updates;
    }

    function hasBrowserBackend() {
        return typeof window.fetch === 'function'
            && (window.location.protocol === 'http:' || window.location.protocol === 'https:');
    }

    function backendKind() {
        if (desktopUpdateApi()) return 'desktop';
        if (hasBrowserBackend()) return 'browser';
        return 'none';
    }

    function releasesPageUrl() {
        const api = host();
        const url = api && api.releasesUrl;
        if (typeof url === 'string' && url.trim()) return url.trim();
        return FALLBACK_RELEASES_URL;
    }

    function updateError(code, status) {
        const error = new Error(code || 'unknown');
        error.code = code || 'unknown';
        error.status = Number(status) || 0;
        return error;
    }

    function timedFetch(url, options, timeoutMs) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        let timedOut = false;
        let timer = null;
        const opts = Object.assign({}, options || {});
        if (controller) {
            opts.signal = controller.signal;
            timer = setTimeout(() => {
                timedOut = true;
                try { controller.abort(); } catch (error) { /* уже оборван */ }
            }, timeoutMs || 20000);
        }
        return Promise.resolve()
            .then(() => fetch(url, opts))
            .then((response) => {
                if (timer) clearTimeout(timer);
                return response;
            }, (error) => {
                if (timer) clearTimeout(timer);
                throw updateError(timedOut ? 'timeout' : 'offline', 0);
            });
    }

    async function browserVersionInfo() {
        const response = await timedFetch('/api/version', { cache: 'no-store' }, 6000);
        if (!response.ok) throw updateError('http', response.status);
        let data = null;
        try { data = await response.json(); } catch (error) { data = null; }
        if (!data || typeof data !== 'object') throw updateError('parse', response.status);
        const C = core();
        const build = C ? C.parseBuild(data.build) : 0;
        return {
            version: typeof data.version === 'string' && data.version ? data.version : '0.0.0',
            build: build,
            installed: data.installed === true
        };
    }

    async function browserCheck() {
        const info = await browserVersionInfo();
        const response = await timedFetch(LATEST_RELEASE_API, {
            headers: { Accept: 'application/vnd.github.full+json' },
            cache: 'no-store'
        }, 20000);
        if (response.status === 404) throw updateError('notfound', 404);
        if (!response.ok) throw updateError('http', response.status);
        let data = null;
        try { data = await response.json(); } catch (error) { throw updateError('parse', response.status); }

        const C = core();
        if (!C) throw updateError('unknown', 0);
        const latestVersion = C.versionFromRelease(data);
        const latestVersionText = latestVersion ? latestVersion.join('.') : null;
        const latestBuild = C.releaseBuild(data);
        const asset = C.pickInstallerAsset(data, latestVersionText);
        const available = latestVersionText
            ? C.isUpdateAvailable(latestVersionText, info.version, latestBuild, info.build)
            : false;
        return {
            ok: true,
            currentVersion: info.version,
            currentBuild: info.build,
            latestVersion: latestVersionText,
            latestBuild: latestBuild,
            available: available,
            releaseName: typeof data.name === 'string' ? data.name : '',
            releaseUrl: typeof data.html_url === 'string' ? data.html_url : '',
            publishedAt: typeof data.published_at === 'string' ? data.published_at : '',
            releaseBody: typeof data.body === 'string' ? data.body : '',
            releaseBodyHtml: typeof data.body_html === 'string' ? data.body_html : '',
            installed: info.installed,
            asset: asset ? {
                name: asset.name,
                url: typeof asset.browser_download_url === 'string' ? asset.browser_download_url : '',
                size: Number(asset.size) || 0
            } : null
        };
    }

    function performCheck() {
        const kind = backendKind();
        if (kind === 'desktop') {
            const api = desktopUpdateApi();
            try { return Promise.resolve(api.check()); }
            catch (error) { return Promise.reject(error); }
        }
        if (kind === 'browser') return browserCheck();
        return Promise.reject(updateError('unsupported', 0));
    }

    // ==================== Настройка «автообновление при входе» ====================

    function browserAutoUpdate() {
        try { return localStorage.getItem(AUTO_UPDATE_KEY) === '1'; }
        catch (error) { return false; }
    }

    function setBrowserAutoUpdate(on) {
        try { localStorage.setItem(AUTO_UPDATE_KEY, on === true ? '1' : '0'); }
        catch (error) { /* приватный режим — настройка не сохранится */ }
    }

    function getAutoUpdateSetting() {
        const api = host();
        if (api && api.isDesktop && typeof api.getSetting === 'function') {
            try {
                return Promise.resolve(api.getSetting('autoUpdate')).then((value) => value === true, () => false);
            } catch (error) {
                return Promise.resolve(false);
            }
        }
        return Promise.resolve(browserAutoUpdate());
    }

    function setAutoUpdateSetting(on) {
        const api = host();
        if (api && api.isDesktop && typeof api.setSetting === 'function') {
            try { api.setSetting('autoUpdate', on === true); } catch (error) { /* не критично */ }
            return;
        }
        setBrowserAutoUpdate(on === true);
    }

    function loadAutoUpdateToggle() {
        const toggle = document.getElementById('about-auto-update');
        if (!toggle || autoUpdateLoaded) return Promise.resolve();
        return getAutoUpdateSetting().then((on) => {
            if (autoUpdateLoaded) return;
            toggle.checked = on === true;
            autoUpdateLoaded = true;
        }).catch(() => {});
    }

    // ==================== Проверка и запуск обновления ====================

    function currentLanguage() {
        if (window.WBI18N && typeof window.WBI18N.getLang === 'function') {
            try { return window.WBI18N.getLang() || 'uk'; } catch (error) { /* как в i18n.js */ }
        }
        return 'uk';
    }

    function formatNumber(value, options) {
        try {
            return new Intl.NumberFormat(currentLanguage(), options).format(value);
        } catch (error) {
            return '';
        }
    }

    function formatBytes(bytes) {
        let n = Number(bytes);
        if (!isFinite(n) || n < 0) n = 0;
        const units = ['unit.b', 'unit.kb', 'unit.mb', 'unit.gb', 'unit.tb'];
        let i = 0;
        while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
        let value;
        if (i === 0) {
            value = String(Math.round(n));
        } else {
            // Десятичный разделитель и знаки разрядов — по языку интерфейса
            // (ru/uk: «51,8», en: «51.8»).
            value = formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
            if (!value) value = (Math.round(n * 10) / 10).toFixed(1);
        }
        return value + ' ' + msg(units[i]);
    }

    // Процент по правилам языка: en — «42%», ru/uk — «42 %» (неразрывный пробел).
    function formatPercent(percent) {
        const value = Math.max(0, Math.min(100, Number(percent) || 0));
        const formatted = formatNumber(value / 100, { style: 'percent', maximumFractionDigits: 0 });
        return formatted || (value + '%');
    }

    function applyCheckResult(result) {
        const s = updateState;
        s.currentVersion = (result && result.currentVersion) || appVersion() || '0.0.0';
        s.currentBuild = Number(result && result.currentBuild) || 0;
        if (result && result.ok) {
            s.latestVersion = result.latestVersion || '';
            s.latestBuild = Number(result.latestBuild) || 0;
            s.releaseName = result.releaseName || '';
            s.releaseUrl = result.releaseUrl || '';
            s.releaseBody = typeof result.releaseBody === 'string' ? result.releaseBody : '';
            s.releaseBodyHtml = typeof result.releaseBodyHtml === 'string' ? result.releaseBodyHtml : '';
            s.asset = result.asset && result.asset.name && result.asset.url ? {
                name: result.asset.name,
                url: result.asset.url,
                size: Number(result.asset.size) || 0
            } : null;
            s.installed = result.installed === undefined ? true : result.installed === true;
            s.errorCode = '';
            s.errorStatus = 0;
            s.phase = result.available ? 'available' : 'up-to-date';
            return true;
        }
        s.errorCode = (result && result.code) || 'unknown';
        s.errorStatus = (result && result.status) || 0;
        s.phase = 'error';
        return false;
    }

    function startCheck() {
        const s = updateState;
        if (backendKind() === 'none') {
            s.phase = 'unavailable';
            renderAll();
            return Promise.resolve(null);
        }
        const seq = ++checkSeq;
        s.phase = 'checking';
        s.errorCode = '';
        s.errorStatus = 0;
        renderAll();
        return performCheck().then((result) => {
            if (seq !== checkSeq) return null;
            applyCheckResult(result);
            renderAll();
            return result;
        }).catch((error) => {
            if (seq !== checkSeq) return null;
            s.errorCode = (error && error.code) || 'unknown';
            s.errorStatus = (error && error.status) || 0;
            s.phase = 'error';
            renderAll();
            return { ok: false, code: s.errorCode, status: s.errorStatus };
        });
    }

    function ensureProgressSubscription() {
        const api = desktopUpdateApi();
        if (!api || progressUnsubscribe || typeof api.onProgress !== 'function') return;
        progressUnsubscribe = api.onProgress((payload) => {
            if (typeof payload.received === 'number') updateState.received = payload.received;
            if (typeof payload.total === 'number') updateState.total = payload.total;
            paintProgressDialogs();
        });
    }

    function stopBrowserPoll() {
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = null;
        pollSeq++;
    }

    function applyBrowserStatus(data) {
        const s = updateState;
        if (!data || typeof data !== 'object') return;
        const phase = String(data.phase || '');
        if (phase === 'downloading') {
            s.phase = 'downloading';
            s.received = Number(data.received) || 0;
            s.total = Number(data.total) || s.total || 0;
            s.errorCode = '';
            s.errorStatus = 0;
            renderAll();
            return;
        }
        if (phase === 'verifying') { s.phase = 'verifying'; renderAll(); return; }
        if (phase === 'installing') { s.phase = 'installing'; renderAll(); return; }
        if (phase === 'restarting') { s.phase = 'restarting'; renderAll(); return; }
        if (phase === 'done') { s.phase = 'done'; stopBrowserPoll(); renderAll(); return; }
        if (phase === 'cancelled') {
            s.phase = 'available';
            s.errorCode = 'cancelled';
            s.errorStatus = 0;
            stopBrowserPoll();
            renderAll();
            return;
        }
        if (phase === 'error') {
            s.phase = 'available';
            s.errorCode = String(data.errorCode || 'unknown');
            s.errorStatus = Number(data.status) || 0;
            stopBrowserPoll();
            renderAll();
            return;
        }
        // idle и неизвестные фазы не меняют состояние: помощник мог ещё не
        // успеть записать первый статус.
    }

    function pollBrowserStatus(seq) {
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = null;
        if (seq !== pollSeq) return;
        pollTimer = setTimeout(() => {
            if (seq !== pollSeq) return;
            timedFetch('/api/update/status', { cache: 'no-store' }, 4000)
                .then((response) => {
                    if (!response.ok) throw updateError('http', response.status);
                    return response.json();
                })
                .then((data) => {
                    if (seq !== pollSeq) return;
                    pollFailures = 0;
                    applyBrowserStatus(data);
                    if (updateState.phase === 'downloading'
                        || updateState.phase === 'verifying'
                        || updateState.phase === 'installing'
                        || updateState.phase === 'restarting') {
                        pollBrowserStatus(seq);
                    }
                })
                .catch(() => {
                    if (seq !== pollSeq) return;
                    pollFailures++;
                    const s = updateState;
                    // Установщик на время останавливает локальный сервер. Если
                    // опрос оборвался, пока шла загрузка, помощник уже перешёл
                    // к установке: показываем её и ждём новый сервер (он вернёт
                    // фазу restarting/done или status ошибки, если установка не
                    // удалась и старые серверы подняты обратно).
                    if (s.phase === 'downloading' && pollFailures >= 2) {
                        s.phase = 'installing';
                        renderAll();
                    }
                    if (s.phase === 'downloading' || s.phase === 'verifying'
                        || s.phase === 'installing' || s.phase === 'restarting') {
                        pollBrowserStatus(seq);
                    }
                });
        }, 350);
    }

    function startBrowserUpdate() {
        const s = updateState;
        if (!s.asset || !s.installed) return;
        s.phase = 'downloading';
        s.received = 0;
        s.total = s.asset.size || 0;
        s.errorCode = '';
        s.errorStatus = 0;
        renderAll();
        const token = ++pollSeq;
        timedFetch('/api/update/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({
                assetName: s.asset.name,
                assetUrl: s.asset.url,
                version: s.latestVersion || '',
                size: s.asset.size || 0
            })
        }, 10000).then((response) => response.json().then(
            (data) => ({ ok: response.ok, data: data }),
            () => ({ ok: response.ok, data: null })
        )).then((outcome) => {
            if (token !== pollSeq) return;
            const data = outcome.data;
            if (!outcome.ok || !data || data.ok !== true) {
                s.phase = 'available';
                s.errorCode = (data && data.code) || 'unknown';
                s.errorStatus = 0;
                renderAll();
                return;
            }
            pollFailures = 0;
            pollBrowserStatus(token);
        }).catch((error) => {
            if (token !== pollSeq) return;
            s.phase = 'available';
            s.errorCode = (error && error.code) || 'offline';
            s.errorStatus = (error && error.status) || 0;
            renderAll();
        });
    }

    // autoInstall — один клик: после скачивания установка и перезапуск
    // запускаются сразу, без второго нажатия.
    function startDownload(autoInstall) {
        const s = updateState;
        const kind = backendKind();
        if (kind === 'browser') {
            if (!s.asset || !s.installed) return;
            startBrowserUpdate();
            return;
        }
        if (kind !== 'desktop') return;
        const api = desktopUpdateApi();
        if (!api || !s.asset || typeof api.download !== 'function') return;
        s.phase = 'downloading';
        s.received = 0;
        s.total = s.asset.size || 0;
        s.errorCode = '';
        s.errorStatus = 0;
        renderAll();
        ensureProgressSubscription();
        api.download({
            assetName: s.asset.name,
            assetUrl: s.asset.url,
            size: s.asset.size || 0
        }).then((result) => {
            if (result && result.ok) {
                s.phase = 'downloaded';
                s.installedPath = result.path || '';
                if (autoInstall) {
                    // Один клик: сразу установка — программа перезапустится сама.
                    startInstall();
                    return;
                }
            } else {
                s.errorCode = (result && result.code) || 'unknown';
                s.errorStatus = (result && result.status) || 0;
                s.phase = 'available'; // кнопка снова «Скачать и установить»
            }
            renderAll();
        }).catch(() => {
            s.errorCode = 'unknown';
            s.phase = 'available';
            renderAll();
        });
    }

    function startInstall() {
        const api = desktopUpdateApi();
        const s = updateState;
        if (!api || !s.installedPath || typeof api.install !== 'function') return;
        s.phase = 'installing';
        renderAll();
        api.install(s.installedPath).then((result) => {
            if (result && result.ok) return; // main запустит инсталлятор и закроет окно
            s.errorCode = (result && result.code) || 'unknown';
            s.errorStatus = (result && result.status) || 0;
            // Файл пропал — возвращаемся к скачиванию; иначе к установке.
            s.phase = s.errorCode === 'missing' ? 'available' : 'downloaded';
            renderAll();
        }).catch(() => {
            s.errorCode = 'spawn';
            s.phase = 'downloaded';
            renderAll();
        });
    }

    function cancelDownload() {
        const api = desktopUpdateApi();
        if (api && typeof api.cancelDownload === 'function') {
            api.cancelDownload();
            return;
        }
        if (backendKind() !== 'browser') return;
        timedFetch('/api/update/cancel', { method: 'POST' }, 5000).catch(() => {});
    }

    function onUpdatesButtonClick() {
        const s = updateState;
        if (s.phase === 'idle' || s.phase === 'error') startCheck();
        else if (s.phase === 'available') {
            if (!s.asset || !s.installed) return;
            // Один клик: скачать установщик → установить → программа
            // перезапустится сама. Отдельного шага «установить» больше нет.
            startDownload(true);
        } else if (s.phase === 'downloaded') startInstall(); // повтор после сбоя установки
        // checking/downloading/installing/... — кнопка неактивна.
    }

    function onEntryInstallClick() {
        const s = updateState;
        if (s.phase === 'available') {
            if (!s.asset || !s.installed) return;
            startDownload(true);
        } else if (s.phase === 'downloaded') {
            startInstall();
        }
    }

    function openExternalUrl(url) {
        const target = String(url || '').trim();
        if (!/^https?:\/\//i.test(target)) return;
        const api = host();
        if (api && typeof api.openExternal === 'function') {
            api.openExternal(target);
            return;
        }
        try { window.open(target, '_blank', 'noopener'); } catch (error) { /* браузер может запретить */ }
    }

    function openReleasePage() {
        openExternalUrl(releasesPageUrl());
    }

    function openRepoPage() {
        openExternalUrl(REPO_URL);
    }

    // ==================== Прогресс и разметка состояний ====================

    function progressInfo(s) {
        const phase = s.phase;
        const visible = phase === 'downloading' || phase === 'verifying'
            || phase === 'installing' || phase === 'restarting' || phase === 'done';
        if (!visible) return { visible: false, percent: 0, text: '', cancelVisible: false };

        const total = s.total || 0;
        const received = Math.max(0, Math.min(total > 0 ? total : s.received, s.received));
        let percent = 100;
        if (phase === 'downloading') {
            percent = total > 0 ? Math.min(100, Math.floor(received / total * 100)) : 0;
        }
        let text = msg('Загрузка установщика') + ' — ' + formatPercent(percent);
        if (phase === 'downloading') {
            if (total > 0) text += ' (' + formatBytes(received) + ' / ' + formatBytes(total) + ')';
            else if (received > 0) text += ' (' + formatBytes(received) + ')';
        } else if (phase === 'verifying') {
            text = msg('Проверка контрольной суммы…');
        } else if (phase === 'installing') {
            text = msg('Установка обновления…');
        } else if (phase === 'restarting') {
            text = msg('Перезапуск Mirvella…');
        } else if (phase === 'done') {
            text = msg('Обновление установлено. Открываю новую версию…');
        }
        return { visible: true, percent: percent, text: text, cancelVisible: phase === 'downloading' };
    }

    function paintProgressBlock(dialog, ids) {
        if (!dialog) return;
        const info = progressInfo(updateState);
        const container = dialog.querySelector('#' + ids.container);
        const fill = dialog.querySelector('#' + ids.fill);
        const track = dialog.querySelector('#' + ids.track);
        const text = dialog.querySelector('#' + ids.text);
        const cancel = dialog.querySelector('#' + ids.cancel);
        if (container) container.hidden = !info.visible;
        if (!info.visible) return;
        if (fill) fill.style.width = info.percent + '%';
        if (track) {
            track.setAttribute('aria-valuenow', String(info.percent));
            track.setAttribute('aria-valuetext', info.text);
        }
        if (text) text.textContent = info.text;
        if (cancel) cancel.hidden = !info.cancelVisible;
    }

    function paintProgressDialogs() {
        paintProgressBlock(document.getElementById('about-dialog'), ABOUT_PROGRESS_IDS);
        paintProgressBlock(document.getElementById('update-dialog'), ENTRY_PROGRESS_IDS);
    }

    // ==================== Единое описание состояния обновлений ====================

    // Чистая функция: читает updateState и возвращает, что должны показывать
    // оба окна обновлений — ключи (строковые литералы/константы ERROR_KEYS,
    // их видит i18n-тест), переменные для подстановки и флаги. DOM не трогает:
    // результат применяет paintUpdateDescription(). Эталон фаз — правила
    // блока «Обновления» в «О программе»; окно при входе обязано совпадать.
    function describeUpdate(s) {
        const description = {
            labelKey: 'Проверить обновления',
            statusKey: '',
            statusVars: null,
            messageKey: '',
            messageVars: null,
            messageDanger: false,
            buttonDisabled: false,
            buttonHidden: false,
            progressVisible: false,
            statusTitle: ''
        };
        const phase = s.phase;

        if (phase === 'unavailable') {
            // Нет ни Electron-хоста, ни локального сервера (например, file://).
            description.buttonDisabled = true;
            description.messageKey = 'Обновления доступны в настольной версии Mirvella.';
            return description;
        }

        if (phase === 'checking') {
            description.buttonDisabled = true;
            description.statusKey = 'Проверка обновлений…';
            return description;
        }

        if (phase === 'up-to-date') {
            description.labelKey = 'Проверить снова';
            description.statusKey = 'У вас установлена последняя версия {version}.';
            description.statusVars = { version: s.currentVersion || appVersion() || '0.0.0' };
            return description;
        }

        if (phase === 'available') {
            description.labelKey = 'Скачать и установить';
            description.statusKey = 'Доступна новая версия {version}.';
            description.statusVars = { version: s.latestVersion };
            if (!s.asset) {
                description.buttonDisabled = true;
                description.messageKey = 'Установщика для этой версии нет. Откройте страницу релизов.';
            } else if (!s.installed) {
                description.buttonDisabled = true;
                description.messageKey = 'Автоматическая установка доступна в установленной версии Mirvella. Скачайте установщик со страницы релизов.';
            } else if (s.errorCode) {
                description.messageKey = ERROR_KEYS[s.errorCode] || ERROR_KEYS.unknown;
                description.messageVars = { status: String(s.errorStatus || 0) };
                description.messageDanger = true;
            }
            return description;
        }

        if (phase === 'downloading') {
            description.buttonDisabled = true;
            description.buttonHidden = true;
            description.progressVisible = true;
            return description;
        }

        if (phase === 'verifying') {
            description.buttonDisabled = true;
            description.buttonHidden = true;
            description.labelKey = 'Проверка контрольной суммы…';
            description.statusKey = description.labelKey;
            description.progressVisible = true;
            return description;
        }

        if (phase === 'downloaded') {
            description.labelKey = 'Установить и перезапустить';
            description.statusKey = 'Установщик загружен. Нажмите «Установить и перезапустить» — программа перезапустится сама.';
            description.statusTitle = s.installedPath || '';
            if (s.errorCode) {
                description.messageKey = ERROR_KEYS[s.errorCode] || ERROR_KEYS.unknown;
                description.messageVars = { status: String(s.errorStatus || 0) };
                description.messageDanger = true;
            }
            return description;
        }

        if (phase === 'installing') {
            description.buttonDisabled = true;
            description.buttonHidden = true;
            description.labelKey = 'Запускаю установщик…';
            description.statusKey = description.labelKey;
            description.progressVisible = true;
            return description;
        }

        if (phase === 'restarting' || phase === 'done') {
            description.buttonDisabled = true;
            description.buttonHidden = true;
            if (phase === 'restarting') {
                description.labelKey = 'Перезапуск Mirvella…';
            } else {
                description.labelKey = 'Обновление установлено. Открываю новую версию…';
            }
            description.statusKey = description.labelKey;
            description.progressVisible = true;
            return description;
        }

        if (phase === 'error') {
            description.labelKey = 'Проверить снова';
            description.messageKey = ERROR_KEYS[s.errorCode] || ERROR_KEYS.unknown;
            description.messageVars = { status: String(s.errorStatus || 0) };
            description.messageDanger = true;
            return description;
        }

        // phase === 'idle': описание по умолчанию уже заполнено.
        return description;
    }

    // Применяет describeUpdate() к конкретному диалогу: блок «Обновления»
    // в «О программе» и окно при входе получают одинаковые подписи, кнопку,
    // прогресс и ошибку во всех фазах. Необязательный options.hideStatusPhases —
    // список фаз, в которых строка статуса скрывается (в окне при входе статус
    // фазы «available» дублирует заголовок).
    function paintUpdateDescription(dialog, s, ids, options) {
        const d = describeUpdate(s);
        const button = dialog.querySelector('#' + ids.button);
        const label = dialog.querySelector('#' + ids.label);
        const status = dialog.querySelector('#' + ids.status);
        const message = dialog.querySelector('#' + ids.message);
        const progress = dialog.querySelector('#' + ids.container);

        if (label) label.textContent = msg(d.labelKey);
        if (button) {
            button.disabled = d.buttonDisabled;
            // Во время загрузки/установки кнопка не висит рядом с прогрессом.
            button.hidden = !!d.buttonHidden;
        }
        if (status) {
            const hidePhases = options && Array.isArray(options.hideStatusPhases)
                ? options.hideStatusPhases
                : [];
            status.hidden = hidePhases.indexOf(s.phase) !== -1 || !d.statusKey;
            status.textContent = d.statusKey ? msg(d.statusKey, d.statusVars) : '';
            status.title = d.statusTitle || '';
        }
        if (message) {
            message.hidden = !d.messageKey;
            message.textContent = d.messageKey ? msg(d.messageKey, d.messageVars) : '';
            message.classList.toggle('is-danger', !!d.messageDanger);
        }
        if (progress) {
            progress.hidden = !d.progressVisible;
            if (d.progressVisible) paintProgressBlock(dialog, ids);
        }
    }

    function renderAboutUpdates() {
        const dialog = document.getElementById('about-dialog');
        if (!dialog) return;

        // Версия остаётся в «О программе»; состояние обновлений описывает
        // единый describeUpdate(), общий с окном при входе.
        const version = dialog.querySelector('#about-version');
        if (version) version.textContent = appVersion() || '0.0.0';

        paintUpdateDescription(dialog, updateState, ABOUT_UPDATE_IDS);
    }

    // ==================== Заметки релиза ====================

    // GitHub отдаёт body_html уже очищенным, но проверяем ещё раз на клиенте:
    // оставляем только безопасную разметку и ссылки http/https.
    const ALLOWED_RELEASE_TAGS = new Set([
        'P', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
        'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'DEL', 'S',
        'CODE', 'PRE', 'BLOCKQUOTE', 'A', 'SPAN', 'DIV',
        'DETAILS', 'SUMMARY',
        'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD'
    ]);
    const DROPPED_RELEASE_TAGS = new Set([
        'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT',
        'BUTTON', 'TEXTAREA', 'SELECT', 'LINK', 'META', 'SVG', 'MATH',
        'TEMPLATE', 'NOSCRIPT'
    ]);

    function hardenReleaseLinks(container) {
        container.querySelectorAll('a').forEach((link) => {
            const href = String(link.getAttribute('href') || '').trim();
            let safe = false;
            try {
                const parsed = new URL(href, window.location.href);
                safe = parsed.protocol === 'http:' || parsed.protocol === 'https:';
            } catch (error) { safe = false; }
            if (safe) link.setAttribute('href', href);
            else link.removeAttribute('href');
            link.setAttribute('target', '_blank');
            link.setAttribute('rel', 'noopener noreferrer');
        });
    }

    function sanitizeReleaseHtml(html) {
        const template = document.createElement('template');
        template.innerHTML = String(html == null ? '' : html);
        const clean = (node) => {
            const children = Array.from(node.childNodes);
            for (const child of children) {
                if (child.nodeType === 3) continue; // текст
                if (child.nodeType !== 1) { child.remove(); continue; }
                const tag = child.tagName.toUpperCase();
                if (DROPPED_RELEASE_TAGS.has(tag)) { child.remove(); continue; }
                clean(child);
                if (!ALLOWED_RELEASE_TAGS.has(tag)) {
                    const parent = child.parentNode;
                    if (!parent) continue;
                    while (child.firstChild) parent.insertBefore(child.firstChild, child);
                    parent.removeChild(child);
                    continue;
                }
                for (const attr of Array.from(child.attributes)) {
                    const name = attr.name.toLowerCase();
                    if (tag === 'A' && name === 'href') {
                        const href = String(attr.value || '').trim();
                        let safe = false;
                        try {
                            const parsed = new URL(href, window.location.href);
                            safe = parsed.protocol === 'http:' || parsed.protocol === 'https:';
                        } catch (error) { safe = false; }
                        if (safe) child.setAttribute('href', href);
                        else child.removeAttribute('href');
                        continue;
                    }
                    child.removeAttribute(attr.name);
                }
                if (tag === 'A') {
                    child.setAttribute('target', '_blank');
                    child.setAttribute('rel', 'noopener noreferrer');
                }
            }
        };
        clean(template.content);
        return template.content;
    }

    // Вставка описания релиза: где поддерживается Sanitizer API, чистим и
    // вставляем одним шагом setHTML(); в остальных браузерах — ручной обход
    // DOM с тем же списком тегов. В обоих случаях ссылки получают target/rel.
    function setReleaseContent(container, html) {
        const source = String(html == null ? '' : html);
        if (typeof container.setHTML === 'function') {
            try {
                container.setHTML(source, {
                    sanitizer: {
                        elements: Array.from(ALLOWED_RELEASE_TAGS).map((tag) => tag.toLowerCase()),
                        attributes: ['href']
                    }
                });
                container.querySelectorAll('[href]').forEach((node) => {
                    if (node.tagName.toUpperCase() !== 'A') node.removeAttribute('href');
                });
                hardenReleaseLinks(container);
                return;
            } catch (error) { /* нет Sanitizer API — ручной путь ниже */ }
        }
        container.replaceChildren(sanitizeReleaseHtml(source));
    }

    function releasePlainText(body) {
        return String(body == null ? '' : body).replace(/<!--[\s\S]*?-->/g, '').trim();
    }

    function renderEntryNotes(dialog) {
        const notes = dialog.querySelector('#update-notes');
        if (!notes) return;
        const s = updateState;
        const key = [s.latestVersion, s.releaseUrl, s.releaseBodyHtml, s.releaseBody].join('|');
        if (entryNotesKey === key) return;
        entryNotesKey = key;

        if (s.releaseBodyHtml) {
            setReleaseContent(notes, s.releaseBodyHtml);
            return;
        }
        const text = releasePlainText(s.releaseBody);
        if (text) {
            const pre = document.createElement('pre');
            pre.className = 'update-notes-plain';
            pre.textContent = text;
            notes.replaceChildren(pre);
            return;
        }
        const empty = document.createElement('p');
        empty.className = 'update-notes-empty';
        empty.textContent = msg('Описание изменений не указано.');
        notes.replaceChildren(empty);
    }

    // ==================== Окно новой версии при входе ====================

    function entryMarkup() {
        return (
            '<div class="about-inner update-inner">' +
                '<div class="update-content">' +
                    '<header class="update-head">' +
                        '<div class="update-head-copy">' +
                            '<p class="about-kicker">Обновление Mirvella</p>' +
                            '<h1 class="update-title" id="update-title"></h1>' +
                            '<p class="update-current" id="update-current"></p>' +
                            '<p class="update-release-name" id="update-release-name" hidden></p>' +
                            '<p class="about-updates-status" id="update-status" hidden></p>' +
                        '</div>' +
                        '<button type="button" class="about-close-button update-close" data-update-close aria-label="Закрыть">Закрыть</button>' +
                    '</header>' +
                    '<section class="update-notes-wrap" aria-labelledby="update-notes-title">' +
                        '<h2 class="update-notes-title" id="update-notes-title">Что нового</h2>' +
                        '<div class="update-notes" id="update-notes" data-i18n-skip></div>' +
                    '</section>' +
                    '<p class="about-updates-missing update-message" id="update-message" role="alert" hidden></p>' +
                    '<div class="update-actions">' +
                        '<button type="button" class="about-updates-button" id="update-install">' +
                            '<span id="update-install-label">Скачать и установить</span>' +
                            icon('arrow', 'about-button-icon') +
                        '</button>' +
                        '<button type="button" class="about-updates-link" id="update-later">Позже</button>' +
                        '<button type="button" class="about-updates-link" id="update-github">Открыть на GitHub</button>' +
                    '</div>' +
                    '<div class="update-progress" id="update-progress" hidden>' +
                        '<div class="about-progress-track" id="update-progress-track" role="progressbar" aria-label="Загрузка установщика" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
                            '<span class="about-progress-fill" id="update-progress-fill"></span>' +
                        '</div>' +
                        '<div class="about-progress-row">' +
                            '<span class="about-progress-text" id="update-progress-text"></span>' +
                            '<button type="button" class="about-progress-cancel" id="update-progress-cancel">Отмена</button>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>'
        );
    }

    function renderEntryDialog() {
        const dialog = document.getElementById('update-dialog');
        if (!dialog) return;
        const s = updateState;

        const title = dialog.querySelector('#update-title');
        if (title) {
            title.textContent = msg('Доступна новая версия {version}.', {
                version: s.latestVersion || ''
            });
        }
        const current = dialog.querySelector('#update-current');
        if (current) {
            current.textContent = msg('Установлена версия {current}.', {
                current: s.currentVersion || appVersion() || '0.0.0'
            });
        }
        const releaseName = dialog.querySelector('#update-release-name');
        if (releaseName) {
            releaseName.textContent = s.releaseName || '';
            // Если имя релиза — просто «Mirvella <версия>», оно дублирует
            // заголовок; иначе («Mirvella 2.1 «Тёплый холст»») показываем.
            const name = String(s.releaseName || '').trim().toLowerCase();
            const plain = ('mirvella ' + (s.latestVersion || '')).trim().toLowerCase();
            releaseName.hidden = !s.releaseName || name === plain;
        }
        renderEntryNotes(dialog);

        // Подписи, кнопка, статус, прогресс и ошибка — из того же
        // describeUpdate(), что и блок «Обновления» в «О программе».
        // Статус фазы «available» скрыт: версия уже есть в заголовке.
        paintUpdateDescription(dialog, s, ENTRY_UPDATE_IDS, { hideStatusPhases: ['available'] });
    }

    function buildEntryDialog() {
        const existing = document.getElementById('update-dialog');
        if (existing) return existing;

        const dialog = document.createElement('dialog');
        dialog.id = 'update-dialog';
        dialog.className = 'about-dialog update-dialog';
        dialog.setAttribute('aria-labelledby', 'update-title');
        dialog.setAttribute('closedby', 'any');
        dialog.innerHTML = entryMarkup();
        document.body.appendChild(dialog);

        dialog.querySelectorAll('[data-update-close]').forEach((button) => {
            button.addEventListener('click', () => closeEntryDialog());
        });
        const later = dialog.querySelector('#update-later');
        if (later) later.addEventListener('click', () => closeEntryDialog());
        const github = dialog.querySelector('#update-github');
        if (github) github.addEventListener('click', openReleasePage);
        const install = dialog.querySelector('#update-install');
        if (install) install.addEventListener('click', onEntryInstallClick);
        const cancel = dialog.querySelector('#update-progress-cancel');
        if (cancel) cancel.addEventListener('click', cancelDownload);

        const notes = dialog.querySelector('#update-notes');
        if (notes) {
            notes.addEventListener('click', (event) => {
                const link = event.target.closest('a[href]');
                if (!link) return;
                event.preventDefault();
                openExternalUrl(link.getAttribute('href'));
            });
        }

        // Клик по затемнённому фону закрывает диалог (запасной путь для
        // браузеров без closedby="any" на <dialog>).
        if (!('closedBy' in HTMLDialogElement.prototype)) {
            dialog.addEventListener('click', (event) => {
                if (event.target !== dialog) return;
                const rect = dialog.getBoundingClientRect();
                const inside = event.clientX >= rect.left && event.clientX <= rect.right
                    && event.clientY >= rect.top && event.clientY <= rect.bottom;
                if (!inside) dialog.close();
            });
        }
        dialog.addEventListener('close', () => { entryState.active = false; });

        return dialog;
    }

    function openEntryDialog() {
        const dialog = buildEntryDialog();
        entryNotesKey = '';
        renderEntryDialog();
        // Только что созданные узлы переводим сразу, не дожидаясь наблюдателя.
        if (window.WBI18N && typeof window.WBI18N.apply === 'function') window.WBI18N.apply();
        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        entryState.active = true;
        const later = dialog.querySelector('#update-later');
        if (later) later.focus({ preventScroll: true });
    }

    function closeEntryDialog() {
        const dialog = document.getElementById('update-dialog');
        if (!dialog) return;
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
        entryState.active = false;
    }

    async function checkOnEntry() {
        if (entryState.started) return;
        entryState.started = true;
        if (backendKind() === 'none') return;

        try {
            if (window.sessionStorage && sessionStorage.getItem(ENTRY_SESSION_KEY) === '1') return;
        } catch (error) { /* приватный режим */ }

        let result = null;
        try {
            result = await performCheck();
        } catch (error) {
            result = null;
        }
        try {
            if (window.sessionStorage) sessionStorage.setItem(ENTRY_SESSION_KEY, '1');
        } catch (error) { /* приватный режим */ }

        if (!result || !result.ok || !result.available) return;

        checkSeq++;
        if (!applyCheckResult(result)) return;

        let autoUpdate = false;
        try { autoUpdate = (await getAutoUpdateSetting()) === true; } catch (error) { autoUpdate = false; }

        const seenId = String(updateState.latestVersion || '') + '#'
            + String(Number(updateState.latestBuild) || 0);
        let seen = '';
        try {
            if (window.localStorage) seen = localStorage.getItem(SEEN_VERSION_KEY) || '';
        } catch (error) { seen = ''; }
        if (!autoUpdate && seen === seenId) return;

        try {
            if (window.localStorage) localStorage.setItem(SEEN_VERSION_KEY, seenId);
        } catch (error) { /* не критично */ }

        entryState.autoUpdate = autoUpdate === true;
        renderAll();
        openEntryDialog();

        if (entryState.autoUpdate) {
            const s = updateState;
            const kind = backendKind();
            const canInstall = s.asset && (kind === 'desktop' || s.installed);
            if (canInstall) startDownload(true);
        }
    }

    // ==================== Разметка «О программе» и диалог ====================

    function featureMarkup(feature, index) {
        return (
            '<li class="about-fact">' +
                '<span class="about-fact-index" aria-hidden="true">' + String(index + 1).padStart(2, '0') + '</span>' +
                '<div class="about-fact-copy">' +
                    '<strong>' + feature.title + '</strong>' +
                    '<span>' + feature.text + '</span>' +
                '</div>' +
            '</li>'
        );
    }

    function markup() {
        return (
            '<div class="about-inner">' +
                '<header class="about-head">' +
                    '<svg class="about-mark" viewBox="0 0 500 314" aria-hidden="true" focusable="false">' +
                        '<path fill="currentColor" d="M83 0 L0 314 H18 L65 284 L122 66 L249 232 L378 66 L441 314 H500 L417 0 H353 L278 103 V140 L251 171 L222 140 V103 L147 0 Z"></path>' +
                    '</svg>' +
                    '<div class="about-identity">' +
                        '<h1 class="about-title" id="about-title">Mirvella</h1>' +
                        '<p class="about-tagline">Тетрадь, холст и доска в одном окне. Всё хранится на вашем компьютере.</p>' +
                    '</div>' +
                    '<div class="about-version-block">' +
                        '<span class="about-version-label">Версия</span>' +
                        '<code class="about-version" id="about-version">0.0.0</code>' +
                    '</div>' +
                '</header>' +

                '<div class="about-intro">' +
                    '<p class="about-lead">Локальная доска для уроков, лекций и заметок. Письмо, формулы, графики, медиа и печать в одном окне.</p>' +
                    '<button type="button" class="about-guide-button" data-about-help>' +
                        icon('guide', 'about-button-icon') +
                        '<span>Открыть руководство</span><kbd>F1</kbd>' +
                    '</button>' +
                '</div>' +

                '<div class="about-body">' +
                '<section class="about-why" aria-labelledby="about-why-title">' +
                    '<h2 id="about-why-title">Что внутри</h2>' +
                    '<ul class="about-facts">' + FEATURES.map(featureMarkup).join('') + '</ul>' +
                '</section>' +

                '<aside class="about-aside">' +
                '<section class="about-updates" aria-labelledby="about-updates-title">' +
                    '<h2 id="about-updates-title">Обновления</h2>' +
                    '<p class="about-updates-copy">Mirvella сама проверит GitHub, скачает новый установщик и обновится поверх старой версии. Доски и настройки сохранятся.</p>' +
                    '<label class="about-auto-update" for="about-auto-update">' +
                        '<span class="about-auto-update-copy">' +
                            '<strong>Автообновление при входе</strong>' +
                            '<span>При запуске сразу скачивать, устанавливать новую версию и перезапускать Mirvella.</span>' +
                        '</span>' +
                        '<input type="checkbox" id="about-auto-update" class="about-auto-update-input" role="switch" switch>' +
                        '<span class="about-switch" aria-hidden="true"><span class="about-switch-thumb"></span></span>' +
                    '</label>' +
                    '<p class="about-updates-status" id="about-updates-status" role="status" hidden></p>' +
                    '<div class="about-updates-progress" id="about-updates-progress" hidden>' +
                        '<div class="about-progress-track" id="about-progress-track" role="progressbar" aria-label="Загрузка установщика" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
                            '<span class="about-progress-fill" id="about-progress-fill"></span>' +
                        '</div>' +
                        '<div class="about-progress-row">' +
                            '<span class="about-progress-text" id="about-progress-text"></span>' +
                            '<button type="button" class="about-progress-cancel" id="about-progress-cancel">Отмена</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="about-updates-actions">' +
                        '<button type="button" class="about-updates-button" id="about-updates-button">' +
                            '<span id="about-updates-button-label">Проверить обновления</span>' +
                            icon('arrow', 'about-button-icon') +
                        '</button>' +
                        '<button type="button" class="about-updates-link" id="about-updates-page">Открыть страницу релизов</button>' +
                    '</div>' +
                    '<p class="about-updates-missing" id="about-updates-message" role="alert" hidden></p>' +
                    '<details class="about-warning">' +
                        '<summary>' + icon('warning') + '<span>Предупреждение SmartScreen</span></summary>' +
                        '<p>Если Windows показывает оранжевое предупреждение, нажмите «Подробнее» → «Выполнить в любом случае». Перед запуском установщика проверьте в свойствах файла: галочка «Блокировать» снята (правый клик по файлу → Свойства → Разблокировать).</p>' +
                    '</details>' +
                '</section>' +

                '<section class="about-project" aria-labelledby="about-project-title">' +
                    '<h2 id="about-project-title">Проект</h2>' +
                    '<button type="button" class="about-project-link" id="about-repo-page">' +
                        icon('arrow', 'about-button-icon') +
                        '<span>Исходный код на GitHub</span>' +
                    '</button>' +
                    '<p class="about-colophon">Apache 2.0 · Windows 10/11<br>Українська · English · Русский</p>' +
                '</section>' +
                '</aside>' +
                '</div>' +

                '<footer class="about-footer">' +
                    '<span class="about-made">Apache 2.0 · <span>Сделано для учителей</span></span>' +
                    '<button type="button" class="about-close-button" data-about-close>Закрыть</button>' +
                '</footer>' +
            '</div>'
        );
    }

    function build() {
        const existing = document.getElementById('about-dialog');
        if (existing) return existing;

        const dialog = document.createElement('dialog');
        dialog.id = 'about-dialog';
        dialog.className = 'about-dialog';
        dialog.setAttribute('aria-labelledby', 'about-title');
        dialog.setAttribute('closedby', 'any');
        dialog.innerHTML = markup();
        document.body.appendChild(dialog);

        dialog.querySelectorAll('[data-about-close]').forEach((button) => {
            button.addEventListener('click', () => dialog.close());
        });

        const updatesButton = dialog.querySelector('#about-updates-button');
        if (updatesButton) updatesButton.addEventListener('click', onUpdatesButtonClick);

        const pageButton = dialog.querySelector('#about-updates-page');
        if (pageButton) pageButton.addEventListener('click', openReleasePage);

        const repoButton = dialog.querySelector('#about-repo-page');
        if (repoButton) repoButton.addEventListener('click', openRepoPage);

        const cancelButton = dialog.querySelector('#about-progress-cancel');
        if (cancelButton) cancelButton.addEventListener('click', cancelDownload);

        const autoToggle = dialog.querySelector('#about-auto-update');
        if (autoToggle) {
            autoToggle.addEventListener('change', () => {
                autoUpdateLoaded = true;
                setAutoUpdateSetting(autoToggle.checked);
            });
        }

        const guideButton = dialog.querySelector('[data-about-help]');
        if (guideButton) {
            guideButton.addEventListener('click', () => {
                dialog.close();
                // Руководство грузится отложенно: WBEnsureHelp (chrome.js)
                // скачивает скрипты и открывает диалог после их загрузки.
                if (window.WBEnsureHelp) {
                    window.WBEnsureHelp()
                        .then(() => {
                            if (window.WBHelp && typeof window.WBHelp.open === 'function') window.WBHelp.open();
                        })
                        .catch((error) => console.error('[About]', error));
                }
            });
        }

        // Клик по затемнённому фону закрывает диалог, клик по содержимому — нет.
        // closedby="any" делает это сам; обработчик — запасной путь для
        // браузеров, где атрибут ещё не поддерживается.
        if (!('closedBy' in HTMLDialogElement.prototype)) {
            dialog.addEventListener('click', (event) => {
                if (event.target !== dialog) return;
                const rect = dialog.getBoundingClientRect();
                const inside = event.clientX >= rect.left && event.clientX <= rect.right
                    && event.clientY >= rect.top && event.clientY <= rect.bottom;
                if (!inside) dialog.close();
            });
        }

        return dialog;
    }

    function renderAll() {
        renderAboutUpdates();
        renderEntryDialog();
    }

    function open() {
        const dialog = build();
        loadAutoUpdateToggle();
        if (backendKind() === 'none') {
            updateState.phase = 'unavailable';
        } else if (updateState.phase === 'idle') {
            // Первая проверка — автоматически при открытии. Повторные открытия
            // сохраняют фазу: пользователь жмёт «Проверить снова» сам.
            startCheck();
        }
        renderAll();
        // Только что созданные узлы переводим сразу, не дожидаясь наблюдателя.
        if (window.WBI18N && typeof window.WBI18N.apply === 'function') window.WBI18N.apply();
        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        const closeButton = dialog.querySelector('[data-about-close]');
        if (closeButton) closeButton.focus({ preventScroll: true });
    }

    function close() {
        const dialog = document.getElementById('about-dialog');
        if (!dialog) return;
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
    }

    window.WBAbout = { open, close, checkOnEntry };

    // Смена языка: статику переводит i18n.js, а динамические строки диалогов
    // (версии, проценты, ошибки) перерисовываем через t().
    window.addEventListener('wb:languagechange', () => {
        entryNotesKey = '';
        const aboutDialog = document.getElementById('about-dialog');
        if (aboutDialog && aboutDialog.open) renderAboutUpdates();
        const entryDialog = document.getElementById('update-dialog');
        if (entryDialog && entryDialog.open) renderEntryDialog();
    });
})();
