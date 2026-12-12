// ==========================================
// ФАЙЛ: emoji.js
// Общий каталог эмодзи в стиле Apple: загрузка PNG с CDN, кэш и отрисовка.
// ==========================================
(function () {
    'use strict';

    // Набор iamcal/emoji-data: отдельные PNG 160×160 с прозрачным фоном.
    // Версия зафиксирована, чтобы внешний вид каталога не менялся неожиданно.
    const APPLE_BASE = 'https://cdn.jsdelivr.net/gh/iamcal/emoji-data@v15.1.2/img-apple-160/';
    const imageCache = new Map(); // emoji -> HTMLImageElement | null (если загрузить не удалось)
    const pendingLoads = new Map(); // emoji -> Promise<HTMLImageElement | null>
    const listeners = new Set();
    let segmenter = null;

    try {
        if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
            segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
        }
    } catch (error) {
        segmenter = null;
    }

    let emojiPattern = null;
    try { emojiPattern = /\p{Extended_Pictographic}/u; } catch (error) { emojiPattern = null; }

    /** Кодпоинты эмодзи в формате имени файла: 1f600, 2764-fe0f, 1f468-200d-1f469-200d-1f467. */
    function unified(emoji) {
        return Array.from(String(emoji || ''))
            .map(char => char.codePointAt(0).toString(16).padStart(4, '0'))
            .join('-');
    }

    /** Варианты имени файла: базовая форма, с FE0F и без него. */
    function candidates(emoji) {
        const exact = unified(emoji);
        const list = [exact];

        if (exact.includes('-fe0f')) {
            list.push(exact.replace(/-fe0f/g, ''));
        } else {
            const parts = exact.split('-');
            if (parts.length === 1) list.push(`${exact}-fe0f`);
            else list.push([`${parts[0]}-fe0f`, ...parts.slice(1)].join('-'));
        }

        return [...new Set(list.filter(Boolean))];
    }

    /** Прямой URL картинки (первый вариант; для каталога достаточно). */
    function url(emoji) {
        return `${APPLE_BASE}${candidates(emoji)[0]}.png`;
    }

    function notify(emoji, image) {
        for (const listener of listeners) {
            try { listener(emoji, image); } catch (error) { /* подписчик не должен ломать загрузку */ }
        }
    }

    /** Возвращает загруженную картинку или null; при необходимости запускает загрузку. */
    function get(emoji) {
        if (!emoji) return null;
        if (imageCache.has(emoji)) return imageCache.get(emoji);
        load(emoji);
        return null;
    }

    /**
     * Кладёт уже загруженную картинку в кеш (например, из миниатюры каталога).
     * Так выбранный смайлик рисуется на холсте картинкой сразу — без
     * «системного глифа на мгновение», пока load() докачает тот же файл.
     */
    function register(emoji, image) {
        const key = String(emoji || '');
        if (!key || !image) return;
        if (imageCache.get(key) === image) return;
        imageCache.set(key, image);
        notify(key, image);
    }

    /** Загружает картинку эмодзи (один раз на символ), с запасными вариантами имени файла. */
    function load(emoji) {
        const key = String(emoji || '');
        if (!key) return Promise.resolve(null);
        if (imageCache.has(key)) return Promise.resolve(imageCache.get(key));
        if (pendingLoads.has(key)) return pendingLoads.get(key);

        const variants = candidates(key);
        let index = 0;

        const promise = new Promise(resolve => {
            const tryNext = () => {
                if (index >= variants.length) {
                    // Если пока качали картинку, её уже успел положить register()
                    // (например, из каталога), не затираем готовую запись=null-ом.
                    if (!imageCache.get(key)) imageCache.set(key, null);
                    pendingLoads.delete(key);
                    notify(key, null);
                    resolve(imageCache.get(key) || null);
                    return;
                }

                const image = new Image();
                image.crossOrigin = 'anonymous';
                image.decoding = 'async';
                image.onload = () => {
                    imageCache.set(key, image);
                    pendingLoads.delete(key);
                    notify(key, image);
                    resolve(image);
                };
                image.onerror = () => {
                    index += 1;
                    tryNext();
                };
                image.src = `${APPLE_BASE}${variants[index]}.png`;
            };

            tryNext();
        });

        pendingLoads.set(key, promise);
        return promise;
    }

    /** Рисует эмодзи картинкой. Если картинка ещё не загружена — возвращает false. */
    function draw(ctx, emoji, x, y, width, height) {
        const image = get(emoji);
        if (!image) return false;
        ctx.drawImage(image, x, y, width, height);
        return true;
    }

    /** Разбивает строку на графемы (эмодзи с модификаторами и ZWJ не рвутся). */
    function splitGraphemes(text) {
        const value = String(text || '');
        if (segmenter) return Array.from(segmenter.segment(value), part => part.segment);
        return Array.from(value);
    }

    /** Является ли графема эмодзи (а не обычной цифрой/решёткой). */
    function isEmoji(cluster) {
        if (!cluster) return false;
        if (/[\uFE0F\u20E3\u200D]/u.test(cluster)) return true;
        return emojiPattern ? emojiPattern.test(cluster) : false;
    }

    /** Подписка на завершение загрузки картинок: холст перерисовывается сам. */
    function onChange(listener) {
        if (typeof listener !== 'function') return () => {};
        listeners.add(listener);
        return () => listeners.delete(listener);
    }

    window.WBEmoji = {
        base: APPLE_BASE,
        unified,
        candidates,
        url,
        get,
        register,
        load,
        draw,
        splitGraphemes,
        isEmoji,
        onChange
    };
})();
