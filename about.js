/* about.js — общий диалог «О программе» для рабочего стола и холста.
 *
 * Раньше у менеджера был свой диалог (manager.js + manager.html), а на холсте
 * chrome.js показывал запасной — с одним названием и версией. Теперь диалог
 * один на обе страницы: витрина возможностей доски, крупная версия и блок
 * «Обновления» с автоматической проверкой.
 *
 * Автообновление (Этап 6): при открытии диалога renderer просит главный
 * процесс (KallistoHost.updates) проверить последний релиз GitHub, сравнить
 * с текущей версией, скачать Kallisto-Setup-<version>.exe с прогрессом и
 * запустить инсталлятор. Вся сетевая логика — в electron/updates.js и
 * electron/main.js; здесь только состояние и разметка.
 *
 * Запасные пути: кнопка «Открыть страницу релизов» (electron/release.js →
 * KallistoHost.releasesUrl) и ссылка UPDATES_URL, если задана. В браузерном
 * режиме (без KallistoHost) автообновление недоступно — блок сообщает об этом
 * и предлагает страницу релизов.
 *
 * Тексты записаны по-русски: i18n.js переводит их автоматически (uk/en/ru),
 * поэтому t() нужен только для динамических строк (версии, проценты, ошибки).
 */
(function () {
    'use strict';

    const FEATURES = [
        {
            icon: 'pen',
            title: 'Живое письмо',
            text: 'Плавные штрихи мышью, стилусом и пальцем: перо, маркер, ластик и лазерный указатель.'
        },
        {
            icon: 'pages',
            title: 'Страницы и форматы',
            text: 'Бесконечное полотно или документ A5/A4/A3. Страницы листаются как в тетради.'
        },
        {
            icon: 'pdf',
            title: 'Картинки',
            text: 'Добавляйте PNG, JPG и другие изображения, вставляйте их из буфера и пишите поверх.'
        },
        {
            icon: 'video',
            title: 'Видео и ссылки',
            text: 'Встраивайте ролики YouTube — они играют прямо на доске.'
        },
        {
            icon: 'formula',
            title: 'Формулы и графики',
            text: 'LaTeX-формулы, единичная окружность и графики функций в один клик.'
        },
        {
            icon: 'presentation',
            title: 'Экспорт в PDF',
            text: 'Сохраняйте доску, выделение или страницы в PDF и PNG, печатайте на принтере.'
        }
    ];

    const ICONS = {
        pen: '<path d="m14 4 6 6-9 9-6 1 1-6Z"/><path d="m12 6 6 6"/>',
        pages: '<path d="M8 3h8l4 4v14H8z"/><path d="M16 3v4h4"/><path d="M4 7v14h3"/>',
        pdf: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9 13h6"/><path d="M9 17h4"/>',
        video: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="m10 9 5 3-5 3z"/>',
        formula: '<path d="M18 5H7l6 7-6 7h11"/>',
        presentation: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4"/><path d="M8 20h8"/>',
        free: '<path d="M6.5 12c0-2 1.6-3.5 3.5-3.5 3 0 4 7 7 7 1.9 0 3.5-1.5 3.5-3.5S18.9 8.5 17 8.5c-3 0-4 7-7 7C8.1 15.5 6.5 14 6.5 12Z"/>',
        warning: '<path d="M12 4 3 20h18Z"/><path d="M12 10v4"/><path d="M12 17v.01"/>',
        arrow: '<path d="M7 17 17 7"/><path d="M9 7h8v8"/>',
        guide: '<path d="M4 6a3 3 0 0 1 3-3h12v15H7a3 3 0 0 0-3 3z"/><path d="M4 18a3 3 0 0 1 3-3h12"/><path d="M8 7h7M8 10h5"/>'
    };

    function icon(name, className) {
        return '<svg class="' + (className || 'about-icon') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
            (ICONS[name] || '') + '</svg>';
    }

    function host() {
        return window.KallistoHost;
    }

    function appVersion() {
        const api = host();
        return (api && api.version) || '';
    }

    // ==================== Рукописный шрифт витрины ====================

    // Семейство «Propysy» содержит запасной источник Marck Script (см. app.css
    // и manager.css): на ПК, где Propysy не установлен, витрина рисуется
    // глифами Marck Script, но вёрстка заголовка и монограммы настроена под
    // метрики Propysy — надпись получается мелкой, а знак съезжает в плашке.
    // Чтобы диалог оставался красивым в обоих сценариях, сравниваем ширину
    // одной и той же надписи в семействах «Propysy» и «Marck Script»: равные
    // ширины означают, что Propysy отработал как запасной шрифт. Результат —
    // класс brand-font-fallback на <html>; базовая вёрстка настроена под
    // Propysy, а html.brand-font-fallback перестраивает элементы под
    // запасной шрифт (см. chrome.css).
    let brandFontMeasured = false;

    function textWidth(family, text) {
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = '72px ' + family;
        return ctx.measureText(text).width;
    }

    function applyBrandFontClass() {
        let fallback = true;
        try {
            const text = 'Kallisto Kk 0123';
            const propysy = textWidth('Propysy', text);
            const marck = textWidth('"Marck Script"', text);
            // Разные ширины — значит, «Propysy» нарисован настоящим шрифтом,
            // а не подменён запасным Marck Script из того же семейства.
            fallback = Math.abs(propysy - marck) <= 0.5;
        } catch (error) {
            // Без canvas остаемся у базовой вёрстки — как до этой проверки.
        }
        document.documentElement.classList.toggle('brand-font-fallback', fallback);
    }

    function refreshBrandFontClass() {
        if (brandFontMeasured) return;
        brandFontMeasured = true;
        // Замер только после загрузки обоих семейств: до загрузки canvas
        // вернул бы ширины системного шрифта и класс встал бы неверно.
        const ready = (document.fonts && typeof document.fonts.load === 'function')
            ? Promise.all([
                document.fonts.load('72px Propysy'),
                document.fonts.load('72px "Marck Script"')
            ])
            : Promise.resolve();
        ready.then(applyBrandFontClass, applyBrandFontClass);
    }

    // ==================== Автообновление (Этап 6) ====================

    // Страница релизов на всякий случай: если хост не отдал releasesUrl.
    const FALLBACK_RELEASES_URL = 'https://github.com/DamaskkCode/kallisto/releases';

    // Сообщения об ошибках main-процесса (коды из electron/main.js).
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
        unknown: 'Не удалось выполнить действие. Попробуйте ещё раз.'
    };

    // Состояние блока обновлений. Живёт дольше диалога: загрузка продолжается,
    // даже если пользователь закрыл «О программе», а повторное открытие
    // возвращает его к текущей фазе.
    const updateState = {
        phase: 'idle',          // idle | unavailable | checking | up-to-date |
                                // available | error | downloading | downloaded | installing
        currentVersion: '',
        latestVersion: '',
        releaseName: '',
        releaseUrl: '',
        asset: null,            // { name, url, size }
        errorCode: '',
        errorStatus: 0,
        received: 0,
        total: 0,
        installedPath: ''
    };

    let checkSeq = 0;               // защита от устаревших ответов проверки
    let progressUnsubscribe = null; // отписка от updates:progress

    function msg(key, vars) {
        if (window.WBI18N && typeof window.WBI18N.t === 'function') return window.WBI18N.t(key, vars);
        return key;
    }

    function errorMessage(code, status) {
        const key = ERROR_KEYS[code] || ERROR_KEYS.unknown;
        return msg(key, status ? { status: String(status) } : undefined);
    }

    // KallistoHost.updates есть только в desktop-режиме (sandbox-preload).
    function updateApi() {
        const api = host();
        if (!api || !api.isDesktop || !api.updates) return null;
        if (typeof api.updates.check !== 'function') return null;
        return api.updates;
    }

    function releasesPageUrl() {
        const api = host();
        const url = api && api.releasesUrl;
        if (typeof url === 'string' && url.trim()) return url.trim();
        return FALLBACK_RELEASES_URL;
    }

    function formatBytes(bytes) {
        let n = Number(bytes);
        if (!isFinite(n) || n < 0) n = 0;
        const units = ['unit.b', 'unit.kb', 'unit.mb', 'unit.gb', 'unit.tb'];
        let i = 0;
        while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
        const value = i === 0 ? String(Math.round(n)) : (Math.round(n * 10) / 10).toFixed(1);
        return value + ' ' + msg(units[i]);
    }

    function startCheck() {
        const api = updateApi();
        if (!api) return;
        const seq = ++checkSeq;
        updateState.phase = 'checking';
        updateState.errorCode = '';
        renderUpdates();
        api.check().then((result) => {
            if (seq !== checkSeq) return; // пришёл более старый ответ
            const s = updateState;
            s.currentVersion = (result && result.currentVersion) || appVersion();
            if (result && result.ok) {
                s.latestVersion = result.latestVersion || '';
                s.releaseName = result.releaseName || '';
                s.releaseUrl = result.releaseUrl || '';
                s.asset = result.asset || null;
                if (result.available) s.phase = 'available';
                else s.phase = 'up-to-date';
            } else {
                s.errorCode = (result && result.code) || 'unknown';
                s.errorStatus = (result && result.status) || 0;
                s.phase = 'error';
            }
            renderUpdates();
        }).catch(() => {
            if (seq !== checkSeq) return;
            updateState.errorCode = 'unknown';
            updateState.phase = 'error';
            renderUpdates();
        });
    }

    function ensureProgressSubscription() {
        const api = updateApi();
        if (!api || progressUnsubscribe || typeof api.onProgress !== 'function') return;
        progressUnsubscribe = api.onProgress((payload) => {
            if (typeof payload.received === 'number') updateState.received = payload.received;
            if (typeof payload.total === 'number') updateState.total = payload.total;
            paintProgress();
        });
    }

    // autoInstall — один клик: после скачивания установка и перезапуск
    // запускаются сразу, без второго нажатия.
    function startDownload(autoInstall) {
        const api = updateApi();
        const s = updateState;
        if (!api || !s.asset || typeof api.download !== 'function') return;
        s.phase = 'downloading';
        s.received = 0;
        s.total = s.asset.size || 0;
        s.errorCode = '';
        renderUpdates();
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
            renderUpdates();
        }).catch(() => {
            s.errorCode = 'unknown';
            s.phase = 'available';
            renderUpdates();
        });
    }

    function startInstall() {
        const api = updateApi();
        const s = updateState;
        if (!api || !s.installedPath || typeof api.install !== 'function') return;
        s.phase = 'installing';
        renderUpdates();
        api.install(s.installedPath).then((result) => {
            if (result && result.ok) return; // main запустит инсталлятор и закроет окно
            s.errorCode = (result && result.code) || 'unknown';
            s.errorStatus = (result && result.status) || 0;
            // Файл пропал — возвращаемся к скачиванию; иначе к установке.
            s.phase = s.errorCode === 'missing' ? 'available' : 'downloaded';
            renderUpdates();
        }).catch(() => {
            s.errorCode = 'spawn';
            s.phase = 'downloaded';
            renderUpdates();
        });
    }

    function onUpdatesButtonClick() {
        const s = updateState;
        if (s.phase === 'idle' || s.phase === 'error') startCheck();
        else if (s.phase === 'available') {
            // Один клик: скачать установщик → установить → программа
            // перезапустится сама. Отдельного шага «установить» больше нет.
            startDownload(true);
        } else if (s.phase === 'downloaded') startInstall(); // повтор после сбоя установки
        // checking/downloading/installing — кнопка неактивна.
    }

    function openReleasePage() {
        const url = releasesPageUrl();
        const api = host();
        if (api && typeof api.openExternal === 'function') {
            api.openExternal(url);
            return;
        }
        try { window.open(url, '_blank', 'noopener'); } catch (error) { /* браузер может запретить */ }
    }

    function paintProgress() {
        const dialog = document.getElementById('about-dialog');
        if (!dialog) return;
        const s = updateState;
        const fill = dialog.querySelector('#about-progress-fill');
        const track = dialog.querySelector('#about-progress-track');
        const text = dialog.querySelector('#about-progress-text');
        const total = s.total || 0;
        const received = total > 0 ? Math.min(s.received, total) : Math.max(0, s.received);
        const percent = total > 0 ? Math.min(100, Math.floor(received / total * 100)) : 0;
        if (fill) fill.style.width = percent + '%';
        if (track) track.setAttribute('aria-valuenow', String(percent));
        if (text) {
            let line = msg('Загрузка установщика') + ' — ' + percent + '%';
            if (total > 0) line += ' (' + formatBytes(received) + ' / ' + formatBytes(total) + ')';
            else if (received > 0) line += ' (' + formatBytes(received) + ')';
            text.textContent = line;
        }
    }

    function renderUpdates() {
        const dialog = document.getElementById('about-dialog');
        if (!dialog) return;
        const s = updateState;
        const button = dialog.querySelector('#about-updates-button');
        const label = dialog.querySelector('#about-updates-button-label');
        const status = dialog.querySelector('#about-updates-status');
        const message = dialog.querySelector('#about-updates-message');
        const progress = dialog.querySelector('#about-updates-progress');

        const version = dialog.querySelector('#about-version');
        if (version) version.textContent = appVersion() || '0.0.0';

        // Сброс: все служебные строки скрыты, кнопка активна.
        if (status) { status.hidden = true; status.textContent = ''; status.title = ''; }
        if (message) { message.hidden = true; message.textContent = ''; }
        if (progress) progress.hidden = true;
        if (button) button.disabled = false;
        if (label) label.textContent = msg('Проверить обновления');

        if (s.phase === 'unavailable') {
            // Браузерный режим: нет хоста — нет и автообновления.
            if (button) button.disabled = true;
            if (message) {
                message.hidden = false;
                message.textContent = msg('Обновления доступны в настольной версии Kallisto.');
            }
            return;
        }

        if (s.phase === 'checking') {
            if (button) button.disabled = true;
            if (status) { status.hidden = false; status.textContent = msg('Проверка обновлений…'); }
            return;
        }

        if (s.phase === 'up-to-date') {
            if (label) label.textContent = msg('Проверить снова');
            if (status) {
                status.hidden = false;
                status.textContent = msg('У вас установлена последняя версия {version}.', {
                    version: s.currentVersion || appVersion() || '0.0.0'
                });
            }
            return;
        }

        if (s.phase === 'available') {
            if (label) label.textContent = msg('Скачать и установить');
            if (status) {
                status.hidden = false;
                status.textContent = msg('Доступна новая версия {version}.', { version: s.latestVersion });
            }
            if (!s.asset) {
                if (button) button.disabled = true;
                if (message) {
                    message.hidden = false;
                    message.textContent = msg('Установщика для этой версии нет. Откройте страницу релизов.');
                }
            } else if (s.errorCode) {
                if (message) {
                    message.hidden = false;
                    message.textContent = errorMessage(s.errorCode, s.errorStatus);
                }
            }
            return;
        }

        if (s.phase === 'downloading') {
            if (button) button.disabled = true;
            if (progress) { progress.hidden = false; paintProgress(); }
            return;
        }

        if (s.phase === 'downloaded') {
            if (label) label.textContent = msg('Установить и перезапустить');
            if (status) {
                status.hidden = false;
                status.textContent = msg('Установщик загружен. Нажмите «Установить и перезапустить» — программа перезапустится сама.');
                if (s.installedPath) status.title = s.installedPath;
            }
            if (s.errorCode) {
                if (message) {
                    message.hidden = false;
                    message.textContent = errorMessage(s.errorCode, s.errorStatus);
                }
            }
            return;
        }

        if (s.phase === 'installing') {
            if (button) button.disabled = true;
            if (label) label.textContent = msg('Запускаю установщик…');
            if (status) { status.hidden = false; status.textContent = msg('Запускаю установщик…'); }
            return;
        }

        if (s.phase === 'error') {
            if (label) label.textContent = msg('Проверить снова');
            if (message) {
                message.hidden = false;
                message.textContent = errorMessage(s.errorCode, s.errorStatus);
            }
            return;
        }

        // phase === 'idle': кнопка «Проверить обновления» уже настроена выше.
    }

    // ==================== Разметка и диалог ====================

    function featureMarkup(feature) {
        return (
            '<li class="about-feature">' +
                '<span class="about-feature-icon">' + icon(feature.icon) + '</span>' +
                '<span class="about-feature-copy">' +
                    '<strong>' + feature.title + '</strong>' +
                    '<span>' + feature.text + '</span>' +
                '</span>' +
            '</li>'
        );
    }

    function markup() {
        return (
            '<div class="about-inner">' +
                '<span class="about-glow about-glow--one" aria-hidden="true"></span>' +
                '<span class="about-glow about-glow--two" aria-hidden="true"></span>' +

                '<div class="about-bento">' +
                    '<header class="about-hero about-tile about-hero--wide">' +
                        '<div class="about-art-wrap" aria-hidden="true">' +
                            '<span class="about-art-halo"></span>' +
                            '<svg class="about-art" viewBox="0 0 128 104" focusable="false">' +
                                '<defs>' +
                                    '<linearGradient id="about-art-gradient" x1="8" y1="6" x2="120" y2="98" gradientUnits="userSpaceOnUse">' +
                                        '<stop offset="0" stop-color="#a5b4fc"></stop>' +
                                        '<stop offset=".48" stop-color="#38bdf8"></stop>' +
                                        '<stop offset="1" stop-color="#c084fc"></stop>' +
                                    '</linearGradient>' +
                                '</defs>' +
                                '<rect class="about-art-board" x="3" y="3" width="122" height="86" rx="14"></rect>' +
                                '<path class="about-art-stroke about-art-stroke--1" d="M20 34c8-10 14 10 22 0s14 10 22 0 14 10 22 0 10 6 18 2"></path>' +
                                '<path class="about-art-stroke about-art-stroke--2" d="M20 54h40"></path>' +
                                '<path class="about-art-stroke about-art-stroke--3" d="M20 66h26"></path>' +
                                '<circle class="about-art-dot" cx="96" cy="62" r="6"></circle>' +
                                '<path class="about-art-pen" d="M86 16l20 20-8 8-20-20z"></path>' +
                                '<path class="about-art-pen-tip" d="M78 44l-2 10 10-2"></path>' +
                            '</svg>' +
                            '<span class="about-art-stamp" aria-hidden="true">' +
                                '<span class="about-art-stamp-k">K</span>' +
                            '</span>' +
                        '</div>' +

                        '<div class="about-hero-text">' +
                            '<p class="about-kicker">Интерактивная доска</p>' +
                            '<h1 class="about-title" id="about-title">Kallisto</h1>' +
                            '<p class="about-tagline">Рисуйте, добавляйте изображения и видео, работайте с формулами и графиками — всё в одном окне, даже без интернета.</p>' +
                            '<div class="about-hero-actions">' +
                                '<p class="about-version-badge">' +
                                    '<span class="about-version-label">Версия</span>' +
                                    '<code class="about-version" id="about-version">0.0.0</code>' +
                                '</p>' +
                                '<button type="button" class="about-guide-button" data-about-help>' +
                                    icon('guide', 'about-button-icon') +
                                    '<span>Открыть руководство</span><kbd>F1</kbd>' +
                                '</button>' +
                            '</div>' +
                        '</div>' +
                    '</header>' +

                    '<ul class="about-features">' + FEATURES.map(featureMarkup).join('') + '</ul>' +

                    '<div class="about-free about-tile">' +
                        '<span class="about-free-icon">' + icon('free') + '</span>' +
                        '<span class="about-free-copy">' +
                            '<strong>Бесплатно. Без ограничений.</strong>' +
                            '<span>Все функции открыты каждому учителю: без подписок, рекламы, водяных знаков и пробных периодов.</span>' +
                        '</span>' +
                    '</div>' +

                    '<section class="about-updates about-tile" aria-labelledby="about-updates-title">' +
                        '<div class="about-updates-head">' +
                            '<h2 id="about-updates-title">Обновления</h2>' +
                            '<span class="about-pill">GitHub</span>' +
                        '</div>' +
                        '<p class="about-updates-copy">Kallisto сам проверит GitHub, скачает новый установщик и обновится поверх старой версии — доски и настройки сохранятся.</p>' +
                        '<p class="about-updates-status" id="about-updates-status" role="status" hidden></p>' +
                        '<div class="about-updates-progress" id="about-updates-progress" hidden>' +
                            '<div class="about-progress-track" id="about-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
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
                    '</section>' +

                    '<details class="about-warning about-tile">' +
                        '<summary>' + icon('warning') + '<span>Предупреждение SmartScreen</span></summary>' +
                        '<p>Если Windows показывает оранжевое предупреждение, нажмите «Подробнее» → «Выполнить в любом случае». Перед запуском установщика проверьте в свойствах файла: галочка «Блокировать» снята (правый клик по файлу → Свойства → Разблокировать).</p>' +
                    '</details>' +
                '</div>' +

                '<footer class="about-footer">' +
                    '<span class="about-made">Сделано для учителей</span>' +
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
        dialog.innerHTML = markup();
        document.body.appendChild(dialog);

        dialog.querySelectorAll('[data-about-close]').forEach((button) => {
            button.addEventListener('click', () => dialog.close());
        });

        const updatesButton = dialog.querySelector('#about-updates-button');
        if (updatesButton) updatesButton.addEventListener('click', onUpdatesButtonClick);

        const pageButton = dialog.querySelector('#about-updates-page');
        if (pageButton) pageButton.addEventListener('click', openReleasePage);

        const cancelButton = dialog.querySelector('#about-progress-cancel');
        if (cancelButton) {
            cancelButton.addEventListener('click', () => {
                const api = updateApi();
                if (api && typeof api.cancelDownload === 'function') api.cancelDownload();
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
        dialog.addEventListener('click', (event) => {
            if (event.target !== dialog) return;
            const rect = dialog.getBoundingClientRect();
            const inside = event.clientX >= rect.left && event.clientX <= rect.right
                && event.clientY >= rect.top && event.clientY <= rect.bottom;
            if (!inside) dialog.close();
        });

        return dialog;
    }

    function open() {
        const dialog = build();
        refreshBrandFontClass();
        const api = updateApi();
        if (!api) {
            updateState.phase = 'unavailable';
        } else if (updateState.phase === 'idle') {
            // Первая проверка — автоматически при открытии. Повторные открытия
            // сохраняют фазу: пользователь жмёт «Проверить снова» сам.
            startCheck();
        }
        renderUpdates();
        // Только что созданные узлы переводим сразу, не дожидаясь наблюдателя.
        if (window.WBI18N && typeof window.WBI18N.apply === 'function') window.WBI18N.apply();
        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        const close = dialog.querySelector('[data-about-close]');
        if (close) close.focus({ preventScroll: true });
    }

    function close() {
        const dialog = document.getElementById('about-dialog');
        if (!dialog) return;
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
    }

    window.WBAbout = { open, close };

    // Класс рукописного шрифта ставим сразу при загрузке страницы: к моменту
    // первого открытия диалога вёрстка витрины уже соответствует шрифту.
    refreshBrandFontClass();

    // Смена языка: статику переводит i18n.js, а динамические строки блока
    // обновлений (версии, проценты, ошибки) перерисовываем через t().
    window.addEventListener('wb:languagechange', () => {
        const dialog = document.getElementById('about-dialog');
        if (dialog && dialog.open) renderUpdates();
    });
})();
