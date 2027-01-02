/* theme.js — общая светлая/тёмная тема интерфейса.
   Тема хранится в localStorage под "whiteboard-theme" и синхронизируется
   между manager.html и index.html через событие storage.

   Если запись отсутствует, используется системная тема
   (prefers-color-scheme) и слушается её изменение; явный выбор пользователя
   сохраняется и перекрывает системный.

   Public API:
     WBTheme.get() / set(theme) / toggle() / apply() / sync() / isExplicit()
   Разметка:
     [data-theme-choice="dark|light"] — сегментированный выбор темы;
     [data-theme-toggle]             — кнопка-переключатель (солнце/луна).
*/
(function (global) {
    'use strict';

    const STORAGE_KEY = 'whiteboard-theme';
    const THEMES = ['dark', 'light'];
    const META_COLORS = { dark: '#1F1D19', light: '#F6F1E7' };
    const media = typeof global.matchMedia === 'function'
        ? global.matchMedia('(prefers-color-scheme: dark)')
        : null;

    function readStored() {
        try {
            const value = localStorage.getItem(STORAGE_KEY);
            return THEMES.includes(value) ? value : null;
        } catch (error) {
            return null;
        }
    }

    function systemTheme() {
        return media && media.matches ? 'dark' : 'light';
    }

    function normalize(value) {
        return THEMES.includes(value) ? value : systemTheme();
    }

    function storedTheme() {
        return readStored() || systemTheme();
    }

    function get() {
        return storedTheme();
    }

    function isExplicit() {
        return readStored() !== null;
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
    if (media) {
        const onSystemChange = () => {
            if (readStored()) return;
            apply();
            global.dispatchEvent(new CustomEvent('wb:themechange', { detail: { theme: get() } }));
        };
        if (typeof media.addEventListener === 'function') media.addEventListener('change', onSystemChange);
        else if (typeof media.addListener === 'function') media.addListener(onSystemChange);
    }
    global.addEventListener('wb:languagechange', syncControls);

    apply();

    global.WBTheme = { get, set, toggle, apply, sync: syncControls, isExplicit };
})(window);
