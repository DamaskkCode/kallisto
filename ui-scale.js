(function (global) {
    'use strict';

    const STORAGE_KEY = 'whiteboard-interface-scale';
    const LEVELS = {
        1: { scale: 0.75, size: 'Дуже малий', diagonal: '≤ 16″', description: 'для моніторів до 16 дюймів' },
        2: { scale: 0.875, size: 'Малий', diagonal: '17–24″', description: 'для моніторів 17–24 дюйми' },
        3: { scale: 1, size: 'Стандартний', diagonal: '25–30″', description: 'для моніторів 25–30 дюймів' },
        4: { scale: 1.125, size: 'Завеликий', diagonal: '≥ 31″', description: 'для моніторів від 31 дюйма' }
    };
    let scaleAnimationFrame = 0;

    /**
     * Безопасные размеры окна в CSS-пикселях до применения html { zoom }.
     * Иначе 100vh/100vw масштабируются вместе с интерфейсом, и модальное окно
     * на 15–17″ мониторе может выйти за нижнюю или правую границу.
     */
    function updateViewportMetrics(zoom = 1) {
        const root = document.documentElement;
        const safeZoom = Number.isFinite(Number(zoom)) && Number(zoom) > 0 ? Number(zoom) : 1;
        const viewport = global.visualViewport;
        const width = Number(viewport?.width) || global.innerWidth || root.clientWidth;
        const height = Number(viewport?.height) || global.innerHeight || root.clientHeight;
        root.style.setProperty('--wb-safe-viewport-width', `${width / safeZoom}px`);
        root.style.setProperty('--wb-safe-viewport-height', `${height / safeZoom}px`);
    }

    function currentInterfaceZoom() {
        const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom);
        return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    }

    function normalize(value) {
        const level = Number(value);
        return Number.isInteger(level) && Object.prototype.hasOwnProperty.call(LEVELS, level) ? level : 3;
    }

    function translate(source) {
        return typeof global.t === 'function' ? global.t(source) : source;
    }

    function animateScale(target, onComplete) {
        const root = document.documentElement;
        const isManager = document.body.classList.contains('manager-body');
        const property = isManager ? 'fontSize' : '--wb-interface-zoom';
        const targetValue = isManager ? target * 16 : target;
        if (scaleAnimationFrame) global.cancelAnimationFrame(scaleAnimationFrame);

        const currentValue = isManager
            ? Number.parseFloat(getComputedStyle(root).fontSize) || 16
            : Number.parseFloat(getComputedStyle(root).zoom) || 1;
        const start = currentValue;
        updateViewportMetrics(isManager ? 1 : currentValue);
        if (document.visibilityState === 'hidden'
            || global.matchMedia('(prefers-reduced-motion: reduce)').matches
            || start === targetValue) {
            if (isManager) root.style.fontSize = `${targetValue}px`;
            else root.style.setProperty(property, String(targetValue));
            updateViewportMetrics(isManager ? 1 : targetValue);
            scaleAnimationFrame = 0;
            onComplete();
            return;
        }

        const duration = 220;
        let startedAt = 0;
        const step = timestamp => {
            if (!startedAt) startedAt = timestamp;
            const progress = Math.min((timestamp - startedAt) / duration, 1);
            const eased = 1 - Math.pow(1 - progress, 3);
            const value = start + (targetValue - start) * eased;
            if (isManager) root.style.fontSize = `${progress === 1 ? targetValue : value}px`;
            else root.style.setProperty(property, String(progress === 1 ? targetValue : value));
            updateViewportMetrics(isManager ? 1 : (progress === 1 ? targetValue : value));

            if (progress < 1) {
                scaleAnimationFrame = global.requestAnimationFrame(step);
            } else {
                scaleAnimationFrame = 0;
                onComplete();
            }
        };
        scaleAnimationFrame = global.requestAnimationFrame(step);
    }

    function updateControls(value) {
        const level = normalize(value);
        const details = LEVELS[level];
        document.documentElement.style.setProperty('--ui-scale-progress', `${((level - 1) / 3) * 100}%`);
        document.documentElement.dataset.uiScale = String(level);

        document.querySelectorAll('[data-ui-scale-input]').forEach(input => {
            input.value = String(level);
            input.setAttribute('aria-valuetext', `${translate(details.size)} · ${details.diagonal}`);
        });
        document.querySelectorAll('[data-ui-scale-value]').forEach(output => {
            output.textContent = String(level);
        });
        document.querySelectorAll('[data-ui-scale-hint]').forEach(hint => {
            hint.textContent = `${translate(details.size)} · ${translate(details.description)}`;
        });
        document.querySelectorAll('[data-ui-scale-stops] span').forEach((stop, index) => {
            stop.style.setProperty('--step-position', `${(index / 3) * 100}%`);
        });
        return { level, details };
    }

    function apply(value, persist) {
        const { level, details } = updateControls(value);
        global.dispatchEvent(new CustomEvent('wb:uiscalestart', { detail: { level } }));
        animateScale(details.scale, () => {
            global.dispatchEvent(new CustomEvent('wb:uiscalechange', { detail: { level } }));
        });

        if (persist) {
            try {
                localStorage.setItem(STORAGE_KEY, String(level));
            } catch (error) {
                console.error('Unable to save interface scale preference.', error);
            }
        }
    }

    let initialLevel = 3;
    try {
        initialLevel = normalize(localStorage.getItem(STORAGE_KEY));
    } catch (error) {
        console.error('Unable to read interface scale preference.', error);
    }
    apply(initialLevel, false);

    document.addEventListener('input', event => {
        if (event.target.matches('[data-ui-scale-input]')) updateControls(event.target.value);
    });
    document.addEventListener('change', event => {
        if (event.target.matches('[data-ui-scale-input]')) apply(event.target.value, true);
    });

    document.addEventListener('click', event => {
        const summary = event.target.closest('.ui-scale-manager > summary');
        if (summary) {
            document.querySelectorAll('.ui-scale-manager[open]').forEach(details => {
                if (details !== summary.parentElement) details.open = false;
            });
        } else if (!event.target.closest('.ui-scale-manager')) {
            document.querySelectorAll('.ui-scale-manager[open]').forEach(details => {
                details.open = false;
            });
        }
    });

    global.addEventListener('storage', event => {
        if (event.key !== STORAGE_KEY) return;
        apply(event.newValue, false);
    });
    global.addEventListener('wb:languagechange', () => updateControls(document.documentElement.dataset.uiScale));

    // Дополнительный экспорт для синхронизации профиля (Этап 2): main присылает
    // interfaceScale из settings.json — renderer применяет его через apply().
    global.WBUIScale = {
        apply: apply,
        level: function () { return normalize(localStorage.getItem(STORAGE_KEY)); }
    };

    const refreshViewportMetrics = () => updateViewportMetrics(currentInterfaceZoom());
    global.addEventListener('resize', refreshViewportMetrics, { passive: true });
    global.visualViewport?.addEventListener('resize', refreshViewportMetrics, { passive: true });
    refreshViewportMetrics();
})(window);
