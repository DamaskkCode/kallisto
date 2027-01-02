/* chrome.js — кастомная рамка окна (Этап 9: frameless).
 *
 * Отвечает за: выпадающее меню «⋮» (те же действия, что и нативное меню),
 * кнопки свернуть/развернуть/закрыть, название в центре (перетаскивание) и
 * закрытие меню по клику вне / Esc.
 *
 * Здесь же живёт мост сообщений главного процесса: main отправляет действия
 * меню в renderer каналом «mirvella», а страницы слушают DOM-событие
 * «mirvella-menu». Без этого моста «О программе», «Новая доска» и выход из
 * режима презентации до страниц не доходили.
 *
 * В браузерном режиме (без MirvellaHost) кнопки остаются видимыми, но действия
 * — no-op: рамку можно посмотреть и без Electron.
 */
(function () {
    'use strict';

    // Иконки: единый <svg> (stroke, viewBox 0 0 24 24).
    const ICONS = {
        file: '<path d="M7 3h7l4 4v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M14 3v4h4"/>',
        download: '<path d="M12 3v10"/><path d="m6 9 6 6 6-6"/><path d="M5 21h14"/>',
        upload: '<path d="M12 13V3"/><path d="m6 9 6-6 6 6"/><path d="M5 21h14"/>',
        refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
        folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
        exit: '<path d="M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4"/><path d="M16 17l-5-5 5-5"/><path d="M11 12h9"/>',
        zoomin: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>',
        zoomout: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/>',
        reset: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
        theme: '<path d="M21 12a9 9 0 1 1-6.2-8.5A7 7 0 0 0 21 12Z"/>',
        'file-text': '<path d="M6 3h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M9 9h6"/><path d="M9 13h6"/><path d="M9 17h4"/>',
        info: '<circle cx="11" cy="11" r="8"/><path d="M11 8v5"/><path d="M11 16v.01"/>',
        help: '<circle cx="12" cy="12" r="9"/><path d="M9.2 9.2a2.8 2.8 0 1 1 4.6 2.2c-.9.7-1.8 1.2-1.8 2.6"/><path d="M12 17.4v.01"/>',
        dots: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'
    };

    // Глифы кнопки «развернуть»: обычный квадрат и две наложенные рамки.
    const GLYPH_MAX = '<path d="M5 5h14v14H5z"/>';
    const GLYPH_RESTORE = '<path d="M8 4h12v12"/><path d="M16 20H4V8"/>';

    // Структура меню: группы → пункты. action шлётся в main → dispatchMenu.
    //
    // Колонка «Вид» убрана по требованию пользователя: зум и переключение темы
    // доступны прямо в интерфейсе (кнопки зума в углу холста и кнопка темы в
    // шапке), а в меню «⋮» остались только «Файл» и «Справка».
    //
    // Подписи — ключи словаря i18n (русский исходник → uk/en/ru).
    const MENU = [
        {
            title: 'Файл',
            items: [
                { action: 'export-archive', icon: 'download', label: 'Экспорт архива', hint: '.wbpack' },
                { action: 'import-archive', icon: 'upload', label: 'Импорт архива' },
                { action: 'check-updates', icon: 'refresh', label: 'Проверить обновления' },
                { action: 'open-data-folder', icon: 'folder', label: 'Открыть папку данных' },
                { action: 'exit', icon: 'exit', label: 'Выход' }
            ]
        },
        {
            title: 'Справка',
            items: [
                { action: 'project-folder', icon: 'folder', label: 'Папка проекта' },
                { action: 'logs', icon: 'file-text', label: 'Журнал' },
                { action: 'help', icon: 'help', label: 'Руководство', hint: 'F1' },
                { action: 'about', icon: 'info', label: 'О программе' }
            ]
        }
    ];

    // ==================== Відкладене завантаження довідки та «Програми» ====================

    // При запуску сторінки жоден із цих скриптів не потрібен одразу: керівництво
    // і діалог «Програму» відкриваються за запитом. Кожен скрипт завантажується
    // один раз; повторні виклики отримують той самий проміс (той самий патерн,
    // що й резервне завантаження MathLive в index.html).
    const loadedScripts = new Map();

    /** Завантажує скрипт один раз; після помилки наступна спроба повторить завантаження. */
    function loadScriptOnce(src) {
        if (loadedScripts.has(src)) return loadedScripts.get(src);
        const loading = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = src;
            script.addEventListener('load', () => resolve(src));
            script.addEventListener('error', () => {
                loadedScripts.delete(src);
                reject(new Error('Не вдалося завантажити скрипт: ' + src));
            });
            document.head.appendChild(script);
        });
        loadedScripts.set(src, loading);
        return loading;
    }

    /** Проміс розблоковується після DOMContentLoaded (а одразу, якщо сторінка вже готова). */
    function whenPageReady() {
        if (document.readyState !== 'loading') return Promise.resolve();
        return new Promise((resolve) => {
            document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
        });
    }

    let helpLoading = null;
    /** Керівництво: спершу контент і геометрія точок, потім help.js (він ініціалізує діалог). */
    function ensureHelp() {
        if (!helpLoading) {
            helpLoading = loadScriptOnce('help-content.js?v=20261205-help5')
                .then(() => loadScriptOnce('help-spots.js?v=20261205-help5'))
                .then(() => loadScriptOnce('help.js?v=20261205-help5'));
            // Після помилки скидаємо кеш, щоб наступна дія повторила спробу.
            helpLoading.catch(() => { helpLoading = null; });
        }
        return helpLoading;
    }

    let aboutLoading = null;
    /** «Програму»: update-core.js + about.js завантажуються незалежно від керівництва. */
    function ensureAbout() {
        if (!aboutLoading) {
            aboutLoading = whenPageReady()
                .then(() => loadScriptOnce('update-core.js?v=20261229-update1'))
                .then(() => loadScriptOnce('about.js?v=20261229-update1'));
            aboutLoading.catch(() => { aboutLoading = null; });
        }
        return aboutLoading;
    }

    // Кнопка «Відкрити керівництво» в about.js користується тим самим завантажувачем.
    window.WBEnsureHelp = ensureHelp;

    // ==================== Хост и локализация ====================

    function host() { return window.MirvellaHost; }

    /** Метод хоста, если он опубликован и есть. */
    function hostMethod(name) {
        const api = host();
        return api && typeof api[name] === 'function' ? api[name] : null;
    }

    /** Вызов метода хоста (управление окном) с защитой от ошибок. */
    function callHost(name) {
        const fn = hostMethod(name);
        if (!fn) return false;
        try { fn(); } catch (error) { console.error('[MirvellaHost]', error); }
        return true;
    }

    function translate(key) {
        if (!key) return '';
        return typeof globalThis.t === 'function' ? globalThis.t(key) : key;
    }

    /** Страница холста (index.html) — на ней нет списка досок. */
    function isBoardPage() {
        return !!document.getElementById('board-title-text');
    }

    // ==================== Меню «⋮» ====================

    // Разбираем меню в DOM (пересобираем каждый раз — удобно под язык).
    function buildMenuDOM() {
        const menu = document.getElementById('win-menu');
        if (!menu) return;
        menu.innerHTML = '';
        // Меню помечено data-i18n-skip: подписи переводит сам chrome.js, иначе
        // автопереводчик и пересборка меню мешали бы друг другу.
        menu.setAttribute('aria-label', translate('Меню'));
        MENU.forEach((group) => {
            const col = document.createElement('div');
            col.className = 'win-menu-group';
            if (group.title) {
                const title = document.createElement('div');
                title.className = 'win-menu-group-title';
                title.textContent = translate(group.title);
                col.appendChild(title);
            }

            group.items.forEach((item) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'win-menu-item';
                btn.dataset.action = item.action;
                btn.setAttribute('title', translate(item.label));

                const icon = document.createElement('svg');
                icon.className = 'win-item-icon';
                icon.setAttribute('viewBox', '0 0 24 24');
                icon.setAttribute('aria-hidden', 'true');
                icon.innerHTML = ICONS[item.icon] || '';
                btn.appendChild(icon);

                const label = document.createElement('span');
                label.className = 'win-item-label';
                label.textContent = translate(item.label);
                btn.appendChild(label);

                if (item.hint) {
                    const hint = document.createElement('span');
                    hint.className = 'win-item-hint';
                    hint.textContent = item.hint;
                    btn.appendChild(hint);
                }

                btn.addEventListener('click', () => {
                    closeMenu();
                    doAction(item.action);
                });
                col.appendChild(btn);
            });
            menu.appendChild(col);
        });
    }

    function openMenu() {
        const menu = document.getElementById('win-menu');
        if (!menu) return;
        menu.classList.remove('is-hidden');
        const first = menu.querySelector('.win-menu-item');
        if (first) first.focus();
    }
    function closeMenu() {
        const menu = document.getElementById('win-menu');
        if (!menu) return;
        menu.classList.add('is-hidden');
        const btn = document.getElementById('win-menu-btn');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    function toggleMenu() {
        const menu = document.getElementById('win-menu');
        if (!menu) return;
        menu.classList.contains('is-hidden') ? openMenu() : closeMenu();
    }

    /**
     * Действие меню уходит в главный процесс тем же диспетчером, что и
     * нативное меню, — чтобы «⋮» и системное меню вели себя одинаково.
     *
     * «Руководство» и «О программе» — исключение: их скрипты грузятся отложенно
     * (см. ensureHelp/ensureAbout), поэтому действие обрабатывается здесь и не
     * уходит в главный процесс — диалог откроется после загрузки своего скрипта.
     */
    function doAction(action) {
        if (action === 'help') {
            ensureHelp()
                .then(() => { if (window.WBHelp) window.WBHelp.open(); })
                .catch((error) => console.error('[Mirvella]', error));
            return;
        }
        if (action === 'about') {
            ensureAbout()
                .then(() => { if (window.WBAbout) window.WBAbout.open(); })
                .catch((error) => console.error('[Mirvella]', error));
            return;
        }
        const send = hostMethod('menu');
        if (!send) return;
        try { send(action); } catch (error) { console.error('[MirvellaHost]', error); }
    }

    // ==================== Кнопки рамки ====================

    /** Подписи кнопок рамки — на языке интерфейса. */
    function updateFrameLabels(maximized) {
        const labels = [
            ['win-menu-btn', 'Меню'],
            ['win-min', 'Свернуть'],
            ['win-max', maximized ? 'Восстановить' : 'Развернуть'],
            ['win-close', 'Закрыть']
        ];
        labels.forEach(([id, key]) => {
            const btn = document.getElementById(id);
            if (!btn) return;
            const text = translate(key);
            btn.title = text;
            btn.setAttribute('aria-label', text);
        });
    }

    /** Кнопка «развернуть» отражает состояние окна: квадрат ↔ две рамки. */
    function updateMaxButton(maximized) {
        const btn = document.getElementById('win-max');
        if (!btn) return;
        const isMax = !!maximized;
        btn.classList.toggle('is-maximized', isMax);
        const glyph = btn.querySelector('svg');
        if (glyph) glyph.innerHTML = isMax ? GLYPH_RESTORE : GLYPH_MAX;
        updateFrameLabels(isMax);
    }

    // ==================== Мост главного процесса ====================

    /**
     * Сообщения main → DOM-событие «mirvella-menu».
     *
     * Страницы (app.js, manager.js) слушают именно это событие, но события
     * никто не выбрасывал: действия меню до них не доходили. Здесь появляется
     * недостающая половина моста.
     */
    function bridgeHostMessages() {
        const subscribe = hostMethod('onHostMessage');
        if (!subscribe) return;
        subscribe((message) => {
            const payload = message || {};
            try {
                window.dispatchEvent(new CustomEvent('mirvella-menu', { detail: payload }));
            } catch (error) {
                const event = document.createEvent('CustomEvent');
                event.initCustomEvent('mirvella-menu', false, false, payload);
                window.dispatchEvent(event);
            }
            handleHostAction(payload.action, payload);
        });
    }

    /**
     * Профиль из главного процесса (язык, тема, масштаб интерфейса).
     *
     * Язык берётся из профиля только если пользователь ещё не выбирал его в
     * самом приложении: выбор на установке (см. build/installer.nsh) задаёт
     * язык первого запуска, но не должен перебивать настройку, сделанную позже.
     */
    function applyHostProfile(profile) {
        if (!profile) return;
        const lang = profile.language;
        if (!lang || !['uk', 'en', 'ru'].includes(lang)) return;
        if (!window.WBI18N || typeof window.WBI18N.setLang !== 'function') return;
        let stored = null;
        try { stored = localStorage.getItem('whiteboard-language'); } catch (error) { stored = null; }
        if (stored) return;
        window.WBI18N.setLang(lang);
    }

    /** Действия, которые страница сама не обрабатывает. */
    function handleHostAction(action, payload) {
        switch (action) {
            case 'profile':
                applyHostProfile(payload && payload.profile);
                break;
            case 'theme-toggle':
                // Переключатель темы живёт в theme.js (общий для обеих страниц).
                if (window.WBTheme && typeof window.WBTheme.toggle === 'function') window.WBTheme.toggle();
                break;
            case 'about':
                // Диалог «О программе» общий для обеих страниц (about.js);
                // его скрипт грузится отложенно и диалог откроется после загрузки.
                ensureAbout()
                    .then(() => { if (window.WBAbout) window.WBAbout.open(); })
                    .catch((error) => console.error('[Mirvella]', error));
                break;
            case 'help':
                // Руководство общее для доски и рабочего стола (help.js);
                // его скрипты грузятся отложенно и диалог откроется после загрузки.
                ensureHelp()
                    .then(() => { if (window.WBHelp) window.WBHelp.open(); })
                    .catch((error) => console.error('[Mirvella]', error));
                break;
            case 'new-board':
                // На холсте списка досок нет — уходим в менеджер сразу к диалогу.
                if (isBoardPage()) window.location.href = 'manager.html?new-board=1';
                break;
            case 'window-state':
                updateMaxButton(!!(payload && payload.maximized));
                break;
            default:
                break;
        }
    }

    // ==================== Заголовок окна ====================

    // В верхней рамке теперь стоит фирменный знак Mirvella, а не название
    // доски. Функция оставлена как безопасный fallback: если на какой-то
    // странице ещё есть старый .win-title, он получит имя приложения.
    function setWindowTitle() {
        const titleEl = document.querySelector('.win-title');
        if (titleEl) titleEl.textContent = 'Mirvella';
    }

    // ==================== Инициализация ====================

    function wire() {
        const menuBtn = document.getElementById('win-menu-btn');
        if (menuBtn) {
            menuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleMenu();
                const menu = document.getElementById('win-menu');
                menuBtn.setAttribute('aria-expanded', String(!menu.classList.contains('is-hidden')));
            });
        }

        const byId = (id) => document.getElementById(id);
        const min = byId('win-min');
        const max = byId('win-max');
        const closeBtn = byId('win-close');
        // Управление окном — отдельные методы хоста: прежде эти кнопки слали
        // menu('minimize'|'maximize'|'close'), а диспетчер меню таких действий
        // не знал, и кнопки просто ничего не делали.
        if (min) min.addEventListener('click', () => callHost('minimizeWindow'));
        if (max) max.addEventListener('click', () => callHost('toggleMaximizeWindow'));
        if (closeBtn) closeBtn.addEventListener('click', () => callHost('closeWindow'));

        // Клик вне меню / Esc закрывают его.
        document.addEventListener('click', (e) => {
            const menu = byId('win-menu');
            if (!menu || menu.classList.contains('is-hidden')) return;
            if (e.target.closest('.win-menu') || e.target.closest('#win-menu-btn')) return;
            closeMenu();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const menu = document.getElementById('win-menu');
            if (!menu || menu.classList.contains('is-hidden')) return;
            closeMenu();
            // Esc закрив меню вікна — він не має ще й перемикати інструмент дошки.
            e.stopPropagation();
        });

        // Смена языка: пересобираем меню и подписи рамки.
        window.addEventListener('wb:languagechange', () => {
            buildMenuDOM();
            updateFrameLabels(byId('win-max').classList.contains('is-maximized'));
        });

        // F1 до завантаження help.js: саму гарячу клавішу обробляє help.js
        // (bindGlobal), але доки скрипт не завантажено, натискати нікому — за
        // F1 завантажуємо керівництво і відкриваємо його. Після завантаження
        // help.js цей обробник пропускає натискання (він обробляє F1 сам).
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'F1' || window.WBHelp) return;
            e.preventDefault();
            ensureHelp()
                .then(() => { if (window.WBHelp) window.WBHelp.open(); })
                .catch((error) => console.error('[Mirvella]', error));
        }, true);
    }

    /**
     * Проверка новой версии при входе (один раз за запуск, обе страницы).
     * Ошибки/офлайн здесь молчат: окно показывается только при реально
     * доступном обновлении (решение принимает about.js).
     */
    function checkUpdateOnEntry() {
        ensureAbout()
            .then(() => {
                if (window.WBAbout && typeof window.WBAbout.checkOnEntry === 'function') {
                    return window.WBAbout.checkOnEntry();
                }
            })
            .catch(() => { /* вход не должен ломаться из-за проверки обновлений */ });
    }

    function init() {
        buildMenuDOM();
        setWindowTitle();
        wire();
        updateFrameLabels(false);
        bridgeHostMessages();
        checkUpdateOnEntry();

        // Прогрів у простої на дошці: керівництво завантажується заздалегідь,
        // щоб F1 і меню «⋮» відкривали його без очікування скриптів. На
        // першому запуску підказка з'являється з самого help.js вже після
        // його завантаження, тому прогріт потрібен і для неї.
        if (isBoardPage()) {
            const idle = typeof window.requestIdleCallback === 'function'
                ? window.requestIdleCallback.bind(window)
                : (fn) => setTimeout(fn, 2500);
            idle(() => {
                ensureHelp().catch((error) => console.error('[Mirvella]', error));
            }, { timeout: 5000 });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
