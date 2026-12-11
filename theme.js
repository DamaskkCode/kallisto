/* theme.js — общая светлая/тёмная тема интерфейса.
   Тема хранится в localStorage под "whiteboard-theme" и синхронизируется
   между manager.html и index.html через событие storage.

   Public API:
     WBTheme.get() / set(theme) / toggle() / apply() / sync()
   Разметка:
     [data-theme-choice="dark|light"] — сегментированный выбор темы;
     [data-theme-toggle]             — кнопка-переключатель (солнце/луна).
*/
(function (global) {
    'use strict';

    const STORAGE_KEY = 'whiteboard-theme';
    const THEMES = ['dark', 'light'];
    const META_COLORS = { dark: '#171a1c', light: '#e6e9ec' };

    function normalize(value) {
        return THEMES.includes(value) ? value : 'dark';
    }

    function storedTheme() {
        try {
            return normalize(localStorage.getItem(STORAGE_KEY));
        } catch (error) {
            return 'dark';
        }
    }

    function get() {
        return storedTheme();
    }

    function translate(key) {
        return typeof global.t === 'function' ? global.t(key) : key;
    }

    function syncControls() {
        const theme = get();
        document.querySelectorAll('[data-theme-choice]').forEach(button => {
            const selected = button.dataset.themeChoice === theme;
            button.classList.toggle('active', selected);
            button.setAttribute('aria-pressed', String(selected));
        });
        document.querySelectorAll('[data-theme-toggle]').forEach(button => {
            const light = theme === 'light';
            button.classList.toggle('is-light', light);
            button.setAttribute('aria-pressed', String(light));
            const title = light ? translate('Темна тема') : translate('Світла тема');
            button.title = title;
            button.setAttribute('aria-label', title);
        });
    }

    function apply(theme) {
        const value = normalize(theme || storedTheme());
        document.documentElement.dataset.theme = value;
        document.documentElement.style.colorScheme = value;
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', META_COLORS[value]);
        syncControls();
        return value;
    }

    function set(value) {
        const theme = normalize(value);
        try {
            localStorage.setItem(STORAGE_KEY, theme);
        } catch (error) {
            /* приватный режим — тема просто не запомнится */
        }
        apply(theme);
        global.dispatchEvent(new CustomEvent('wb:themechange', { detail: { theme } }));
        return theme;
    }

    function toggle() {
        return set(get() === 'light' ? 'dark' : 'light');
    }

    document.addEventListener('click', event => {
        const choice = event.target.closest('[data-theme-choice]');
        if (choice) {
            set(choice.dataset.themeChoice);
            return;
        }
        const toggleButton = event.target.closest('[data-theme-toggle]');
        if (toggleButton) toggle();
    });

    document.addEventListener('DOMContentLoaded', () => apply());
    global.addEventListener('storage', event => {
        if (event.key !== STORAGE_KEY) return;
        apply(event.newValue);
        global.dispatchEvent(new CustomEvent('wb:themechange', { detail: { theme: get() } }));
    });
    global.addEventListener('wb:languagechange', syncControls);

    apply();

    global.WBTheme = { get, set, toggle, apply, sync: syncControls };
})(window);
