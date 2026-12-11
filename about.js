/* about.js — общий диалог «О программе» для рабочего стола и холста.
 *
 * Раньше у менеджера был свой диалог (manager.js + manager.html), а на холсте
 * chrome.js показывал запасной — с одним названием и версией. Теперь диалог
 * один на обе страницы: витрина возможностей доски, крупная версия, кнопка
 * загрузки обновления и предупреждение SmartScreen.
 *
 * Ссылка на обновления задаётся в electron/release.js (UPDATES_URL) и приходит
 * в renderer через KallistoHost.updatesUrl. Пустая строка — кнопка неактивна.
 *
 * Тексты записаны по-русски: i18n.js переводит их автоматически (uk/en/ru),
 * поэтому отдельные вызовы t() нужны только для динамических значений.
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

    function updatesUrl() {
        const api = host();
        const url = api && api.updatesUrl;
        return typeof url === 'string' ? url.trim() : '';
    }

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
                            '<span class="about-pill">Google Drive</span>' +
                        '</div>' +
                        '<p class="about-updates-copy">Новые версии лежат в облаке. Скачайте установщик и запустите его поверх старой версии — доски и настройки сохранятся.</p>' +
                        '<button type="button" class="about-updates-button" id="about-updates-button">' +
                            '<span>Скачать обновление</span>' + icon('arrow', 'about-button-icon') +
                        '</button>' +
                        '<p class="about-updates-missing" id="about-updates-missing" hidden>Ссылка на обновления пока не задана.</p>' +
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
        if (updatesButton) updatesButton.addEventListener('click', openUpdates);

        const guideButton = dialog.querySelector('[data-about-help]');
        if (guideButton) {
            guideButton.addEventListener('click', () => {
                dialog.close();
                if (window.WBHelp && typeof window.WBHelp.open === 'function') window.WBHelp.open();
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

    function syncState(dialog) {
        const version = dialog.querySelector('#about-version');
        if (version) version.textContent = appVersion() || '0.0.0';

        const url = updatesUrl();
        const button = dialog.querySelector('#about-updates-button');
        const missing = dialog.querySelector('#about-updates-missing');
        if (button) {
            button.disabled = !url;
            button.setAttribute('aria-disabled', url ? 'false' : 'true');
        }
        if (missing) missing.hidden = !!url;
    }

    function openUpdates() {
        const url = updatesUrl();
        if (!url) return;
        const api = host();
        if (api && typeof api.openExternal === 'function') {
            api.openExternal(url);
            return;
        }
        try { window.open(url, '_blank', 'noopener'); } catch (error) { /* браузер может запретить */ }
    }

    function open() {
        const dialog = build();
        syncState(dialog);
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

    // Смена языка: статику переводит i18n.js, а версию и состояние кнопки
    // обновляем сами — они не текстовые ключи словаря.
    window.addEventListener('wb:languagechange', () => {
        const dialog = document.getElementById('about-dialog');
        if (dialog && dialog.open) syncState(dialog);
    });
})();
