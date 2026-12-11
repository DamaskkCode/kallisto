/* i18n.js — shared interface localization for the whiteboard.
   Language is stored in localStorage under "whiteboard-language" and is
   synchronised between manager.html, index.html and yt-player.html.

   Public API (also exposed as globals):
     WBI18N.getLang() / setLang(lang)
     t(key, vars)        — translate a key or an original source string
     tr(source)          — alias of t(), convenient for DOM source strings
     plural(key, count)  — plural form from WB_I18N_PLURAL
     WBI18N.apply()      — re-apply translations to the current DOM
*/
(function (global) {
    'use strict';

    const STORAGE_KEY = 'whiteboard-language';
    const DEFAULT_LANG = 'uk';
    const SUPPORTED = ['uk', 'en', 'ru'];
    const LOCALES = { uk: 'uk-UA', en: 'en-GB', ru: 'ru-RU' };

    const DICT = global.WB_I18N_DICT || {};
    const PLURAL = global.WB_I18N_PLURAL || {};

    const LANG_META = {
        uk: { name: 'Українська', code: 'UK' },
        en: { name: 'English', code: 'EN' },
        ru: { name: 'Русский', code: 'RU' }
    };

    const FLAGS = {
        uk: '<svg viewBox="0 0 24 16" aria-hidden="true" focusable="false"><rect width="24" height="8" fill="#0057B7"/><rect y="8" width="24" height="8" fill="#FFD700"/></svg>',
        en: '<svg viewBox="0 0 24 16" aria-hidden="true" focusable="false"><rect width="24" height="16" fill="#012169"/><path d="M0 0l24 16M24 0L0 16" stroke="#fff" stroke-width="3.2"/><path d="M0 0l24 16M24 0L0 16" stroke="#C8102E" stroke-width="1.6"/><path d="M12 0v16M0 8h24" stroke="#fff" stroke-width="5"/><path d="M12 0v16M0 8h24" stroke="#C8102E" stroke-width="3"/></svg>',
        ru: '<svg viewBox="0 0 24 16" aria-hidden="true" focusable="false"><rect width="24" height="5.34" fill="#fff"/><rect y="5.34" width="24" height="5.33" fill="#0039A6"/><rect y="10.67" width="24" height="5.33" fill="#D52B1E"/></svg>'
    };

    // SVG вместо текстовых «✓» и «⌄»: e-Ukraine не содержит этих глифов,
    // иначе они подменялись бы системным шрифтом и ломали вид переключателя.
    const CHECK_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M1.8 6.3 4.4 8.9 10.2 3.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const CHEVRON_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.4 4.4 6 8l3.6-3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    function normalizeLang(value) {
        return SUPPORTED.includes(value) ? value : DEFAULT_LANG;
    }

    function storedLang() {
        try {
            const value = localStorage.getItem(STORAGE_KEY);
            return SUPPORTED.includes(value) ? value : null;
        } catch (error) {
            return null;
        }
    }

    let currentLang = storedLang() || DEFAULT_LANG;

    function locale() {
        return LOCALES[currentLang] || LOCALES[DEFAULT_LANG];
    }

    // Создание Intl.PluralRules стоит ~13 µs — кэшируем один экземпляр на язык.
    const pluralRulesCache = new Map();
    function pluralRules() {
        const loc = locale();
        if (pluralRulesCache.has(loc)) return pluralRulesCache.get(loc);
        let rules = null;
        try {
            rules = new Intl.PluralRules(loc);
        } catch (error) {
            rules = null;
        }
        pluralRulesCache.set(loc, rules);
        return rules;
    }

    function getLang() {
        return currentLang;
    }

    function interpolate(text, vars) {
        if (!vars) return text;
        return String(text).replace(/\{(\w+)\}/g, (match, name) => (
            Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
        ));
    }

    function t(key, vars) {
        if (key === undefined || key === null) return '';
        const entry = DICT[key];
        const text = entry
            ? (entry[currentLang] !== undefined ? entry[currentLang] : entry[DEFAULT_LANG])
            : key;
        return interpolate(text, vars);
    }

    function tr(source) {
        return t(source);
    }

    function plural(key, count, vars) {
        const forms = PLURAL[key] && PLURAL[key][currentLang];
        if (!forms) return t(key, Object.assign({ count }, vars));
        let category = 'other';
        const rules = pluralRules();
        if (rules) {
            category = rules.select(count);
        }
        const template = forms[category] || forms.other || forms.many || forms.one || '';
        return interpolate(template, Object.assign({ count }, vars));
    }

    // ==================== DOM translation ====================

    const TEXT_ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
    const SKIP_SELECTOR = '[data-i18n-skip], script, style, canvas, textarea, math-field, .notranslate';

    const textSources = new WeakMap();
    const textApplied = new WeakMap();
    const attrSources = new WeakMap();
    const attrApplied = new WeakMap();

    function skipped(node) {
        const element = node && node.nodeType === 1 ? node : node && node.parentElement;
        return !element || !!element.closest(SKIP_SELECTOR);
    }

    function translateString(raw) {
        if (!raw || !raw.trim()) return raw;
        const leading = raw.match(/^\s*/)[0];
        const trailing = raw.match(/\s*$/)[0];
        const core = raw.slice(leading.length, raw.length - trailing.length);
        if (!core) return raw;
        const normalized = core.replace(/\s+/g, ' ');
        const translated = tr(normalized);
        if (translated === normalized) return raw;
        return leading + translated + trailing;
    }

    function processTextNode(node) {
        if (!node || node.nodeType !== 3 || skipped(node)) return;
        const current = node.nodeValue;
        if (!current || !current.trim()) return;

        const applied = textApplied.get(node);
        let source = textSources.get(node);
        if (source === undefined || (applied !== undefined && current !== applied)) {
            source = current;
            textSources.set(node, source);
        }

        const next = translateString(source);
        textApplied.set(node, next);
        if (next !== current) node.nodeValue = next;
    }

    function processAttr(element, attr) {
        if (!element || element.nodeType !== 1 || skipped(element)) return;
        const current = element.getAttribute(attr);
        if (!current || !current.trim()) return;

        let sources = attrSources.get(element);
        if (!sources) {
            sources = Object.create(null);
            attrSources.set(element, sources);
        }
        let applied = attrApplied.get(element);
        if (!applied) {
            applied = Object.create(null);
            attrApplied.set(element, applied);
        }

        if (!(attr in sources) || (attr in applied && current !== applied[attr])) {
            sources[attr] = current;
        }
        const next = translateString(sources[attr]);
        applied[attr] = next;
        if (next !== current) element.setAttribute(attr, next);
    }

    function processElement(element) {
        if (!element || element.nodeType !== 1) return;
        if (skipped(element)) return;
        for (const attr of TEXT_ATTRS) {
            if (element.hasAttribute(attr)) processAttr(element, attr);
        }
    }

    function walk(root) {
        if (!root) return;
        if (root.nodeType === 3) {
            processTextNode(root);
            return;
        }
        if (root.nodeType !== 1 && root.nodeType !== 9) return;
        if (root.nodeType === 1) processElement(root);
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
        let node = walker.nextNode();
        while (node) {
            if (node.nodeType === 3) processTextNode(node);
            else processElement(node);
            node = walker.nextNode();
        }
    }

    function apply() {
        walk(document.body || document.documentElement);
        updateSwitchers();
    }

    // ==================== Language switcher ====================

    function switcherMarkup() {
        const options = SUPPORTED.map(lang => (
            '<button type="button" class="lang-option" role="option" data-lang-option="' + lang + '">' +
                '<span class="lang-option-flag">' + FLAGS[lang] + '</span>' +
                '<span class="lang-option-name">' + LANG_META[lang].name + '</span>' +
                '<span class="lang-option-check" aria-hidden="true">' + CHECK_ICON + '</span>' +
            '</button>'
        )).join('');
        return (
            '<button type="button" class="lang-switcher-trigger" aria-haspopup="listbox" aria-expanded="false">' +
                '<span class="lang-switcher-flag"></span>' +
                '<span class="lang-switcher-name"></span>' +
                '<span class="lang-switcher-chevron" aria-hidden="true">' + CHEVRON_ICON + '</span>' +
            '</button>' +
            '<div class="lang-switcher-menu" role="listbox" hidden>' + options + '</div>'
        );
    }

    function closeSwitchers(except) {
        document.querySelectorAll('[data-lang-switcher]').forEach(host => {
            if (host === except) return;
            host.classList.remove('is-open');
            const trigger = host.querySelector('.lang-switcher-trigger');
            const menu = host.querySelector('.lang-switcher-menu');
            if (trigger) trigger.setAttribute('aria-expanded', 'false');
            if (menu) menu.hidden = true;
        });
    }

    function updateSwitcher(host) {
        const trigger = host.querySelector('.lang-switcher-trigger');
        const menu = host.querySelector('.lang-switcher-menu');
        if (!trigger || !menu) return;
        const flag = trigger.querySelector('.lang-switcher-flag');
        const name = trigger.querySelector('.lang-switcher-name');
        if (flag) flag.innerHTML = FLAGS[currentLang];
        if (name) name.textContent = LANG_META[currentLang].name;
        const label = t('language.label');
        trigger.setAttribute('aria-label', label + ': ' + LANG_META[currentLang].name);
        trigger.title = label;
        menu.setAttribute('aria-label', label);
        menu.querySelectorAll('[data-lang-option]').forEach(option => {
            const active = option.dataset.langOption === currentLang;
            option.setAttribute('aria-selected', active ? 'true' : 'false');
            option.classList.toggle('is-active', active);
        });
    }

    function updateSwitchers() {
        document.querySelectorAll('[data-lang-switcher]').forEach(updateSwitcher);
    }

    function bindSwitcher(host) {
        if (host.dataset.i18nReady === '1') return;
        host.dataset.i18nReady = '1';
        host.setAttribute('data-i18n-skip', '');
        host.classList.add('lang-switcher');
        host.innerHTML = switcherMarkup();

        host.addEventListener('click', event => {
            const option = event.target.closest('[data-lang-option]');
            if (option) {
                setLang(option.dataset.langOption);
                closeSwitchers();
                return;
            }
            const trigger = event.target.closest('.lang-switcher-trigger');
            if (!trigger) return;
            event.preventDefault();
            const menu = host.querySelector('.lang-switcher-menu');
            const willOpen = !menu || menu.hidden;
            closeSwitchers(host);
            if (menu) menu.hidden = !willOpen;
            trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            host.classList.toggle('is-open', willOpen);
        });

        host.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                closeSwitchers();
                host.querySelector('.lang-switcher-trigger')?.focus();
            }
        });

        updateSwitcher(host);
    }

    function renderSwitchers() {
        document.querySelectorAll('[data-lang-switcher]').forEach(bindSwitcher);
    }

    // ==================== Public state changes ====================

    function setLang(lang, options) {
        const next = normalizeLang(lang);
        const changed = next !== currentLang;
        currentLang = next;
        document.documentElement.lang = currentLang;
        if (!options || !options.fromStorage) {
            try { localStorage.setItem(STORAGE_KEY, currentLang); } catch (error) { /* storage may be unavailable */ }
        }
        apply();
        if (changed) {
            try {
                window.dispatchEvent(new CustomEvent('wb:languagechange', { detail: { lang: currentLang } }));
            } catch (error) {
                const event = document.createEvent('CustomEvent');
                event.initCustomEvent('wb:languagechange', false, false, { lang: currentLang });
                window.dispatchEvent(event);
            }
        }
    }

    // ==================== Init ====================

    let observer = null;

    function startObserver() {
        if (observer || typeof MutationObserver === 'undefined') return;
        observer = new MutationObserver(records => {
            for (const record of records) {
                if (record.type === 'characterData') {
                    processTextNode(record.target);
                } else if (record.type === 'attributes') {
                    processAttr(record.target, record.attributeName);
                } else if (record.type === 'childList') {
                    for (const node of record.addedNodes) {
                        if (node.nodeType === 3) processTextNode(node);
                        else if (node.nodeType === 1) walk(node);
                    }
                }
            }
        });
        observer.observe(document.documentElement, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
            attributeFilter: TEXT_ATTRS
        });
    }

    function init() {
        document.documentElement.lang = currentLang;
        renderSwitchers();
        apply();
        startObserver();
    }

    window.addEventListener('storage', event => {
        if (event.key !== STORAGE_KEY) return;
        const next = normalizeLang(event.newValue);
        if (next !== currentLang) setLang(next, { fromStorage: true });
    });

    document.addEventListener('click', event => {
        if (!event.target.closest('[data-lang-switcher]')) closeSwitchers();
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    const api = {
        getLang,
        setLang,
        t,
        tr,
        plural,
        apply,
        locale,
        supported: SUPPORTED.slice(),
        meta: LANG_META
    };

    global.WBI18N = api;
    global.getLang = getLang;
    global.setLang = setLang;
    global.t = t;
    global.tr = tr;
    global.plural = plural;
})(window);
