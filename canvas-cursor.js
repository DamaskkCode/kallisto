/* canvas-cursor.js — курсор над холстом.
 *
 * На холсте курсор свой, в панелях интерфейса остаётся системный:
 *   • «Кисть» (и «Кривая») — мазок-курсор: щетина и ручка окрашены в выбранный
 *     цвет карандаша, металлический обжим серебристый. Контур (гало) всегда
 *     контрастен фону холста, поэтому кисть видна и на белом листе, и на
 *     тёмном полотне.
 *   • Остальные инструменты (фигуры, эмодзи, текст, ластик…) — обычная стрелка
 *     мыши, но нарисованная нами: тёмная на светлом холсте и светлая на
 *     тёмном. Системная стрелка всегда белая с чёрной обводкой и на тёмном
 *     листе почти тонет, а здесь курсор всегда контрастен подложке.
 *
 * Картинки курсоров рисуются на скрытом canvas и кешируются: при смене
 * инструмента, цвета карандаша или темы меняется только значение CSS.
 *
 * Public API:
 *   WBCursor.isBrushTool(tool)               — рисует ли инструмент карандашом;
 *   WBCursor.cursorFor({tool,color,surface}) — готовое значение CSS `cursor`;
 *   WBCursor.hotspotFor(tool)                — точка опоры курсора;
 *   WBCursor.previewUrl(options)             — data-URL картинки (для тестов).
 */
(function (global) {
    'use strict';

    const SIZE = 32;
    const BRUSH_TOOLS = new Set(['pen', 'curve']);
    const BRUSH_HOTSPOT = { x: 6, y: 27 };
    const ARROW_HOTSPOT = { x: 6, y: 3 };

    const INK_DARK = 'rgb(26, 30, 40)';
    const INK_LIGHT = 'rgb(246, 248, 252)';
    const HALO_DARK = 'rgba(10, 14, 22, .92)';
    const HALO_LIGHT = 'rgba(248, 250, 252, .92)';

    const bitmapCache = new Map();

    /** Разбирает #rgb/#rrggbb/#rrggbbaa/rgb()/rgba() в {r,g,b,a}. */
    function parseColor(value) {
        if (value === null || value === undefined) return null;
        const text = String(value).trim().toLowerCase();
        if (!text) return null;
        if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

        const hex = /^#([0-9a-f]{3,8})$/.exec(text);
        if (hex) {
            let digits = hex[1];
            if (digits.length === 3 || digits.length === 4) {
                digits = digits.split('').map(char => char + char).join('');
            }
            if (digits.length !== 6 && digits.length !== 8) return null;
            const alpha = digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1;
            return {
                r: parseInt(digits.slice(0, 2), 16),
                g: parseInt(digits.slice(2, 4), 16),
                b: parseInt(digits.slice(4, 6), 16),
                a: alpha
            };
        }

        const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
        if (rgb) {
            const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
            if (parts.length < 3) return null;
            const toByte = part => (part.endsWith('%')
                ? Math.round(parseFloat(part) * 2.55)
                : Math.round(parseFloat(part)));
            const numbers = [
                toByte(parts[0]),
                toByte(parts[1]),
                toByte(parts[2]),
                parts.length > 3
                    ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]))
                    : 1
            ];
            if (numbers.some(number => !Number.isFinite(number))) return null;
            return { r: numbers[0], g: numbers[1], b: numbers[2], a: numbers[3] };
        }
        return null;
    }

    /** Относительная яркость цвета (sRGB), 0 — чёрный, 1 — белый. */
    function luminance(color) {
        const channel = value => {
            const c = value / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
    }

    /** Палитра курсора под подложку холста: тёмный фон — светлый курсор и наоборот. */
    function surfacePalette(surface) {
        const color = parseColor(surface);
        const light = !color || color.a === 0 || luminance(color) > 0.45;
        return light
            ? { ink: INK_DARK, halo: HALO_LIGHT }
            : { ink: INK_LIGHT, halo: HALO_DARK };
    }

    /** Цвет карандаша для кисти; нечитаемый/прозрачный — заменяем на контрастный. */
    function brushColor(value, fallback) {
        const color = parseColor(value);
        if (!color || color.a < 0.2) return fallback;
        return `rgb(${color.r}, ${color.g}, ${color.b})`;
    }

    function roundedRectPath(ctx, x, y, width, height, radius) {
        const r = Math.min(radius, width / 2, height / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + width - r, y);
        ctx.quadraticCurveTo(x + width, y, x + width, y + r);
        ctx.lineTo(x + width, y + height - r);
        ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
        ctx.lineTo(x + r, y + height);
        ctx.quadraticCurveTo(x, y + height, x, y + height - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    /** Стрелка мыши: знакомая форма, но в цвете темы холста. */
    function drawArrow(ctx, ink, halo) {
        ctx.save();
        ctx.shadowColor = 'rgba(8, 12, 20, .38)';
        ctx.shadowBlur = 2.5;
        ctx.shadowOffsetX = 1;
        ctx.shadowOffsetY = 1.5;
        ctx.beginPath();
        ctx.moveTo(6, 3);
        ctx.lineTo(6, 22);
        ctx.lineTo(10.8, 17.5);
        ctx.lineTo(14.3, 25);
        ctx.lineTo(17.7, 23.5);
        ctx.lineTo(14.3, 16.3);
        ctx.lineTo(21, 15.9);
        ctx.closePath();
        ctx.strokeStyle = halo;
        ctx.lineWidth = 2.6;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = ink;
        ctx.fill();
        ctx.restore();
    }

    /** Кисть: ручка и щетина в цвете карандаша, обжим металлический. */
    function drawBrush(ctx, color, halo) {
        ctx.save();
        ctx.translate(BRUSH_HOTSPOT.x, BRUSH_HOTSPOT.y);
        ctx.rotate(Math.PI / 4);
        ctx.lineJoin = 'round';

        // Ручка карандаша
        roundedRectPath(ctx, -3.2, -26.4, 6.4, 13.4, 3.2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = halo;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Блик на ручке
        ctx.strokeStyle = 'rgba(255, 255, 255, .38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-1.5, -24.2);
        ctx.lineTo(-1.5, -15.4);
        ctx.stroke();

        // Металлический обжим
        roundedRectPath(ctx, -4.1, -14.8, 8.2, 6, 1.6);
        const metal = ctx.createLinearGradient(-4.1, 0, 4.1, 0);
        metal.addColorStop(0, '#94a3b8');
        metal.addColorStop(0.45, '#f1f5f9');
        metal.addColorStop(1, '#64748b');
        ctx.fillStyle = metal;
        ctx.fill();
        ctx.strokeStyle = halo;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Щетина/наконечник — здесь ложится краска
        ctx.beginPath();
        ctx.moveTo(-3.5, -9.4);
        ctx.quadraticCurveTo(-4.6, -3.6, -1.1, -1.3);
        ctx.quadraticCurveTo(0, -0.5, 1.1, -1.3);
        ctx.quadraticCurveTo(4.6, -3.6, 3.5, -9.4);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = halo;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
    }

    function makeBitmap(draw) {
        const bitmap = document.createElement('canvas');
        bitmap.width = SIZE;
        bitmap.height = SIZE;
        const ctx = bitmap.getContext('2d');
        draw(ctx);
        return bitmap.toDataURL('image/png');
    }

    function bitmapFor(key, draw) {
        const cached = bitmapCache.get(key);
        if (cached) return cached;
        const url = makeBitmap(draw);
        bitmapCache.set(key, url);
        return url;
    }

    function isBrushTool(tool) {
        return BRUSH_TOOLS.has(tool);
    }

    function hotspotFor(tool) {
        return isBrushTool(tool) ? BRUSH_HOTSPOT : ARROW_HOTSPOT;
    }

    function buildUrl(options) {
        const palette = surfacePalette(options.surface);
        const brush = isBrushTool(options.tool);
        const color = brush ? brushColor(options.color, palette.ink) : palette.ink;
        const key = `${brush ? 'brush' : 'arrow'}|${color}|${palette.ink}`;
        return bitmapFor(key, ctx => (brush
            ? drawBrush(ctx, color, palette.halo)
            : drawArrow(ctx, palette.ink, palette.halo)));
    }

    /** Готовое значение CSS `cursor` для текущего инструмента и цвета карандаша. */
    function cursorFor(options) {
        const opts = options || {};
        const url = buildUrl(opts);
        const spot = hotspotFor(opts.tool);
        return `url("${url}") ${spot.x} ${spot.y}, auto`;
    }

    /** Data-URL картинки курсора — удобно для тестов и предпросмотра. */
    function previewUrl(options) {
        return buildUrl(options || {});
    }

    global.WBCursor = {
        isBrushTool,
        cursorFor,
        hotspotFor,
        previewUrl,
        parseColor,
        luminance,
        surfacePalette,
        size: SIZE,
        brushTools: BRUSH_TOOLS
    };
})(window);
