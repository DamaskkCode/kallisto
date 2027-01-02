/*
 * board-surface.js — поверхность полотна доски.
 *
 * У доски есть три вида фона:
 *   • «обычный»  — белый или чёрный, по теме полотна; сетка доступна;
 *   • «свой цвет» — один из восьми плоских цветов; сетка недоступна;
 *   • «текстура»  — готовая фотография-тайл; сетка недоступна.
 *
 * Модуль общий для редактора и менеджера: карточка превью обязана показывать
 * ту же поверхность, что и холст, иначе менеджер будет врать о доске.
 *
 * Файлы текстур лежат в папке surfaces/ рядом с приложением и едут вместе
 * с установщиком. Если файла нет — приложение честно сообщает об этом
 * (см. WBSurface.failedTextures), а не подменяет фон молча.
 */
(function (global) {
    'use strict';

    const TEXTURE_DIR = 'surfaces/';

    /** Каталог текстур: id, файл, базовый цвет и признак тёмной поверхности. */
    const TEXTURES = [
        { id: 'paper-old', file: 'paper-old.jpg', color: '#EBD29B', dark: false },
        { id: 'blackboard', file: 'blackboard.jpg', color: '#1B1B1B', dark: true },
        { id: 'paper-cold', file: 'paper-cold.jpg', color: '#EEEFF2', dark: false },
        { id: 'paper-warm', file: 'paper-warm.jpg', color: '#F4F0EB', dark: false },
        { id: 'canvas', file: 'canvas.jpg', color: '#EADCC1', dark: false },
        { id: 'cork', file: 'cork.jpg', color: '#DFA76B', dark: false },
        { id: 'stone-light', file: 'stone-light.jpg', color: '#ECECEC', dark: false },
        { id: 'slate-dark', file: 'slate-dark.jpg', color: '#222222', dark: true }
    ];

    /** Палитра «Простой цвет»: восемь плоских цветов поверхности. */
    const SOLID_COLORS = [
        { id: 'white', color: '#FFFFFF' },
        { id: 'gray', color: '#E8EAED' },
        { id: 'pink', color: '#F6DCE4' },
        { id: 'yellow', color: '#F6E7C4' },
        { id: 'green', color: '#DCEBD8' },
        { id: 'sky', color: '#D6EBF0' },
        { id: 'blue', color: '#D8E2F2' },
        { id: 'violet', color: '#E4DDF0' }
    ];

    /** Обычный фон по теме полотна: белое и чёрное — инверсная пара, без оттенка. */
    const PLAIN_BACKGROUNDS = {
        light: '#FFFFFF',
        dark: '#0B0B0B'
    };

    /** Полярность штрихов по теме полотна: чёрный и белый — нейтральная пара. */
    const INK_COLORS = {
        light: '#000000',
        dark: '#ffffff'
    };

    /** Цвета сетки по теме полотна: чёрная на белом ↔ белая на чёрном. */
    const GRID_PALETTE = {
        light: {
            line: 'rgba(0, 0, 0, 0.20)',
            oblique: 'rgba(0, 0, 0, 0.18)',
            strong: 'rgba(0, 0, 0, 0.40)',
            soft: 'rgba(0, 0, 0, 0.10)'
        },
        dark: {
            line: 'rgba(255, 255, 255, 0.13)',
            oblique: 'rgba(255, 255, 255, 0.11)',
            strong: 'rgba(255, 255, 255, 0.30)',
            soft: 'rgba(255, 255, 255, 0.13)'
        }
    };

    /**
     * Цвета графиков («Координатная плоскость», «Одиничный круг») — по фону
     * самого графика, а не по теме интерфейса. Раньше эти цвета жили в CSS
     * вместе с темой интерфейса, и после разделения тем (1.1.0) на тёмном
     * полотне сетка координатной плоскости слепила (сплошной #E3E6E1), а
     * разметка единичного круга пропадала совсем (тёмные линии на тёмном фоне).
     */
    const GRAPH_PALETTE = {
        light: {
            graphGridLine: 'rgba(0, 0, 0, 0.10)',
            graphGridMajor: 'rgba(0, 0, 0, 0.22)',
            graphAxis: '#4A4A4A',
            graphLabel: '#666666',
            graphLegendBackground: 'rgba(255, 255, 255, 0.90)',
            graphUcSin: '#2563EB',
            graphUcCos: '#DC2626',
            graphUcTangent: '#B45309',
            graphUcCotangent: '#0F766E',
            graphUcPoint: '#BE123C',
            graphUcGrid: 'rgba(0, 0, 0, 0.13)',
            graphUcGridMajor: 'rgba(0, 0, 0, 0.28)'
        },
        dark: {
            graphGridLine: 'rgba(255, 255, 255, 0.13)',
            graphGridMajor: 'rgba(255, 255, 255, 0.24)',
            graphAxis: '#E6E6E6',
            graphLabel: '#CCCCCC',
            graphLegendBackground: 'rgba(10, 10, 10, 0.92)',
            graphUcSin: '#7FB2E5',
            graphUcCos: '#F08A80',
            graphUcTangent: '#E7B36A',
            graphUcCotangent: '#8CC7B5',
            graphUcPoint: '#F4A3A3',
            graphUcGrid: 'rgba(255, 255, 255, 0.15)',
            graphUcGridMajor: 'rgba(255, 255, 255, 0.32)'
        }
    };

    /** Фон вокруг листа документа и рамка — нейтральные, без тонировки полотна. */
    const DOCUMENT_CHROME = {
        light: {
            backdrop: '#ECECEA',
            border: '#858581',
            shadow: 'rgba(0, 0, 0, 0.10)'
        },
        dark: {
            backdrop: '#070707',
            border: '#5E5E5E',
            shadow: 'rgba(0, 0, 0, 0.50)'
        }
    };

    const TEXTURE_BY_ID = new Map(TEXTURES.map(item => [item.id, item]));
    const SOLID_BY_COLOR = new Map(SOLID_COLORS.map(item => [item.color.toUpperCase(), item]));

    const imageCache = new Map();     // id → Promise<Image>
    const imageById = new Map();      // id → Image
    const failed = new Set();         // id текстур, которых не хватает
    const patternCaches = new WeakMap(); // контекст → Map(id → CanvasPattern)
    const errorListeners = new Set();

    function normalizeTheme(value) {
        return value === 'dark' ? 'dark' : 'light';
    }

    /** Безопасное значение поверхности: битые данные не должны ломать доску. */
    function normalize(value) {
        if (!value || typeof value !== 'object') return { type: 'plain' };
        if (value.type === 'solid') {
            const color = String(value.color || '').trim().toUpperCase();
            const known = SOLID_BY_COLOR.get(color);
            return known
                ? { type: 'solid', color: known.color }
                : { type: 'plain' };
        }
        if (value.type === 'texture') {
            const id = String(value.texture || '').trim();
            if (TEXTURE_BY_ID.has(id)) return { type: 'texture', texture: id };
            return { type: 'plain' };
        }
        return { type: 'plain' };
    }

    /** Обычный фон (без текстуры и без своего цвета) — только на нём есть сетка. */
    function isPlain(value) {
        return normalize(value).type === 'plain';
    }

    /** Сетка доступна исключительно на обычном фоне. */
    function allowsGrid(value) {
        return normalize(value).type === 'plain';
    }

    /** Базовый цвет поверхности — им заливается холст, если текстуры нет. */
    function baseColor(value, boardTheme) {
        const surface = normalize(value);
        if (surface.type === 'solid') return surface.color;
        if (surface.type === 'texture') {
            const texture = TEXTURE_BY_ID.get(surface.texture);
            return texture ? texture.color : PLAIN_BACKGROUNDS[normalizeTheme(boardTheme)];
        }
        return PLAIN_BACKGROUNDS[normalizeTheme(boardTheme)];
    }

    /** Естественная тёмнота поверхности: по ней подбирается полярность штрихов. */
    function isDark(value, boardTheme) {
        const surface = normalize(value);
        if (surface.type === 'solid') return relativeLuminance(surface.color) < 0.5;
        if (surface.type === 'texture') {
            const texture = TEXTURE_BY_ID.get(surface.texture);
            return texture ? texture.dark : false;
        }
        return normalizeTheme(boardTheme) === 'dark';
    }

    /**
     * Относительная яркость цвета (0 — чёрный, 1 — белый).
     * Понимает #rgb, #rrggbb, #rrggbbaa, rgb() и rgba(): цвет заливки графика
     * пользователь выбирает из палитры, но старые доски хранят и другие формы.
     */
    function relativeLuminance(color) {
        const value = String(color || '').trim().toLowerCase();
        if (value.startsWith('rgb')) {
            const parts = value.slice(value.indexOf('(') + 1, value.lastIndexOf(')')).split(',');
            if (parts.length >= 3) {
                const channels = parts.slice(0, 3).map(part => {
                    const number = parseFloat(part);
                    return Number.isFinite(number) ? number / 255 : 0;
                });
                return luminanceFromChannels(channels);
            }
            return 1;
        }
        const hex = value.replace('#', '');
        if (hex.length === 3) {
            return relativeLuminance('#' + hex.split('').map(ch => ch + ch).join(''));
        }
        if (hex.length === 8) return relativeLuminance('#' + hex.slice(0, 6));
        if (hex.length !== 6) return 1;
        const channels = [0, 2, 4].map(offset => {
            const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
            return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
        });
        return luminanceFromChannels(channels);
    }

    function luminanceFromChannels(channels) {
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }

    function gridPalette(boardTheme) {
        return GRID_PALETTE[normalizeTheme(boardTheme)];
    }

    function defaultInk(boardTheme) {
        return INK_COLORS[normalizeTheme(boardTheme)];
    }

    function defaultSecondary(boardTheme) {
        return INK_COLORS[normalizeTheme(boardTheme)] === '#ffffff' ? '#000000' : '#ffffff';
    }

    function documentChrome(boardTheme) {
        return DOCUMENT_CHROME[normalizeTheme(boardTheme)];
    }

    /**
     * Палитра линий графика под его собственным фоном: на тёмном фоне —
     * светлые линии, на светлом — тёмные. Фон берётся у самого графика
     * (своя заливка пользователя), поэтому палитра совпадает с тем, что
     * нарисовано под линиями.
     */
    function graphPaletteFor(backgroundColor) {
        const dark = relativeLuminance(backgroundColor) < 0.5;
        return GRAPH_PALETTE[dark ? 'dark' : 'light'];
    }

    /** Палитра линий графика по явному признаку тёмного фона. */
    function graphPalette(isDarkBackground) {
        return GRAPH_PALETTE[isDarkBackground ? 'dark' : 'light'];
    }

    // ==================== Загрузка текстур ====================

    function textureUrl(id) {
        const texture = TEXTURE_BY_ID.get(id);
        return texture ? TEXTURE_DIR + texture.file : '';
    }

    function textureState(id) {
        if (failed.has(id)) return 'error';
        if (imageById.has(id)) return 'ready';
        if (imageCache.has(id)) return 'loading';
        return 'idle';
    }

    /** Текстуры, файлы которых не удалось загрузить. */
    function failedTextures() {
        return TEXTURES.filter(item => failed.has(item.id)).map(item => item.id);
    }

    function onTextureError(listener) {
        if (typeof listener !== 'function') return () => {};
        errorListeners.add(listener);
        return () => errorListeners.delete(listener);
    }

    function reportFailure(id, error) {
        if (failed.has(id)) return;
        failed.add(id);
        const texture = TEXTURE_BY_ID.get(id);
        console.error('[board-surface] не найден файл текстуры:', texture ? texture.file : id, error || '');
        for (const listener of errorListeners) {
            try { listener(id, texture ? texture.file : id); } catch (error) { /* слушатель не должен ломать загрузку */ }
        }
    }

    /** Загружает картинку текстуры. Отклоняется, если файла нет. */
    function loadTexture(id) {
        if (!TEXTURE_BY_ID.has(id)) return Promise.reject(new Error('unknown texture: ' + id));
        if (imageById.has(id)) return Promise.resolve(imageById.get(id));
        if (imageCache.has(id)) return imageCache.get(id);
        const promise = new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => {
                imageById.set(id, image);
                resolve(image);
            };
            image.onerror = () => {
                const error = new Error('texture file not found: ' + textureUrl(id));
                reportFailure(id, error);
                reject(error);
            };
            image.src = textureUrl(id);
        });
        imageCache.set(id, promise);
        return promise;
    }

    /** Готовый Image текстуры или null (если файл ещё не загружен). */
    function textureImage(id) {
        return imageById.get(id) || null;
    }

    /** CanvasPattern текстуры для конкретного контекста (кеш на контекст). */
    function patternFor(context, id) {
        if (!context || !TEXTURE_BY_ID.has(id)) return null;
        const image = imageById.get(id);
        if (!image) return null;
        let cache = patternCaches.get(context);
        if (!cache) {
            cache = new Map();
            patternCaches.set(context, cache);
        }
        const cached = cache.get(id);
        if (cached) return cached;
        let pattern = null;
        try {
            pattern = context.createPattern(image, 'repeat');
        } catch (error) {
            pattern = null;
        }
        if (pattern) cache.set(id, pattern);
        return pattern;
    }

    /**
     * Заливает прямоугольник поверхностью доски. Прямоугольник задан в мировых
     * координатах: текстура едет вместе с содержимым при панорамировании и зуме.
     */
    function paint(context, value, boardTheme, rect) {
        if (!context || !rect) return;
        const surface = normalize(value);
        const left = Number(rect.x) || 0;
        const top = Number(rect.y) || 0;
        const width = Number(rect.width) || 0;
        const height = Number(rect.height) || 0;
        if (width <= 0 || height <= 0) return;
        if (surface.type === 'texture') {
            const image = imageById.get(surface.texture);
            if (image && paintTextureTiled(context, image, rect)) return;
            const pattern = patternFor(context, surface.texture);
            if (pattern) {
                context.save();
                context.fillStyle = pattern;
                context.fillRect(left, top, width, height);
                context.restore();
                return;
            }
            // Файла текстуры нет — заливаем базовым цветом, ошибку покажет UI.
        }
        context.save();
        context.fillStyle = baseColor(surface, boardTheme);
        context.fillRect(left, top, width, height);
        context.restore();
    }

    /**
     * Текстура тайлами в экранных пикселях. CanvasPattern при каждом кадре
     * заново растеризует весь видимый прямоугольник — на больших экранах и без
     * GPU это даёт рывки при зуме/панораме. drawImage готового тайла в разы
     * дешевле, а рисунок тот же: тайлы привязаны к мировому началу координат.
     */
    function paintTextureTiled(context, image, rect) {
        if (typeof context.getTransform !== 'function') return false;
        const matrix = context.getTransform();
        if (!matrix || Math.abs(matrix.b) > 1e-6 || Math.abs(matrix.c) > 1e-6) return false;
        const scaleX = Math.abs(matrix.a);
        const scaleY = Math.abs(matrix.d);
        if (!scaleX || !scaleY) return false;
        const tileWidth = image.width * scaleX;
        const tileHeight = image.height * scaleY;
        if (!tileWidth || !tileHeight) return false;

        // Экранные границы прямоугольника и количество тайлов на него.
        const ax = rect.x * matrix.a + matrix.e;
        const bx = (rect.x + rect.width) * matrix.a + matrix.e;
        const ay = rect.y * matrix.d + matrix.f;
        const by = (rect.y + rect.height) * matrix.d + matrix.f;
        const leftEdge = Math.min(ax, bx);
        const rightEdge = Math.max(ax, bx);
        const topEdge = Math.min(ay, by);
        const bottomEdge = Math.max(ay, by);
        // Тайлы выровнены по мировому (0, 0), как и CanvasPattern.
        const firstColumn = Math.floor((leftEdge - matrix.e) / tileWidth);
        const firstRow = Math.floor((topEdge - matrix.f) / tileHeight);
        const columns = Math.ceil((rightEdge - matrix.e) / tileWidth) - firstColumn + 1;
        const rows = Math.ceil((bottomEdge - matrix.f) / tileHeight) - firstRow + 1;
        // Очень мелкий зум: тайлов было бы слишком много — пусть работает pattern.
        if (columns * rows > 4096) return false;

        context.save();
        context.beginPath();
        context.rect(rect.x, rect.y, rect.width, rect.height);
        context.clip();
        context.setTransform(1, 0, 0, 1, 0, 0);
        for (let row = 0; row < rows; row++) {
            // Целые пиксели: соседние тайлы стыкуются без шва и без resampling.
            const top = Math.round(matrix.f + (firstRow + row) * tileHeight);
            const bottom = Math.round(matrix.f + (firstRow + row + 1) * tileHeight);
            for (let column = 0; column < columns; column++) {
                const left = Math.round(matrix.e + (firstColumn + column) * tileWidth);
                const right = Math.round(matrix.e + (firstColumn + column + 1) * tileWidth);
                context.drawImage(image, left, top, right - left, bottom - top);
            }
        }
        context.restore();
        return true;
    }

    /** Только цвет поверхности (без текстуры) — для миниатюр и быстрых заливок. */
    function paintFlat(context, value, boardTheme, rect) {
        if (!context || !rect) return;
        context.save();
        context.fillStyle = baseColor(value, boardTheme);
        context.fillRect(
            Number(rect.x) || 0,
            Number(rect.y) || 0,
            Number(rect.width) || 0,
            Number(rect.height) || 0
        );
        context.restore();
    }

    /** Стабильный ключ поверхности — часть ключа кеша превью. */
    function surfaceKey(value, boardTheme) {
        const surface = normalize(value);
        if (surface.type === 'solid') return `solid:${surface.color}`;
        if (surface.type === 'texture') return `texture:${surface.texture}`;
        return `plain:${normalizeTheme(boardTheme)}`;
    }

    /** i18n-ключ названия поверхности (для подписи в настройках и менеджере). */
    function describe(value) {
        const surface = normalize(value);
        if (surface.type === 'solid') {
            const known = SOLID_BY_COLOR.get(surface.color.toUpperCase());
            return known ? `Колір: ${known.id}` : 'Свій колір';
        }
        if (surface.type === 'texture') return `Текстура: ${surface.texture}`;
        return 'Звичайний фон';
    }

    global.WBSurface = {
        TEXTURES,
        SOLID_COLORS,
        PLAIN_BACKGROUNDS,
        INK_COLORS,
        GRAPH_PALETTE,
        normalize,
        isPlain,
        allowsGrid,
        baseColor,
        isDark,
        gridPalette,
        graphPalette,
        graphPaletteFor,
        relativeLuminance,
        defaultInk,
        defaultSecondary,
        documentChrome,
        textureUrl,
        textureState,
        textureImage,
        failedTextures,
        onTextureError,
        loadTexture,
        patternFor,
        paint,
        paintFlat,
        surfaceKey,
        describe
    };
})(window);
