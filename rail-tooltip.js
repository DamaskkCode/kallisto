/* rail-tooltip.js — единые всплывающие подсказки интерфейса.
 *
 * Раньше подсказки были только у кнопок левой панели (aria-label). Теперь
 * модуль обслуживает весь интерфейс доски и менеджера: любая кнопка,
 * рычажок, поле или подпись с атрибутом title показывают ту же подсказку,
 * что и инструменты, а родное окно браузера временно отключается, пока
 * курсор находится над элементом.
 *
 * Подсказка появляется через 0,6 секунды после наведения и исчезает, когда
 * курсор уходит с элемента, нажимается кнопка, прокручивается страница или
 * нажимается Esc. Текст берётся из title (или временно снятого title),
 * data-tip, а для кнопок левой панели — из aria-label: i18n уже перевёл
 * атрибуты, поэтому подсказка идёт на том же языке, что и меню.
 *
 * Элемент подсказки живёт в верхнем слое (popover="manual"), чтобы её не
 * перекрывали модальные диалоги и всплывающие меню. Мышь она не перехватывает
 * (pointer-events: none): клик рядом с иконкой должен доходить до цели.
 *
 * Сторона подсказки предзадана для панелей интерфейса: элементы верхнего бара
 * (верхняя шапка, шапка менеджера, рамка окна, контекстная панель инструментов
 * с палитрой и штрихами) получают подсказку снизу, чтобы не перекрывать
 * соседние кнопки; нижней панели — сверху, левого бара — справа, правого —
 * слева. Элементы вне панелей размещаются против ближайшего края окна
 * (верх → вниз, низ → вверх, лево → вправо, право → влево); вдали от всех
 * краёв — с привычной стороны справа.
 *
 * Public API:
 *   WBRailTooltip.TIP_DELAY_MS  — задержка появления подсказки (мс);
 *   WBRailTooltip.labelFor(el)  — текст подсказки для элемента;
 *   WBRailTooltip.init(root)    — включить подсказки (совместимость с прежним API);
 *   WBRailTooltip.hide()        — спрятать подсказку.
 */
(function (global) {
    'use strict';

    const TIP_DELAY_MS = 600;
    const FOCUS_DELAY_MS = 120;
    const GAP = 10;
    const EDGE = 8;
    // Допустимая близость (px) к краю окна для элементов вне панелей:
    // подсказка идёт от ближайшего края (верх → вниз, низ → вверх,
    // лево → вправо, право → влево); вдали от всех краёв — по-прежнему справа.
    const NEAR_EDGE = 90;

    let tip = null;
    let timer = 0;
    let shownFor = null;
    let hoverSource = null;
    let focusSource = null;
    let bound = false;

    // Элемент → исходный текст title. На время наведения атрибут снимается,
    // чтобы браузер не показал поверх нашей подсказки своё системное окно.
    const suppressedTitles = new Map();

    function isElement(node) {
        return !!node && node.nodeType === 1;
    }

    function clean(text) {
        return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    }

    function hasTextAttr(element, attr) {
        if (!element || typeof element.getAttribute !== 'function') return false;
        const value = element.getAttribute(attr);
        return !!(value && value.trim());
    }

    function isToolButton(element) {
        return !!(element && element.classList && element.classList.contains('tool-button'));
    }

    /** Текст подсказки: title, data-tip или aria-label (у кнопок левой панели). */
    function labelFor(element) {
        if (!element || typeof element.getAttribute !== 'function') return '';
        let label = '';
        const suppressed = suppressedTitles.get(element);
        if (typeof element.getAttribute('title') === 'string') label = element.getAttribute('title') || '';
        if (!label && typeof suppressed === 'string') label = suppressed;
        if (!label) label = element.getAttribute('data-tip') || '';
        if (!label) label = element.getAttribute('aria-label') || '';
        return clean(label);
    }

    function isTooltipSource(element) {
        if (!isElement(element)) return false;
        if (suppressedTitles.has(element)) return true;
        if (hasTextAttr(element, 'title') || hasTextAttr(element, 'data-tip')) return true;
        return isToolButton(element) && hasTextAttr(element, 'aria-label');
    }

    /** Ближайший элемент с подсказкой: кнопка панели или любой [title]/[data-tip]. */
    function findSource(target) {
        if (!target) return null;
        let element = isElement(target) ? target : target.parentElement;
        if (!element) return null;
        if (typeof element.closest === 'function') {
            const tool = element.closest('.tool-button');
            if (tool && isTooltipSource(tool)) return tool;
        }
        const root = document.documentElement;
        while (element && element !== root) {
            if (isTooltipSource(element)) return element;
            element = element.parentElement;
        }
        return null;
    }

    function suppressTitle(element) {
        if (!element || typeof element.getAttribute !== 'function' ||
            typeof element.removeAttribute !== 'function') return;
        const title = element.getAttribute('title');
        if (!title || !title.trim()) return;
        suppressedTitles.set(element, title);
        element.removeAttribute('title');
    }

    function restoreTitle(element) {
        if (!element || !suppressedTitles.has(element)) return;
        const title = suppressedTitles.get(element);
        suppressedTitles.delete(element);
        if (element.isConnected === false) return;
        if (typeof element.hasAttribute === 'function' && element.hasAttribute('title')) return;
        if (typeof element.setAttribute === 'function') element.setAttribute('title', title);
    }

    function restoreAllTitles() {
        Array.from(suppressedTitles.keys()).forEach(restoreTitle);
    }

    function ensureTip() {
        if (tip) return tip;
        tip = document.createElement('div');
        tip.className = 'rail-tooltip';
        tip.setAttribute('role', 'tooltip');
        // Подсказка повторяет aria-label/title элемента: скринридеру второй раз
        // её читать не нужно, имя элемента он и так объявляет.
        tip.setAttribute('aria-hidden', 'true');
        tip.setAttribute('popover', 'manual');
        tip.hidden = true;
        const host = document.body || document.documentElement;
        if (host) host.appendChild(tip);
        return tip;
    }

    function openTip(node) {
        node.hidden = false;
        if (typeof node.showPopover === 'function') {
            try {
                if (!node.matches || !node.matches(':popover-open')) node.showPopover();
            } catch (error) { /* движок без Popover API — обычный fixed-слой */ }
        }
    }

    function closeTip(node) {
        if (typeof node.hidePopover === 'function') {
            try {
                if (!node.matches || node.matches(':popover-open')) node.hidePopover();
            } catch (error) { /* уже закрыт или Popover API недоступен */ }
        }
        node.hidden = true;
        node.textContent = '';
    }

    function clamp(value, min, max) {
        return Math.max(min, Math.min(value, max));
    }

    // Панели интерфейса с предзаданной стороной подсказки. Модуль связан с
    // разметкой приложения: эти классы — «верхний бар», «контекстная панель
    // инструментов» (вторая верхняя строка: палитра, толщина, штрих), «нижняя
    // панель», «левый бар» и «правый бар», которые видит пользователь. Панель
    // важнее края окна: кнопка верхнего бара у левого края экрана всё равно
    // получает подсказку снизу, а не справа.
    const BAR_SIDES = [
        ['.topbar, .manager-header, .win-chrome, .context-toolbar', 'bottom'],
        ['.canvas-controls', 'top'],
        ['.tool-rail', 'right'],
        ['.utility-rail', 'left']
    ];

    /** Сторона панели, которой принадлежит элемент, или null — вне панелей. */
    function barSide(element) {
        if (!element || typeof element.closest !== 'function') return null;
        for (let i = 0; i < BAR_SIDES.length; i++) {
            if (element.closest(BAR_SIDES[i][0])) return BAR_SIDES[i][1];
        }
        return null;
    }

    /**
     * Сторона, с которой подсказке логичнее появляться. Сначала — панель,
     * которой принадлежит элемент (верхний бар → вниз, нижняя панель → вверх,
     * левый бар → вправо, правый → влево). Для элементов вне панелей —
     * против ближайшего края окна; если элемент вдали от всех краёв (дальше
     * NEAR_EDGE) — привычная сторона справа. При равенстве отдалённости
     * приоритет: верх, низ, право, лево.
     */
    function preferredSide(element, box, vw, vh) {
        const bar = barSide(element);
        if (bar) return bar;
        const dist = {
            top: box.top,
            bottom: vh - box.bottom,
            right: vw - box.right,
            left: box.left
        };
        let edge = 'top';
        ['bottom', 'right', 'left'].forEach(function (name) {
            if (dist[name] < dist[edge]) edge = name;
        });
        if (dist[edge] > NEAR_EDGE) return 'right';
        if (edge === 'top') return 'bottom';
        if (edge === 'bottom') return 'top';
        if (edge === 'left') return 'right';
        return 'left';
    }

    /** Ставит подсказку с той стороны, где есть место: справа, снизу, сверху или слева. */
    function place(element) {
        const node = ensureTip();
        const box = element.getBoundingClientRect();
        const tipBox = node.getBoundingClientRect();
        const vw = global.innerWidth || document.documentElement.clientWidth || 0;
        const vh = global.innerHeight || document.documentElement.clientHeight || 0;
        const width = tipBox.width;
        const height = tipBox.height;
        const maxLeft = Math.max(EDGE, vw - width - EDGE);
        const maxTop = Math.max(EDGE, vh - height - EDGE);
        const centeredLeft = clamp(box.left + box.width / 2 - width / 2, EDGE, maxLeft);
        const centeredTop = clamp(box.top + box.height / 2 - height / 2, EDGE, maxTop);

        const sides = [
            {
                side: 'right',
                left: box.right + GAP,
                top: centeredTop,
                fits: box.right + GAP + width <= vw - EDGE
            },
            {
                side: 'bottom',
                left: centeredLeft,
                top: box.bottom + GAP,
                fits: box.bottom + GAP + height <= vh - EDGE
            },
            {
                side: 'top',
                left: centeredLeft,
                top: box.top - GAP - height,
                fits: box.top - GAP - height >= EDGE
            },
            {
                side: 'left',
                left: box.left - GAP - width,
                top: centeredTop,
                fits: box.left - GAP - width >= EDGE
            }
        ];

        // Сначала пробуем сторону панели или ближайшего края окна (верх → вниз,
        // низ → вверх, право → влево, лево → вправо), затем остальные в
        // обычном порядке. Побеждает первая сторона, вмещающая подсказку.
        const preferred = preferredSide(element, box, vw, vh);
        const ordered = sides
            .filter(item => item.side === preferred)
            .concat(sides.filter(item => item.side !== preferred));

        let chosen = ordered.find(item => item.fits);
        if (!chosen) {
            // Ни одна сторона не вмещает подсказку целиком — выбираем сторону
            // с наибольшим свободным местом и прижимаем к границе окна.
            const space = {
                right: vw - box.right,
                bottom: vh - box.bottom,
                top: box.top,
                left: box.left
            };
            const best = ['right', 'bottom', 'top', 'left']
                .sort(function (a, b) { return space[b] - space[a]; })[0];
            chosen = sides.find(item => item.side === best) || sides[0];
        }

        const left = clamp(chosen.left, EDGE, maxLeft);
        const top = clamp(chosen.top, EDGE, maxTop);
        node.dataset.placement = chosen.side;
        node.style.left = Math.round(left) + 'px';
        node.style.top = Math.round(top) + 'px';
    }

    function show(element) {
        const text = labelFor(element);
        if (!text) return;
        const node = ensureTip();
        node.textContent = text;
        openTip(node);
        place(element);
        shownFor = element;
    }

    function hide() {
        if (timer) { clearTimeout(timer); timer = 0; }
        shownFor = null;
        if (tip) closeTip(tip);
    }

    function schedule(element, delay) {
        if (!element) return;
        clearTimeout(timer);
        timer = setTimeout(function () {
            timer = 0;
            if (element.isConnected === false) return;
            show(element);
        }, delay);
    }

    function reset() {
        hide();
        hoverSource = null;
        focusSource = null;
        restoreAllTitles();
    }

    function onMouseOver(event) {
        const source = findSource(event.target);
        if (!source) return;
        if (source === hoverSource) {
            // JS мог обновить title уже во время наведения — снова его прячем.
            suppressTitle(source);
            return;
        }
        if (hoverSource && !(hoverSource.contains && hoverSource.contains(source))) {
            restoreTitle(hoverSource);
        }
        hoverSource = source;
        suppressTitle(source);
        schedule(source, TIP_DELAY_MS);
    }

    function onMouseOut(event) {
        if (!hoverSource) return;
        const target = event.target;
        if (target && typeof hoverSource.contains === 'function' && !hoverSource.contains(target)) return;
        const to = event.relatedTarget;
        if (to && typeof hoverSource.contains === 'function' && hoverSource.contains(to)) return;
        const leaving = hoverSource;
        hoverSource = null;
        hide();
        restoreTitle(leaving);
        Array.from(suppressedTitles.keys()).forEach(function (element) {
            if (!to || !(element.contains && element.contains(to))) restoreTitle(element);
        });
    }

    /** Фокус с клавиатуры: подсказка для кнопок панели (как и раньше). */
    function onFocusIn(event) {
        const source = findSource(event.target);
        if (!source || !isToolButton(source)) return;
        focusSource = source;
        schedule(source, FOCUS_DELAY_MS);
    }

    function onFocusOut(event) {
        if (!focusSource) return;
        const to = event.relatedTarget;
        if (to && focusSource.contains(to)) return;
        focusSource = null;
        hide();
    }

    /** Включает глобальные подсказки. root оставлен для совместимости API. */
    function init(root) {
        if (bound) return;
        if (!document || typeof document.addEventListener !== 'function') return;
        bound = true;

        document.addEventListener('mouseover', onMouseOver, true);
        document.addEventListener('mouseout', onMouseOut, true);
        document.addEventListener('focusin', onFocusIn, true);
        document.addEventListener('focusout', onFocusOut, true);

        document.addEventListener('click', hide, true);
        // Обработчик клика мог поменять title — не даём браузеру показать его.
        document.addEventListener('click', function () {
            if (hoverSource) suppressTitle(hoverSource);
        });
        document.addEventListener('mousedown', hide, true);

        // Колесо мыши, прокрутка страницы и смена размера окна — подсказку вниз.
        document.addEventListener('scroll', hide, true);
        if (typeof global.addEventListener === 'function') {
            global.addEventListener('resize', hide);
            global.addEventListener('blur', reset);
        }

        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') hide();
        });

        // Смена языка: подсказка должна остаться на новом языке.
        document.addEventListener('wb:languagechange', function () {
            if (suppressedTitles.size) {
                // Снятый title не прошёл через i18n — вернём его до следующего наведения.
                restoreAllTitles();
                hide();
                return;
            }
            if (shownFor) show(shownFor);
        });
    }

    global.WBRailTooltip = {
        TIP_DELAY_MS: TIP_DELAY_MS,
        labelFor: labelFor,
        init: init,
        hide: hide
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { init(); });
    } else {
        init();
    }
})(window);
