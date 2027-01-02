/* canvas-cursor.js — курсор над холстом.
 *
 * На холсте курсор свой, в панелях интерфейса остаётся системный:
 *   • «Кисть» (и «Кривая») — SVG-инструмент в цвете выбранного карандаша:
 *     верхняя часть зависит от пресета кисти (`state.brushType`), а рабочий
 *     кончик — от выбранного «Штриха» (`state.lineStyle`: сплошной, волнистый,
 *     каллиграфический, пунктир, тире, тире-точка); точка опоры — кончик.
 *   • «Пипетка» — SVG-пипетка: тёмное стекло со светлым контуром и
 *     акцентная груша в цвете интерфейса, поэтому на тёмном холсте она не
 *     сливается с белыми штрихами и текстом; рядом app.js показывает
 *     Sampling Ring.
 *   • «Ластик» — SVG-ластик с контрастным контуром под тему холста: на
 *     тёмном листе светлый контур и светлее резинка, на светлом — тёмный
 *     контур; точка опоры — нижний рабочий уголок.
 *   • Остальные инструменты (фигуры, эмодзи, текст…) — обычная стрелка
 *     мыши, но нарисованная нами на скрытом canvas: тёмная на светлом холсте и
 *     светлая на тёмном. Системная стрелка всегда белая с чёрной обводкой и на
 *     тёмном листе почти тонет, а здесь курсор всегда контрастен подложке.
 *
 * Картинки курсоров кешируются: при смене инструмента, штриха, цвета
 * карандаша или темы меняется только значение CSS.
 *
 * Public API:
 *   WBCursor.isBrushTool(tool)               — рисует ли инструмент карандашом;
 *   WBCursor.isEyedropperTool(tool)          — инструмент «Пипетка»;
 *   WBCursor.isEraserTool(tool)              — инструмент «Ластик»;
 *   WBCursor.cursorFor({tool,brushType,lineStyle,color,surface}) — готовое значение CSS `cursor`;
 *   WBCursor.hotspotFor(tool)                — точка опоры курсора;
 *   WBCursor.previewUrl(options)             — data-URL картинки (для тестов).
 */
(function (global) {
    'use strict';

    const SIZE = 32;
    const BRUSH_TOOLS = new Set(['pen', 'curve']);
    const EYEDROPPER_TOOLS = new Set(['eyedropper']);
    const ERASER_TOOLS = new Set(['eraser']);
    const BRUSH_TYPES = ['paint', 'pencil', 'marker', 'soft'];
    const LINE_STYLES = ['solid', 'wavy', 'calligraphy', 'dotted', 'dashed', 'dashdot'];
    const BRUSH_HOTSPOT = { x: 6, y: 27 };
    const EYEDROPPER_HOTSPOT = { x: 6, y: 27 };
    const ERASER_HOTSPOT = { x: 6, y: 27 };
    const ARROW_HOTSPOT = { x: 6, y: 3 };

    const INK_DARK = 'rgb(26, 30, 40)';
    const INK_LIGHT = 'rgb(246, 248, 252)';
    const HALO_DARK = 'rgba(10, 14, 22, .92)';
    const HALO_LIGHT = 'rgba(248, 250, 252, .92)';

    const bitmapCache = new Map();
    const svgCache = new Map();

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
            ? { ink: INK_DARK, halo: HALO_LIGHT, dark: false }
            : { ink: INK_LIGHT, halo: HALO_DARK, dark: true };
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

    /** Общий контейнер SVG-курсора: 32×32, точка опоры задаётся снаружи. */
    function svgWrap(body) {
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${body}</svg>`;
    }

    /**
     * Рабочий кончик под выбранный «Штрих» (state.lineStyle): каллиграфический
     * наконечник, волнистый след, три точки, два тире или тире с точкой.
     * Всё рисуется в локальных координатах инструмента (ось Y вдоль ручки,
     * кончик — в (0, 0), ручка уходит вверх к отрицательным Y) и окрашено
     * в цвет карандаша. `start` — где заканчивается верхняя часть инструмента.
     */
    function brushStyleTip(style, color, o, sw, start, highlight = '#ffffff') {
        const top = start - 0.1;
        const bottom = 0.8;
        const length = bottom - top;
        if (style === 'calligraphy') {
            const wideY = top + length * 0.38;
            const holeY = top + length * 0.24;
            return `
            <path d="M0 ${bottom} L-3.3 ${wideY} L0 ${top} L3.3 ${wideY} Z" fill="url(#wb-nib-grad)" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-1.5 ${wideY - 0.8} L-0.25 ${top + 1.8}" stroke="${highlight}" stroke-width=".65" opacity=".75"/>
            <path d="M0 ${holeY} V${bottom - 1.2}" stroke="${o}" stroke-width=".65"/>
            <circle cx="0" cy="${holeY}" r=".85" fill="${o}"/>
            <path d="M0 ${bottom} L-1.35 ${bottom - 2.4} L1.35 ${bottom - 2.4} Z" fill="${color}" stroke="${o}" stroke-width=".55"/>`;
        }
        if (style === 'wavy') {
            const y0 = top + 0.5;
            const yEnd = bottom - 0.2;
            const step = (yEnd - y0) / 3;
            let d = `M0 ${y0}`;
            for (let i = 0; i < 3; i++) d += ` q ${i % 2 === 0 ? -4.6 : 4.6} ${step / 2} 0 ${step}`;
            return `
            <path d="${d}" fill="none" stroke="${o}" stroke-width="5.1"/>
            <path d="${d}" fill="none" stroke="${color}" stroke-width="2.8"/>`;
        }
        if (style === 'dotted') {
            const spacing = length / 3;
            const r = Math.min(2.3, spacing * 0.62);
            let dots = '';
            for (let i = 0; i < 3; i++) {
                const cy = top + spacing * (i + 0.5);
                dots += `<circle cx="0" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${color}" stroke="${o}" stroke-width="${sw}"/>`;
            }
            return dots;
        }
        if (style === 'dashed') {
            const gap = Math.min(1.7, length * 0.16);
            const bar = (length - gap) / 2;
            const y1 = top + 0.1;
            const y2 = y1 + bar + gap;
            return `
            <rect x="-2.9" y="${y1.toFixed(2)}" width="5.8" height="${bar.toFixed(2)}" rx="1.2" fill="${color}" stroke="${o}" stroke-width="${sw}"/>
            <rect x="-2.9" y="${y2.toFixed(2)}" width="5.8" height="${bar.toFixed(2)}" rx="1.2" fill="${color}" stroke="${o}" stroke-width="${sw}"/>`;
        }
        // dashdot — тире и точка в цвете карандаша.
        const dash = length * 0.38;
        const dot = Math.min(4.2, length * 0.36);
        const gap = (length - dash - dot) / 2;
        const y1 = top + 0.1;
        const cy = y1 + dash + gap + dot / 2;
        return `
        <rect x="-2.9" y="${y1.toFixed(2)}" width="5.8" height="${dash.toFixed(2)}" rx="1.2" fill="${color}" stroke="${o}" stroke-width="${sw}"/>
        <circle cx="0" cy="${cy.toFixed(2)}" r="${(dot / 2).toFixed(2)}" fill="${color}" stroke="${o}" stroke-width="${sw}"/>`;
    }

    /**
     * Детализированные SVG-инструменты для «Кисти» и «Кривой».
     * Верхняя часть зависит от пресета (`type`): мазок кистью, карандаш,
     * маркер или мягкая кисть; рабочий кончик — от выбранного «Штриха»
     * (`lineStyle`): для `solid` это родной кончик пресета, для остальных
     * стилей — свой рисунок в цвете карандаша. Все развёрнуты по диагонали,
     * кончик — в точке (6, 27).
     *
     * На светлом холсте контур тоньше и мягче (тёплый графитовый #3A342C вместо
     * почти чёрного), а «белые» детали — корпус маркера, металл обжима и
     * блики — приглушены до светло-тёплых: на белом листе они больше не
     * сливаются с фоном и не выглядят белой обводкой вокруг инструмента.
     * На тёмном холсте контур тоже тонкий (0.8) и тёплый светло-графитовый
     * #D9D2C5, а корпус маркера, обжим и наконечник — приглушённо-тёплые
     * (#A79E90, а не почти белые): белый цвет карандаша остаётся самым
     * светлым акцентом и инструмент не превращается в белое пятно на тёмном листе.
     */
    function brushArt(type, color, dark, lineStyle, tfOverride) {
        const o = dark ? '#D9D2C5' : '#3A342C';
        const sw = 0.8;
        const highlight = dark ? '#ffffff' : '#EFE9DD';
        const metal = '#A79E90';
        const metalShade = '#4A443B';
        const markerBody = dark ? '#A79E90' : '#D9D2C5';
        const highlightOpacity = dark ? '.5' : '.8';
        const nibMid = dark ? '#D9D2C5' : '#EFE9DD';
        const tf = tfOverride || 'translate(6 27) rotate(45)';
        const style = LINE_STYLES.includes(lineStyle) ? lineStyle : 'solid';
        let defs = '';
        let g = '';
        if (style !== 'solid') {
            let tipStart = -8.6;
            if (type === 'pencil') {
                tipStart = -8;
                g = `
                <rect x="-2.5" y="-28.8" width="5" height="3.6" rx="1.4" fill="#fda4af" stroke="${o}" stroke-width="${sw}"/>
                <rect x="-2.8" y="-25.2" width="5.6" height="2.6" fill="${metal}" stroke="${o}" stroke-width="${sw}"/>
                <path d="M-1.4 -25.2 V-22.6 M0 -25.2 V-22.6 M1.4 -25.2 V-22.6" stroke="${metalShade}" stroke-width=".55"/>
                <rect x="-2.8" y="-22.6" width="5.6" height="14.6" fill="${color}" stroke="${o}" stroke-width="${sw}"/>
                <rect x="-2.65" y="-22.45" width="1.75" height="14.3" fill="${highlight}" opacity=".34"/>
                <rect x="1" y="-22.45" width="1.65" height="14.3" fill="#000" opacity=".24"/>
                <path d="M-2.3 -21.8 V-9.2" stroke="${highlight}" stroke-width=".5" opacity=".5"/>`;
            } else if (type === 'marker') {
                tipStart = -11.4;
                g = `
                <rect x="-3.1" y="-28.4" width="6.2" height="2.8" rx="1.2" fill="#4A443B" stroke="${o}" stroke-width="${sw}"/>
                <rect x="-3.7" y="-26" width="7.4" height="12.2" rx="1.6" fill="${markerBody}" stroke="${o}" stroke-width="${sw}"/>
                <rect x="1.35" y="-25.6" width="1.85" height="11.4" rx=".8" fill="#000" opacity=".14"/>
                <rect x="-2.75" y="-25" width="1.35" height="10.6" rx=".6" fill="${highlight}" opacity="${highlightOpacity}"/>
                <rect x="-3.7" y="-23.4" width="7.4" height="3.6" fill="${color}" stroke="${o}" stroke-width=".8"/>
                <path d="M-2.7 -22.8 H2.7" stroke="${highlight}" stroke-width=".55" opacity=".45"/>
                <rect x="-4.1" y="-14.2" width="8.2" height="2.8" rx=".9" fill="#6B6458" stroke="${o}" stroke-width="${sw}"/>`;
            } else if (type === 'soft') {
                tipStart = -7.6;
                g = `
                <rect x="-2.6" y="-28.4" width="5.2" height="15.2" rx="2.4" fill="#4A443B" stroke="${o}" stroke-width="${sw}"/>
                <rect x="-1.8" y="-27.2" width="1.3" height="12" rx=".65" fill="${metal}" opacity=".7"/>
                <rect x="-2.8" y="-25.2" width="5.6" height="3" rx="1" fill="${color}" stroke="${o}" stroke-width=".9"/>
                <path d="M-2.6 -13.2 H2.6 L1.5 -7.6 H-1.5 Z" fill="${metal}" stroke="${o}" stroke-width="${sw}"/>
                <path d="M-1.5 -13 V-8.4" stroke="${highlight}" stroke-width=".8" opacity=".7"/>`;
            } else {
                g = `
                <rect x="-2.9" y="-28.2" width="5.8" height="14.4" rx="2" fill="#c98a4b" stroke="${o}" stroke-width="${sw}"/>
                <rect x="-2.1" y="-26.8" width="1.5" height="11.6" rx=".7" fill="#f0c58c" opacity=".85"/>
                <rect x="1" y="-26.8" width="1.1" height="11.6" rx=".5" fill="#7c4f25" opacity=".55"/>
                <path d="M-3.4 -14.2 H3.4 L3.9 -8.6 H-3.9 Z" fill="${metal}" stroke="${o}" stroke-width="${sw}"/>
                <path d="M-3.1 -12.6 H3.2" stroke="${metalShade}" stroke-width=".8"/>
                <path d="M-1.7 -13.5 V-9.3" stroke="${highlight}" stroke-width=".9" opacity=".85"/>`;
            }
            if (style === 'calligraphy') {
                defs = `<defs><linearGradient id="wb-nib-grad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6B6458"/><stop offset=".45" stop-color="${nibMid}"/><stop offset="1" stop-color="#A79E90"/></linearGradient></defs>`;
            }
            return defs + `<g transform="${tf}" stroke-linejoin="round" stroke-linecap="round">${g}${brushStyleTip(style, color, o, sw, tipStart, highlight)}</g>`;
        }
        if (type === 'pencil') {
            g = `
            <rect x="-2.5" y="-28.8" width="5" height="3.6" rx="1.4" fill="#fda4af" stroke="${o}" stroke-width="${sw}"/>
            <rect x="-2.8" y="-25.2" width="5.6" height="2.6" fill="${metal}" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-1.4 -25.2 V-22.6 M0 -25.2 V-22.6 M1.4 -25.2 V-22.6" stroke="${metalShade}" stroke-width=".55"/>
            <rect x="-2.8" y="-22.6" width="5.6" height="14.6" fill="${color}" stroke="${o}" stroke-width="${sw}"/>
            <rect x="-2.65" y="-22.45" width="1.75" height="14.3" fill="${highlight}" opacity=".34"/>
            <rect x="1" y="-22.45" width="1.65" height="14.3" fill="#000" opacity=".24"/>
            <path d="M-2.8 -8 H2.8 L1.15 -1.8 H-1.15 Z" fill="#e8c08a" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-2.5 -7.5 Q-1.3 -6.6 0 -7.5 Q1.3 -6.6 2.5 -7.5" fill="none" stroke="#b07f4a" stroke-width=".65"/>
            <path d="M-1.15 -1.8 L0 .6 L1.15 -1.8 Z" fill="${color}" stroke="${o}" stroke-width=".95"/>
            <path d="M-2.3 -21.8 V-9.2" stroke="${highlight}" stroke-width=".5" opacity=".5"/>`;
        } else if (type === 'marker') {
            g = `
            <rect x="-3.1" y="-28.4" width="6.2" height="2.8" rx="1.2" fill="#4A443B" stroke="${o}" stroke-width="${sw}"/>
            <rect x="-3.7" y="-26" width="7.4" height="12.2" rx="1.6" fill="${markerBody}" stroke="${o}" stroke-width="${sw}"/>
            <rect x="1.35" y="-25.6" width="1.85" height="11.4" rx=".8" fill="#000" opacity=".14"/>
            <rect x="-2.75" y="-25" width="1.35" height="10.6" rx=".6" fill="${highlight}" opacity="${highlightOpacity}"/>
            <rect x="-3.7" y="-23.4" width="7.4" height="3.6" fill="${color}" stroke="${o}" stroke-width=".8"/>
            <path d="M-2.7 -22.8 H2.7" stroke="${highlight}" stroke-width=".55" opacity=".45"/>
            <rect x="-4.1" y="-14.2" width="8.2" height="2.8" rx=".9" fill="#6B6458" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-2.7 -11.4 H2.7 L2.7 -4.1 L-.4 .4 L-2.7 -2.1 Z" fill="${color}" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-1.8 -10.5 H1.8 L1.8 -4.4 L-.1 -1.3 Z" fill="${highlight}" opacity=".2"/>
            <path d="M-1.4 -9.6 V-3.2 M.5 -9.6 V-3.6" stroke="#000" stroke-width=".55" opacity=".22"/>`;
        } else if (type === 'soft') {
            defs = `<defs><radialGradient id="wb-soft-grad" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${color}" stop-opacity=".98"/><stop offset=".55" stop-color="${color}" stop-opacity=".7"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>`;
            g = `
            <rect x="-2.6" y="-28.4" width="5.2" height="15.2" rx="2.4" fill="#4A443B" stroke="${o}" stroke-width="${sw}"/>
            <rect x="-1.8" y="-27.2" width="1.3" height="12" rx=".65" fill="${metal}" opacity=".7"/>
            <rect x="-2.8" y="-25.2" width="5.6" height="3" rx="1" fill="${color}" stroke="${o}" stroke-width=".9"/>
            <path d="M-2.6 -13.2 H2.6 L1.5 -7.6 H-1.5 Z" fill="${metal}" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-1.5 -13 V-8.4" stroke="${highlight}" stroke-width=".8" opacity=".7"/>
            <circle cx="0" cy="-3.6" r="5.4" fill="url(#wb-soft-grad)"/>
            <circle cx="0" cy="-3.6" r="4.3" fill="none" stroke="${o}" stroke-width=".65" stroke-dasharray="1 1.9" opacity=".6"/>
            <circle cx="-3.6" cy="-6.8" r=".65" fill="${color}" stroke="${o}" stroke-width=".45" opacity=".85"/>
            <circle cx="3.5" cy="-5.2" r=".55" fill="${color}" stroke="${o}" stroke-width=".4" opacity=".8"/>
            <circle cx="1.8" cy="-9.3" r=".5" fill="${color}" stroke="${o}" stroke-width=".4" opacity=".75"/>`;
        } else {
            // paint — «Мазок кистью»: деревянная ручка, металлический обжим, щетина.
            g = `
            <rect x="-2.9" y="-28.2" width="5.8" height="14.4" rx="2" fill="#c98a4b" stroke="${o}" stroke-width="${sw}"/>
            <rect x="-2.1" y="-26.8" width="1.5" height="11.6" rx=".7" fill="#f0c58c" opacity=".85"/>
            <rect x="1" y="-26.8" width="1.1" height="11.6" rx=".5" fill="#7c4f25" opacity=".55"/>
            <path d="M-3.4 -14.2 H3.4 L3.9 -8.6 H-3.9 Z" fill="${metal}" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-3.1 -12.6 H3.2" stroke="${metalShade}" stroke-width=".8"/>
            <path d="M-1.7 -13.5 V-9.3" stroke="${highlight}" stroke-width=".9" opacity=".85"/>
            <path d="M-3.9 -8.6 H3.9 C4.4 -5.4 3.6 -2.3 1.9 -.8 C1 -.15 .4 0 0 0 C-.4 0 -1 -.15 -1.9 -.8 C-3.6 -2.3 -4.4 -5.4 -3.9 -8.6 Z" fill="${color}" stroke="${o}" stroke-width="${sw}"/>
            <path d="M-2.4 -8.2 C-2.3 -5.8 -1.9 -3.8 -1.1 -2.1 M-1 -8.2 C-.9 -5.6 -.7 -3.4 -.3 -1.6 M.6 -8.2 C.6 -5.7 .5 -3.5 .2 -1.6 M2 -8.2 C1.9 -5.9 1.5 -3.7 .9 -2" fill="none" stroke="#000" stroke-width=".65" opacity=".3"/>`;
        }
        return defs + `<g transform="${tf}" stroke-linejoin="round" stroke-linecap="round">${g}</g>`;
    }

    function brushSvg(type, color, dark, lineStyle) {
        const known = BRUSH_TYPES.includes(type) ? type : 'paint';
        return svgWrap(brushArt(known, color, dark, lineStyle));
    }

    /** Точки короткого «следа» меню выбора типа: от слева к кончику в (46, 26). */
    function menuTrailPoints(n) {
        const segs = [
            [{ x: 8, y: 34 }, { x: 18, y: 31 }, { x: 26, y: 28 }, { x: 33, y: 26 }],
            [{ x: 33, y: 26 }, { x: 38, y: 24.6 }, { x: 42, y: 26 }, { x: 46, y: 26 }]
        ];
        const pts = [];
        for (let s = 0; s < segs.length; s++) {
            const [p0, p1, p2, p3] = segs[s];
            for (let i = 0; i <= n; i++) {
                if (s > 0 && i === 0) continue;
                const t = i / n;
                const u = 1 - t;
                pts.push({
                    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
                    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y
                });
            }
        }
        return pts;
    }

    /** Заполненная лента вдоль точек следа с заострёнными концами. */
    function menuTrailRibbon(pts, base, taper) {
        const upper = [];
        const lower = [];
        for (let i = 0; i < pts.length; i++) {
            const t = i / (pts.length - 1);
            const p = pts[i];
            const q = pts[Math.min(i + 1, pts.length - 1)];
            const r = pts[Math.max(i - 1, 0)];
            let dx = q.x - r.x;
            let dy = q.y - r.y;
            const len = Math.hypot(dx, dy) || 1;
            dx /= len;
            dy /= len;
            const ramp = Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 0.6;
            const w = base * (1 - taper + taper * ramp);
            upper.push((p.x - dy * w / 2).toFixed(1) + ' ' + (p.y + dx * w / 2).toFixed(1));
            lower.push((p.x + dy * w / 2).toFixed(1) + ' ' + (p.y - dx * w / 2).toFixed(1));
        }
        return 'M' + upper.join(' L') + ' L' + lower.reverse().join(' L') + ' Z';
    }

    const MENU_TRAIL_D = 'M8 34 C 18 31, 26 28, 33 26 C 38 24.6, 42 26, 46 26';

    /**
     * Статичное превью для меню выбора типа кисти: та же кисть, что и курсор
     * (ручка, обжим, рабочий кончик), в позе рисования и короткий след её
     * мазка. Анимации нет: меню должно открываться мгновенно.
     * `dark` — тема полотна холста (контур и тень следа подстраиваются).
     */
    function brushMenuArt(type, color, dark) {
        const known = BRUSH_TYPES.includes(type) ? type : 'paint';
        let trail = '';
        if (known === 'paint') {
            trail = `<path d="${menuTrailRibbon(menuTrailPoints(24), 5.4, 0.62)}" fill="${color}"/>`;
        } else if (known === 'soft') {
            trail = `<defs><filter id="wb-menu-soft" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="1.5"/></filter></defs>
            <path d="${menuTrailRibbon(menuTrailPoints(24), 6.6, 0.5)}" fill="${color}" opacity=".5" filter="url(#wb-menu-soft)"/>`;
        } else if (known === 'marker') {
            trail = `<path d="${MENU_TRAIL_D}" fill="none" stroke="${color}" stroke-width="6.2" stroke-linecap="round" opacity=".85"/>`;
        } else {
            trail = `<path d="${MENU_TRAIL_D}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="butt" stroke-dasharray="1.7 1.15" opacity=".85"/>
            <path d="${MENU_TRAIL_D}" fill="none" stroke="${color}" stroke-width="1.3" stroke-dasharray="1.1 1.6" transform="translate(.7 .5)" opacity=".4"/>`;
        }
        return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48" viewBox="0 0 96 48">`
            + trail
            + `<g transform="translate(46 26) rotate(45)">${brushArt(known, color, dark, 'solid', 'translate(0 0) rotate(0)')}</g>`
            + `</svg>`;
    }

    /** Компактная иконка кисти для триггера меню (без следа). */
    function brushMenuIcon(type, color, dark) {
        const known = BRUSH_TYPES.includes(type) ? type : 'paint';
        return `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="30" viewBox="0 0 34 30">`
            + `<g transform="translate(10 25) rotate(45)">${brushArt(known, color, dark, 'solid', 'translate(0 0) rotate(0)')}</g>`
            + `</svg>`;
    }

    /**
     * Пипетка: та же форма, но цвета разведены по теме холста. Контур — тот же
     * тёплый графитовый, что у кисти (толщина 0.8: #D9D2C5 на тёмном, #3A342C
     * на светлом); стекло на тёмном холсте тёплое тёмно-графитовое, груша —
     * акцентная (охра бренда), поэтому курсор не сливается с белыми штрихами
     * и текстом; на светлом — светлое стекло и охра-груша.
     */
    function eyedropperSvg(dark) {
        const outline = dark ? '#D9D2C5' : '#3A342C';
        const glass = dark ? '#3A342C' : '#EFE9DD';
        const nose = dark ? '#4A443B' : '#FBF7EF';
        const collar = '#A79E90';
        const bulb = dark ? '#E39A52' : '#B55A1B';
        const shine = dark ? '#D9D2C5' : '#ffffff';
        return svgWrap(`<defs><linearGradient id="wb-drop-metal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6B6458"/><stop offset=".5" stop-color="#EFE9DD"/><stop offset="1" stop-color="#6B6458"/></linearGradient></defs>
        <g transform="translate(6 27) rotate(45)" stroke-linejoin="round" stroke-linecap="round">
            <path d="M-1.7 -1.2 L0 .8 L1.7 -1.2 L1.7 -6.2 H-1.7 Z" fill="${nose}" stroke="${outline}" stroke-width="0.8"/>
            <rect x="-2.8" y="-17.4" width="5.6" height="11.4" rx="1.5" fill="${glass}" stroke="${outline}" stroke-width="0.8"/>
            <path d="M-1.1 -15.8 V-9.2" stroke="${shine}" stroke-width=".8" opacity=".75"/>
            <rect x="-3.7" y="-19.8" width="7.4" height="3" rx="1.2" fill="url(#wb-drop-metal)" stroke="${outline}" stroke-width="0.8"/>
            <rect x="-3.8" y="-28.2" width="7.6" height="8.8" rx="3.7" fill="${bulb}" stroke="${outline}" stroke-width="0.8"/>
            <rect x="-2.1" y="-26.9" width="1.3" height="3.6" rx=".65" fill="#ffffff" opacity=".32"/>
            <path d="M1.4 -26.6 C2.5 -25.6 2.6 -23.4 1.6 -22.2" fill="none" stroke="#1D1B18" stroke-width=".7" opacity=".3"/>
        </g>`);
    }

    /**
     * Ластик: наклонённый блок с бумажной манжетой и цветной резинкой.
     * Контур — тот же тёплый графитовый, что у кисти (толщина 0.8: #D9D2C5 на
     * тёмном, #3A342C на светлом), чтобы курсор читался и на белом, и на
     * тёмном полотне; рабочий уголок — в точке (6, 27).
     */
    function eraserSvg(dark) {
        const outline = dark ? '#D9D2C5' : '#3A342C';
        const sleeve = dark ? '#4A443B' : '#EFE9DD';
        const sleeveHi = dark ? '#D9D2C5' : '#ffffff';
        const sleeveShade = dark ? '#1F1D19' : '#A79E90';
        const band = dark ? '#E39A52' : '#B55A1B';
        const rubber = dark ? '#fda4af' : '#fb7185';
        const rubberHi = dark ? '#ffe4e6' : '#fecdd3';
        const rubberShade = dark ? '#e11d48' : '#be123c';
        return svgWrap(`<g transform="translate(6 27) rotate(45)" stroke-linejoin="round" stroke-linecap="round">
            <rect x="-5.6" y="-18.8" width="11.2" height="18.8" rx="2.8" fill="${rubber}" stroke="${outline}" stroke-width="0.8"/>
            <path d="M-5.6 -16 Q-5.6 -18.8 -2.8 -18.8 H2.8 Q5.6 -18.8 5.6 -16 V-10.2 H-5.6 Z" fill="${sleeve}" stroke="${outline}" stroke-width="0.8"/>
            <rect x="-5.25" y="-14.5" width="10.5" height="2.5" fill="${band}" opacity=".9"/>
            <path d="M-3.8 -16.8 V-10.8" stroke="${sleeveHi}" stroke-width="0.9" opacity=".75"/>
            <path d="M1.8 -17.2 H3.6" stroke="${sleeveShade}" stroke-width=".8" opacity=".8"/>
            <path d="M-3.9 -8.4 V-2.8 Q-3.9 -1.8 -2.9 -1.8" fill="none" stroke="${rubberHi}" stroke-width="0.9" opacity=".85"/>
            <path d="M-4.6 -1.9 H4.6" stroke="${rubberShade}" stroke-width="0.9" opacity=".75"/>
            <path d="M0 -18.8 V-10.2" stroke="${outline}" stroke-width=".55" opacity=".28"/>
        </g>`);
    }

    function svgUrl(svg) {
        return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }

    function svgFor(key, draw) {
        const cached = svgCache.get(key);
        if (cached) return cached;
        const url = svgUrl(draw());
        svgCache.set(key, url);
        return url;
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

    function isEyedropperTool(tool) {
        return EYEDROPPER_TOOLS.has(tool);
    }

    function isEraserTool(tool) {
        return ERASER_TOOLS.has(tool);
    }

    function hotspotFor(tool) {
        if (isBrushTool(tool)) return BRUSH_HOTSPOT;
        if (isEyedropperTool(tool)) return EYEDROPPER_HOTSPOT;
        if (isEraserTool(tool)) return ERASER_HOTSPOT;
        return ARROW_HOTSPOT;
    }

    function buildUrl(options) {
        const palette = surfacePalette(options.surface);
        const dark = palette.dark;
        if (isBrushTool(options.tool)) {
            const type = BRUSH_TYPES.includes(options.brushType) ? options.brushType : 'paint';
            const style = LINE_STYLES.includes(options.lineStyle) ? options.lineStyle : 'solid';
            const color = brushColor(options.color, palette.ink);
            return svgFor(`brush|${type}|${style}|${color}|${dark ? 'd' : 'l'}`, () => brushSvg(type, color, dark, style));
        }
        if (isEyedropperTool(options.tool)) {
            return svgFor(`eyedropper|${dark ? 'd' : 'l'}`, () => eyedropperSvg(dark));
        }
        if (isEraserTool(options.tool)) {
            return svgFor(`eraser|${dark ? 'd' : 'l'}`, () => eraserSvg(dark));
        }
        return bitmapFor(`arrow|${palette.ink}|${palette.halo}`, ctx => drawArrow(ctx, palette.ink, palette.halo));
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
        isEyedropperTool,
        isEraserTool,
        cursorFor,
        hotspotFor,
        previewUrl,
        parseColor,
        luminance,
        surfacePalette,
        size: SIZE,
        brushTools: BRUSH_TOOLS,
        brushTypes: BRUSH_TYPES,
        lineStyles: LINE_STYLES,
        eyedropperTools: EYEDROPPER_TOOLS,
        eraserTools: ERASER_TOOLS,
        /** Статичне прев'ю для меню «Тип»: кість у позі малювання + короткий слід. */
        brushMenuPreview: brushMenuArt,
        /** Компактна іконка кісті для тригера меню (без сліду). */
        brushMenuIcon
    };
})(window);
