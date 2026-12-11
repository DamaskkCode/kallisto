/* rail-tooltip.js — подсказки для иконок левой панели.
 *
 * Левая панель — только иконки, поэтому название инструмента показывается
 * отдельной подсказкой: она появляется через 0,6 секунды после наведения и
 * исчезает, когда курсор уходит с кнопки, нажимается кнопка, колесо мыши
 * крутит панель или нажимается Esc. Название берётся из aria-label кнопки —
 * i18n уже перевёл его, поэтому подсказка идёт на том же языке, что и меню.
 *
 * Подсказка не перехватывает мышь (pointer-events: none): иначе клик по
 * холсту рядом с иконкой попадал бы в подсказку вместо холста.
 *
 * Public API:
 *   WBRailTooltip.TIP_DELAY_MS  — задержка появления подсказки (мс);
 *   WBRailTooltip.labelFor(el)  — текст подсказки для элемента;
 *   WBRailTooltip.init(root)    — навесить подсказки на панель;
 *   WBRailTooltip.hide()        — спрятать подсказку.
 */
(function (global) {
    'use strict';

    const TIP_DELAY_MS = 600;
    const FOCUS_DELAY_MS = 120;
    const GAP = 10;
    const EDGE = 8;

    let tip = null;
    let timer = 0;
    let current = null;
    let bound = false;

    /** Текст подсказки: aria-label (он уже переведён) или data-tip. */
    function labelFor(element) {
        if (!element || typeof element.getAttribute !== 'function') return '';
        const label = element.getAttribute('aria-label') || element.getAttribute('data-tip') || '';
        return String(label).replace(/\s+/g, ' ').trim();
    }

    function ensureTip() {
        if (tip) return tip;
        tip = document.createElement('div');
        tip.className = 'rail-tooltip';
        tip.setAttribute('role', 'tooltip');
        // Подсказка повторяет aria-label кнопки: скринридеру второй раз её
        // читать не нужно, имя кнопки он и так объявляет.
        tip.setAttribute('aria-hidden', 'true');
        tip.hidden = true;
        document.body.appendChild(tip);
        return tip;
    }

    /** Ставит подсказку справа от кнопки (или слева, если справа не влезло). */
    function place(element) {
        const node = ensureTip();
        const box = element.getBoundingClientRect();
        node.hidden = false;
        const tipBox = node.getBoundingClientRect();
        let left = box.right + GAP;
        if (left + tipBox.width > global.innerWidth - EDGE) left = box.left - tipBox.width - GAP;
        if (left < EDGE) left = Math.min(global.innerWidth - tipBox.width - EDGE, box.right + GAP);
        let top = box.top + box.height / 2 - tipBox.height / 2;
        top = Math.max(EDGE, Math.min(top, global.innerHeight - tipBox.height - EDGE));
        node.style.left = Math.round(left) + 'px';
        node.style.top = Math.round(top) + 'px';
    }

    function show(element) {
        const text = labelFor(element);
        if (!text) return;
        const node = ensureTip();
        node.textContent = text;
        current = element;
        place(element);
        node.hidden = false;
    }

    function hide() {
        if (timer) { clearTimeout(timer); timer = 0; }
        current = null;
        if (tip) { tip.hidden = true; tip.textContent = ''; }
    }

    function schedule(element, delay) {
        if (!element) return;
        clearTimeout(timer);
        timer = setTimeout(function () { timer = 0; show(element); }, delay);
    }

    function triggerOf(event) {
        const target = event && event.target;
        if (!target || typeof target.closest !== 'function') return null;
        return target.closest('.tool-button');
    }

    /** Кнопка панели, на которую навели мышь или на которую встал фокус. */
    function init(root) {
        const scope = root || document.querySelector('.tool-rail');
        if (!scope || bound) return;
        bound = true;

        scope.addEventListener('mouseover', function (event) {
            const trigger = triggerOf(event);
            if (!trigger || !scope.contains(trigger)) return;
            if (trigger === current) return;
            schedule(trigger, TIP_DELAY_MS);
        });

        scope.addEventListener('mouseout', function (event) {
            const trigger = triggerOf(event);
            if (!trigger) return;
            const to = event.relatedTarget;
            if (to && trigger.contains(to)) return;
            hide();
        });

        scope.addEventListener('focusin', function (event) {
            const trigger = triggerOf(event);
            if (!trigger) return;
            schedule(trigger, FOCUS_DELAY_MS);
        });

        scope.addEventListener('focusout', function (event) {
            const trigger = triggerOf(event);
            if (!trigger) return;
            const to = event.relatedTarget;
            if (to && trigger.contains(to)) return;
            hide();
        });

        scope.addEventListener('click', hide);
        scope.addEventListener('mousedown', hide);

        // Колесо мыши, прокрутка панели и смена размера окна — подсказку вниз.
        document.addEventListener('scroll', hide, true);
        global.addEventListener('resize', hide);
        global.addEventListener('blur', hide);

        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') hide();
        });

        // Смена языка: подсказка должна остаться на новом языке.
        document.addEventListener('wb:languagechange', function () {
            if (current) show(current);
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
